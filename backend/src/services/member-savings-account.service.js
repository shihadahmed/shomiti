import mongoose from 'mongoose';
import Member from '../models/Member.js';
import MemberSavingsAccount from '../models/MemberSavingsAccount.js';
import SavingsSettings from '../models/SavingsSettings.js';
import ApiError from '../utils/ApiError.js';
import { periodOf, listMonthlyPeriods } from './monthly-savings.service.js';
import { writeAudit } from '../utils/audit.js';
import { SAVINGS_TYPES, MEMBER_SAVINGS_ACCOUNT_STATUS, ROLES } from '../config/constants.js';
import { rootScopeFor, withDeleted } from '../utils/softDeleteScope.js';
import { isSuperAdmin } from '../utils/recordRoles.js';
import { findSortedWithDeletedRoots } from './deletion/managementList.service.js';

function assertObjectId(id, label) {
  if (!mongoose.isValidObjectId(id)) {
    throw ApiError.badRequest(`Invalid ${label} id.`, 'INVALID_IDENTIFIER');
  }
}

/**
 * Get the default start period for a member's first savings account.
 * Uses the member's join date, or the global savings start period from settings if configured.
 */
export async function getDefaultStartPeriod(member) {
  const joinPeriod = periodOf(member.joinDate || member.createdAt || new Date());

  // Check if there's a global savings start period configured
  const settings = await SavingsSettings.findOne({ status: 'active' }).sort({ year: -1 }).lean();
  if (settings?.savingsStartPeriod) {
    const globalStartPeriod = settings.savingsStartPeriod;
    // If member joined before global start period, use join period
    // If member joined after, use global start period
    if (joinPeriod < globalStartPeriod) {
      return joinPeriod;
    }
    return globalStartPeriod;
  }

  return joinPeriod;
}

/**
 * Get the active SavingsSettings configuration for display purposes.
 */
export async function getActiveSavingsSettings() {
  return SavingsSettings.findOne({ status: 'active' }).sort({ year: -1 }).lean();
}

/**
 * Ensure a default savings account (accountNumber=1) exists for the member.
 * Creates it if it doesn't exist.
 */
export async function ensureDefaultAccount(memberId, actor, req) {
  assertObjectId(memberId, 'member');

  const member = await Member.findById(memberId);
  if (!member) {
    throw ApiError.notFound('Member not found.', 'MEMBER_NOT_FOUND');
  }

  // Active lookup first: if an active account exists, return it.
  const existingAccount = await MemberSavingsAccount.findOne({
    member: memberId,
    status: MEMBER_SAVINGS_ACCOUNT_STATUS.APPROVED,
  });
  if (existingAccount) {
    return MemberSavingsAccount.findOne({ member: memberId })
      .sort({ accountNumber: 1 })
      .lean();
  }

  // No active account: compute next number from all rows (including deleted),
  // then create the default approved account.
  const maxAccount = await MemberSavingsAccount.findOne(
    { member: memberId },
    null,
    { ...withDeleted() },
  )
    .sort({ accountNumber: -1 })
    .select('accountNumber')
    .lean();
  const nextNumber = (maxAccount?.accountNumber || 0) + 1;

  const startPeriod = await getDefaultStartPeriod(member);

  const account = await MemberSavingsAccount.create({
    member: memberId,
    accountNumber: nextNumber,
    startPeriod,
    status: MEMBER_SAVINGS_ACCOUNT_STATUS.APPROVED,
    note: 'Default savings account created automatically',
    createdBy: actor?._id,
  });

  await writeAudit({
    actor: actor._id,
    action: 'member_savings_account.default_created',
    entityType: 'MemberSavingsAccount',
    entityId: account._id,
    after: {
      accountNumber: account.accountNumber,
      member: String(account.member),
      startPeriod: account.startPeriod,
      status: account.status,
    },
    req,
  });

  return account;
}

/**
 * Get all savings accounts for a member, ensuring default account exists.
 */
export async function getMemberAccounts(memberId, actor, req, { includeDeletedRoots = false } = {}) {
  assertObjectId(memberId, 'member');

  // Ensure default account exists
  await ensureDefaultAccount(memberId, actor, req);

  if (includeDeletedRoots && !isSuperAdmin(actor)) {
    throw ApiError.forbidden('Role not allowed.', 'ROLE_NOT_ALLOWED');
  }

  if (includeDeletedRoots) {
    return findSortedWithDeletedRoots({
      model: MemberSavingsAccount,
      match: { member: memberId },
      sort: { accountNumber: 1 },
      actor,
      populate: [{ path: 'deletedBy', select: 'name role' }],
    });
  }

  return MemberSavingsAccount.find({
    member: memberId,
    status: MEMBER_SAVINGS_ACCOUNT_STATUS.APPROVED,
  })
    .sort({ accountNumber: 1 })
    .lean();
}

/**
 * Get only approved (active) savings accounts for a member.
 */
export async function getActiveAccounts(memberId) {
  assertObjectId(memberId, 'member');
  return MemberSavingsAccount.find({
    member: memberId,
    status: MEMBER_SAVINGS_ACCOUNT_STATUS.APPROVED,
  }).sort({ accountNumber: 1 }).lean();
}

/**
 * Get a single savings account by ID.
 */
export async function getAccountById(accountId) {
  assertObjectId(accountId, 'account');
  return MemberSavingsAccount.findById(accountId).lean();
}

/**
 * Member applies for an additional savings account.
 * Prevents submitting if a pending application already exists.
 */
export async function applyForAdditionalAccount(memberId, { startPeriod, note }, actor, req) {
  assertObjectId(memberId, 'member');

  // Validate startPeriod format (YYYY-MM)
  if (!startPeriod || !/^\d{4}-\d{2}$/.test(startPeriod)) {
    throw ApiError.badRequest('Start period must be in YYYY-MM format.', 'INVALID_PERIOD');
  }

  // Check if period is not in the future
  const currentPeriod = periodOf(new Date());
  if (startPeriod > currentPeriod) {
    throw ApiError.badRequest('Start period cannot be in the future.', 'FUTURE_PERIOD_NOT_ALLOWED');
  }

  // Check if member already has a pending application (active scope only;
  // deleted pending apps do not block a new application).
  const pendingApp = await MemberSavingsAccount.findOne({
    member: memberId,
    status: MEMBER_SAVINGS_ACCOUNT_STATUS.PENDING,
  });
  if (pendingApp) {
    throw ApiError.conflict('You already have a pending application. Please wait for it to be reviewed.', 'PENDING_APPLICATION_EXISTS');
  }

  // Determine the next account number from all rows including deleted.
  const maxAccount = await MemberSavingsAccount.findOne(
    { member: memberId },
    null,
    { ...withDeleted() },
  )
    .sort({ accountNumber: -1 })
    .select('accountNumber')
    .lean();
  const accountNumber = (maxAccount?.accountNumber || 0) + 1;

  const account = await MemberSavingsAccount.create({
    member: memberId,
    accountNumber,
    startPeriod,
    note: note || '',
    status: MEMBER_SAVINGS_ACCOUNT_STATUS.PENDING,
    createdBy: actor._id,
  });

  await writeAudit({
    actor: actor._id,
    action: 'member_savings_account.applied',
    entityType: 'MemberSavingsAccount',
    entityId: account._id,
    after: {
      accountNumber: account.accountNumber,
      member: String(account.member),
      startPeriod: account.startPeriod,
      note: account.note,
      status: account.status,
    },
    req,
  });

  return account;
}

/**
 * Admin approves a pending savings account application.
 */
export async function approveAccount(accountId, actor, req) {
  assertObjectId(accountId, 'account');

  const account = await MemberSavingsAccount.findById(accountId);
  if (!account) {
    throw ApiError.notFound('Savings account application not found.', 'ACCOUNT_NOT_FOUND');
  }

  if (account.status !== MEMBER_SAVINGS_ACCOUNT_STATUS.PENDING) {
    throw ApiError.conflict('This application has already been processed.', 'ALREADY_PROCESSED');
  }

  const before = { ...account.toObject() };

  account.status = MEMBER_SAVINGS_ACCOUNT_STATUS.APPROVED;
  account.reviewedBy = actor._id;
  account.reviewedAt = new Date();
  await account.save();

  await writeAudit({
    actor: actor._id,
    action: 'member_savings_account.approved',
    entityType: 'MemberSavingsAccount',
    entityId: account._id,
    before: { status: before.status },
    after: { status: account.status, reviewedBy: String(account.reviewedBy), reviewedAt: account.reviewedAt },
    req,
  });

  return account;
}

/**
 * Admin rejects a pending savings account application.
 */
export async function rejectAccount(accountId, { rejectionReason }, actor, req) {
  assertObjectId(accountId, 'account');

  if (!rejectionReason || !rejectionReason.trim()) {
    throw ApiError.badRequest('Rejection reason is required.', 'REJECTION_REASON_REQUIRED');
  }

  const account = await MemberSavingsAccount.findById(accountId);
  if (!account) {
    throw ApiError.notFound('Savings account application not found.', 'ACCOUNT_NOT_FOUND');
  }

  if (account.status !== MEMBER_SAVINGS_ACCOUNT_STATUS.PENDING) {
    throw ApiError.conflict('This application has already been processed.', 'ALREADY_PROCESSED');
  }

  const before = { ...account.toObject() };

  account.status = MEMBER_SAVINGS_ACCOUNT_STATUS.REJECTED;
  account.reviewedBy = actor._id;
  account.reviewedAt = new Date();
  account.rejectionReason = rejectionReason.trim();
  await account.save();

  await writeAudit({
    actor: actor._id,
    action: 'member_savings_account.rejected',
    entityType: 'MemberSavingsAccount',
    entityId: account._id,
    before: { status: before.status },
    after: {
      status: account.status,
      reviewedBy: String(account.reviewedBy),
      reviewedAt: account.reviewedAt,
      rejectionReason: account.rejectionReason,
    },
    req,
  });

  return account;
}

/**
 * Get paginated list of pending applications for admin review.
 */
export async function getPendingApplications({ page = 1, limit = 20, search = '', actor = null } = {}) {
  const skip = (page - 1) * limit;
  const options = rootScopeFor(actor);
  const memberMatch = isSuperAdmin(actor)
    ? { $expr: { $eq: ['$_id', '$$memberId'] }, $or: [{ deletedAt: null }, { deletedAsRoot: true }] }
    : { $expr: { $eq: ['$_id', '$$memberId'] }, deletedAt: null };

  const matchStage = { status: MEMBER_SAVINGS_ACCOUNT_STATUS.PENDING };

  let pipeline = [
    { $match: matchStage },
    {
      $lookup: {
        from: 'members',
        let: { memberId: '$member' },
        pipeline: [{ $match: memberMatch }],
        as: 'memberDoc',
      },
    },
    { $unwind: { path: '$memberDoc', preserveNullAndEmptyArrays: true } },
  ];

  if (search) {
    const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    pipeline.push({
      $match: {
        $or: [
          { 'memberDoc.fullName': { $regex: escaped, $options: 'i' } },
          { 'memberDoc.fullNameBn': { $regex: escaped, $options: 'i' } },
          { 'memberDoc.code': { $regex: escaped, $options: 'i' } },
          { 'memberDoc.phone': { $regex: escaped, $options: 'i' } },
        ],
      },
    });
  }

  pipeline.push(
    { $addFields: { __deletedRank: { $cond: [{ $eq: ['$memberDoc.deletedAt', null] }, 0, 1] } } },
    { $sort: { __deletedRank: 1, createdAt: -1 } },
    { $skip: skip },
    { $limit: limit },
    {
      $project: {
        _id: 1,
        accountNumber: 1,
        startPeriod: 1,
        note: 1,
        status: 1,
        createdAt: 1,
        deletedAt: 1,
        deletedBy: 1,
        deletionBatch: 1,
        deletedAsRoot: 1,
        createdBy: 1,
        member: {
          _id: '$memberDoc._id',
          code: '$memberDoc.code',
          fullName: '$memberDoc.fullName',
          fullNameBn: '$memberDoc.fullNameBn',
          phone: '$memberDoc.phone',
        },
      },
    },
  );

  const [items, total] = await Promise.all([
    MemberSavingsAccount.aggregate(pipeline, options),
    MemberSavingsAccount.countDocuments(matchStage),
  ]);

  const populated = await MemberSavingsAccount.populate(
    items,
    [{ path: 'deletedBy', select: 'name role', options }],
  );

  return {
    items: populated,
    meta: {
      page: Number(page),
      limit: Number(limit),
      total,
      pages: Math.ceil(total / limit),
    },
  };
}

/**
 * Get a single application by ID with member details.
 */
export async function getApplicationById(accountId, actor = null) {
  assertObjectId(accountId, 'account');
  const options = rootScopeFor(actor);
  const memberMatch = isSuperAdmin(actor)
    ? { $expr: { $eq: ['$_id', '$$memberId'] }, $or: [{ deletedAt: null }, { deletedAsRoot: true }] }
    : { $expr: { $eq: ['$_id', '$$memberId'] }, deletedAt: null };

  const result = await MemberSavingsAccount.aggregate(
    [
      { $match: { _id: new mongoose.Types.ObjectId(accountId), status: MEMBER_SAVINGS_ACCOUNT_STATUS.PENDING } },
      {
        $lookup: {
          from: 'members',
          let: { memberId: '$member' },
          pipeline: [{ $match: memberMatch }],
          as: 'memberDoc',
        },
      },
      { $unwind: { path: '$memberDoc', preserveNullAndEmptyArrays: true } },
      {
        $project: {
          _id: 1,
          accountNumber: 1,
          startPeriod: 1,
          note: 1,
          status: 1,
          rejectionReason: 1,
          reviewedBy: 1,
          reviewedAt: 1,
          createdAt: 1,
          deletedAt: 1,
          deletedBy: 1,
          deletionBatch: 1,
          deletedAsRoot: 1,
          createdBy: 1,
          member: {
            _id: '$memberDoc._id',
            code: '$memberDoc.code',
            fullName: '$memberDoc.fullName',
            fullNameBn: '$memberDoc.fullNameBn',
            phone: '$memberDoc.phone',
          },
        },
      },
    ],
    options,
  );

  const [doc] = result;
  if (!doc) return null;
  const populated = await MemberSavingsAccount.populate(
    [doc],
    [{ path: 'deletedBy', select: 'name role', options }],
  );
  return populated[0] || null;
}

export default {
  getDefaultStartPeriod,
  getActiveSavingsSettings,
  ensureDefaultAccount,
  getMemberAccounts,
  getActiveAccounts,
  getAccountById,
  applyForAdditionalAccount,
  approveAccount,
  rejectAccount,
  getPendingApplications,
  getApplicationById,
};