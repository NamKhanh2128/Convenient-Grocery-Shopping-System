const { query, pool } = require('../config/db');
const schema = require('../config/fridgeSchema');
const { normalizeUnitName } = require('../config/unitsConfig');

const { tables: t, columns: c } = schema;

const STORAGE_LOCATIONS = ['Ngăn mát', 'Ngăn đá', 'Cửa tủ', 'Ngoài tủ', 'Ngăn đông', 'Kệ thường', 'Cánh tủ'];
const DEFAULT_LOCATION = 'Ngăn mát';

// The DB enforces a CHECK constraint allowing only English storage codes
// ('freezer' | 'fridge' | 'door'), while the UI/validation use Vietnamese
// labels. Translate at the model boundary so neither side has to change.
const STORAGE_VN_TO_DB = {
  'Ngăn mát': 'fridge',
  'Ngăn đông': 'freezer',
  'Ngăn đá': 'freezer',
  'Kệ thường': 'door',
  'Cửa tủ': 'door',
  'Cánh tủ': 'door',
  'Ngoài tủ': 'door',
};
const STORAGE_DB_TO_VN = {
  fridge: 'Ngăn mát',
  freezer: 'Ngăn đông',
  door: 'Kệ thường',
};

function toDbStorage(value) {
  if (!value) return STORAGE_VN_TO_DB[DEFAULT_LOCATION];
  if (STORAGE_VN_TO_DB[value]) return STORAGE_VN_TO_DB[value];
  if (STORAGE_DB_TO_VN[value]) return value; // already a DB code
  return STORAGE_VN_TO_DB[DEFAULT_LOCATION];
}

function toVnStorage(value) {
  if (!value) return DEFAULT_LOCATION;
  if (STORAGE_DB_TO_VN[value]) return STORAGE_DB_TO_VN[value];
  if (STORAGE_VN_TO_DB[value]) return value; // already a VN label
  return DEFAULT_LOCATION;
}

const SORT_COLUMNS = {
  name: `fi.${c.itemName}`,
  expiryDate: `fi.${c.expiry}`,
  quantity: `fi.${c.quantity}`,
  createdAt: `fi.${c.createdAt}`,
};

function formatDate(value) {
  if (!value) return null;
  if (value instanceof Date) {
    // The pg driver parses DATE columns as a JS Date at local midnight.
    // Use local Y/M/D parts (not toISOString, which shifts to UTC and can
    // roll the date back a day in timezones ahead of UTC, e.g. UTC+7).
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(value).slice(0, 10);
}

function isNumericId(value) {
  return /^\d+$/.test(String(value ?? ''));
}

// Keep Vietnamese diacritics when matching: stripping them made "cà" (tomato)
// collide with "cá" (fish), so "Cà chua" was suggested for the freezer.
function toWords(value) {
  return ` ${String(value || '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
}

const STORAGE_RULES = [
  { location: 'Ngăn mát', reason: 'Sữa, trứng và đậu phụ nên bảo quản ngăn mát.', keywords: ['sữa', 'trứng', 'đậu phụ', 'đậu hũ', 'phô mai', 'bơ'] },
  { location: 'Kệ thường', reason: 'Nhóm thực phẩm khô/gia vị nên để nơi khô ráo, thoáng mát.', keywords: ['gạo', 'mì', 'bánh phở', 'bún khô', 'muối', 'đường', 'nước mắm', 'tỏi', 'gừng', 'khoai tây', 'hành tây', 'gia vị', 'đồ khô'] },
  { location: 'Ngăn đông', reason: 'Nhóm thịt/cá/hải sản nên để ngăn đông.', keywords: ['thịt', 'cá', 'hải sản', 'tôm', 'mực', 'cua', 'bò viên', 'xúc xích', 'giò'] },
  { location: 'Ngăn mát', reason: 'Nhóm rau củ, trái cây dùng sớm phù hợp ngăn mát.', keywords: ['rau', 'cải', 'cà chua', 'cà rốt', 'hành lá', 'củ', 'quả', 'trái cây', 'táo', 'chuối', 'nho', 'cam'] },
];

function matchRule(text) {
  const words = toWords(text);
  if (!words.trim()) return null;
  return STORAGE_RULES.find((rule) => rule.keywords.some((kw) => words.includes(` ${kw} `))) || null;
}

function suggestStorageLocation(name, categoryName) {
  // Food name is more specific than its category ("Khoai tây" is in "Rau củ"
  // but keeps best on a dry shelf), so try it first, then fall back to category.
  const byName = matchRule(name);
  if (byName) return { location: byName.location, reason: byName.reason, confidence: 'high' };
  const byCategory = matchRule(categoryName);
  if (byCategory) return { location: byCategory.location, reason: byCategory.reason, confidence: 'medium' };
  return { location: DEFAULT_LOCATION, reason: 'Chưa có rule đặc thù, ưu tiên ngăn mát.', confidence: 'low' };
}

function mapRow(row, familyKey = null) {
  const daysUntilExpiry =
    row.days_until_expiry !== null && row.days_until_expiry !== undefined ? Number(row.days_until_expiry) : null;
  const foodName = row.food_name || row.name;

  return {
    id: String(row.id),
    name: foodName,
    quantity: Number(row.quantity),
    // Name-first ("lít" not its DB symbol "l") — matches the canonical unit
    // names used by every dropdown/type across the system.
    unit: row.unit_name || row.unit_symbol || '',
    unitId: row.unit_id != null ? Number(row.unit_id) : null,
    expiryDate: formatDate(row.expiry_date),
    category: row.category_id ? { id: String(row.category_id), name: row.category_name || null } : null,
    storageLocation: toVnStorage(row.storage_location),
    suggestedStorage: suggestStorageLocation(foodName, row.category_name || null),
    notes: null,
    familyGroupId: familyKey,
    foodId: row.food_id != null ? String(row.food_id) : null,
    isExpiringSoon: daysUntilExpiry !== null && daysUntilExpiry <= 3 && daysUntilExpiry >= 0,
    daysUntilExpiry,
    addedBy: {
      id: row.user_id != null ? String(row.user_id) : null,
      name: row.user_name || null,
    },
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const BASE_SELECT = `
  fi.${c.itemId} AS id,
  fi.${c.userId} AS user_id,
  (SELECT f.id FROM ${t.food} f WHERE lower(f.food_name) = lower(fi.${c.itemName}) ORDER BY f.id LIMIT 1) AS food_id,
  fi.${c.itemName} AS food_name,
  fi.${c.quantity} AS quantity,
  fi.${c.unitId} AS unit_id,
  u.${c.unitName} AS unit_name,
  u.${c.unitSymbol} AS unit_symbol,
  fi.${c.expiry} AS expiry_date,
  fi.${c.categoryId} AS category_id,
  fc.${c.categoryName} AS category_name,
  fi.${c.storageLocation} AS storage_location,
  fi.${c.createdAt} AS created_at,
  fi.${c.updatedAt} AS updated_at,
  usr.${c.userName} AS user_name,
  (fi.${c.expiry} - CURRENT_DATE) AS days_until_expiry
`;

const BASE_FROM = `
  FROM ${t.item} fi
  LEFT JOIN ${t.category} fc ON fc.id = fi.${c.categoryId}
  LEFT JOIN ${t.unit} u ON u.id = fi.${c.unitId}
  LEFT JOIN ${t.user} usr ON usr.id = fi.${c.userId}
`;

class FridgeItemModel {
  static getStorageLocations() {
    return STORAGE_LOCATIONS;
  }

  static suggestStorageLocation(name, categoryName = null) {
    return suggestStorageLocation(name, categoryName);
  }

  static async resolveGiaDinhId(familyGroupId) {
    if (isNumericId(familyGroupId)) return Number(familyGroupId);
    const { rows } = await query(`SELECT id FROM ${t.family} ORDER BY id LIMIT 1`);
    return rows[0]?.id || null;
  }

  static async getFamilyUserIds(userId, familyGroupId) {
    if (!familyGroupId || !isNumericId(familyGroupId)) return [Number(userId)].filter(Boolean);
    const { rows } = await query(
      `SELECT ${c.memberUserId} AS user_id FROM ${t.member} WHERE ${c.memberFamilyId} = $1`,
      [Number(familyGroupId)]
    );
    const ids = rows.map((row) => Number(row.user_id)).filter(Boolean);
    // Only widen to the whole family when the caller actually belongs to it —
    // otherwise (e.g. a user with no family that auth defaulted to group 1)
    // they must only see their own items.
    if (!ids.includes(Number(userId))) return [Number(userId)].filter(Boolean);
    return ids;
  }

  // Checks for an exact existing match first since units are admin-extensible
  // (custom units shouldn't fall back to "miếng" via normalizeUnitName()).
  static async findUnitId(unit) {
    const raw = String(unit || '').trim();
    if (raw) {
      const exact = await query(`SELECT id FROM ${t.unit} WHERE lower(name) = lower($1) LIMIT 1`, [raw]);
      if (exact.rows[0]) return exact.rows[0].id;
    }
    const canonicalName = normalizeUnitName(unit);
    const found = await query(
      `SELECT id FROM ${t.unit} WHERE lower(name) = lower($1) LIMIT 1`,
      [canonicalName]
    );
    if (found.rows[0]) return found.rows[0].id;
    const created = await query(
      `INSERT INTO ${t.unit} (name, symbol) VALUES ($1, $1) RETURNING id`,
      [canonicalName]
    );
    return created.rows[0].id;
  }

  static async findCategoryId(categoryId) {
    if (categoryId && isNumericId(categoryId)) return Number(categoryId);
    // Unknown category -> the "Khác" (Other) bucket, not whichever row has the lowest id ("Rau củ").
    const any = await query(`SELECT id FROM ${t.category} ORDER BY (lower(name_vi) = lower('Khác')) DESC, id LIMIT 1`);
    if (any.rows[0]) return any.rows[0].id;
    const created = await query(
      `INSERT INTO ${t.category} (name_vi, name_en, description) VALUES ('Khác', 'Other', 'Default category') RETURNING id`
    );
    return created.rows[0].id;
  }

  static async findOrCreateFood({ name, unit, categoryId }) {
    const safeName = String(name || '').trim();
    if (!safeName) throw new Error('Thiếu tên thực phẩm.');

    const found = await query(`SELECT id FROM ${t.food} WHERE lower(food_name) = lower($1) LIMIT 1`, [safeName]);
    if (found.rows[0]) return found.rows[0].id;

    const unitId = await this.findUnitId(unit);
    const safeCategoryId = await this.findCategoryId(categoryId);
    const inserted = await query(
      `INSERT INTO ${t.food} (food_name, unit_id, category_id) VALUES ($1, $2, $3) RETURNING id`,
      [safeName, unitId, safeCategoryId]
    );
    return inserted.rows[0].id;
  }

  static async withTransaction(fn) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  // Best-effort lookup: fridge_items doesn't store a food_id FK, so usage
  // events resolve it by name. Returns null if no matching catalog food exists.
  static async resolveFoodIdByName(name, client = { query }) {
    const { rows } = await client.query(
      `SELECT id FROM ${t.food} WHERE lower(food_name) = lower($1) LIMIT 1`,
      [String(name || '').trim()]
    );
    return rows[0]?.id || null;
  }

  static async recordUsageEvent({ userId, foodId = null, fridgeItemId = null, eventType, quantity, unitId = null, recipeId = null }, client = { query }) {
    await client.query(
      `INSERT INTO food_usage_events (user_id, food_id, fridge_item_id, event_type, quantity, unit_id, recipe_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [Number(userId), foodId, fridgeItemId, eventType, Number(quantity) || 0, unitId, recipeId]
    );
  }

  // Deducts across any family member's rows (earliest expiry first), deleting
  // each row once fully consumed instead of leaving 0-quantity rows behind.
  static async deductByName({ actingUserId, familyUserIds, name, quantity, recipeId = null }) {
    return this.withTransaction(async (client) => {
      let remainingNeeded = Number(quantity) || 0;
      if (remainingNeeded <= 0) return;

      const { rows } = await client.query(
        `SELECT id, quantity, unit_id FROM ${t.item}
         WHERE user_id = ANY($1::int[]) AND lower(name) = lower($2) AND quantity > 0
         ORDER BY expiration_date ASC`,
        [familyUserIds, name]
      );

      let totalDeducted = 0;
      let lastUnitId = null;
      let lastFridgeItemId = null;
      for (const row of rows) {
        if (remainingNeeded <= 0) break;
        const available = Number(row.quantity);
        const deductAmount = Math.min(remainingNeeded, available);
        if (deductAmount <= 0) continue;
        const remaining = Math.max(0, Math.round((available - deductAmount) * 1000) / 1000);

        if (remaining <= 0) {
          await client.query(`DELETE FROM ${t.item} WHERE id = $1`, [row.id]);
        } else {
          await client.query(`UPDATE ${t.item} SET quantity = $2, updated_at = NOW() WHERE id = $1`, [row.id, remaining]);
        }

        totalDeducted += deductAmount;
        remainingNeeded -= deductAmount;
        lastUnitId = row.unit_id;
        lastFridgeItemId = row.id;
      }

      if (totalDeducted <= 0) return;

      const foodId = await this.resolveFoodIdByName(name, client);
      await this.recordUsageEvent({
        userId: actingUserId,
        foodId,
        fridgeItemId: lastFridgeItemId,
        eventType: 'used',
        quantity: totalDeducted,
        unitId: lastUnitId,
        recipeId,
      }, client);
    });
  }

  static async findAll({ userId, familyGroupId, filters = {}, pagination = {} }) {
    const userIds = await this.getFamilyUserIds(userId, familyGroupId);
    const page = Math.max(1, Number(pagination.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(pagination.limit) || 20));
    const offset = (page - 1) * limit;
    const sortBy = SORT_COLUMNS[filters.sortBy] || SORT_COLUMNS.expiryDate;
    const sortOrder = filters.sortOrder === 'desc' ? 'DESC' : 'ASC';
    const params = [userIds, filters.search || null, filters.categoryId && isNumericId(filters.categoryId) ? Number(filters.categoryId) : null, Boolean(filters.expiringSoon), filters.storageLocation ? toDbStorage(filters.storageLocation) : null];

    const whereSql = `
      fi.${c.userId} = ANY($1::int[])
      AND ($2::text IS NULL OR fi.${c.itemName} ILIKE '%' || $2 || '%')
      AND ($3::int IS NULL OR fi.${c.categoryId} = $3)
      AND ($4::boolean = FALSE OR fi.${c.expiry} <= CURRENT_DATE + INTERVAL '3 days')
      AND ($5::text IS NULL OR fi.${c.storageLocation} = $5)
    `;

    const listResult = await query(
      `SELECT ${BASE_SELECT} ${BASE_FROM}
       WHERE ${whereSql}
       ORDER BY ${sortBy} ${sortOrder}
       LIMIT $6 OFFSET $7`,
      [...params, limit, offset]
    );
    const countResult = await query(`SELECT COUNT(*)::int AS total ${BASE_FROM} WHERE ${whereSql}`, params);
    const summaryResult = await query(
      `SELECT COUNT(*)::int AS total_items,
              COUNT(*) FILTER (WHERE ${c.expiry} <= CURRENT_DATE + INTERVAL '3 days')::int AS expiring_soon_count
       FROM ${t.item}
       WHERE ${c.userId} = ANY($1::int[])`,
      [userIds]
    );

    const total = countResult.rows[0]?.total || 0;
    const summary = summaryResult.rows[0] || {};
    return {
      items: listResult.rows.map((row) => mapRow(row, familyGroupId ? String(familyGroupId) : null)),
      pagination: { total, page, limit, totalPages: Math.ceil(total / limit) || 1 },
      summary: {
        totalItems: summary.total_items || 0,
        expiringSoonCount: summary.expiring_soon_count || 0,
      },
    };
  }

  static async findById(id, userId, familyGroupId = null) {
    // Non-numeric / out-of-int4-range ids can't exist — treat as not found
    // instead of letting Postgres throw (which surfaced as a 500).
    if (!isNumericId(id) || Number(id) > 2147483647) return null;
    const userIds = await this.getFamilyUserIds(userId, familyGroupId);
    const result = await query(
      `SELECT ${BASE_SELECT} ${BASE_FROM}
       WHERE fi.${c.itemId} = $1 AND fi.${c.userId} = ANY($2::int[])`,
      [Number(id), userIds]
    );
    return result.rows[0] ? mapRow(result.rows[0], familyGroupId ? String(familyGroupId) : null) : null;
  }

  static async create(data, userId) {
    const foodId = data.foodId && isNumericId(data.foodId)
      ? Number(data.foodId)
      : await this.findOrCreateFood({ name: data.name, unit: data.unit, categoryId: data.categoryId });
    const food = await query(`SELECT food_name, unit_id, category_id FROM ${t.food} WHERE id = $1`, [foodId]);
    const row = food.rows[0];
    // An explicit unit always wins over the catalog food's default, which can be unrelated (e.g. "kg").
    const unitId = data.unit ? await this.findUnitId(data.unit) : row?.unit_id || (await this.findUnitId(data.unit));
    const categoryId = data.categoryId && isNumericId(data.categoryId) ? Number(data.categoryId) : row?.category_id || (await this.findCategoryId());

    const result = await query(
      `INSERT INTO ${t.item} (user_id, name, quantity, unit_id, category_id, expiration_date, storage_location)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id`,
      [Number(userId), row?.food_name || data.name, data.quantity, unitId, categoryId, data.expiryDate, toDbStorage(data.storageLocation)]
    );
    // Query by userId only (no family scope) so the item is always found
    // regardless of group_members consistency after insert.
    return this.findById(result.rows[0].id, userId);
  }

  static async update(id, data, userId, familyGroupId = null) {
    const existing = await this.findById(id, userId, familyGroupId);
    if (!existing) return null;

    const fields = [];
    const params = [Number(id)];
    let index = 2;
    if (data.name !== undefined) {
      fields.push(`name = $${index}`);
      params.push(String(data.name).trim());
      index += 1;
    }
    if (data.quantity !== undefined) {
      fields.push(`quantity = $${index}`);
      params.push(Number(data.quantity));
      index += 1;
    }
    if (data.expiryDate !== undefined) {
      fields.push(`expiration_date = $${index}`);
      params.push(data.expiryDate);
      index += 1;
    }
    if (data.storageLocation !== undefined) {
      fields.push(`storage_location = $${index}`);
      params.push(toDbStorage(data.storageLocation));
      index += 1;
    }
    if (data.unit !== undefined) {
      fields.push(`unit_id = $${index}`);
      params.push(await this.findUnitId(data.unit));
      index += 1;
    }
    // A null/empty categoryId means "not specified" — previously it fell
    // through to findCategoryId() and reset every edited item to the first
    // category. When the food itself changes, follow the catalog food's category.
    let nextCategoryId = null;
    if (data.categoryId !== undefined && data.categoryId !== null && isNumericId(data.categoryId)) {
      nextCategoryId = Number(data.categoryId);
    } else if (data.name !== undefined && String(data.name).trim().toLowerCase() !== String(existing.name || '').toLowerCase()) {
      const food = await query(
        `SELECT category_id FROM ${t.food} WHERE lower(food_name) = lower($1) LIMIT 1`,
        [String(data.name).trim()]
      );
      nextCategoryId = food.rows[0]?.category_id || null;
    }
    if (nextCategoryId) {
      fields.push(`category_id = $${index}`);
      params.push(nextCategoryId);
      index += 1;
    }
    if (fields.length) {
      fields.push('updated_at = NOW()');
      await query(`UPDATE ${t.item} SET ${fields.join(', ')} WHERE id = $1`, params);
    }
    return this.findById(id, userId, familyGroupId);
  }

  // Deleting from the fridge means the food was thrown away — log it as
  // 'wasted' for the statistics page before removing the row.
  static async softDelete(id, userId, familyGroupId = null) {
    const existing = await this.findById(id, userId, familyGroupId);
    if (!existing) return false;
    return this.withTransaction(async (client) => {
      const foodId = await this.resolveFoodIdByName(existing.name, client);
      await this.recordUsageEvent({
        userId: userId || existing.addedBy.id,
        foodId,
        fridgeItemId: Number(id),
        eventType: 'wasted',
        quantity: existing.quantity,
        unitId: existing.unitId,
      }, client);
      const result = await client.query(`DELETE FROM ${t.item} WHERE id = $1`, [Number(id)]);
      return result.rowCount > 0;
    });
  }

  static async bulkSoftDelete(ids, userId, familyGroupId = null) {
    const userIds = await this.getFamilyUserIds(userId, familyGroupId);
    const numericIds = ids.filter(isNumericId).map(Number);
    if (!numericIds.length) return 0;

    return this.withTransaction(async (client) => {
      const { rows } = await client.query(
        `SELECT id, name, quantity, unit_id, user_id FROM ${t.item} WHERE id = ANY($1::int[]) AND user_id = ANY($2::int[])`,
        [numericIds, userIds]
      );
      for (const row of rows) {
        const foodId = await this.resolveFoodIdByName(row.name, client);
        await this.recordUsageEvent({
          userId: userId || row.user_id,
          foodId,
          fridgeItemId: row.id,
          eventType: 'wasted',
          quantity: row.quantity,
          unitId: row.unit_id,
        }, client);
      }

      const result = await client.query(
        `DELETE FROM ${t.item} WHERE id = ANY($1::int[]) AND user_id = ANY($2::int[])`,
        [numericIds, userIds]
      );
      return result.rowCount || 0;
    });
  }

  // action='use' deletes the row instead of leaving 0-quantity and logs a 'used'
  // event; action='restock' just adds back quantity with no event logged.
  static async updateQuantity(id, quantityUsed, action, userId, familyGroupId = null) {
    const existing = await this.findById(id, userId, familyGroupId);
    if (!existing) return null;

    if (action === 'restock') {
      await query(
        `UPDATE ${t.item} SET quantity = quantity + $2, updated_at = NOW() WHERE id = $1`,
        [Number(id), Number(quantityUsed)]
      );
      return { deleted: false, item: await this.findById(id, userId, familyGroupId) };
    }

    const usedAmount = Math.min(Number(quantityUsed) || 0, existing.quantity);
    const remaining = Math.max(0, Math.round((existing.quantity - usedAmount) * 1000) / 1000);

    await this.withTransaction(async (client) => {
      if (remaining <= 0) {
        await client.query(`DELETE FROM ${t.item} WHERE id = $1`, [Number(id)]);
      } else {
        await client.query(`UPDATE ${t.item} SET quantity = $2, updated_at = NOW() WHERE id = $1`, [Number(id), remaining]);
      }

      const foodId = await this.resolveFoodIdByName(existing.name, client);
      await this.recordUsageEvent({
        userId: userId || existing.addedBy.id,
        foodId,
        fridgeItemId: Number(id),
        eventType: 'used',
        quantity: usedAmount,
        unitId: existing.unitId,
      }, client);
    });

    return {
      deleted: remaining <= 0,
      item: remaining <= 0 ? null : await this.findById(id, userId, familyGroupId),
    };
  }

  static async findExpiring(userId, daysAhead = 3, familyGroupId = null) {
    const userIds = await this.getFamilyUserIds(userId, familyGroupId);
    const result = await query(
      `SELECT id, name, expiration_date AS expiry_date,
              (expiration_date - CURRENT_DATE) AS days_until_expiry
       FROM ${t.item}
       WHERE user_id = ANY($1::int[]) AND expiration_date <= CURRENT_DATE + $2::int
       ORDER BY expiration_date ASC
       LIMIT 50`,
      [userIds, Number(daysAhead)]
    );
    return result.rows.map((row) => ({
      id: String(row.id),
      name: row.name,
      expiryDate: formatDate(row.expiry_date),
      daysUntilExpiry: Number(row.days_until_expiry),
    }));
  }

  static async findForExport(userId, familyGroupId = null) {
    const userIds = await this.getFamilyUserIds(userId, familyGroupId);
    const result = await query(
      `SELECT fi.name, fi.quantity, COALESCE(u.name, u.symbol, '') AS unit,
              fi.expiration_date AS expiry_date, fc.name_vi AS category_name,
              fi.storage_location, fi.added_at AS created_at
       FROM ${t.item} fi
       LEFT JOIN ${t.unit} u ON u.id = fi.unit_id
       LEFT JOIN ${t.category} fc ON fc.id = fi.category_id
       WHERE fi.user_id = ANY($1::int[])
       ORDER BY fi.expiration_date ASC, fi.name ASC`,
      [userIds]
    );
    return result.rows.map((row) => ({ ...row, storage_location: toVnStorage(row.storage_location) }));
  }

  static async findAvailableIngredients(userId, familyGroupId = null) {
    const userIds = await this.getFamilyUserIds(userId, familyGroupId);
    const result = await query(
      `SELECT fi.name, fi.quantity, COALESCE(u.symbol, u.name, '') AS unit, fc.name_vi AS category_name
       FROM ${t.item} fi
       LEFT JOIN ${t.unit} u ON u.id = fi.unit_id
       LEFT JOIN ${t.category} fc ON fc.id = fi.category_id
       WHERE fi.user_id = ANY($1::int[]) AND fi.quantity > 0
       ORDER BY fi.name ASC`,
      [userIds]
    );
    return result.rows.map((row) => ({
      name: row.name,
      quantity: Number(row.quantity),
      unit: row.unit,
      category: row.category_name || null,
    }));
  }
}

module.exports = FridgeItemModel;
