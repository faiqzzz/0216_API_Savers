/** Repository baca kategori bawaan dan kategori pribadi milik akun aktif. */
export function createCategoryRepository(pool) {
  return {
    async listForUser({ userId, q, type, limit, offset }) {
      const values = [userId];
      const predicates = ['(c.user_id IS NULL OR c.user_id = $1)'];
      if (q) {
        values.push(`%${q}%`);
        predicates.push(`c.name ILIKE $${values.length}`);
      }
      if (type) {
        values.push(type);
        predicates.push(`c.type = $${values.length}`);
      }
      const where = predicates.join(' AND ');
      const count = await pool.query(`SELECT COUNT(*)::int AS total_count FROM categories c WHERE ${where}`, values);
      values.push(limit, offset);
      const result = await pool.query(
        `SELECT c.id, c.user_id, c.name, c.type, c.icon, c.color_hex, c.metadata, c.created_at
         FROM categories c WHERE ${where}
         ORDER BY c.user_id NULLS FIRST, c.name ASC, c.id ASC
         LIMIT $${values.length - 1} OFFSET $${values.length}`,
        values,
      );
      return { items: result.rows, totalCount: count.rows[0].total_count };
    },
  };
}
