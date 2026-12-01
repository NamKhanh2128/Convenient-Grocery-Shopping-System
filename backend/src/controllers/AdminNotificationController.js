const AdminNotificationModel = require('../models/AdminNotificationModel');

class AdminNotificationController {
  /**
   * GET /api/admin/notifications
   * Query params: search, type, is_read, limit, offset
   */
  static async list(req, res) {
    try {
      const { search, type, is_read, limit = 50, offset = 0 } = req.query;
      const result = await AdminNotificationModel.list({ search, type, is_read, limit, offset });
      return res.status(200).json({ success: true, data: result });
    } catch (err) {
      console.error('[AdminNotification.list]', err);
      return res.status(500).json({ success: false, message: 'Lỗi server khi lấy danh sách thông báo.' });
    }
  }

  /**
   * GET /api/admin/notifications/:id
   */
  static async getById(req, res) {
    try {
      const notif = await AdminNotificationModel.getById(req.params.id);
      if (!notif) return res.status(404).json({ success: false, message: 'Không tìm thấy thông báo.' });
      return res.status(200).json({ success: true, data: notif });
    } catch (err) {
      console.error('[AdminNotification.getById]', err);
      return res.status(500).json({ success: false, message: 'Lỗi server khi lấy thông báo.' });
    }
  }

  /**
   * POST /api/admin/notifications
   * Body: { title, message, type?, user_ids?: number[], broadcast?: boolean, related_id? }
   * Sends a notification to the selected users, or to every user when broadcast=true.
   */
  static async send(req, res) {
    try {
      const { title, message, type = 'system', user_ids, user_id, broadcast, related_id } = req.body ?? {};
      if (!title || !String(title).trim()) {
        return res.status(400).json({ success: false, message: 'Tiêu đề thông báo là bắt buộc.' });
      }
      if (!message || !String(message).trim()) {
        return res.status(400).json({ success: false, message: 'Nội dung thông báo là bắt buộc.' });
      }
      if (!AdminNotificationController.TYPES.includes(type)) {
        return res.status(400).json({
          success: false,
          message: `Loại thông báo không hợp lệ. Cho phép: ${AdminNotificationController.TYPES.join(', ')}.`,
        });
      }
      const ids = Array.isArray(user_ids) ? user_ids : user_id !== undefined && user_id !== null ? [user_id] : [];
      const count = await AdminNotificationModel.send({
        user_ids: ids,
        broadcast: broadcast === true || broadcast === 'true',
        type,
        title: String(title).trim(),
        message: String(message).trim(),
        related_id: related_id !== undefined && related_id !== null && related_id !== '' ? Number(related_id) : null,
      });
      return res.status(201).json({
        success: true,
        data: { count },
        message: `Đã gửi thông báo đến ${count} người dùng.`,
      });
    } catch (err) {
      console.error('[AdminNotification.send]', err);
      return res.status(400).json({ success: false, message: err.message });
    }
  }

  /**
   * PATCH /api/admin/notifications/:id/read
   * Mark a single notification as read.
   */
  static async markAsRead(req, res) {
    try {
      const notif = await AdminNotificationModel.markAsRead(req.params.id);
      return res.status(200).json({ success: true, data: notif, message: 'Đã đánh dấu thông báo là đã đọc.' });
    } catch (err) {
      console.error('[AdminNotification.markAsRead]', err);
      const status = err.message.includes('tìm thấy') ? 404 : 400;
      return res.status(status).json({ success: false, message: err.message });
    }
  }

  /**
   * POST /api/admin/notifications/bulk-read
   * Body: { ids: number[] }
   */
  static async bulkMarkAsRead(req, res) {
    try {
      const { ids } = req.body;
      if (!Array.isArray(ids) || ids.length === 0) {
        return res.status(400).json({ success: false, message: 'Danh sách ids không hợp lệ.' });
      }
      await AdminNotificationModel.bulkMarkAsRead(ids);
      return res.status(200).json({ success: true, message: `Đã đánh dấu ${ids.length} thông báo là đã đọc.` });
    } catch (err) {
      console.error('[AdminNotification.bulkMarkAsRead]', err);
      return res.status(400).json({ success: false, message: err.message });
    }
  }

  /**
   * POST /api/admin/notifications/mark-all-read
   * Optional body: { user_id: number }
   */
  static async markAllAsRead(req, res) {
    try {
      const { user_id } = req.body ?? {};
      await AdminNotificationModel.markAllAsRead(user_id ?? null);
      return res.status(200).json({ success: true, message: 'Đã đánh dấu tất cả thông báo là đã đọc.' });
    } catch (err) {
      console.error('[AdminNotification.markAllAsRead]', err);
      return res.status(500).json({ success: false, message: 'Lỗi server khi đánh dấu tất cả thông báo.' });
    }
  }

  /**
   * DELETE /api/admin/notifications/:id
   */
  static async remove(req, res) {
    try {
      await AdminNotificationModel.delete(req.params.id);
      return res.status(200).json({ success: true, message: 'Đã xóa thông báo.' });
    } catch (err) {
      console.error('[AdminNotification.remove]', err);
      const status = err.message.includes('tìm thấy') ? 404 : 400;
      return res.status(status).json({ success: false, message: err.message });
    }
  }

  /**
   * POST /api/admin/notifications/bulk-delete
   * Body: { ids: number[] }
   */
  static async bulkDelete(req, res) {
    try {
      const { ids } = req.body;
      if (!Array.isArray(ids) || ids.length === 0) {
        return res.status(400).json({ success: false, message: 'Danh sách ids không hợp lệ.' });
      }
      await AdminNotificationModel.bulkDelete(ids);
      return res.status(200).json({ success: true, message: `Đã xóa ${ids.length} thông báo.` });
    } catch (err) {
      console.error('[AdminNotification.bulkDelete]', err);
      return res.status(400).json({ success: false, message: err.message });
    }
  }
}

// Allowed values of the notifications.type CHECK constraint.
AdminNotificationController.TYPES = ['expiration', 'meal_reminder', 'shopping_update', 'system'];

module.exports = AdminNotificationController;
