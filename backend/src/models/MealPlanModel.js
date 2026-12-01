const { query } = require('../config/db');
const schema = require('../config/mealPlanSchema');
const FridgeItemModel = require('./FridgeItemModel');

const { tables: t, columns: c } = schema;

// ── Meal-type translation layer ───────────────────────────────────────────────
// DB CHECK constraint requires English values: breakfast / lunch / dinner / snack
// Frontend uses Vietnamese: Sáng / Trưa / Tối / Bữa phụ
const VN_TO_EN = { 'Sáng': 'breakfast', 'Trưa': 'lunch', 'Tối': 'dinner', 'Bữa phụ': 'snack' };
const EN_TO_VN = { breakfast: 'Sáng', lunch: 'Trưa', dinner: 'Tối', snack: 'Bữa phụ' };
const DB_MEAL_TYPES = ['breakfast', 'lunch', 'dinner', 'snack'];

// Returns null for unknown values so callers can reject them instead of
// silently filing the meal under breakfast.
function toDbMealType(value) {
  if (value == null) return null;
  const text = String(value).normalize('NFC').trim();
  if (VN_TO_EN[text]) return VN_TO_EN[text];
  const lower = text.toLowerCase();
  if (DB_MEAL_TYPES.includes(lower)) return lower;
  return null;
}

function requireDbMealType(value) {
  const dbMealType = toDbMealType(value);
  if (!dbMealType) {
    const error = new Error('Bữa ăn không hợp lệ (Sáng/Trưa/Tối/Bữa phụ)');
    error.status = 400;
    throw error;
  }
  return dbMealType;
}

function mondayOf(dateText) {
  const d = new Date(`${dateText}T00:00:00`);
  const diff = d.getDay() === 0 ? -6 : 1 - d.getDay();
  d.setDate(d.getDate() + diff);
  return d;
}

function localIso(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function fromDbMealType(value) {
  if (!value) return 'Sáng';
  if (EN_TO_VN[value]) return EN_TO_VN[value];
  if (VN_TO_EN[value]) return value; // already Vietnamese
  return 'Sáng';
}

function toDate(value) {
  return String(value || '').slice(0, 10);
}

// The meal plan is shared by the whole family: every member sees and edits the
// items planned by any member. getFamilyUserIds returns just [userId] when the
// user isn't actually a member of familyGroupId.
async function scopeUserIds(userId, familyGroupId) {
  return FridgeItemModel.getFamilyUserIds(userId, familyGroupId);
}

class MealPlanModel {
  static async ensureTable() {
    // English schema is the source of truth and already exists in Supabase.
  }

  static async findOrCreatePlan({ userId, mealDate }) {
    const date = toDate(mealDate);
    const existing = await query(
      `SELECT ${c.mealPlanId} AS id
       FROM ${t.mealPlan}
       WHERE ${c.userId} = $1
         AND ${c.startDate} <= $2::date
         AND ${c.endDate} >= $2::date
       ORDER BY ${c.createdAt} DESC
       LIMIT 1`,
      [Number(userId), date]
    );
    if (existing.rows[0]) return existing.rows[0].id;

    // plan_type is 'weekly', so the new plan spans Monday..Sunday of that week
    // (instead of one plan row per day).
    const monday = mondayOf(date);
    const sunday = new Date(monday);
    sunday.setDate(sunday.getDate() + 6);
    const created = await query(
      `INSERT INTO ${t.mealPlan} (${c.userId}, ${c.planType}, ${c.startDate}, ${c.endDate}, ${c.status})
       VALUES ($1, 'weekly', $2, $3, 'active')
       RETURNING ${c.mealPlanId} AS id`,
      [Number(userId), localIso(monday), localIso(sunday)]
    );
    return created.rows[0].id;
  }

  static async listByFamily(familyGroupId, { fromDate, toDate: endDate, userId } = {}) {
    await this.ensureTable();
    const params = [await scopeUserIds(userId, familyGroupId)];
    let dateFilter = '';
    if (fromDate) {
      params.push(fromDate);
      dateFilter += ` AND mpi.${c.mealDate} >= $${params.length}`;
    }
    if (endDate) {
      params.push(endDate);
      dateFilter += ` AND mpi.${c.mealDate} <= $${params.length}`;
    }

    const result = await query(
      `SELECT
         mpi.${c.itemId}                        AS id,
         mp.${c.mealPlanId}                     AS meal_plan_id,
         mpi.${c.mealDate}::text                AS meal_date,
         mpi.${c.mealType}                      AS meal_type,
         mpi.${c.recipeId}                      AS recipe_id,
         COALESCE(r.${c.recipeTitle}, r.name_en) AS recipe_name,
         COALESCE(mpi.is_cooked, false)          AS is_cooked
       FROM ${t.mealPlanItem} mpi
       JOIN ${t.mealPlan} mp ON mp.${c.mealPlanId} = mpi.${c.itemMealPlanId}
       JOIN ${t.recipe} r    ON r.id = mpi.${c.recipeId}
       WHERE mp.${c.userId} = ANY($1::int[]) ${dateFilter}
       ORDER BY mpi.${c.mealDate}, mpi.${c.mealType}`,
      params
    );

    // Translate meal_type back to Vietnamese so frontend can match "Sáng/Trưa/Tối"
    return result.rows.map((row) => ({
      ...row,
      meal_type: fromDbMealType(row.meal_type),
    }));
  }

  static async addEntry({ userId, familyGroupId = null, mealDate, mealType, recipeId }) {
    await this.ensureTable();
    const dbMealType = requireDbMealType(mealType);
    if (!/^\d+$/.test(String(recipeId))) {
      const error = new Error('Công thức không hợp lệ');
      error.status = 400;
      throw error;
    }
    const recipeExists = await query(`SELECT 1 FROM ${t.recipe} WHERE id = $1`, [Number(recipeId)]);
    if (!recipeExists.rows[0]) {
      const error = new Error('Không tìm thấy công thức');
      error.status = 404;
      throw error;
    }

    // Prevent duplicate — same user/date/slot/recipe
    const dup = await query(
      `SELECT mpi.${c.itemId} AS id
       FROM ${t.mealPlanItem} mpi
       JOIN ${t.mealPlan} mp ON mp.${c.mealPlanId} = mpi.${c.itemMealPlanId}
       WHERE mp.${c.userId} = ANY($1::int[])
         AND mpi.${c.mealDate} = $2
         AND mpi.${c.mealType} = $3
         AND mpi.${c.recipeId} = $4
       LIMIT 1`,
      [await scopeUserIds(userId, familyGroupId), toDate(mealDate), dbMealType, Number(recipeId)]
    );
    if (dup.rows[0]) return dup.rows[0].id;

    const mealPlanId = await this.findOrCreatePlan({ userId, mealDate });
    const result = await query(
      `INSERT INTO ${t.mealPlanItem} (${c.itemMealPlanId}, ${c.recipeId}, ${c.mealDate}, ${c.mealType})
       VALUES ($1, $2, $3, $4)
       RETURNING ${c.itemId} AS id`,
      [mealPlanId, Number(recipeId), toDate(mealDate), dbMealType]
    );
    return result.rows[0]?.id ?? null;
  }

  static async removeEntry({ userId, familyGroupId = null, mealDate, mealType, recipeId }) {
    await this.ensureTable();
    const dbMealType = requireDbMealType(mealType);
    const result = await query(
      `DELETE FROM ${t.mealPlanItem} mpi
       USING ${t.mealPlan} mp
       WHERE mp.${c.mealPlanId} = mpi.${c.itemMealPlanId}
         AND mp.${c.userId} = ANY($1::int[])
         AND mpi.${c.mealDate} = $2
         AND mpi.${c.mealType} = $3
         AND mpi.${c.recipeId} = $4`,
      [await scopeUserIds(userId, familyGroupId), toDate(mealDate), dbMealType, Number(recipeId)]
    );
    return result.rowCount || 0;
  }

  static async replaceEntry({ userId, familyGroupId = null, mealDate, mealType, oldRecipeId, newRecipeId }) {
    // Add first so an invalid new recipe doesn't leave the slot emptied.
    const id = await this.addEntry({ userId, familyGroupId, mealDate, mealType, recipeId: newRecipeId });
    if (String(oldRecipeId) !== String(newRecipeId)) {
      await this.removeEntry({ userId, familyGroupId, mealDate, mealType, recipeId: oldRecipeId });
    }
    return id;
  }

  static async autoGenerate({ userId, familyGroupId = null, dates, overwrite = false }) {
    const scopeIds = await scopeUserIds(userId, familyGroupId);
    const mealTypes = ['breakfast', 'lunch', 'dinner'];

    const { rows: recipes } = await query(
      `SELECT id FROM recipes WHERE is_public = true ORDER BY RANDOM() LIMIT 100`
    );
    if (!recipes.length) throw new Error('Chưa có công thức nào trong hệ thống để tạo kế hoạch.');

    let recipeIdx = 0;
    const added = [];

    for (const date of dates) {
      for (const dbMealType of mealTypes) {
        const existing = await query(
          `SELECT mpi.${c.itemId} AS id
           FROM ${t.mealPlanItem} mpi
           JOIN ${t.mealPlan} mp ON mp.${c.mealPlanId} = mpi.${c.itemMealPlanId}
           WHERE mp.${c.userId} = ANY($1::int[]) AND mpi.${c.mealDate} = $2 AND mpi.${c.mealType} = $3
           LIMIT 1`,
          [scopeIds, toDate(date), dbMealType]
        );

        if (existing.rows.length > 0 && !overwrite) continue;

        if (overwrite && existing.rows.length > 0) {
          await query(
            `DELETE FROM ${t.mealPlanItem} mpi
             USING ${t.mealPlan} mp
             WHERE mp.${c.mealPlanId} = mpi.${c.itemMealPlanId}
               AND mp.${c.userId} = ANY($1::int[])
               AND mpi.${c.mealDate} = $2
               AND mpi.${c.mealType} = $3`,
            [scopeIds, toDate(date), dbMealType]
          );
        }

        const recipe = recipes[recipeIdx % recipes.length];
        recipeIdx++;

        const mealPlanId = await this.findOrCreatePlan({ userId, mealDate: date });
        await query(
          `INSERT INTO ${t.mealPlanItem} (${c.itemMealPlanId}, ${c.recipeId}, ${c.mealDate}, ${c.mealType})
           VALUES ($1, $2, $3, $4)`,
          [mealPlanId, Number(recipe.id), toDate(date), dbMealType]
        );
        added.push({ date, meal_type: fromDbMealType(dbMealType), recipe_id: recipe.id });
      }
    }

    return added;
  }

  // Returns true/false, or null when that recipe isn't planned in that slot.
  static async getItemCookedState({ userId, familyGroupId = null, mealDate, mealType, recipeId }) {
    const dbMealType = requireDbMealType(mealType);
    const result = await query(
      `SELECT COALESCE(mpi.is_cooked, false) AS is_cooked
       FROM ${t.mealPlanItem} mpi
       JOIN ${t.mealPlan} mp ON mp.${c.mealPlanId} = mpi.${c.itemMealPlanId}
       WHERE mp.${c.userId} = ANY($1::int[])
         AND mpi.${c.mealDate} = $2
         AND mpi.${c.mealType} = $3
         AND mpi.${c.recipeId} = $4
       LIMIT 1`,
      [await scopeUserIds(userId, familyGroupId), toDate(mealDate), dbMealType, Number(recipeId)]
    );
    if (!result.rows[0]) return null;
    return Boolean(result.rows[0].is_cooked);
  }

  static async markCooked({ userId, familyGroupId = null, mealDate, mealType, recipeId, isCooked = true }) {
    const dbMealType = requireDbMealType(mealType);
    await query(
      `UPDATE ${t.mealPlanItem} mpi
       SET is_cooked = $5
       FROM ${t.mealPlan} mp
       WHERE mp.${c.mealPlanId} = mpi.${c.itemMealPlanId}
         AND mp.${c.userId} = ANY($1::int[])
         AND mpi.${c.mealDate} = $2
         AND mpi.${c.mealType} = $3
         AND mpi.${c.recipeId} = $4`,
      [await scopeUserIds(userId, familyGroupId), toDate(mealDate), dbMealType, Number(recipeId), Boolean(isCooked)]
    );
  }
}

module.exports = MealPlanModel;
