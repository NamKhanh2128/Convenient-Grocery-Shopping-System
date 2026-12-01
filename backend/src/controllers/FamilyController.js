const { FamilyModel } = require('../models/FamilyModel');
const { emailService } = require('../services/emailService');
const { logActivity } = require('../utils/logActivity');

const FRONTEND_USER_URL = process.env.FRONTEND_USER_URL || 'https://convenient-grocery-shopping-system.vercel.app';

function ok(res, data, message = 'OK') {
  return res.json({ success: true, data, message });
}

function fail(res, status, message) {
  return res.status(status).json({ success: false, data: null, message });
}

function toFamilyDto(family) {
  if (!family) return null;
  return {
    id: family.family_id,
    name: family.family_name,
    code: family.family_code,
    createdAt: family.created_at,
    family_id: family.family_id,
    family_name: family.family_name,
    family_code: family.family_code,
    created_at: family.created_at,
  };
}

function logFamilyActivity(familyId, userId, message, target = null) {
  return logActivity({ familyId, userId, actionType: 'family', message, target });
}

function getRequestUserId(req) {
  return req.user?.id || req.user?.user_id;
}

function normalizeFamilyCode(code) {
  return String(code || '').trim().toUpperCase();
}

function makeFamilyCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let index = 0; index < 4; index += 1) {
    suffix += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return `FAM-${suffix}`;
}

async function createUniqueFamily(userId, familyName) {
  let lastError;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      return await FamilyModel.createFamilyForUser(userId, familyName, makeFamilyCode());
    } catch (error) {
      if (error?.code !== '23505') throw error;
      lastError = error;
    }
  }
  throw lastError || new Error('Khong the sinh ma gia dinh duy nhat.');
}

async function ensureFamilyCode(family) {
  if (!family || family.family_code) return family;

  let lastError;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      return await FamilyModel.setFamilyCode(family.family_id, makeFamilyCode());
    } catch (error) {
      if (error?.code !== '23505') throw error;
      lastError = error;
    }
  }
  throw lastError || new Error('Khong the sinh ma gia dinh duy nhat.');
}

function sendInvitationEmail(email, familyName, inviterUser, rawToken) {
  const acceptUrl = `${FRONTEND_USER_URL}/invitations/accept?token=${rawToken}`;
  if (process.env.NODE_ENV !== 'production') {
    console.log(`[Family] invitation link for ${email}: ${acceptUrl}`);
  }
  emailService
    .sendFamilyInvitationEmail(email, {
      familyName,
      inviterName: inviterUser?.full_name || 'Thành viên gia đình',
      acceptUrl,
    })
    .catch((err) => console.error('[Family] email send error:', err));
}

async function getCurrentFamily(userId) {
  const { user, family } = await FamilyModel.findFamilyForUser(userId);
  if (!user) {
    return { status: 404, message: 'User does not exist' };
  }
  return { user, family };
}

const FamilyController = {
  async getMe(req, res) {
    try {
      const userId = getRequestUserId(req);
      console.log('[Family] get me user:', userId);
      const current = await getCurrentFamily(userId);
      if (current.status) return fail(res, current.status, current.message);
      console.log('[Family] get me rows:', current.family ? [current.family] : []);
      if (!current.family) return ok(res, null, 'User has not joined any family');

      const family = await ensureFamilyCode(current.family);
      return ok(res, toFamilyDto(family), 'Lay gia dinh hien tai thanh cong.');
    } catch (error) {
      return fail(res, 500, error.message);
    }
  },

  async create(req, res) {
    try {
      console.log('[Family] req.user:', req.user);
      console.log('[Family] create family payload:', req.body);
      const familyName = String(req.body.name || req.body.family_name || '').trim();
      if (!familyName) return fail(res, 400, 'Ten gia dinh la bat buoc.');

      const userId = getRequestUserId(req);
      const user = await FamilyModel.findUserById(userId);
      if (!user) return fail(res, 404, 'User does not exist');

      const family = await createUniqueFamily(userId, familyName);
      await logFamilyActivity(family.family_id, userId, `đã tạo gia đình "${family.family_name}"`, family.family_name);
      return ok(res, toFamilyDto(family), 'Created family successfully');
    } catch (error) {
      console.error('[Family] error:', error);
      return fail(res, 500, error.message);
    }
  },

  async join(req, res) {
    try {
      const code = normalizeFamilyCode(req.body.code || req.body.family_code);
      if (!code) return fail(res, 400, 'Ma gia dinh la bat buoc.');

      const family = await FamilyModel.findFamilyByCode(code);
      if (!family) return fail(res, 404, 'Ma gia dinh khong dung hoac khong ton tai.');

      const userId = getRequestUserId(req);
      const user = await FamilyModel.findUserById(userId);
      if (!user) return fail(res, 404, 'User does not exist');

      if (await FamilyModel.isMember(userId, family.family_id)) {
        return ok(res, toFamilyDto(family), 'Ban da la thanh vien cua gia dinh nay.');
      }

      await FamilyModel.switchUserToFamily(userId, family.family_id);
      await logFamilyActivity(family.family_id, userId, 'đã tham gia gia đình bằng mã mời', family.family_code);
      return ok(res, toFamilyDto(family), 'Joined family successfully');
    } catch (error) {
      return fail(res, 500, error.message);
    }
  },

  async updateMe(req, res) {
    try {
      const familyName = String(req.body.name || req.body.family_name || '').trim();
      if (!familyName) return fail(res, 400, 'Ten gia dinh la bat buoc.');

      const current = await getCurrentFamily(getRequestUserId(req));
      if (current.status) return fail(res, current.status, current.message);
      if (!current.family) return fail(res, 400, 'Nguoi dung chua co gia dinh.');

      const family = await FamilyModel.renameFamily(current.family.family_id, familyName);
      await logFamilyActivity(family.family_id, getRequestUserId(req), `đã đổi tên gia đình thành "${familyName}"`, familyName);
      return ok(res, toFamilyDto(family), 'Cap nhat ten gia dinh thanh cong.');
    } catch (error) {
      return fail(res, 500, error.message);
    }
  },

  async listMembers(req, res) {
    try {
      const current = await getCurrentFamily(getRequestUserId(req));
      if (current.status) return fail(res, current.status, current.message);
      if (!current.family) return ok(res, [], 'User has not joined any family');

      const members = await FamilyModel.listMembers(current.family.family_id);
      return ok(res, members, 'Lay danh sach thanh vien thanh cong.');
    } catch (error) {
      return fail(res, 500, error.message);
    }
  },

  async listActivities(req, res) {
    try {
      const current = await getCurrentFamily(getRequestUserId(req));
      if (current.status) return fail(res, current.status, current.message);
      if (!current.family) return ok(res, [], 'User has not joined any family');

      const activities = await FamilyModel.listActivities(current.family.family_id, req.query.limit);
      return ok(res, activities, 'Lay hoat dong gia dinh thanh cong.');
    } catch (error) {
      console.error('[Family] listActivities error:', error);
      return fail(res, 500, error.message);
    }
  },

  async addMember(req, res) {
    try {
      const email = String(req.body.email || '').trim();
      const userId = String(req.body.user_id || req.body.id || '').trim();
      if (!email && !userId) return fail(res, 400, 'Can truyen email hoac user_id.');

      const current = await getCurrentFamily(getRequestUserId(req));
      if (current.status) return fail(res, current.status, current.message);
      if (!current.family) return fail(res, 400, 'Nguoi dung chua co gia dinh.');

      const member = email ? await FamilyModel.findUserByEmail(email) : await FamilyModel.findUserById(userId);
      if (!member) return fail(res, 404, 'User with this email does not exist');
      const isMember = await FamilyModel.isMember(member.user_id, current.family.family_id);
      if (isMember) return fail(res, 409, 'User is already a member of this family');

      // Same flow as POST /invitations so the invitation carries an email + token + expiry.
      const result = await FamilyModel.createEmailInvitation({
        familyId: current.family.family_id,
        inviterUserId: getRequestUserId(req),
        email: member.email,
      });
      if (result.status === 'already_invited') {
        return fail(res, 409, 'Đã có lời mời đang chờ dành cho email này.');
      }
      if (result.status === 'already_member') {
        return fail(res, 409, 'User is already a member of this family');
      }

      const inviterUser = await FamilyModel.findUserById(getRequestUserId(req));
      sendInvitationEmail(member.email, current.family.family_name, inviterUser, result.rawToken);
      await logFamilyActivity(current.family.family_id, getRequestUserId(req), `đã mời ${member.email} tham gia gia đình`, member.email);

      return ok(res, result.invitation, 'Invitation sent successfully');
    } catch (error) {
      console.error('[Family] error:', error);
      return fail(res, 500, error.message);
    }
  },

  async listSentInvitations(req, res) {
    try {
      const current = await getCurrentFamily(getRequestUserId(req));
      if (current.status) return fail(res, current.status, current.message);
      if (!current.family) return ok(res, [], 'User has not joined any family');

      const invitations = await FamilyModel.listSentInvitations(current.family.family_id);
      return ok(res, invitations, 'Lay danh sach loi moi da gui thanh cong.');
    } catch (error) {
      console.error('[Family] error:', error);
      return fail(res, 500, error.message);
    }
  },

  async listReceivedInvitations(req, res) {
    try {
      const invitations = await FamilyModel.listReceivedInvitations(
        getRequestUserId(req),
        req.user?.email
      );
      return ok(res, invitations, 'Lay danh sach loi moi cua toi thanh cong.');
    } catch (error) {
      console.error('[Family] error:', error);
      return fail(res, 500, error.message);
    }
  },

  // ─── Email invitation endpoints ─────────────────────────────────────────────

  async inviteByEmail(req, res) {
    try {
      const email = String(req.body?.email || '').trim();
      if (!email) return fail(res, 400, 'Email người được mời là bắt buộc.');

      const currentUserId = getRequestUserId(req);
      const current = await getCurrentFamily(currentUserId);
      if (current.status) return fail(res, current.status, current.message);
      if (!current.family) return fail(res, 400, 'Bạn chưa thuộc gia đình nào.');

      // Only family admin can invite
      const currentMember = await FamilyModel.findMember(currentUserId, current.family.family_id);
      if (currentMember?.role !== 'admin') {
        return fail(res, 403, 'Chỉ quản trị viên gia đình mới có thể gửi lời mời.');
      }

      const result = await FamilyModel.createEmailInvitation({
        familyId: current.family.family_id,
        inviterUserId: currentUserId,
        email,
      });

      if (result.status === 'already_member') {
        return fail(res, 409, 'Người dùng đã là thành viên của gia đình này.');
      }
      if (result.status === 'already_invited') {
        return fail(res, 409, 'Đã có lời mời đang chờ dành cho email này.');
      }

      const inviterUser = await FamilyModel.findUserById(currentUserId);
      sendInvitationEmail(email, current.family.family_name, inviterUser, result.rawToken);
      await logFamilyActivity(current.family.family_id, currentUserId, `đã mời ${email} tham gia gia đình`, email);

      return ok(res, result.invitation, 'Đã gửi lời mời tham gia gia đình.');
    } catch (error) {
      console.error('[Family] inviteByEmail error:', error);
      return fail(res, 500, error.message);
    }
  },

  async getInvitationByToken(req, res) {
    try {
      const rawToken = String(req.params.token || '').trim();
      if (!rawToken) return fail(res, 400, 'Thiếu token lời mời.');

      const invitation = await FamilyModel.findInvitationByToken(rawToken);
      if (!invitation) return fail(res, 404, 'Lời mời không tồn tại, đã hết hạn hoặc đã được sử dụng.');
      if (!['pending'].includes(invitation.status)) {
        return fail(res, 410, `Lời mời không còn hợp lệ (trạng thái: ${invitation.status}).`);
      }

      return ok(res, {
        familyName: invitation.familyName,
        familyCode: invitation.familyCode,
        inviterName: invitation.inviterName,
        invitedEmail: invitation.invitedEmail,
        status: invitation.status,
        expiresAt: invitation.expiresAt,
      }, 'Lấy thông tin lời mời thành công.');
    } catch (error) {
      console.error('[Family] getInvitationByToken error:', error);
      return fail(res, 500, error.message);
    }
  },

  async acceptInvitationByToken(req, res) {
    try {
      // Token is in the URL path (/invitations/token/:token/accept)
      // but also accept it from the request body for forward-compatibility.
      const rawToken = String(req.params?.token || req.body?.token || '').trim();
      if (!rawToken) return fail(res, 400, 'Thiếu token lời mời.');

      const userId = getRequestUserId(req);
      const userEmail = req.user?.email;

      const result = await FamilyModel.acceptInvitationByToken(rawToken, userId, userEmail);

      if (result.status === 'not_found') return fail(res, 404, 'Lời mời không tồn tại hoặc không hợp lệ.');
      if (result.status === 'expired') return fail(res, 410, 'Lời mời đã hết hạn.');
      if (result.status === 'not_pending') return fail(res, 409, 'Lời mời này đã được xử lý.');
      if (result.status === 'email_mismatch') {
        return fail(res, 403, 'Lời mời này không dành cho tài khoản của bạn.');
      }

      await logFamilyActivity(result.family?.family_id, userId, 'đã chấp nhận lời mời và tham gia gia đình');
      return ok(res, toFamilyDto(result.family), 'Đã tham gia gia đình thành công.');
    } catch (error) {
      console.error('[Family] acceptInvitationByToken error:', error);
      return fail(res, 500, error.message);
    }
  },

  async rejectInvitationByToken(req, res) {
    try {
      const rawToken = String(req.params?.token || req.body?.token || '').trim();
      if (!rawToken) return fail(res, 400, 'Thiếu token lời mời.');

      const result = await FamilyModel.rejectInvitationByToken(rawToken, getRequestUserId(req), req.user?.email);

      if (result.status === 'not_found') return fail(res, 404, 'Lời mời không tồn tại hoặc không hợp lệ.');
      if (result.status === 'expired') return fail(res, 410, 'Lời mời đã hết hạn.');
      if (result.status === 'not_pending') return fail(res, 409, 'Lời mời này đã được xử lý.');
      if (result.status === 'email_mismatch') {
        return fail(res, 403, 'Lời mời này không dành cho tài khoản của bạn.');
      }

      return ok(res, null, 'Đã từ chối lời mời.');
    } catch (error) {
      console.error('[Family] rejectInvitationByToken error:', error);
      return fail(res, 500, error.message);
    }
  },

  async resendInvitation(req, res) {
    try {
      const invitationId = String(req.params.id || '').trim();
      if (!invitationId) return fail(res, 400, 'Thiếu ID lời mời.');

      const currentUserId = getRequestUserId(req);
      const current = await getCurrentFamily(currentUserId);
      if (current.status) return fail(res, current.status, current.message);
      if (!current.family) return fail(res, 400, 'Bạn chưa thuộc gia đình nào.');

      const currentMember = await FamilyModel.findMember(currentUserId, current.family.family_id);
      if (currentMember?.role !== 'admin') {
        return fail(res, 403, 'Chỉ quản trị viên gia đình mới có thể gửi lại lời mời.');
      }

      const result = await FamilyModel.resendInvitation(invitationId, current.family.family_id);
      if (!result) return fail(res, 404, 'Lời mời không tồn tại hoặc không thể gửi lại.');

      const inviterUser = await FamilyModel.findUserById(currentUserId);
      const invitedEmail = result.invitation.invitedEmail;

      if (invitedEmail) {
        sendInvitationEmail(invitedEmail, current.family.family_name, inviterUser, result.rawToken);
      }

      return ok(res, result.invitation, 'Đã gửi lại lời mời.');
    } catch (error) {
      console.error('[Family] resendInvitation error:', error);
      return fail(res, 500, error.message);
    }
  },

  async cancelInvitation(req, res) {
    try {
      const invitationId = String(req.params.id || '').trim();
      if (!invitationId) return fail(res, 400, 'Thiếu ID lời mời.');

      const currentUserId = getRequestUserId(req);
      const current = await getCurrentFamily(currentUserId);
      if (current.status) return fail(res, current.status, current.message);
      if (!current.family) return fail(res, 400, 'Bạn chưa thuộc gia đình nào.');

      const currentMember = await FamilyModel.findMember(currentUserId, current.family.family_id);
      if (currentMember?.role !== 'admin') {
        return fail(res, 403, 'Chỉ quản trị viên gia đình mới có thể hủy lời mời.');
      }

      const cancelled = await FamilyModel.cancelInvitation(invitationId, current.family.family_id);
      if (!cancelled) return fail(res, 404, 'Lời mời không tồn tại hoặc không thể hủy.');

      return ok(res, cancelled, 'Đã hủy lời mời.');
    } catch (error) {
      console.error('[Family] cancelInvitation error:', error);
      return fail(res, 500, error.message);
    }
  },

  async acceptInvitation(req, res) {
    try {
      const invitationId = String(req.params.id || '').trim();
      if (!invitationId) return fail(res, 400, 'Thieu ma loi moi.');

      const result = await FamilyModel.acceptInvitation(invitationId, getRequestUserId(req));
      if (result.status === 'not_found') return fail(res, 404, 'Invitation does not exist');
      if (result.status === 'expired') return fail(res, 410, 'Lời mời đã hết hạn.');
      if (result.status === 'not_pending') return fail(res, 409, 'Invitation is not pending');

      await logFamilyActivity(result.family?.family_id, getRequestUserId(req), 'đã chấp nhận lời mời và tham gia gia đình');
      return ok(res, toFamilyDto(result.family), 'Invitation accepted successfully');
    } catch (error) {
      console.error('[Family] error:', error);
      return fail(res, 500, error.message);
    }
  },

  async rejectInvitation(req, res) {
    try {
      const invitationId = String(req.params.id || '').trim();
      if (!invitationId) return fail(res, 400, 'Thieu ma loi moi.');

      const invitation = await FamilyModel.rejectInvitation(invitationId, getRequestUserId(req));
      if (!invitation) return fail(res, 404, 'Invitation does not exist');

      return ok(res, invitation, 'Invitation rejected successfully');
    } catch (error) {
      console.error('[Family] error:', error);
      return fail(res, 500, error.message);
    }
  },

  async removeMember(req, res) {
    try {
      const memberId = String(req.params.id || '').trim();
      if (!memberId) return fail(res, 400, 'Thieu ma thanh vien.');

      const currentUserId = String(getRequestUserId(req));
      console.log('[Family] remove member currentUser:', currentUserId);
      console.log('[Family] remove targetUserId:', memberId);
      const current = await getCurrentFamily(currentUserId);
      if (current.status) return fail(res, current.status, current.message);
      if (!current.family) return fail(res, 400, 'Nguoi dung chua co gia dinh.');

      const currentMember = await FamilyModel.findMember(currentUserId, current.family.family_id);
      if (currentMember?.role !== 'admin') {
        return fail(res, 403, 'Only family admin can perform this action');
      }

      if (memberId === currentUserId && (await FamilyModel.countMembers(current.family.family_id)) > 1) {
        return fail(res, 403, 'Transfer admin role before leaving this family');
      }

      if (memberId === currentUserId) {
        // Last member removing themselves: same as leaving (cleans up the empty family).
        const left = await FamilyModel.leaveFamily(currentUserId, current.family.family_id);
        return ok(res, { member: left }, 'Da tach thanh vien khoi gia dinh.');
      }

      const target = await FamilyModel.findUserById(memberId);
      const result = await FamilyModel.detachMemberFromFamily(memberId, current.family.family_id);
      console.log('[Family] delete rowCount:', result.rowCount);
      if (result.rowCount === 0) return fail(res, 404, 'Member not found in this family');

      const targetLabel = target?.full_name || target?.email || `#${memberId}`;
      await logFamilyActivity(current.family.family_id, currentUserId, `đã xóa ${targetLabel} khỏi gia đình`, targetLabel);

      const member = result.member;
      return ok(res, { member }, 'Da tach thanh vien khoi gia dinh.');
    } catch (error) {
      return fail(res, 500, error.message);
    }
  },

  async transferAdmin(req, res) {
    try {
      const targetUserId = String(req.body.targetUserId || req.body.target_user_id || '').trim();
      if (!targetUserId) return fail(res, 400, 'Thieu thanh vien nhan quyen quan tri.');

      const currentUserId = String(getRequestUserId(req));
      if (targetUserId === currentUserId) {
        return fail(res, 400, 'Cannot transfer admin role to yourself');
      }

      const current = await getCurrentFamily(currentUserId);
      if (current.status) return fail(res, current.status, current.message);
      if (!current.family) return fail(res, 400, 'Nguoi dung chua co gia dinh.');

      const currentMember = await FamilyModel.findMember(currentUserId, current.family.family_id);
      if (currentMember?.role !== 'admin') {
        return fail(res, 403, 'Only family admin can perform this action');
      }

      const targetMember = await FamilyModel.findMember(targetUserId, current.family.family_id);
      if (!targetMember) return fail(res, 404, 'Target user is not a member of this family');

      await FamilyModel.transferAdminRole(current.family.family_id, currentUserId, targetUserId);
      const targetUser = await FamilyModel.findUserById(targetUserId);
      const targetLabel = targetUser?.full_name || targetUser?.email || `#${targetUserId}`;
      await logFamilyActivity(current.family.family_id, currentUserId, `đã nhường quyền quản trị cho ${targetLabel}`, targetLabel);
      return ok(res, null, 'Admin role transferred successfully');
    } catch (error) {
      console.error('[Family] error:', error);
      return fail(res, 500, error.message);
    }
  },

  async leave(req, res) {
    try {
      console.log('[Family] leave user:', req.user);
      const current = await getCurrentFamily(getRequestUserId(req));
      if (current.status) return fail(res, current.status, current.message);
      if (!current.family) return fail(res, 400, 'User has not joined any family');
      console.log('[Family] leave family:', current.family);

      const currentMember = await FamilyModel.findMember(getRequestUserId(req), current.family.family_id);
      if (currentMember?.role === 'admin' && (await FamilyModel.countMembers(current.family.family_id)) > 1) {
        return fail(res, 403, 'Transfer admin role before leaving this family');
      }

      await logFamilyActivity(current.family.family_id, getRequestUserId(req), 'đã rời gia đình');
      await FamilyModel.leaveFamily(getRequestUserId(req), current.family.family_id);

      return ok(res, null, 'Left family successfully');
    } catch (error) {
      console.error('[Family] leave error:', error);
      return fail(res, 500, error.message);
    }
  },
};

module.exports = { FamilyController };
