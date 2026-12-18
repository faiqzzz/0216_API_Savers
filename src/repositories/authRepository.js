import { AppError } from '../utils/appError.js';

/**
 * Repository PostgreSQL untuk operasi autentikasi, rotasi refresh token,
 * verifikasi status akun aktif/role PRO, dan simulasi perubahan paket.
 */
export function createAuthRepository(pool) {
  return {
    async createUserWithRefreshToken({ name, email, passwordHash, tokenHash, expiresAt }) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        const userResult = await client.query(
          `INSERT INTO users (name, email, password_hash, role, is_active)
           VALUES ($1, $2, $3, 'STANDARD', TRUE)
           RETURNING id, name, email, role, is_active`,
          [name, email, passwordHash],
        );
        const user = userResult.rows[0];

        await client.query(
          `INSERT INTO refresh_tokens (user_id, token_hash, expires_at)
           VALUES ($1, $2, $3)`,
          [user.id, tokenHash, expiresAt],
        );

        await client.query('COMMIT');
        return user;
      } catch (error) {
        await client.query('ROLLBACK');
        if (error?.code === '23505') {
          throw new AppError(409, 'EMAIL_ALREADY_EXISTS', 'Email sudah terdaftar.');
        }
        throw error;
      } finally {
        client.release();
      }
    },

    async findUserByEmail(email) {
      const result = await pool.query(
        `SELECT id, name, email, password_hash, role, is_active
         FROM users
         WHERE email = $1`,
        [email],
      );
      return result.rows[0] || null;
    },

    async findUserById(userId) {
      const result = await pool.query(
        `SELECT id, name, email, role, is_active
         FROM users
         WHERE id = $1`,
        [userId],
      );
      return result.rows[0] || null;
    },

    async insertRefreshToken({ userId, tokenHash, expiresAt }) {
      await pool.query(
        `INSERT INTO refresh_tokens (user_id, token_hash, expires_at)
         VALUES ($1, $2, $3)`,
        [userId, tokenHash, expiresAt],
      );
    },

    async rotateRefreshToken({ currentTokenHash, nextTokenHash, nextExpiresAt }) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        const tokenResult = await client.query(
          `SELECT id, user_id, expires_at, revoked_at
           FROM refresh_tokens
           WHERE token_hash = $1
           FOR UPDATE`,
          [currentTokenHash],
        );

        const existingToken = tokenResult.rows[0];
        if (!existingToken) {
          await client.query('ROLLBACK');
          return { status: 'NOT_FOUND' };
        }

        // Deteksi replay attack (FR-AUTH-3): token tercabut dipakai ulang ->
        // cabut seluruh sesi aktif pengguna (fail-closed) lalu COMMIT pencabutan.
        if (existingToken.revoked_at !== null) {
          await client.query(
            `UPDATE refresh_tokens
             SET revoked_at = NOW()
             WHERE user_id = $1 AND revoked_at IS NULL`,
            [existingToken.user_id],
          );
          await client.query('COMMIT');
          return { status: 'REPLAY_DETECTED' };
        }

        if (new Date(existingToken.expires_at).getTime() <= Date.now()) {
          await client.query('ROLLBACK');
          return { status: 'EXPIRED' };
        }

        const userResult = await client.query(
          `SELECT id, name, email, role, is_active
           FROM users
           WHERE id = $1`,
          [existingToken.user_id],
        );
        const user = userResult.rows[0];

        if (!user || !user.is_active) {
          await client.query('ROLLBACK');
          return { status: 'USER_INACTIVE' };
        }

        await client.query(
          `UPDATE refresh_tokens
           SET revoked_at = NOW()
           WHERE id = $1`,
          [existingToken.id],
        );

        await client.query(
          `INSERT INTO refresh_tokens (user_id, token_hash, expires_at)
           VALUES ($1, $2, $3)`,
          [user.id, nextTokenHash, nextExpiresAt],
        );

        await client.query('COMMIT');
        return { status: 'ROTATED', user };
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    },

    async revokeRefreshTokenByHash(tokenHash) {
      await pool.query(
        `UPDATE refresh_tokens
         SET revoked_at = NOW()
         WHERE token_hash = $1 AND revoked_at IS NULL`,
        [tokenHash],
      );
    },

    async switchUserPlanWithSessionRotation({ userId, targetRole, nextTokenHash, nextExpiresAt }) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        const userResult = await client.query(
          `SELECT id, name, email, role, is_active
           FROM users
           WHERE id = $1
           FOR UPDATE`,
          [userId],
        );
        const existingUser = userResult.rows[0];
        if (!existingUser || !existingUser.is_active) {
          await client.query('ROLLBACK');
          return { status: 'USER_INACTIVE' };
        }

        const updatedResult = await client.query(
          `UPDATE users
           SET role = $1
           WHERE id = $2
           RETURNING id, name, email, role, is_active`,
          [targetRole, userId],
        );
        const updatedUser = updatedResult.rows[0];

        await client.query(
          `UPDATE refresh_tokens
           SET revoked_at = NOW()
           WHERE user_id = $1 AND revoked_at IS NULL`,
          [userId],
        );

        await client.query(
          `INSERT INTO refresh_tokens (user_id, token_hash, expires_at)
           VALUES ($1, $2, $3)`,
          [userId, nextTokenHash, nextExpiresAt],
        );

        await client.query('COMMIT');
        return { status: 'UPDATED', user: updatedUser };
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    },
  };
}
