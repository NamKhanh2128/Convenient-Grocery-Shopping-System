const ShoppingService = require('../services/ShoppingService');
const ShoppingModel = require('../models/ShoppingModel');
const bridge = require('../utils/shoppingBridge');
const { success, fail } = require('../utils/response');
const { logActivity } = require('../utils/logActivity');

// Resolves the family group the current user is acting in. A familyGroupId hint
// (query/body) is honoured only when the user is actually a member of it; otherwise
// we fall back to the user's own membership. We deliberately do NOT trust
// req.user.family_id blindly: the auth middleware falls back to the first family for
// users without one, which would expose another family's lists.
async function resolveFamilyId(req) {
  const userId = req.user?.user_id ?? req.user?.id;
  const hint =
    req.query?.familyGroupId
    || req.query?.family_id
    || req.body?.familyGroupId
    || req.body?.family_id;
  if (hint && await ShoppingModel.isGroupMember(hint, userId)) {
    return Number(hint);
  }
  const ownFamily = await ShoppingModel.getUserFamilyId(userId);
  if (ownFamily) return ownFamily;
  // Mock-token dev sessions: keep the legacy bridge behaviour.
  if (req.user?.family_id != null && String(req.headers.authorization || '').includes('mock-token-')) {
    return bridge.resolveShoppingGroupId(req.user.family_id);
  }
  return null;
}

function statusFor(err) {
  const msg = String(err?.message || '');
  if (msg.includes('quyền')) return 403;
  if (msg.startsWith('Không tìm thấy')) return 404;
  return 400;
}

class ShoppingController {
  async getLists(req, res) {
    try {
      const status = req.query.status || 'active';
      const familyId = await resolveFamilyId(req);
      if (!familyId) return fail(res, 'Bạn chưa tham gia nhóm gia đình nào.', 403);
      const lists = await ShoppingService.list(familyId, status);
      success(res, lists);
    } catch (err) {
      fail(res, err.message, statusFor(err));
    }
  }

  async getListDetail(req, res) {
    try {
      const familyId = await resolveFamilyId(req);
      if (!familyId) return fail(res, 'Bạn chưa tham gia nhóm gia đình nào.', 403);
      const list = await ShoppingService.getListDetail(req.params.listId, familyId);
      success(res, list);
    } catch (err) {
      const code = err.message.includes('quyền') ? 403 : 404;
      fail(res, err.message, code);
    }
  }

  async createList(req, res) {
    try {
      const familyId = await resolveFamilyId(req);
      if (!familyId) return fail(res, 'Bạn chưa tham gia nhóm gia đình nào.', 403);
      const result = await ShoppingService.createList({
        userId: req.user.user_id,
        familyId,
        name: req.body.name,
        listType: req.body.list_type || req.body.listType,
        planDate: req.body.plan_date || req.body.planDate,
        items: req.body.items || [],
        assignedUserId: req.body.assigned_user_id || req.body.assignedUserId,
        shareMemberIds: req.body.share_member_ids || req.body.shareMemberIds || [],
      });
      const listName = String(req.body.name || 'Danh sách mua sắm');
      logActivity({ familyId, userId: req.user.user_id, actionType: 'shopping', message: `đã tạo danh sách mua sắm "${listName}"`, target: listName });
      success(res, result, 201);
    } catch (err) {
      fail(res, err.message, statusFor(err));
    }
  }

  async addItem(req, res) {
    try {
      const familyId = await resolveFamilyId(req);
      if (!familyId) return fail(res, 'Bạn chưa tham gia nhóm gia đình nào.', 403);
      const result = await ShoppingService.addItem(
        Number(req.params.listId),
        familyId,
        req.body
      );
      success(res, result, 201);
    } catch (err) {
      fail(res, err.message, statusFor(err));
    }
  }

  async deleteItems(req, res) {
    try {
      const familyId = await resolveFamilyId(req);
      if (!familyId) return fail(res, 'Bạn chưa tham gia nhóm gia đình nào.', 403);
      await ShoppingService.deleteItems(
        Number(req.params.listId),
        req.body.item_ids || [],
        familyId
      );
      res.status(204).end();
    } catch (err) {
      fail(res, err.message, statusFor(err));
    }
  }

  async recordPurchase(req, res) {
    try {
      const familyId = await resolveFamilyId(req);
      if (!familyId) return fail(res, 'Bạn chưa tham gia nhóm gia đình nào.', 403);
      const { bought_quantity } = req.body;
      if (bought_quantity === undefined) return fail(res, 'Vui lòng cung cấp bought_quantity.', 400);
      const result = await ShoppingService.recordPurchase(
        Number(req.params.listId),
        Number(req.params.itemId),
        Number(bought_quantity),
        familyId,
        req.user.user_id,
      );
      // bought_quantity is the running total; log only what was newly bought this time.
      const purchasedNow = Number(result?.purchasedDelta ?? bought_quantity);
      if (purchasedNow > 0) {
        logActivity({ familyId, userId: req.user.user_id, actionType: 'shopping', message: `đã mua ${purchasedNow} ${result?.item?.name || result?.name || 'món hàng'}`, target: result?.item?.name || result?.name || null, quantity: purchasedNow });
      }
      success(res, result);
    } catch (err) {
      fail(res, err.message, statusFor(err));
    }
  }

  async completeList(req, res) {
    try {
      const familyId = await resolveFamilyId(req);
      if (!familyId) return fail(res, 'Bạn chưa tham gia nhóm gia đình nào.', 403);
      const result = await ShoppingService.completeList(req.params.listId, familyId);
      logActivity({ familyId, userId: req.user.user_id, actionType: 'shopping', message: 'đã hoàn thành một danh sách mua sắm', target: result?.name || null });
      success(res, result);
    } catch (err) {
      fail(res, err.message, statusFor(err));
    }
  }

  async cancelList(req, res) {
    try {
      const familyId = await resolveFamilyId(req);
      if (!familyId) return fail(res, 'Bạn chưa tham gia nhóm gia đình nào.', 403);
      const result = await ShoppingService.cancelList(req.params.listId, familyId);
      success(res, result);
    } catch (err) {
      const code = err.message.includes('quyền') ? 403 : err.message.includes('Không tìm thấy') ? 404 : 400;
      fail(res, err.message, code);
    }
  }

  async updateItem(req, res) {
    try {
      const familyId = await resolveFamilyId(req);
      if (!familyId) return fail(res, 'Bạn chưa tham gia nhóm gia đình nào.', 403);
      const result = await ShoppingService.updateItem(
        Number(req.params.listId),
        Number(req.params.itemId),
        req.body,
        familyId,
      );
      success(res, result);
    } catch (err) {
      fail(res, err.message, statusFor(err));
    }
  }

  async deleteList(req, res) {
    try {
      const familyId = await resolveFamilyId(req);
      if (!familyId) return fail(res, 'Bạn chưa tham gia nhóm gia đình nào.', 403);
      await ShoppingService.deleteList(Number(req.params.listId), familyId);
      res.status(204).end();
    } catch (err) {
      const code = err.message.includes('quyền') ? 403 : 404;
      fail(res, err.message, code);
    }
  }
}

module.exports = new ShoppingController();
