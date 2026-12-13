import { asyncHandler } from '../utils/asyncHandler.js';
import AuditLog from '../models/AuditLog.js';
import { getPagination, paginationMeta } from '../utils/pagination.js';
import { ROLES } from '../config/constants.js';

/**
 * GET /api/audit
 * Returns paginated audit logs with role-based filtering.
 * - super_admin and admin (or users with audit.view permission): can view all activities and filter by action, entityType, actor
 * - regular staff/members: can only view their own activities (actorId = req.user._id)
 */
export const list = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query, { defaultLimit: 25 });

  // Determine if user can view all audit logs
  const userPermissions = req.user.permissions || [];
  const canViewAllAudit = userPermissions.includes('reports.audit_logs') ||
    req.user.role === ROLES.SUPER_ADMIN;

  const filter = {};

  if (canViewAllAudit) {
    // Admins can filter by action, entityType, and actor
    if (req.query.action) {
      filter.action = new RegExp(String(req.query.action), 'i');
    }
    if (req.query.entityType) {
      filter.entityType = req.query.entityType;
    }
    if (req.query.actor) {
      filter.actor = req.query.actor;
    }
    // Optional date range filters
    if (req.query.from || req.query.to) {
      filter.at = {};
      if (req.query.from) filter.at.$gte = new Date(req.query.from);
      if (req.query.to) filter.at.$lte = new Date(req.query.to);
    }
  } else {
    // Regular users can only see their own activities
    filter.actor = req.user._id;

    // Allow filtering by action and entityType for own activities
    if (req.query.action) {
      filter.action = new RegExp(String(req.query.action), 'i');
    }
    if (req.query.entityType) {
      filter.entityType = req.query.entityType;
    }
    // Optional date range filters
    if (req.query.from || req.query.to) {
      filter.at = {};
      if (req.query.from) filter.at.$gte = new Date(req.query.from);
      if (req.query.to) filter.at.$lte = new Date(req.query.to);
    }
  }

  const [items, total] = await Promise.all([
    AuditLog.find(filter)
      .sort({ at: -1 })
      .skip(skip)
      .limit(limit)
      .populate('actor', 'name role email phone')
      .lean(),
    AuditLog.countDocuments(filter),
  ]);

  // Transform items to include summary field explicitly
  const transformedItems = items.map(item => ({
    _id: item._id,
    action: item.action,
    summary: item.summary || deriveSummaryFromAction(item.action),
    entityType: item.entityType,
    entityId: item.entityId,
    actor: item.actor,
    ip: item.ip,
    userAgent: item.userAgent,
    at: item.at,
    before: item.before,
    after: item.after,
  }));

  res.json({
    success: true,
    data: {
      items: transformedItems,
      meta: paginationMeta(total, page, limit),
    },
  });
});

/**
 * Derives a summary from action if not stored.
 * This provides backward compatibility for existing audit logs without summary.
 */
function deriveSummaryFromAction(action) {
  const actionSummaries = {
    'member.created': 'Created new member',
    'member.updated': 'Updated member profile',
    'member.deactivated': 'Deactivated member',
    'member.photo_updated': 'Updated member photo',
    'member.role_updated': 'Updated member role',
    'member.status_updated': 'Updated member portal access',
    'member.password_reset': 'Reset member password',
    'savings.recorded': 'Recorded manual savings entry',
    'savings.generated': 'Generated savings dues',
    'savings.paid': 'Recorded savings payment',
    'savings.verified': 'Verified payment slip',
    'approval.created': 'Created approval request',
    'approval.decided': 'Decided on approval request',
    'approval.cancelled': 'Cancelled approval request',
    'expense.created': 'Created expense request',
    'expense.updated': 'Updated expense request',
    'expense.deleted': 'Deleted expense request',
    'document.uploaded': 'Uploaded document',
    'document.deleted': 'Deleted document',
    'role.created': 'Created new role',
    'role.updated': 'Updated role',
    'role.deleted': 'Deleted role',
    'scheme.created': 'Created new scheme',
    'scheme.updated': 'Updated scheme',
    'scheme.deleted': 'Deleted scheme',
    'notification.created': 'Created notification',
    'notification.read': 'Marked notification as read',
    'upload.uploaded': 'Uploaded file',
    'cron.triggered': 'Triggered cron job',
    'auth.login': 'User logged in',
    'auth.logout': 'User logged out',
    'auth.password_changed': 'Changed password',
    'kyc.submitted': 'Submitted KYC profile',
    'kyc.decided': 'Decided on KYC submission',
  };

  return actionSummaries[action] || action;
}

export default { list };