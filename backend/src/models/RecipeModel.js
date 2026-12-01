const { query } = require('../config/db');
const ShoppingService = require('../services/ShoppingService');
const FridgeItemModel = require('./FridgeItemModel');
const { normalizeUnitName } = require('../config/unitsConfig');

function isNumericId(value) {
  return /^\d+$/.test(String(value ?? ''));
}

function normalizeText(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/đ/g, 'd') // NFD doesn't decompose đ/Đ
    .trim()
    .replace(/\s+/g, ' ');
}

// Accent-insensitive search: SQL translate() map for Vietnamese diacritics
// (the unaccent extension isn't installed). FROM/TO must stay equal length.
const VI_ACCENT_GROUPS = {
  a: 'àáạảãâầấậẩẫăằắặẳẵ',
  e: 'èéẹẻẽêềếệểễ',
  i: 'ìíịỉĩ',
  o: 'òóọỏõôồốộổỗơờớợởỡ',
  u: 'ùúụủũưừứựửữ',
  y: 'ỳýỵỷỹ',
  d: 'đ',
};
// Upper-case variants are mapped too: with a C/POSIX ctype, lower() only
// folds ASCII, so "Đ"/"Ậ" would otherwise survive and never match.
const VI_FROM = Object.values(VI_ACCENT_GROUPS)
  .map((chars) => chars + chars.toUpperCase())
  .join('');
const VI_TO = Object.entries(VI_ACCENT_GROUPS)
  .map(([base, chars]) => base.repeat([...chars].length) + base.toUpperCase().repeat([...chars].length))
  .join('');

function sqlUnaccent(expr) {
  return `lower(translate(${expr}, '${VI_FROM}', '${VI_TO}'))`;
}

function normalizeSearch(value) {
  const text = normalizeText(value).replace(/đ/g, 'd');
  return text || null;
}

// Seed data stores steps as "1. ..." but the UI numbers the steps itself.
function stripStepPrefix(step) {
  return String(step).replace(/^\s*(?:bước\s*)?\d+\s*[).:-]\s*/i, '').trim();
}

const CATEGORY_JOIN = 'LEFT JOIN danh_muc_cong_thuc dm ON dm.danh_muc_cong_thuc_id = r.danh_muc_id';
const CATEGORY_SELECT = 'dm.ten_danh_muc AS danh_muc_ten';

function toCategoryId(value) {
  return isNumericId(value) ? Number(value) : null;
}

// Converts to a common base unit (g/ml) so "200 g" and "0.5 kg" compare
// correctly. Count-based units (qu\u1ea3, c\u1ee7...) aren't convertible, so they stay as-is.
const UNIT_CONVERSION = {
  kg: { base: 'g', factor: 1000 },
  g: { base: 'g', factor: 1 },
  'l\u00edt': { base: 'ml', factor: 1000 },
  ml: { base: 'ml', factor: 1 },
};

function toBaseUnit(quantity, unitName) {
  const conv = UNIT_CONVERSION[normalizeUnitName(unitName)];
  if (conv) return { base: conv.base, factor: conv.factor, quantity: quantity * conv.factor };
  return { base: unitName || '_unspecified', factor: 1, quantity };
}

// is_public + shared_with_family together encode SYSTEM/FAMILY/PRIVATE —
// always set both via this helper, not `loai_quyen !== 'PRIVATE'` (that bug made FAMILY recipes public).
function resolveVisibilityFlags(loaiQuyen) {
  if (loaiQuyen === 'SYSTEM') return { is_public: true, shared_with_family: false };
  if (loaiQuyen === 'FAMILY') return { is_public: false, shared_with_family: true };
  return { is_public: false, shared_with_family: false }; // PRIVATE (default)
}

function mapRecipe(row, ingredients = []) {
  if (!row) return null;
  return {
    id: String(row.id),
    tieu_de: row.name_vi || row.name_en || '',
    mo_ta: row.description || '',
    huong_dan: row.instructions || '',
    instructions: String(row.instructions || '').split(/\r?\n/).map(stripStepPrefix).filter(Boolean),
    thoi_gian_phut: Number(row.prep_time || 0) + Number(row.cook_time || 0) || 30,
    khau_phan: Number(row.servings || 4),
    calories: null,
    do_kho: 'Trung bình',
    hinh_anh_url: row.image_url || '',
    loai_quyen: row.is_public ? 'SYSTEM' : (row.shared_with_family ? 'FAMILY' : 'PRIVATE'),
    danh_muc: row.danh_muc_id ? { id: String(row.danh_muc_id), ten: row.danh_muc_ten || null } : null,
    nguoi_tao_id: row.created_by ? String(row.created_by) : null,
    gia_dinh_id: null,
    da_yeu_thich: Boolean(row.da_yeu_thich),
    ingredient_count: row.ingredient_count !== undefined ? Number(row.ingredient_count) : ingredients.length,
    nguyen_lieu: ingredients,
  };
}

function mapIngredient(row) {
  return {
    id: String(row.id),
    ten_nguyen_lieu: row.name,
    so_luong: row.quantity !== null && row.quantity !== undefined ? Number(row.quantity) : null,
    // Prefer the canonical unit name ("lít") over its DB symbol ("l") — the
    // frontend's FoodUnit type and every unit dropdown use the Vietnamese
    // name, and symbol only differs from name for "lít" today.
    don_vi: row.unit_name || row.unit_symbol || null,
    thuc_pham_id: null,
    ten_thuc_pham: row.name,
  };
}

class RecipeModel {
  static async ensureRecipeTables() {
    // English schema is the source of truth and already exists in Supabase.
  }

  static async getCategories() {
    const { rows } = await query(
      `SELECT danh_muc_cong_thuc_id::text AS id, ten_danh_muc AS ten FROM danh_muc_cong_thuc ORDER BY ten_danh_muc ASC`
    );
    return rows;
  }

  static async getPopular({ userId, limit = 5 }) {
    // Counts cooks from both the meal plan (is_cooked) and the recipe page ("Sau khi nấu" → 'cooked' event).
    const { rows } = await query(
      `SELECT r.*, ${CATEGORY_SELECT},
              (COALESCE(mp_count.cnt, 0) + COALESCE(direct_count.cnt, 0))::int AS cook_count,
              (SELECT COUNT(*)::int FROM recipe_ingredients ri WHERE ri.recipe_id = r.id) AS ingredient_count
       FROM recipes r
       ${CATEGORY_JOIN}
       LEFT JOIN (
         SELECT mpi.recipe_id, COUNT(*) AS cnt
         FROM meal_plan_items mpi
         JOIN meal_plans mp ON mp.id = mpi.meal_plan_id
         WHERE mpi.is_cooked = true AND mp.user_id = $1
         GROUP BY mpi.recipe_id
       ) mp_count ON mp_count.recipe_id = r.id
       LEFT JOIN (
         SELECT recipe_id, COUNT(*) AS cnt
         FROM food_usage_events
         WHERE event_type = 'cooked' AND user_id = $1 AND recipe_id IS NOT NULL
         GROUP BY recipe_id
       ) direct_count ON direct_count.recipe_id = r.id
       WHERE (r.is_public = true OR r.created_by = $1)
         AND (COALESCE(mp_count.cnt, 0) + COALESCE(direct_count.cnt, 0)) > 0
       ORDER BY cook_count DESC
       LIMIT $2`,
      [Number(userId), Math.max(1, Number(limit) || 5)]
    );
    const marked = await this.markFavorites(rows, userId);
    return marked.map((row) => ({ ...mapRecipe(row, []), cook_count: row.cook_count }));
  }

  static async loadIngredients(recipeIds) {
    if (!recipeIds.length) return new Map();
    const { rows } = await query(
      `SELECT ri.id, ri.recipe_id, ri.name, ri.quantity, u.name AS unit_name, u.symbol AS unit_symbol
       FROM recipe_ingredients ri
       LEFT JOIN units u ON u.id = ri.unit_id
       WHERE ri.recipe_id = ANY($1::int[])
       ORDER BY ri.id ASC`,
      [recipeIds.map(Number)]
    );
    const map = new Map();
    for (const row of rows) {
      const key = String(row.recipe_id);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(mapIngredient(row));
    }
    return map;
  }

  static async markFavorites(rows, userId) {
    if (!userId || !rows.length) return rows;
    const ids = rows.map((row) => Number(row.id));
    const fav = await query(
      `SELECT recipe_id FROM favorite_recipes WHERE user_id = $1 AND recipe_id = ANY($2::int[])`,
      [Number(userId), ids]
    );
    const favSet = new Set(fav.rows.map((row) => String(row.recipe_id)));
    return rows.map((row) => ({ ...row, da_yeu_thich: favSet.has(String(row.id)) }));
  }

  static async listBase({ search = null, limit = 100, offset = 0, publicOnly = false, userId = null, familyGroupId = null, privacy = null, timeTag = null, categoryId = null } = {}) {
    const params = [normalizeSearch(search), Math.min(200, Math.max(1, Number(limit) || 100)), Math.max(0, Number(offset) || 0)];

    // Visible if SYSTEM, mine, or FAMILY-shared by someone in my current family (resolved live via group_members).
    let visibilityClause = '';
    if (publicOnly) {
      visibilityClause = 'AND r.is_public = true';
    } else if (userId) {
      const familyUserIds = await FridgeItemModel.getFamilyUserIds(userId, familyGroupId);
      params.push(Number(userId));
      const ownIdx = params.length;
      params.push(familyUserIds);
      const familyIdx = params.length;
      visibilityClause = `AND (r.is_public = true OR r.created_by = $${ownIdx} OR (r.shared_with_family = true AND r.created_by = ANY($${familyIdx}::int[])))`;
    }

    // Privacy sub-filter
    let privacyClause = '';
    if (privacy && privacy !== 'all') {
      if (privacy === 'SYSTEM') {
        privacyClause = 'AND r.is_public = true';
      } else if (privacy === 'PRIVATE' && userId) {
        params.push(Number(userId));
        privacyClause = `AND r.is_public = false AND r.shared_with_family = false AND r.created_by = $${params.length}`;
      } else if (privacy === 'FAMILY' && userId) {
        // Base visibilityClause above already restricts this to family-
        // shared recipes I can actually see (mine or a family member's).
        privacyClause = 'AND r.is_public = false AND r.shared_with_family = true';
      }
    }

    // Time tag filter
    let timeClause = '';
    if (timeTag && timeTag !== 'all') {
      if (timeTag === 'nhanh') timeClause = 'AND (COALESCE(r.prep_time, 0) + COALESCE(r.cook_time, 0)) < 30';
      else if (timeTag === 'vua') timeClause = 'AND (COALESCE(r.prep_time, 0) + COALESCE(r.cook_time, 0)) BETWEEN 30 AND 60';
      else if (timeTag === 'lau') timeClause = 'AND (COALESCE(r.prep_time, 0) + COALESCE(r.cook_time, 0)) > 60';
    }

    let categoryClause = '';
    const catId = toCategoryId(categoryId);
    if (catId) {
      params.push(catId);
      categoryClause = `AND r.danh_muc_id = $${params.length}`;
    }

    const { rows } = await query(
      `SELECT r.*, ${CATEGORY_SELECT},
              (SELECT COUNT(*)::int FROM recipe_ingredients ri WHERE ri.recipe_id = r.id) AS ingredient_count
       FROM recipes r
       ${CATEGORY_JOIN}
       WHERE ($1::text IS NULL
              OR ${sqlUnaccent('r.name_vi')} LIKE '%' || $1 || '%'
              OR ${sqlUnaccent('r.name_en')} LIKE '%' || $1 || '%')
         ${visibilityClause}
         ${privacyClause}
         ${timeClause}
         ${categoryClause}
       ORDER BY r.updated_at DESC, r.created_at DESC
       LIMIT $2 OFFSET $3`,
      params
    );
    return rows;
  }

  static async findPublic({ search, limit, offset, lite = true, categoryId = null }) {
    const rows = await this.listBase({ search, limit, offset, publicOnly: true, categoryId });
    if (lite) return rows.map((row) => mapRecipe(row, []));
    const ingredients = await this.loadIngredients(rows.map((row) => row.id));
    return rows.map((row) => mapRecipe(row, ingredients.get(String(row.id)) || []));
  }

  static async findAccessible({ userId, familyGroupId = null, search, limit, offset, lite = true, privacy = null, timeTag = null, categoryId = null }) {
    let rows = await this.listBase({ search, limit, offset, userId, familyGroupId, privacy, timeTag, categoryId });
    rows = await this.markFavorites(rows, userId);
    if (lite) return rows.map((row) => mapRecipe(row, []));
    const ingredients = await this.loadIngredients(rows.map((row) => row.id));
    return rows.map((row) => mapRecipe(row, ingredients.get(String(row.id)) || []));
  }

  static async findById({ id, userId, familyGroupId = null }) {
    if (!isNumericId(id)) return null;
    const familyUserIds = userId ? await FridgeItemModel.getFamilyUserIds(userId, familyGroupId) : [];
    const { rows } = await query(
      `SELECT r.*, ${CATEGORY_SELECT},
              EXISTS(SELECT 1 FROM favorite_recipes fr WHERE fr.recipe_id = r.id AND fr.user_id = $2) AS da_yeu_thich
       FROM recipes r
       ${CATEGORY_JOIN}
       WHERE r.id = $1 AND (r.is_public = true OR r.created_by = $2 OR (r.shared_with_family = true AND r.created_by = ANY($3::int[])))
       LIMIT 1`,
      [Number(id), userId ? Number(userId) : null, familyUserIds]
    );
    if (!rows[0]) return null;
    const ingredients = await this.loadIngredients([rows[0].id]);
    return mapRecipe(rows[0], ingredients.get(String(rows[0].id)) || []);
  }

  static async findPublicById(id) {
    if (!isNumericId(id)) return null;
    const { rows } = await query(
      `SELECT r.*, ${CATEGORY_SELECT} FROM recipes r ${CATEGORY_JOIN} WHERE r.id = $1 AND r.is_public = true LIMIT 1`,
      [Number(id)]
    );
    if (!rows[0]) return null;
    const ingredients = await this.loadIngredients([rows[0].id]);
    return mapRecipe(rows[0], ingredients.get(String(rows[0].id)) || []);
  }

  // Same as FridgeItemModel.findUnitId — check for an exact match first so admin-created custom units aren't lost to the fallback.
  static async findUnitId(unit) {
    const raw = String(unit || '').trim();
    if (raw) {
      const exact = await query(`SELECT id FROM units WHERE lower(name) = lower($1) LIMIT 1`, [raw]);
      if (exact.rows[0]) return exact.rows[0].id;
    }
    const canonicalName = normalizeUnitName(unit);
    const found = await query(`SELECT id FROM units WHERE lower(name) = lower($1) LIMIT 1`, [canonicalName]);
    if (found.rows[0]) return found.rows[0].id;
    const created = await query(`INSERT INTO units (name, symbol) VALUES ($1, $1) RETURNING id`, [canonicalName]);
    return created.rows[0].id;
  }

  static async findCategoryId() {
    const found = await query(`SELECT id FROM food_categories ORDER BY id LIMIT 1`);
    if (found.rows[0]) return found.rows[0].id;
    const created = await query(`INSERT INTO food_categories (name_vi, name_en) VALUES ('Khác', 'Other') RETURNING id`);
    return created.rows[0].id;
  }

  // Uses the matching food's category when the ingredient name is a known
  // food, otherwise falls back to the first category ("Khác"-like default).
  static async findIngredientCategoryId(name) {
    const match = await query(
      `SELECT category_id FROM foods WHERE lower(food_name) = lower($1) AND category_id IS NOT NULL LIMIT 1`,
      [String(name || '').trim()]
    );
    if (match.rows[0]) return match.rows[0].category_id;
    return this.findCategoryId();
  }

  static async replaceIngredients(recipeId, ingredients = []) {
    await query(`DELETE FROM recipe_ingredients WHERE recipe_id = $1`, [Number(recipeId)]);
    for (const ing of Array.isArray(ingredients) ? ingredients : []) {
      const name = String(ing.ten_nguyen_lieu || ing.ten || ing.name || ing.food_name || '').trim();
      if (!name) continue;
      const rawQty = Number(ing.so_luong ?? ing.quantity ?? 1);
      const qty = Number.isFinite(rawQty) && rawQty > 0 ? rawQty : 1;
      await query(
        `INSERT INTO recipe_ingredients (recipe_id, name, quantity, unit_id, category_id)
         VALUES ($1, $2, $3, $4, $5)`,
        [
          Number(recipeId),
          name,
          qty,
          await this.findUnitId(ing.don_vi || ing.unit || 'g'),
          await this.findIngredientCategoryId(name),
        ]
      );
    }
  }

  static async create({ userId, familyGroupId = null, isAdmin = false, data }) {
    const rawTime = Number(data.thoi_gian_phut || data.time_minutes || 30);
    const totalTime = Number.isFinite(rawTime) && rawTime > 0 ? Math.round(rawTime) : 30;
    const rawServings = Number(data.khau_phan || data.servings || 4);
    const servings = Number.isFinite(rawServings) && rawServings > 0 ? Math.round(rawServings) : 4;
    // Only admins can publish SYSTEM (public) recipes; users default to PRIVATE.
    const loaiQuyen = data.loai_quyen === 'SYSTEM' && !isAdmin ? 'PRIVATE' : data.loai_quyen;
    const { is_public, shared_with_family } = resolveVisibilityFlags(loaiQuyen);
    const { rows } = await query(
      `INSERT INTO recipes (name_vi, name_en, description, instructions, prep_time, cook_time, servings, created_by, is_public, shared_with_family, image_url, danh_muc_id)
       VALUES ($1, $2, $3, $4, $5, 0, $6, $7, $8, $9, $10, $11)
       RETURNING id`,
      [
        String(data.tieu_de || data.recipe_name).trim(),
        String(data.name_en || data.tieu_de || data.recipe_name).trim(),
        data.mo_ta || data.description || null,
        Array.isArray(data.instructions) ? data.instructions.join('\n') : String(data.huong_dan || data.instructions || ''),
        totalTime,
        servings,
        userId ? Number(userId) : null,
        is_public,
        shared_with_family,
        String(data.hinh_anh_url || data.image_url || '').trim() || null,
        toCategoryId(data.danh_muc_id),
      ]
    );
    await this.replaceIngredients(rows[0].id, data.nguyen_lieu || data.ingredients || []);
    return this.findById({ id: rows[0].id, userId, familyGroupId });
  }

  // Returns null when the recipe doesn't exist / isn't visible, and throws a
  // 403-style error when it's visible but not owned (SYSTEM or another
  // member's FAMILY recipe).
  static async assertOwner({ id, userId, familyGroupId = null, isAdmin = false }) {
    const existing = await this.findById({ id, userId, familyGroupId });
    if (!existing) return null;
    if (!isAdmin && existing.nguoi_tao_id !== String(userId)) {
      const error = new Error('Bạn chỉ có thể sửa/xóa công thức do chính mình tạo.');
      error.status = 403;
      throw error;
    }
    return existing;
  }

  static async update({ id, userId, familyGroupId = null, isAdmin = false, data }) {
    const existing = await this.assertOwner({ id, userId, familyGroupId, isAdmin });
    if (!existing) return null;
    const timeInput = data.thoi_gian_phut ?? data.time_minutes;
    const rawTime = Number(timeInput);
    const hasTime = timeInput !== undefined && timeInput !== null && timeInput !== '' && Number.isFinite(rawTime) && rawTime > 0;
    const rawServings = Number(data.khau_phan ?? data.servings);
    const servings = Number.isFinite(rawServings) && rawServings > 0 ? Math.round(rawServings) : null;
    const loaiQuyen = data.loai_quyen === 'SYSTEM' && !isAdmin ? null : data.loai_quyen;
    const visibility = loaiQuyen ? resolveVisibilityFlags(loaiQuyen) : null;
    const has = (key) => Object.prototype.hasOwnProperty.call(data, key);
    const description = has('mo_ta') ? (data.mo_ta || null) : has('description') ? (data.description || null) : undefined;
    const imageUrl = has('hinh_anh_url') ? (String(data.hinh_anh_url || '').trim() || null)
      : has('image_url') ? (String(data.image_url || '').trim() || null) : undefined;
    const categoryId = has('danh_muc_id') ? toCategoryId(data.danh_muc_id) : undefined;
    // The edit form omits optional fields it cleared (undefined -> dropped
    // from JSON), so a full form submit (has a title) clears them explicitly.
    const fullForm = Boolean(data.tieu_de);
    await query(
      `UPDATE recipes
       SET name_vi = COALESCE($2, name_vi),
           name_en = COALESCE($3, name_en),
           description = CASE WHEN $4::boolean THEN $5 ELSE description END,
           instructions = COALESCE($6, instructions),
           prep_time = CASE WHEN $7::int IS NULL THEN prep_time ELSE $7::int END,
           cook_time = CASE WHEN $7::int IS NULL THEN cook_time ELSE 0 END,
           servings = COALESCE($8, servings),
           is_public = COALESCE($9, is_public),
           shared_with_family = COALESCE($10, shared_with_family),
           image_url = CASE WHEN $11::boolean THEN $12 ELSE image_url END,
           danh_muc_id = CASE WHEN $13::boolean THEN $14::int ELSE danh_muc_id END,
           updated_at = NOW()
       WHERE id = $1`,
      [
        Number(id),
        data.tieu_de || data.recipe_name || null,
        data.name_en || data.tieu_de || data.recipe_name || null,
        description !== undefined || fullForm,
        description ?? null,
        Array.isArray(data.instructions) ? data.instructions.join('\n') : data.huong_dan || null,
        hasTime ? Math.round(rawTime) : null,
        servings,
        visibility ? visibility.is_public : null,
        visibility ? visibility.shared_with_family : null,
        imageUrl !== undefined || fullForm,
        imageUrl ?? null,
        categoryId !== undefined || fullForm,
        categoryId ?? null,
      ]
    );
    if (data.nguyen_lieu || data.ingredients) await this.replaceIngredients(id, data.nguyen_lieu || data.ingredients);
    return this.findById({ id, userId, familyGroupId });
  }

  static async remove({ id, userId, familyGroupId = null, isAdmin = false }) {
    const existing = await this.assertOwner({ id, userId, familyGroupId, isAdmin });
    if (!existing) return false;
    const result = await query(`DELETE FROM recipes WHERE id = $1`, [Number(id)]);
    return result.rowCount > 0;
  }

  static async addFavorite({ userId, familyGroupId = null, recipeId }) {
    const recipe = await this.findById({ id: recipeId, userId, familyGroupId });
    if (!recipe) return false;
    await query(
      `INSERT INTO favorite_recipes (user_id, recipe_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [Number(userId), Number(recipeId)]
    );
    return true;
  }

  static async removeFavorite({ userId, recipeId }) {
    if (!isNumericId(recipeId)) return;
    await query(`DELETE FROM favorite_recipes WHERE user_id = $1 AND recipe_id = $2`, [Number(userId), Number(recipeId)]);
  }

  // Only favorites the user can still see (e.g. a FAMILY recipe drops out
  // after leaving that family).
  static async findFavorites({ userId, familyGroupId = null }) {
    const familyUserIds = await FridgeItemModel.getFamilyUserIds(userId, familyGroupId);
    const { rows } = await query(
      `SELECT r.*, ${CATEGORY_SELECT}, true AS da_yeu_thich
       FROM favorite_recipes fr
       JOIN recipes r ON r.id = fr.recipe_id
       ${CATEGORY_JOIN}
       WHERE fr.user_id = $1
         AND (r.is_public = true OR r.created_by = $1 OR (r.shared_with_family = true AND r.created_by = ANY($2::int[])))
       ORDER BY fr.created_at DESC`,
      [Number(userId), familyUserIds]
    );
    const ingredients = await this.loadIngredients(rows.map((row) => row.id));
    return rows.map((row) => mapRecipe(row, ingredients.get(String(row.id)) || []));
  }

  // Aggregates fridge stock across the whole family (not just this user).
  // Returns Map<normalizedName, Map<baseUnit, totalQty>> — pre-converted via toBaseUnit so e.g. "0.5 kg"/"300 g" sum correctly.
  static async getStock(userId, familyGroupId) {
    const userIds = await FridgeItemModel.getFamilyUserIds(userId, familyGroupId);
    const { rows } = await query(
      `SELECT fi.name, fi.quantity, u.name AS unit_name
       FROM fridge_items fi
       LEFT JOIN units u ON u.id = fi.unit_id
       WHERE fi.user_id = ANY($1::int[]) AND fi.quantity > 0`,
      [userIds]
    );
    const stock = new Map();
    for (const row of rows) {
      const key = normalizeText(row.name);
      const { base, quantity } = toBaseUnit(Number(row.quantity || 0), row.unit_name);
      if (!stock.has(key)) stock.set(key, new Map());
      const byUnit = stock.get(key);
      byUnit.set(base, (byUnit.get(base) || 0) + quantity);
    }
    return stock;
  }

  static async getMissingForRecipe({ recipeId, userId, familyGroupId }) {
    const recipe = await this.findById({ id: recipeId, userId, familyGroupId });
    if (!recipe) return null;
    const stock = await this.getStock(userId, familyGroupId);
    return { recipe, ...this.computeMissing(recipe, stock) };
  }

  static async getMissingForPlan({ userId, familyGroupId, fromDate, toDate }) {
    // Count how many times each recipe is planned in the range — a recipe
    // cooked 3 times that week needs 3x its ingredients, not just 1x. The
    // previous DISTINCT-recipe_id version collapsed repeats and under-counted.
    const { rows: planItems } = await query(
      `SELECT mpi.recipe_id, COUNT(*)::int AS occurrences
       FROM meal_plan_items mpi
       JOIN meal_plans mp ON mp.id = mpi.meal_plan_id
       WHERE mp.user_id = ANY($1::int[])
         AND mpi.meal_date BETWEEN $2 AND $3
         AND COALESCE(mpi.is_cooked, false) = false
       GROUP BY mpi.recipe_id`,
      [await FridgeItemModel.getFamilyUserIds(userId, familyGroupId), fromDate, toDate]
    );
    if (!planItems.length) return [];

    const occurrencesByRecipe = new Map(planItems.map((r) => [Number(r.recipe_id), r.occurrences]));
    const recipeIds = [...occurrencesByRecipe.keys()];

    const { rows: ingredients } = await query(
      `SELECT ri.recipe_id, ri.name, ri.quantity,
              u.symbol AS unit_symbol, u.name AS unit_name
       FROM recipe_ingredients ri
       LEFT JOIN units u ON u.id = ri.unit_id
       WHERE ri.recipe_id = ANY($1::int[])`,
      [recipeIds]
    );
    if (!ingredients.length) return [];

    // Combine by name + base unit so e.g. "0.3 kg" and "200 g" of the same ingredient sum correctly across recipes.
    const totals = new Map();
    for (const ing of ingredients) {
      const occurrences = occurrencesByRecipe.get(Number(ing.recipe_id)) || 1;
      const rawUnit = ing.unit_name || ing.unit_symbol || 'g';
      const normalizedName = normalizeText(ing.name);
      const { base, quantity: neededBase } = toBaseUnit((Number(ing.quantity) || 0) * occurrences, rawUnit);
      const key = `${normalizedName}::${base}`;
      const existing = totals.get(key);
      if (existing) {
        existing.total += neededBase;
      } else {
        totals.set(key, { food_name: ing.name, total: neededBase, unit: base, normalizedName, base });
      }
    }

    // Get fridge stock once (already converted to base units — see getStock)
    const stock = await this.getStock(userId, familyGroupId);

    const missing = [];
    for (const [, ing] of totals) {
      const available = stock.get(ing.normalizedName)?.get(ing.base) || 0;
      const needed = ing.total || 1;
      if (available < needed) {
        missing.push({
          food_name: ing.food_name,
          quantity: Number((needed - available).toFixed(2)),
          unit: ing.unit,
        });
      }
    }
    return missing;
  }

  static computeMissing(recipe, stock) {
    const missing = [];
    const available_food_ids = [];
    const available_names = [];
    for (const ing of recipe.nguyen_lieu) {
      const byUnit = stock.get(normalizeText(ing.ten_nguyen_lieu));
      const { base, factor, quantity: needBase } = toBaseUnit(Number(ing.so_luong) || 1, ing.don_vi);
      const availableBase = byUnit?.get(base) || 0;
      if (availableBase >= needBase) {
        available_food_ids.push(ing.thuc_pham_id || `ing-${ing.id}`);
        available_names.push(ing.ten_nguyen_lieu);
      }
      else missing.push({
        food_id: ing.thuc_pham_id || `ing-${ing.id}`,
        food_name: ing.ten_nguyen_lieu,
        quantity: Number(((needBase - availableBase) / factor).toFixed(2)),
        unit: ing.don_vi || 'g',
      });
    }
    return { missing, available_food_ids, available_names };
  }

  // Ranks every visible recipe (incl. family-shared ones) by how few
  // ingredients are missing; stock is loaded once instead of per recipe.
  static async suggestFromFridge({ userId, familyGroupId, limit = 20 }) {
    const [recipes, stock] = await Promise.all([
      this.findAccessible({ userId, familyGroupId, limit: 200, lite: false }),
      this.getStock(userId, familyGroupId),
    ]);
    const suggestions = recipes
      .filter((recipe) => recipe.nguyen_lieu.length > 0)
      .map((recipe) => ({ recipe, ...this.computeMissing(recipe, stock) }));
    return suggestions
      .sort((a, b) => (a.missing.length - b.missing.length)
        || (b.available_food_ids.length - a.available_food_ids.length))
      .slice(0, Math.max(1, Number(limit) || 20));
  }

  // Deducts each ingredient from the family's fridge rows (earliest expiry
  // first) in one transaction. Rows are matched with the same accent/case-
  // insensitive name + unit-base rules as computeMissing/getStock, and each
  // row's amount is converted into that row's own unit (recipe "0.3 kg" vs
  // fridge "500 g" deducts 300). SQL lower() can't be used for matching: the
  // DB ctype is C, so "ĐẬU PHỤ" vs "Đậu phụ" never matched and nothing was
  // deducted even though the recipe was reported as cookable.
  static async deductRecipeIngredients({ recipe, recipeId, userId, familyGroupId }) {
    const familyUserIds = await FridgeItemModel.getFamilyUserIds(userId, familyGroupId);
    await FridgeItemModel.withTransaction(async (client) => {
      const { rows } = await client.query(
        `SELECT fi.id, fi.name, fi.quantity, fi.unit_id, u.name AS unit_name
         FROM fridge_items fi
         LEFT JOIN units u ON u.id = fi.unit_id
         WHERE fi.user_id = ANY($1::int[]) AND fi.quantity > 0
         ORDER BY fi.expiration_date ASC NULLS LAST, fi.id ASC
         FOR UPDATE OF fi`,
        [familyUserIds]
      );
      const items = rows.map((row) => ({
        ...row,
        key: normalizeText(row.name),
        quantity: Number(row.quantity) || 0,
        conv: toBaseUnit(1, row.unit_name),
      }));
      for (const ing of recipe.nguyen_lieu) {
        const key = normalizeText(ing.ten_nguyen_lieu);
        const need = toBaseUnit(Number(ing.so_luong) || 1, ing.don_vi);
        let remainingBase = need.quantity;
        for (const item of items) {
          if (remainingBase <= 1e-9) break;
          if (item.key !== key || item.quantity <= 0 || item.conv.base !== need.base) continue;
          const takeBase = Math.min(remainingBase, item.quantity * item.conv.factor);
          const takeQty = takeBase / item.conv.factor;
          const left = Math.max(0, Math.round((item.quantity - takeQty) * 1000) / 1000);
          if (left <= 0) {
            await client.query(`DELETE FROM fridge_items WHERE id = $1`, [item.id]);
          } else {
            await client.query(`UPDATE fridge_items SET quantity = $2, updated_at = NOW() WHERE id = $1`, [item.id, left]);
          }
          item.quantity = left;
          remainingBase -= takeBase;
          const foodId = await FridgeItemModel.resolveFoodIdByName(item.name, client);
          await FridgeItemModel.recordUsageEvent({
            userId,
            foodId,
            fridgeItemId: item.id,
            eventType: 'used',
            quantity: Math.round(takeQty * 1000) / 1000,
            unitId: item.unit_id,
            recipeId: isNumericId(recipeId) ? Number(recipeId) : null,
          }, client);
        }
      }
    });
  }

  static async deductIngredientsBestEffort({ recipeId, userId, familyGroupId }) {
    const recipe = await this.findById({ id: recipeId, userId, familyGroupId });
    if (!recipe) return;
    await this.deductRecipeIngredients({ recipe, recipeId, userId, familyGroupId });
  }

  static async markCooked({ recipeId, userId, familyGroupId }) {
    const result = await this.getMissingForRecipe({ recipeId, userId, familyGroupId });
    if (!result) {
      const error = new Error('Không tìm thấy công thức');
      error.status = 404;
      throw error;
    }
    if (result.missing.length) {
      throw new Error(`Tủ lạnh chưa đủ nguyên liệu. Thiếu: ${result.missing.map((m) => m.food_name).join(', ')}`);
    }
    await this.deductRecipeIngredients({ recipe: result.recipe, recipeId, userId, familyGroupId });
    // One summary 'cooked' event per cook action (not per ingredient) so
    // cooking directly from the recipe detail page ("Sau khi nấu") counts
    // toward "Công thức phổ biến", same as cooking via the meal plan.
    await FridgeItemModel.recordUsageEvent({
      userId,
      eventType: 'cooked',
      quantity: 1,
      recipeId,
    });
    return { updated: true };
  }

  static async createShoppingListFromRecipe({ recipeId, userId, familyGroupId, title }) {
    const result = await this.getMissingForRecipe({ recipeId, userId, familyGroupId });
    if (!result) {
      const error = new Error('Không tìm thấy công thức');
      error.status = 404;
      throw error;
    }
    if (!result.missing.length) {
      const error = new Error('Không thiếu nguyên liệu để tạo danh sách mua');
      error.status = 400;
      throw error;
    }
    const list = await ShoppingService.createList({
      userId,
      familyId: familyGroupId,
      // shopping_lists.list_type only allows 'daily'/'weekly' at the DB
      // level — 'recipe' violated that CHECK constraint and made this
      // endpoint fail every time it was used.
      listType: 'daily',
      name: title || `Mua nguyên liệu: ${result.recipe.tieu_de}`,
      items: result.missing.map((row) => ({ food_name: row.food_name, quantity: row.quantity, unit: row.unit })),
    });
    return { shoppingList: list, missing: result.missing };
  }
}

module.exports = RecipeModel;
