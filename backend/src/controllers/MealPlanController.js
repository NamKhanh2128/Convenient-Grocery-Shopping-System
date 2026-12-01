const MealPlanModel = require('../models/MealPlanModel');
const RecipeModel = require('../models/RecipeModel');
const { logActivity } = require('../utils/logActivity');
const { query: dbQuery } = require('../config/db');

const MEAL_LABELS = { breakfast: 'bữa sáng', lunch: 'bữa trưa', dinner: 'bữa tối', snack: 'bữa phụ', 'Sáng': 'bữa sáng', 'Trưa': 'bữa trưa', 'Tối': 'bữa tối', 'Bữa phụ': 'bữa phụ' };

// Fire-and-forget family timeline entry for meal-plan actions.
async function logMealActivity(userId, familyGroupId, recipeId, mealType, verb) {
  try {
    const familyId = Number(familyGroupId);
    if (!familyId) return;
    const { rows } = await dbQuery('SELECT name_vi FROM recipes WHERE id = $1', [Number(recipeId)]);
    const recipeName = rows[0]?.name_vi || 'một món';
    const label = MEAL_LABELS[mealType] || mealType;
    await logActivity({ familyId, userId, actionType: 'meal', message: `${verb} "${recipeName}" cho ${label}`, target: recipeName });
  } catch { /* non-fatal */ }
}

// The family from the auth token wins over a client-supplied familyGroupId so a
// user can't deduct/check stock in a family they don't belong to.
function getContext(req) {
  return {
    userId: req.user?.user_id || req.user?.id,
    familyGroupId: String(req.user?.family_id || '') || req.query.familyGroupId || req.body?.familyGroupId || null,
  };
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// Real calendar date check: rejects 2027-02-30 / 2027-13-45 (the regex alone
// let those through to a pg "out of range" error or an empty NaN date loop).
function isValidDate(value) {
  const text = String(value || '').slice(0, 10);
  if (!DATE_RE.test(text)) return false;
  const [y, m, d] = text.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function invalidDate(res) {
  return res.status(400).json({ success: false, message: 'Ngày không hợp lệ (YYYY-MM-DD)' });
}

function toBool(value) {
  return value === true || value === 'true' || value === 1 || value === '1';
}

// The recipe must be one this user can see (public, own, or shared in the
// family); otherwise it would be stored but never shown in the planner.
async function assertRecipeAccessible(recipeId, userId, familyGroupId) {
  const recipe = await RecipeModel.findById({ id: recipeId, userId, familyGroupId });
  if (!recipe) {
    const error = new Error('Không tìm thấy công thức');
    error.status = 404;
    throw error;
  }
}

function errorStatus(error, fallback = 400) {
  return Number.isInteger(error?.status) ? error.status : fallback;
}

class MealPlanController {
  static async list(req, res) {
    try {
      const { familyGroupId, userId } = getContext(req);
      if (!userId) {
        return res.status(400).json({ success: false, message: 'Missing userId' });
      }
      if ((req.query.from && !isValidDate(req.query.from)) || (req.query.to && !isValidDate(req.query.to))) {
        return invalidDate(res);
      }

      const items = await MealPlanModel.listByFamily(familyGroupId, {
        fromDate: req.query.from || null,
        toDate: req.query.to || null,
        userId,
      });

      return res.status(200).json({
        success: true,
        data: {
          items: items.map((row) => ({
            meal_plan_id: String(row.id || row.meal_plan_id),
            family_id: String(familyGroupId || ''),
            meal_date: String(row.meal_date).slice(0, 10),
            meal_type: row.meal_type,
            recipe_id: String(row.recipe_id),
            recipe_name: row.recipe_name,
            is_cooked: Boolean(row.is_cooked),
          })),
        },
        message: 'Meal plan loaded successfully',
      });
    } catch (error) {
      console.error('[MealPlanController.list]', error);
      return res.status(500).json({ success: false, message: error.message || 'Cannot load meal plan' });
    }
  }

  static async add(req, res) {
    try {
      const { userId, familyGroupId } = getContext(req);
      const { meal_date, meal_type, recipe_id } = req.body;
      if (!userId || !meal_date || !meal_type || !recipe_id) {
        return res.status(400).json({ success: false, message: 'Missing meal plan fields' });
      }
      if (!isValidDate(meal_date)) return invalidDate(res);
      await assertRecipeAccessible(recipe_id, userId, familyGroupId);

      await MealPlanModel.addEntry({ userId, familyGroupId, mealDate: meal_date, mealType: meal_type, recipeId: recipe_id });
      logMealActivity(userId, familyGroupId, recipe_id, meal_type, 'đã lên kế hoạch món');
      return res.status(201).json({ success: true, data: null, message: 'Recipe added to meal plan' });
    } catch (error) {
      console.error('[MealPlanController.add]', error);
      return res.status(errorStatus(error)).json({ success: false, message: error.message || 'Cannot add meal plan item' });
    }
  }

  static async remove(req, res) {
    try {
      const { userId, familyGroupId } = getContext(req);
      const { meal_date, meal_type, recipe_id } = req.body;
      if (!userId || !meal_date || !meal_type || !recipe_id) {
        return res.status(400).json({ success: false, message: 'Missing meal plan fields' });
      }
      if (!isValidDate(meal_date)) return invalidDate(res);

      await MealPlanModel.removeEntry({ userId, familyGroupId, mealDate: meal_date, mealType: meal_type, recipeId: recipe_id });
      return res.status(200).json({ success: true, data: null, message: 'Recipe removed from meal plan' });
    } catch (error) {
      console.error('[MealPlanController.remove]', error);
      return res.status(errorStatus(error)).json({ success: false, message: error.message || 'Cannot remove meal plan item' });
    }
  }

  static async replace(req, res) {
    try {
      const { userId, familyGroupId } = getContext(req);
      const { meal_date, meal_type, old_recipe_id, new_recipe_id } = req.body;
      if (!userId || !meal_date || !meal_type || !old_recipe_id || !new_recipe_id) {
        return res.status(400).json({ success: false, message: 'Missing replacement fields' });
      }
      if (!isValidDate(meal_date)) return invalidDate(res);
      await assertRecipeAccessible(new_recipe_id, userId, familyGroupId);

      await MealPlanModel.replaceEntry({
        userId,
        familyGroupId,
        mealDate: meal_date,
        mealType: meal_type,
        oldRecipeId: old_recipe_id,
        newRecipeId: new_recipe_id,
      });
      return res.status(200).json({ success: true, data: null, message: 'Meal plan item replaced' });
    } catch (error) {
      console.error('[MealPlanController.replace]', error);
      return res.status(errorStatus(error)).json({ success: false, message: error.message || 'Cannot replace meal plan item' });
    }
  }

  static async getMissingIngredients(req, res) {
    try {
      const { userId, familyGroupId } = getContext(req);
      const { from, to } = req.query;
      if (!userId || !from || !to) {
        return res.status(400).json({ success: false, message: 'Thiếu from/to date' });
      }
      if (!isValidDate(from) || !isValidDate(to)) return invalidDate(res);
      const missing = await RecipeModel.getMissingForPlan({ userId, familyGroupId, fromDate: from, toDate: to });
      return res.status(200).json({ success: true, data: { missing }, message: 'OK' });
    } catch (error) {
      console.error('[MealPlanController.getMissingIngredients]', error);
      return res.status(500).json({ success: false, message: error.message || 'Lỗi server' });
    }
  }

  static async autoGenerate(req, res) {
    try {
      const { userId, familyGroupId } = getContext(req);
      const { mode = 'day', date, overwrite = false } = req.body;
      if (!userId || !date) {
        return res.status(400).json({ success: false, message: 'Thiếu userId hoặc date' });
      }
      if (!isValidDate(date)) return invalidDate(res);

      const anchor = String(date).slice(0, 10);
      let dates;
      if (mode === 'week') {
        // Fills through Sunday of the current week (not a fixed 7 days forward),
        // so generating mid-week only fills the remaining days.
        const d = new Date(anchor + 'T00:00:00');
        const weekday = d.getDay(); // 0=Sun, 1=Mon, ..., 6=Sat
        const daysUntilSunday = weekday === 0 ? 0 : 7 - weekday;
        dates = Array.from({ length: daysUntilSunday + 1 }, (_, i) => {
          const day = new Date(d);
          day.setDate(day.getDate() + i);
          // Local Y/M/D parts — toISOString would roll the date back a day in timezones ahead of UTC.
          return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
        });
      } else {
        dates = [anchor];
      }

      const added = await MealPlanModel.autoGenerate({ userId, familyGroupId, dates, overwrite: toBool(overwrite) });
      return res.status(200).json({
        success: true,
        data: { added },
        message: `Đã tạo tự động ${added.length} bữa ăn`,
      });
    } catch (error) {
      console.error('[MealPlanController.autoGenerate]', error);
      return res.status(400).json({ success: false, message: error.message || 'Không thể tạo kế hoạch tự động' });
    }
  }

  static async cook(req, res) {
    try {
      const { userId, familyGroupId } = getContext(req);
      const { meal_date, meal_type, recipe_id } = req.body;
      // "false" (string) must not count as cooked.
      const is_cooked = req.body.is_cooked === undefined ? true : toBool(req.body.is_cooked);
      if (!userId || !meal_date || !meal_type || !recipe_id) {
        return res.status(400).json({ success: false, message: 'Missing fields for mark-cooked' });
      }
      if (!isValidDate(meal_date)) return invalidDate(res);

      const wasCooked = await MealPlanModel.getItemCookedState({
        userId, familyGroupId, mealDate: meal_date, mealType: meal_type, recipeId: recipe_id,
      });
      if (wasCooked === null) {
        // Never deduct fridge stock for a meal that isn't in the plan.
        return res.status(404).json({ success: false, message: 'Món này không có trong kế hoạch bữa ăn' });
      }

      if (is_cooked) {
        if (!wasCooked) {
          // Check if all ingredients are available before allowing mark-as-cooked
          const check = await RecipeModel.getMissingForRecipe({ recipeId: recipe_id, userId, familyGroupId });
          if (check && check.missing.length > 0) {
            return res.status(200).json({
              success: true,
              data: { can_cook: false, missing: check.missing },
              message: 'Thiếu nguyên liệu',
            });
          }

          // All ingredients available — deduct from fridge then mark cooked
          await RecipeModel.deductIngredientsBestEffort({ recipeId: recipe_id, userId, familyGroupId });
        }
      }

      await MealPlanModel.markCooked({
        userId,
        familyGroupId,
        mealDate: meal_date,
        mealType: meal_type,
        recipeId: recipe_id,
        isCooked: is_cooked,
      });
      if (is_cooked && !wasCooked) logMealActivity(userId, familyGroupId, recipe_id, meal_type, 'đã nấu món');

      return res.status(200).json({ success: true, data: null, message: is_cooked ? 'Đã đánh dấu đã nấu' : 'Đã bỏ đánh dấu đã nấu' });
    } catch (error) {
      console.error('[MealPlanController.cook]', error);
      return res.status(errorStatus(error)).json({ success: false, message: error.message || 'Cannot update cooked status' });
    }
  }
}

module.exports = MealPlanController;
