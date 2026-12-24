import mongoose from 'mongoose';
import Member from '../models/Member.js';
import User from '../models/User.js';
import SavingsAccount from '../models/SavingsAccount.js';
import MemberSavingsAccount from '../models/MemberSavingsAccount.js';
import SavingsDue from '../models/SavingsDue.js';
import Payment from '../models/Payment.js';
import SavingsTransaction from '../models/SavingsTransaction.js';
import SavingsReminder from '../models/SavingsReminder.js';
import SchemeEnrollment from '../models/SchemeEnrollment.js';
import Document from '../models/Document.js';
import ApprovalRequest from '../models/ApprovalRequest.js';
import Notification from '../models/Notification.js';
import DeletionBatch from '../models/DeletionBatch.js';
import { assertSuperAdmin } from '../utils/recordRoles.js';
import { getRecordEntity } from '../utils/recordEntities.js';
import { withDeleted } from '../utils/softDeleteScope.js';
import ApiError from '../utils/ApiError.js';
import { writeAudit } from '../utils/audit.js';
import { recalculateAccountBalance } from '../services/savings.service.js';
import { SAVINGS_DUE_STATUS } from '../config/constants.js';
import { loadBatchDocuments } from './deletion/batchDocs.service.js';

const COLLECTION_KEYS = Object.freeze([
  'members',
  'savingsAccounts',
  'memberSavingsAccounts',
  'savingsTransactions',
  'payments',
  'savingsDues',
  'savingsReminders',
  'schemeEnrollments',
  'documents',
  'approvalRequests',
  'notifications',
  'users',
]);

const MODEL_BY_KEY = Object.freeze({
  members: Member,
  savingsAccounts: SavingsAccount,
  memberSavingsAccounts: MemberSavingsAccount,
  savingsTransactions: SavingsTransaction,
  payments: Payment,
  savingsDues: SavingsDue,
  savingsReminders: SavingsReminder,
  schemeEnrollments: SchemeEnrollment,
  documents: Document,
  approvalRequests: ApprovalRequest,
  notifications: Notification,
});

function idsOf(docs) {
  return docs.map((doc) => doc._id);
}

function countsFromRestored(docs, usersReEnabled) {
  const counts = {
    members: 0,
    users: 0,
    savingsAccounts: 0,
    savingsTransactions: 0,
    payments: 0,
    savingsDues: 0,
    memberSavingsAccounts: 0,
    savingsReminders: 0,
    schemeEnrollments: 0,
    documents: 0,
    approvalRequests: 0,
    notifications: 0,
    expenses: 0,
    schemes: 0,
  };
  for (const key of COLLECTION_KEYS) {
    if (key === 'users') {
      counts.users = usersReEnabled;
    } else {
      counts[key] = (docs[key] || []).length;
    }
  }
  return counts;
}

async function clearFlags(docs, batch, session) {
  for (const key of COLLECTION_KEYS) {
    if (key === 'users') continue;
    const model = MODEL_BY_KEY[key];
    const ids = idsOf(docs[key] || []);
    if (!ids.length) continue;
    try {
      const result = await model.updateMany(
        { _id: { $in: ids }, deletionBatch: batch._id },
        {
          $set: {
            deletedAt: null,
            deletedBy: null,
            deletionBatch: null,
            deletedAsRoot: false,
          },
        },
        { ...withDeleted(), session },
      );
      if (result.matchedCount !== ids.length) {
        throw ApiError.conflict('Deletion batch is incomplete.', 'RESTORE_BATCH_INCOMPLETE');
      }
    } catch (error) {
      if (error.code === 11000) {
        throw ApiError.conflict(
          'Restoring would create a duplicate due schedule.',
          'RESTORE_DUE_CONFLICT',
        );
      }
      throw error;
    }
  }
}

/** Step 5: every restored core doc's parent refs must be active now or in this batch. */
async function validateParents(docs, batch, session) {
  const batchMemberIds = new Set(idsOf(docs.members || []).map(String));
  const batchMsaIds = new Set(idsOf(docs.memberSavingsAccounts || []).map(String));
  const batchAccountIds = new Set(idsOf(docs.savingsAccounts || []).map(String));
  const batchDueIds = new Set(idsOf(docs.savingsDues || []).map(String));

  const assertRef = async (Model, refs, activeLabel, batchIds, label) => {
    const values = [...refs].filter(Boolean);
    if (!values.length) return;
    const active = await Model.find({ _id: { $in: values } }).session(session);
    const activeIds = new Set(active.map((doc) => String(doc._id)));
    for (const ref of values) {
      if (!activeIds.has(ref) && !batchIds.has(ref)) {
        throw ApiError.conflict(`${label} is deleted or missing.`, 'RESTORE_PARENT_DELETED');
      }
    }
  };

  const memberRefs = new Set();
  for (const doc of [
    ...(docs.savingsAccounts || []),
    ...(docs.memberSavingsAccounts || []),
    ...(docs.savingsDues || []),
    ...(docs.payments || []),
    ...(docs.savingsTransactions || []),
    ...(docs.savingsReminders || []),
    ...(docs.schemeEnrollments || []),
    ...(docs.documents || []),
  ]) {
    if (doc.member) memberRefs.add(String(doc.member));
  }
  await assertRef(Member, memberRefs, 'member', batchMemberIds, 'Member');

  const msaRefs = new Set();
  for (const doc of docs.savingsDues || []) {
    if (doc.savingsAccount) msaRefs.add(String(doc.savingsAccount));
  }
  await assertRef(
    SavingsAccount,
    msaRefs,
    'savingsAccount',
    batchMsaIds,
    'Savings account',
  );

  const accountRefs = new Set();
  for (const doc of docs.savingsTransactions || []) {
    if (doc.account) accountRefs.add(String(doc.account));
  }
  await assertRef(
    SavingsAccount,
    accountRefs,
    'account',
    batchAccountIds,
    'Savings account',
  );

  const dueRefs = new Set();
  for (const doc of docs.payments || []) {
    if (doc.savingsDue) dueRefs.add(String(doc.savingsDue));
  }
  await assertRef(SavingsDue, dueRefs, 'savingsDue', batchDueIds, 'Savings due');
}

/** Step 6: due conflict check (duplicate keys within batch, or active due outside batch). */
async function checkDueConflicts(docs, session) {
  const dues = docs.savingsDues || [];
  const seen = new Set();
  const keys = [];
  for (const due of dues) {
    const key = {
      member: String(due.member),
      savingsAccount: due.savingsAccount ? String(due.savingsAccount) : null,
      savingsType: due.savingsType,
      period: due.period,
    };
    const kstr = JSON.stringify(key);
    if (seen.has(kstr)) {
      throw ApiError.conflict(
        'Restoring would create a duplicate due schedule.',
        'RESTORE_DUE_CONFLICT',
      );
    }
    seen.add(kstr);
    keys.push(key);
  }
  for (const key of keys) {
    const match = await SavingsDue.findOne(
      {
        member: key.member,
        savingsType: key.savingsType,
        period: key.period,
        ...(key.savingsAccount ? { savingsAccount: key.savingsAccount } : {}),
      },
      null,
      { session },
    );
    if (match) {
      throw ApiError.conflict(
        'Restoring would create a duplicate due schedule.',
        'RESTORE_DUE_CONFLICT',
      );
    }
  }
}

/** Step 9: recompute reconciled surviving active dues from batch.meta.reconciledDueIds. */
async function recomputeReconciledDues(docs, batch, session) {
  const batchDueIds = new Set(idsOf(docs.savingsDues || []).map(String));
  for (const dueId of batch.meta.reconciledDueIds || []) {
    if (batchDueIds.has(String(dueId))) continue;
    const due = await SavingsDue.findById(dueId).session(session);
    if (!due) continue;
    const latest = await SavingsTransaction.find({ savingsDue: due._id })
      .sort({ createdAt: 1, _id: 1 })
      .session(session);
    const latestPayment = latest[latest.length - 1] || null;
    const nextPaymentId = latestPayment ? latestPayment._id : null;
    const nextStatus = nextPaymentId ? SAVINGS_DUE_STATUS.PAID : SAVINGS_DUE_STATUS.DUE;
    const nextPaidAt = nextPaymentId ? latestPayment.paidAt || new Date() : null;
    const changed =
      String(due.payment || '') !== String(nextPaymentId || '') ||
      due.status !== nextStatus;
    if (changed) {
      due.payment = nextPaymentId;
      due.status = nextStatus;
      due.paidAt = nextPaidAt;
      await due.save({ session });
    }
  }
}

/** Step 10: recalculate active accounts touched by the restore. */
async function recalcTouchedAccounts(docs, batch, session) {
  const accountIds = new Set();
  for (const doc of docs.savingsAccounts || []) accountIds.add(String(doc._id));
  for (const doc of docs.savingsTransactions || []) {
    if (doc.account) accountIds.add(String(doc.account));
  }
  for (const id of batch.meta.touchedAccountIds || []) accountIds.add(String(id));
  const values = [...accountIds];
  if (!values.length) return;
  const active = await SavingsAccount.find({ _id: { $in: values } }).select('_id').session(session);
  for (const acct of active) {
    await recalculateAccountBalance(acct._id, session);
  }
}

/**
 * Restore a soft-deleted deletion root (and its whole batch) inside one
 * transaction. Returns `{ restored, root }`.
 */
export async function restoreEntity(entity, id, actor, req) {
  assertSuperAdmin(actor);
  const config = getRecordEntity(entity);
  if (!mongoose.isValidObjectId(id)) {
    throw ApiError.badRequest('Invalid record id.', 'INVALID_IDENTIFIER');
  }

  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      const Model = config.model;
      const root = await Model.findById(id, null, { ...withDeleted(), session });
      if (!root) {
        throw ApiError.notFound('Record not found.', config.notFoundCode);
      }
      if (root.deletedAt == null) {
        throw ApiError.conflict('Record is not deleted.', 'RECORD_NOT_DELETED');
      }
      if (root.deletedAsRoot !== true) {
        throw ApiError.conflict('Record is not a deletion root.', 'NOT_A_DELETION_ROOT');
      }

      const batch = await DeletionBatch.findById(root.deletionBatch);
      if (
        !batch ||
        batch.status !== 'deleted' ||
        batch.entity !== entity ||
        batch.rootModel !== config.modelName ||
        String(batch.rootId) !== String(root._id) ||
        String(root.deletionBatch) !== String(batch._id)
      ) {
        throw ApiError.conflict('Deletion batch unavailable.', 'DELETION_BATCH_UNAVAILABLE');
      }

      const { docs, users, missingCoreIds, missingUserIds } =
        await loadBatchDocuments(batch, session);
      if (missingCoreIds.length || missingUserIds.length) {
        throw ApiError.conflict('Deletion batch is incomplete.', 'RESTORE_BATCH_INCOMPLETE');
      }

      const now = new Date();
      const actorId = actor._id;

      await validateParents(docs, batch, session);
      await checkDueConflicts(docs, session);
      await clearFlags(docs, batch, session);

      const usersReEnabled = users.filter((u) => u.wasActive).length;
      for (const { doc, wasActive } of users) {
        if (wasActive) {
          await User.updateOne(
            { _id: doc._id },
            { $set: { isActive: true } },
            { session },
          );
        }
      }

      await recomputeReconciledDues(docs, batch, session);
      await recalcTouchedAccounts(docs, batch, session);

      const batchResult = await DeletionBatch.updateOne(
        { _id: batch._id, status: 'deleted' },
        { $set: { status: 'restored', restoredAt: now, restoredBy: actorId } },
      );
      if (batchResult.modifiedCount !== 1) {
        throw ApiError.conflict('Deletion batch unavailable.', 'DELETION_BATCH_UNAVAILABLE');
      }

      const restored = countsFromRestored(docs, usersReEnabled);
      const summary = `${config.singular} restored (${restored.payments} payment(s), ${restored.savingsTransactions} transaction(s), ${restored.savingsDues} due(s), ${restored.notifications} notification(s), ${restored.approvalRequests} approval request(s), ${restored.users} user(s)).`;
      await writeAudit({
        actor: actorId,
        action: `${config.singular}.restored`,
        entityType: config.modelName,
        entityId: root._id,
        before: root,
        summary,
        req,
        session,
      });

      result = {
        restored,
        root: {
          _id: root._id,
          entity: config.modelName,
          deletedAt: null,
          deletedAsRoot: false,
        },
      };
    });
  } finally {
    await session.endSession();
  }

  return result;
}

export default { restoreEntity };
