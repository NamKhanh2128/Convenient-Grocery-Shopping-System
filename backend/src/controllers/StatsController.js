const StatsModel = require('../models/StatsModel');

function getUserId(req) {
  const id = req.user?.user_id ?? req.user?.id;
  return id != null && /^\d+$/.test(String(id)) ? Number(id) : null;
}

function isAdmin(req) {
  return String(req.user?.role || '').toUpperCase() === 'ADMIN';
}

/**
 * Resolves the family group whose stats are requested and verifies the
 * current user belongs to it (admins may read any family).
 * Returns { familyId } or { status, message } on failure.
 */
async function resolveFamily(req) {
  const requested = req.query.familyGroupId ?? req.body?.familyGroupId ?? null;
  const userId = getUserId(req);
  const groupIds = userId ? await StatsModel.getUserGroupIds(userId) : [];

  if (requested != null && String(requested).trim() !== '') {
    if (!/^\d+$/.test(String(requested).trim())) {
      return { status: 400, message: 'familyGroupId không hợp lệ' };
    }
    const familyId = Number(requested);
    if (!groupIds.includes(familyId) && !isAdmin(req)) {
      return { status: 403, message: 'Bạn không thuộc nhóm gia đình này' };
    }
    return { familyId };
  }

  if (groupIds.length > 0) return { familyId: groupIds[0] };
  return { status: 400, message: 'Bạn chưa tham gia nhóm gia đình nào' };
}

/** Wraps a family-scoped stats handler: resolves family, handles errors. */
function familyHandler(name, fn) {
  return async (req, res) => {
    try {
      const resolved = await resolveFamily(req);
      if (!resolved.familyId) {
        return res.status(resolved.status).json({ success: false, message: resolved.message });
      }
      const data = await fn(resolved.familyId, req);
      return res.status(200).json({ success: true, data, message: 'OK' });
    } catch (err) {
      console.error(`[StatsController.${name}]`, err);
      return res.status(500).json({ success: false, message: 'Lỗi server' });
    }
  };
}

class StatsController {}

StatsController.overview = familyHandler('overview', (familyId) => StatsModel.getOverview(familyId));
StatsController.dailyActivity = familyHandler('dailyActivity', (familyId) => StatsModel.getDailyActivity(familyId));
StatsController.categoryBar = familyHandler('categoryBar', (familyId) => StatsModel.getCategoryBar(familyId));
StatsController.foodTrends = familyHandler('foodTrends', (familyId) => StatsModel.getFoodTrends(familyId));
StatsController.purchaseTrend = familyHandler('purchaseTrend', (familyId, req) =>
  StatsModel.getPurchaseTrend(familyId, Number(req.query.weekOffset) || 0));
StatsController.wasteReport = familyHandler('wasteReport', (familyId) => StatsModel.getWasteReport(familyId));
StatsController.purchaseTrendByFood = familyHandler('purchaseTrendByFood', (familyId, req) =>
  StatsModel.getPurchaseTrendByFood(familyId, Number(req.query.weekOffset) || 0));
StatsController.fridgeStockByFood = familyHandler('fridgeStockByFood', (familyId) => StatsModel.getFridgeStockByFood(familyId));
StatsController.consumptionByFood = familyHandler('consumptionByFood', (familyId) => StatsModel.getConsumptionByFood(familyId));
StatsController.wasteByFood = familyHandler('wasteByFood', (familyId) => StatsModel.getWasteByFood(familyId));
StatsController.shoppingListStats = familyHandler('shoppingListStats', (familyId) => StatsModel.getShoppingListStats(familyId));
StatsController.familyActivities = familyHandler('familyActivities', (familyId, req) =>
  StatsModel.getFamilyActivities(familyId, req.query.limit));

// ── Notifications for the current user ──────────────────────────────────────

StatsController.listNotifications = async (req, res) => {
  try {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ success: false, message: 'Chưa đăng nhập' });
    // Best-effort: generate expiry alerts for the user's family fridge.
    try {
      const groupIds = await StatsModel.getUserGroupIds(userId);
      if (groupIds.length > 0) await StatsModel.syncExpiryNotifications(userId, groupIds[0]);
    } catch (syncErr) {
      console.error('[StatsController.listNotifications] sync expiry failed:', syncErr.message);
    }
    const data = await StatsModel.listNotifications(userId, req.query.limit);
    return res.status(200).json({ success: true, data, message: 'OK' });
  } catch (err) {
    console.error('[StatsController.listNotifications]', err);
    return res.status(500).json({ success: false, message: 'Lỗi server' });
  }
};

StatsController.markNotificationRead = async (req, res) => {
  try {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ success: false, message: 'Chưa đăng nhập' });
    if (!/^\d+$/.test(String(req.params.id))) {
      return res.status(400).json({ success: false, message: 'ID thông báo không hợp lệ' });
    }
    const ok = await StatsModel.markNotificationRead(userId, req.params.id);
    if (!ok) return res.status(404).json({ success: false, message: 'Không tìm thấy thông báo' });
    return res.status(200).json({ success: true, data: { id: String(req.params.id), is_read: true }, message: 'Đã đánh dấu đã đọc' });
  } catch (err) {
    console.error('[StatsController.markNotificationRead]', err);
    return res.status(500).json({ success: false, message: 'Lỗi server' });
  }
};

StatsController.markAllNotificationsRead = async (req, res) => {
  try {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ success: false, message: 'Chưa đăng nhập' });
    const updated = await StatsModel.markAllNotificationsRead(userId);
    return res.status(200).json({ success: true, data: { updated }, message: 'Đã đánh dấu tất cả là đã đọc' });
  } catch (err) {
    console.error('[StatsController.markAllNotificationsRead]', err);
    return res.status(500).json({ success: false, message: 'Lỗi server' });
  }
};

module.exports = StatsController;
