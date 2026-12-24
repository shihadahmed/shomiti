import { asyncHandler } from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import Member from '../models/Member.js';
import SavingsSettings from '../models/SavingsSettings.js';
import { isSuperAdmin } from '../utils/recordRoles.js';
import {
  getMemberAccounts,
  getActiveAccounts,
  applyForAdditionalAccount,
  approveAccount,
  rejectAccount,
  getPendingApplications,
  getApplicationById,
} from '../services/member-savings-account.service.js';

/**
 * GET /savings/my/accounts
 * Get current member's savings accounts
 */
export const getMyAccounts = asyncHandler(async (req, res) => {
  // Resolve memberId: prefer direct link, fallback to reverse lookup
  let memberId = req.user.memberId;
  if (!memberId) {
    const member = await Member.findOne({ userId: req.user._id }).select('_id').lean();
    if (member) memberId = member._id;
  }

  // Always fetch active settings for display (direct query)
  const activeSettings = await SavingsSettings.findOne({ status: 'active' }).sort({ year: -1 }).lean();

  if (!memberId) {
    return res.json({
      success: true,
      data: {
        items: [],
        activeAccounts: [],
        activeSettings,
        noMemberProfile: true,
      },
    });
  }

  const accounts = await getMemberAccounts(memberId, req.user, req, {
    includeDeletedRoots: isSuperAdmin(req.user),
  });
  const activeAccounts = await getActiveAccounts(memberId);

  res.json({
    success: true,
    data: {
      items: accounts,
      activeAccounts,
      activeSettings,
    },
  });
});

/**
 * POST /savings/my/accounts
 * Member applies for an additional savings account
 */
export const applyForAccount = asyncHandler(async (req, res) => {
  // Resolve memberId: prefer direct link, fallback to reverse lookup
  let memberId = req.user.memberId;
  if (!memberId) {
    const member = await Member.findOne({ userId: req.user._id }).select('_id').lean();
    if (member) memberId = member._id;
  }

  if (!memberId) {
    throw ApiError.forbidden('Your account is not linked to a member.', 'MEMBER_NOT_LINKED');
  }

  const { startPeriod, note } = req.body;

  if (!startPeriod) {
    throw ApiError.badRequest('Start period is required.', 'START_PERIOD_REQUIRED');
  }

  // Validate YYYY-MM format
  if (!/^\d{4}-\d{2}$/.test(startPeriod)) {
    throw ApiError.badRequest('Start period must be in YYYY-MM format.', 'INVALID_PERIOD');
  }

  const account = await applyForAdditionalAccount(memberId, { startPeriod, note }, req.user, req);

  res.status(201).json({
    success: true,
    data: account,
    message: 'Application submitted successfully. It will be reviewed by the administration.',
  });
});

/**
 * GET /savings/account-requests
 * Admin/Staff: List pending savings account applications with pagination
 */
export const listApplications = asyncHandler(async (req, res) => {
  const { page = 1, limit = 20, search = '' } = req.query;

  const result = await getPendingApplications({
    page: Number(page),
    limit: Number(limit),
    search,
    actor: req.user,
  });

  res.json({
    success: true,
    data: result,
  });
});

/**
 * GET /savings/account-requests/:id
 * Admin/Staff: Get single application details
 */
export const getApplication = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const application = await getApplicationById(id, req.user);

  if (!application) {
    throw ApiError.notFound('Application not found.', 'APPLICATION_NOT_FOUND');
  }

  res.json({
    success: true,
    data: application,
  });
});

/**
 * PATCH /savings/account-requests/:id/approve
 * Admin/Staff: Approve a pending savings account application
 */
export const approveApplication = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const account = await approveAccount(id, req.user, req);

  res.json({
    success: true,
    data: account,
    message: 'Savings account application approved successfully.',
  });
});

/**
 * PATCH /savings/account-requests/:id/reject
 * Admin/Staff: Reject a pending savings account application
 */
export const rejectApplication = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { rejectionReason } = req.body;

  if (!rejectionReason || !rejectionReason.trim()) {
    throw ApiError.badRequest('Rejection reason is required.', 'REJECTION_REASON_REQUIRED');
  }

  const account = await rejectAccount(id, { rejectionReason: rejectionReason.trim() }, req.user, req);

  res.json({
    success: true,
    data: account,
    message: 'Savings account application rejected.',
  });
});

export default {
  getMyAccounts,
  applyForAccount,
  listApplications,
  getApplication,
  approveApplication,
  rejectApplication,
};