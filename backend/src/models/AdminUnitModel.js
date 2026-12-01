const { query } = require('../config/db');

class AdminUnitModel {
  static async list({ search = null } = {}) {
    const params = [];
    const conditions = [];

    if (search) {
      params.push(`%${search}%`);
      conditions.push(`(u.name ILIKE $${params.length} OR u.symbol ILIKE $${params.length})`);
    }

    const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

    const { rows } = await query(
      `SELECT u.id, u.name, u.symbol,
              COUNT(f.id)::int AS food_count
       FROM units u
       LEFT JOIN foods f ON f.unit_id = u.id
       ${whereClause}
       GROUP BY u.id, u.name, u.symbol
       ORDER BY u.name ASC`,
      params
    );

    return rows.map(AdminUnitModel._map);
  }

  static async getById(id) {
    const { rows } = await query(
      `SELECT u.id, u.name, u.symbol,
              COUNT(f.id)::int AS food_count
       FROM units u
       LEFT JOIN foods f ON f.unit_id = u.id
       WHERE u.id = $1
       GROUP BY u.id, u.name, u.symbol`,
      [id]
    );
    return rows[0] ? AdminUnitModel._map(rows[0]) : null;
  }

  static async create({ name, symbol }) {
    const existing = await query(
      `SELECT id FROM units WHERE LOWER(name) = LOWER($1) OR LOWER(symbol) = LOWER($2)`,
      [name.trim(), symbol.trim()]
    );
    if (existing.rows.length > 0) throw new Error('Đơn vị tính này đã tồn tại.');

    const { rows } = await query(
      `INSERT INTO units (name, symbol) VALUES ($1, $2) RETURNING id`,
      [name.trim(), symbol.trim()]
    );
    return AdminUnitModel.getById(rows[0].id);
  }

  static async update(id, { name, symbol }) {
    if (name || symbol) {
      // Exact (case-insensitive) match only on the fields actually being
      // changed. (The old ILIKE '___' placeholder was a LIKE wildcard that
      // matched every 3-character unit name, e.g. "gói", "hộp".)
      const existing = await query(
        `SELECT id FROM units
         WHERE id != $3
           AND (($1::text IS NOT NULL AND LOWER(name) = LOWER($1::text))
             OR ($2::text IS NOT NULL AND LOWER(symbol) = LOWER($2::text)))`,
        [name ? name.trim() : null, symbol ? symbol.trim() : null, id]
      );
      if (existing.rows.length > 0) throw new Error('Đơn vị tính này đã tồn tại.');
    }

    const { rowCount } = await query(
      `UPDATE units SET
         name = COALESCE($1, name),
         symbol = COALESCE($2, symbol)
       WHERE id = $3`,
      [name ? name.trim() : null, symbol ? symbol.trim() : null, id]
    );
    if (rowCount === 0) throw new Error('Không tìm thấy đơn vị tính.');
    return AdminUnitModel.getById(id);
  }

  static async delete(id) {
    const refs = await query(`SELECT COUNT(*)::int AS count FROM foods WHERE unit_id = $1`, [id]);
    if (refs.rows[0]?.count > 0) {
      throw new Error('Không thể xóa đơn vị đang được sử dụng bởi thực phẩm.');
    }
    // units.id is also a NOT NULL FK of recipe ingredients, fridge items and
    // shopping items — report that instead of surfacing a raw FK violation.
    const other = await query(
      `SELECT
         (SELECT COUNT(*) FROM recipe_ingredients  WHERE unit_id = $1) +
         (SELECT COUNT(*) FROM fridge_items        WHERE unit_id = $1) +
         (SELECT COUNT(*) FROM shopping_list_items WHERE unit_id = $1) AS count`,
      [id]
    );
    if (Number(other.rows[0]?.count) > 0) {
      throw new Error('Không thể xóa đơn vị đang được sử dụng trong công thức, tủ lạnh hoặc danh sách mua sắm.');
    }
    const { rowCount } = await query('DELETE FROM units WHERE id = $1', [id]);
    if (rowCount === 0) throw new Error('Không tìm thấy đơn vị tính.');
  }

  static async bulkDelete(ids) {
    for (const id of ids) {
      await AdminUnitModel.delete(id);
    }
  }

  static _map(row) {
    return {
      id: Number(row.id),
      name: row.name,
      symbol: row.symbol,
      food_count: Number(row.food_count || 0),
    };
  }
}

module.exports = AdminUnitModel;
