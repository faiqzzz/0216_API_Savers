import { AppError } from '../utils/appError.js';
import { EXPECTED_CATEGORY_TYPE } from '../validators/transactionValidator.js';

function toCents(decimalText) {
  const [whole, fraction = ''] = String(decimalText).split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0').slice(0, 2));
}

function stableJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableJson(value[k])}`).join(',')}}`;
}

function advanceNextRunDate(currentIsoDate, frequency, scheduleConfig = {}) {
  const [year, month, day] = String(currentIsoDate).split('-').map(Number);
  const base = new Date(Date.UTC(year, month - 1, day));
  if (frequency === 'DAILY') {
    base.setUTCDate(base.getUTCDate() + 1);
    return base.toISOString().slice(0, 10);
  }
  if (frequency === 'WEEKLY') {
    base.setUTCDate(base.getUTCDate() + 7);
    return base.toISOString().slice(0, 10);
  }
  // MONTHLY: gunakan anchor_day (1-31) jika ada, else tanggal dari next_run_date;
  // jika bulan berikutnya tidak memiliki tanggal tsb, gunakan hari terakhir bulan tsb.
  const anchorDay = Number.isInteger(scheduleConfig?.anchor_day) && scheduleConfig.anchor_day >= 1 && scheduleConfig.anchor_day <= 31
    ? scheduleConfig.anchor_day
    : day;
  const nextMonthIndex = month; // month is 1-based, so month as 0-based index = next month
  const targetYear = year + Math.floor(nextMonthIndex / 12);
  const targetMonthZero = nextMonthIndex % 12;
  const lastDayOfTargetMonth = new Date(Date.UTC(targetYear, targetMonthZero + 1, 0)).getUTCDate();
  const clampedDay = Math.min(anchorDay, lastDayOfTargetMonth);
  return new Date(Date.UTC(targetYear, targetMonthZero, clampedDay)).toISOString().slice(0, 10);
}

const TRANSACTION_SELECT = `
  SELECT t.id, t.user_id, t.target_id, st.title AS target_title,
         t.category_id, c.name AS category_name, c.type AS category_type,
         t.type, t.amount::text AS amount, t.note,
         t.transaction_date, t.extra_attributes, t.created_at
  FROM transactions t
  JOIN categories c ON c.id = t.category_id
  LEFT JOIN saving_targets st ON st.id = t.target_id
`;

async function assertCategoryMatchesType(client, userId, categoryId, transactionType) {
  const expectedType = EXPECTED_CATEGORY_TYPE[transactionType];
  const categoryRes = await client.query(
    'SELECT id, user_id, type FROM categories WHERE id = $1',
    [categoryId],
  );
  const category = categoryRes.rows[0];
  if (!category || (category.user_id !== null && category.user_id !== userId)) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Kategori tidak tersedia untuk akun ini.', {
      category_id: 'Pilih kategori bawaan atau kategori milik Anda sendiri.',
    });
  }
  if (category.type !== expectedType) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Tipe kategori tidak sesuai dengan tipe transaksi.', {
      category_id: `Transaksi ${transactionType} wajib menggunakan kategori bertipe ${expectedType}.`,
    });
  }
}

async function assertTransactionDateNotFuture(client, isoTimestamp) {
  if (!isoTimestamp) return;
  const check = await client.query(
    `SELECT $1::timestamptz <= NOW() + INTERVAL '5 minutes' AS valid`,
    [isoTimestamp],
  );
  if (!check.rows[0].valid) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Tanggal transaksi tidak boleh berada di masa depan.', {
      transaction_date: 'Tanggal transaksi tidak boleh lebih dari 5 menit dari waktu server.',
    });
  }
}

async function lockTargetsDeterministic(client, targetIds) {
  const uniqueSorted = Array.from(new Set(targetIds.filter(Boolean))).sort();
  const locked = new Map();
  for (const targetId of uniqueSorted) {
    const res = await client.query(
      `SELECT id, user_id, title, target_amount::text AS target_amount,
              current_amount::text AS current_amount, status
       FROM saving_targets WHERE id = $1 FOR UPDATE`,
      [targetId],
    );
    if (res.rows[0]) {
      locked.set(targetId, res.rows[0]);
    }
  }
  return { uniqueSorted, locked };
}

function assertOwnedTarget(lockedMap, targetId, userId) {
  const target = lockedMap.get(targetId);
  if (!target) {
    throw new AppError(404, 'TARGET_NOT_FOUND', 'Target tabungan tidak ditemukan.');
  }
  if (target.user_id !== userId) {
    throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki akses ke target tabungan ini.');
  }
  return target;
}

function assertTargetActiveForDeposit(target) {
  if (target.status !== 'ACTIVE') {
    const detail = target.status === 'COMPLETED'
      ? 'Target tabungan sudah selesai (penuh) dan tidak dapat menerima setoran baru.'
      : 'Target tabungan sedang dijeda dan tidak dapat menerima setoran baru.';
    throw new AppError(409, 'TARGET_NOT_ACTIVE', detail);
  }
}

function isIdempotentMatch(existing, input) {
  const existingDateMs = new Date(existing.transaction_date).getTime();
  const inputDateMs = input.transactionDate ? new Date(input.transactionDate).getTime() : existingDateMs;
  return (
    existing.type === input.type
    && (existing.target_id || null) === (input.targetId || null)
    && existing.category_id === input.categoryId
    && toCents(existing.amount) === toCents(input.amount)
    && (existing.note ?? null) === (input.note ?? null)
    && existingDateMs === inputDateMs
    && stableJson(existing.extra_attributes || {}) === stableJson(input.extraAttributes || {})
  );
}

export function createTransactionRepository(pool) {
  return {
    async listForUser({ userId, q, type, categoryId, targetId, from, to, limit, offset }) {
      const values = [userId];
      const predicates = ['t.user_id = $1'];
      if (q) {
        values.push(`%${q}%`);
        predicates.push(`COALESCE(t.note, '') ILIKE $${values.length}`);
      }
      if (type) {
        values.push(type);
        predicates.push(`t.type = $${values.length}`);
      }
      if (categoryId) {
        values.push(categoryId);
        predicates.push(`t.category_id = $${values.length}`);
      }
      if (targetId) {
        values.push(targetId);
        predicates.push(`t.target_id = $${values.length}`);
      }
      if (from) {
        values.push(from);
        predicates.push(`t.transaction_date >= $${values.length}::timestamptz`);
      }
      if (to) {
        values.push(to);
        predicates.push(`t.transaction_date <= $${values.length}::timestamptz`);
      }

      const where = predicates.join(' AND ');
      const countRes = await pool.query(
        `SELECT COUNT(*)::int AS total_count FROM transactions t WHERE ${where}`,
        values,
      );
      values.push(limit, offset);
      const listRes = await pool.query(
        `${TRANSACTION_SELECT}
         WHERE ${where}
         ORDER BY t.transaction_date DESC, t.id DESC
         LIMIT $${values.length - 1} OFFSET $${values.length}`,
        values,
      );
      return { items: listRes.rows, totalCount: countRes.rows[0].total_count };
    },

    async getForUser(userId, transactionId) {
      const result = await pool.query(
        `${TRANSACTION_SELECT} WHERE t.user_id = $1 AND t.id = $2`,
        [userId, transactionId],
      );
      return result.rows[0] || null;
    },

    async existsById(transactionId) {
      const result = await pool.query('SELECT 1 FROM transactions WHERE id = $1', [transactionId]);
      return result.rowCount > 0;
    },

    async createForUser(userId, input) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        // Pemeriksaan duplikasi/idempotensi berdasarkan id dilakukan sebelum mutasi bisnis.
        if (input.id) {
          const existingRes = await client.query(
            `SELECT id, user_id, target_id, category_id, type, amount::text AS amount,
                    note, transaction_date, extra_attributes
             FROM transactions WHERE id = $1 FOR UPDATE`,
            [input.id],
          );
          const existing = existingRes.rows[0];
          if (existing) {
            if (existing.user_id !== userId) {
              throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'ID transaksi sudah digunakan.');
            }
            if (isIdempotentMatch(existing, input)) {
              await client.query('COMMIT');
              const hydrated = await this.getForUser(userId, existing.id);
              return { transaction: hydrated, idempotentReplay: true };
            }
            throw new AppError(
              409,
              'IDEMPOTENCY_CONFLICT',
              'ID transaksi yang sama sudah tercatat dengan data yang berbeda.',
            );
          }
        }

        await assertTransactionDateNotFuture(client, input.transactionDate);
        await assertCategoryMatchesType(client, userId, input.categoryId, input.type);

        let recurringPlan = null;
        if (input.recurringPlanId) {
          const userRes = await client.query(
            'SELECT id, role, is_active FROM users WHERE id = $1 FOR UPDATE',
            [userId],
          );
          const user = userRes.rows[0];
          if (!user || !user.is_active) {
            throw new AppError(401, 'AUTHENTICATION_FAILED', 'Akun tidak aktif atau sesi tidak valid.');
          }
          if (user.role !== 'PRO') {
            throw new AppError(403, 'PRO_REQUIRED', 'Rencana setoran berkala hanya tersedia untuk paket PRO.');
          }
          const planRes = await client.query(
            `SELECT id, user_id, target_id, frequency, next_run_date::text AS next_run_date,
                    is_active, schedule_config
             FROM recurring_plans WHERE id = $1 FOR UPDATE`,
            [input.recurringPlanId],
          );
          const plan = planRes.rows[0];
          if (!plan) {
            throw new AppError(404, 'RECURRING_PLAN_NOT_FOUND', 'Rencana setoran berkala tidak ditemukan.');
          }
          if (plan.user_id !== userId) {
            throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki akses ke rencana setoran berkala ini.');
          }
          if (!plan.is_active) {
            throw new AppError(409, 'RECURRING_PLAN_INACTIVE', 'Rencana setoran berkala sedang tidak aktif.');
          }
          if (plan.target_id !== input.targetId) {
            throw new AppError(422, 'VALIDATION_ERROR', 'Target setoran tidak sesuai dengan rencana berkala.', {
              target_id: 'Pilih target yang sama dengan rencana setoran berkala.',
            });
          }
          recurringPlan = plan;
        }

        if (input.type === 'DEPOSIT') {
          const { locked } = await lockTargetsDeterministic(client, [input.targetId]);
          const target = assertOwnedTarget(locked, input.targetId, userId);
          assertTargetActiveForDeposit(target);
        }

        const insertQuery = input.id
          ? `INSERT INTO transactions
               (id, user_id, target_id, category_id, type, amount, note, transaction_date, extra_attributes)
             VALUES ($1, $2, $3, $4, $5, $6::numeric, $7, COALESCE($8::timestamptz, NOW()), $9::jsonb)
             RETURNING id`
          : `INSERT INTO transactions
               (user_id, target_id, category_id, type, amount, note, transaction_date, extra_attributes)
             VALUES ($1, $2, $3, $4, $5::numeric, $6, COALESCE($7::timestamptz, NOW()), $8::jsonb)
             RETURNING id`;
        const insertParams = input.id
          ? [
            input.id,
            userId,
            input.targetId,
            input.categoryId,
            input.type,
            input.amount,
            input.note,
            input.transactionDate,
            JSON.stringify(input.extraAttributes),
          ]
          : [
            userId,
            input.targetId,
            input.categoryId,
            input.type,
            input.amount,
            input.note,
            input.transactionDate,
            JSON.stringify(input.extraAttributes),
          ];

        const inserted = await client.query(insertQuery, insertParams);

        if (input.type === 'DEPOSIT') {
          await client.query('SELECT * FROM reconcile_saving_target_balance($1)', [input.targetId]);
        }

        if (recurringPlan) {
          const nextDate = advanceNextRunDate(
            recurringPlan.next_run_date,
            recurringPlan.frequency,
            recurringPlan.schedule_config,
          );
          await client.query(
            'UPDATE recurring_plans SET next_run_date = $1::date WHERE id = $2 AND user_id = $3',
            [nextDate, recurringPlan.id, userId],
          );
        }

        await client.query('COMMIT');
        const hydrated = await this.getForUser(userId, inserted.rows[0].id);
        return { transaction: hydrated, idempotentReplay: false };
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        if (error?.code === '23505' && input.id) {
          throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'ID transaksi sudah digunakan.');
        }
        throw error;
      } finally {
        client.release();
      }
    },

    async updateForUser(userId, transactionId, input) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        const existingRes = await client.query(
          `SELECT id, user_id, target_id, category_id, type, amount::text AS amount,
                  note, transaction_date, extra_attributes
           FROM transactions WHERE id = $1 FOR UPDATE`,
          [transactionId],
        );
        const existing = existingRes.rows[0];
        if (!existing) {
          throw new AppError(404, 'TRANSACTION_NOT_FOUND', 'Transaksi tidak ditemukan.');
        }
        if (existing.user_id !== userId) {
          throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki akses ke transaksi ini.');
        }

        await assertTransactionDateNotFuture(client, input.transactionDate);
        await assertCategoryMatchesType(client, userId, input.categoryId, input.type);

        // Kunci seluruh target terdampak dalam urutan UUID deterministik (bebas deadlock).
        const affectedTargetIds = [existing.target_id, input.targetId];
        const { uniqueSorted, locked } = await lockTargetsDeterministic(client, affectedTargetIds);

        const oldWasDeposit = existing.type === 'DEPOSIT';
        const newIsDeposit = input.type === 'DEPOSIT';

        if (newIsDeposit) {
          const newTarget = assertOwnedTarget(locked, input.targetId, userId);
          const sameTarget = oldWasDeposit && existing.target_id === input.targetId;
          const amountIncreased = toCents(input.amount) > toCents(existing.amount);
          // Kasus 1 (sama target & nominal naik), Kasus 2 (pindah target), Kasus 3 (non-deposit -> deposit):
          // target tujuan wajib berstatus ACTIVE.
          if (!sameTarget || amountIncreased) {
            assertTargetActiveForDeposit(newTarget);
          }
        }

        const effectiveDate = input.transactionDate ?? existing.transaction_date;
        await client.query(
          `UPDATE transactions
           SET target_id = $1, category_id = $2, type = $3, amount = $4::numeric,
               note = $5, transaction_date = $6::timestamptz, extra_attributes = $7::jsonb
           WHERE id = $8 AND user_id = $9`,
          [
            input.targetId,
            input.categoryId,
            input.type,
            input.amount,
            input.note,
            effectiveDate,
            JSON.stringify(input.extraAttributes),
            transactionId,
            userId,
          ],
        );

        for (const targetId of uniqueSorted) {
          await client.query('SELECT * FROM reconcile_saving_target_balance($1)', [targetId]);
        }

        await client.query('COMMIT');
        return this.getForUser(userId, transactionId);
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },

    async deleteForUser(userId, transactionId) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        const existingRes = await client.query(
          'SELECT id, user_id, target_id, type FROM transactions WHERE id = $1 FOR UPDATE',
          [transactionId],
        );
        const existing = existingRes.rows[0];
        if (!existing) {
          throw new AppError(404, 'TRANSACTION_NOT_FOUND', 'Transaksi tidak ditemukan.');
        }
        if (existing.user_id !== userId) {
          throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki akses ke transaksi ini.');
        }

        if (existing.type === 'DEPOSIT' && existing.target_id) {
          await lockTargetsDeterministic(client, [existing.target_id]);
        }

        await client.query(
          'DELETE FROM transactions WHERE id = $1 AND user_id = $2',
          [transactionId, userId],
        );

        if (existing.type === 'DEPOSIT' && existing.target_id) {
          await client.query('SELECT * FROM reconcile_saving_target_balance($1)', [existing.target_id]);
        }

        await client.query('COMMIT');
        return { id: transactionId, deleted: true };
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },
  };
}
