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
import { assertSoftDeleteActor } from '../utils/recordRoles.js';
import { getRecordEntity } from '../utils/recordEntities.js';
import { ROLES } from '../config/constants.js';
import ApiError from '../utils/ApiError.js';
import { writeAudit } from '../utils/audit.js';
import {
  createCounts,
  idsOf,
  uniqueDocs,
  uniqueIds,
  uniqueText,
  collectPaymentFiles,
  collectMemberFiles,
  collectDocumentFiles,
  collectEntryDocs,
  collectMemberSavingsAccountChain,
  collectDueLinkedEntries,
  planDueReconciliation,
  recalcAccounts,
  findLinkedNotifications,
} from './deletion/deletionHelpers.js';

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

// The collection key that holds the batch root for each entity. The root is
// counted in `deleted` and recorded in `affected`, but marked separately with
// deletedAsRoot: true rather than via the collection updateMany.
const ROOT_COLLECTION_KEY = Object.freeze({
  members: 'members',
  'savings-accounts': 'savingsAccounts',
  'member-savings-accounts': 'memberSavingsAccounts',
  payments: 'payments',
  'savings-transactions': 'savingsTransactions',
  'savings-dues': 'savingsDues',
});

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
  users: User,
});

function emptyClaim() {
  return {
    collectionIds: Object.fromEntries(COLLECTION_KEYS.map((k) => [k, []])),
    userEntries: [],
    dueReconciliation: { orphanDueIds: [], repoints: [] },
    notificationParams: { paymentIds: [], receiptNos: [], dueIds: [] },
    approvalIds: [],
    recalcAccountIds: [],
    files: [],
  };
}

function countsFromClaim(claim) {
  const counts = createCounts();
  for (const key of COLLECTION_KEYS) {
    if (key === 'users') {
      counts.users = claim.userEntries.length;
    } else {
      counts[key] = claim.collectionIds[key].length;
    }
  }
  return counts;
}

async function markCollection(model, ids, session, now, actorId, batchId) {
  if (!ids.length) return;
  const result = await model.updateMany(
    { _id: { $in: ids }, deletedAt: null },
    {
      $set: {
        deletedAt: now,
        deletedBy: actorId,
        deletionBatch: batchId,
        deletedAsRoot: false,
      },
    },
    { session },
  );
  if (result.modifiedCount !== ids.length) {
    throw ApiError.conflict('Record changed during delete; please retry.', 'CONCURRENT_MODIFICATION');
  }
}

async function markRoot(model, rootId, session, now, actorId, batchId) {
  const result = await model.updateOne(
    { _id: rootId, deletedAt: null },
    {
      $set: {
        deletedAt: now,
        deletedBy: actorId,
        deletionBatch: batchId,
        deletedAsRoot: true,
      },
    },
    { session },
  );
  if (result.modifiedCount !== 1) {
    throw ApiError.conflict('Record changed during delete; please retry.', 'CONCURRENT_MODIFICATION');
  }
}

async function applyRepoints(repoints, session) {
  for (const { due, nextPaymentId, nextStatus, nextPaidAt, changed } of repoints) {
    if (!changed) continue;
    const result = await SavingsDue.updateOne(
      { _id: due._id, deletedAt: null },
      { $set: { payment: nextPaymentId, status: nextStatus, paidAt: nextPaidAt } },
      { session },
    );
    if (result.modifiedCount !== 1) {
      throw ApiError.conflict('Record changed during delete; please retry.', 'CONCURRENT_MODIFICATION');
    }
  }
}

function rootPayload(root, entity, now) {
  return {
    _id: root._id,
    entity,
    deletedAt: now,
    deletedAsRoot: true,
  };
}

/** Handler for a savings-transactions root. */
async function handleSavingsTransaction({ root, session }) {
  const claim = emptyClaim();
  const { payments, txns } = await collectEntryDocs({
    memberId: root.member || null,
    seedTxnIds: [root._id],
    seedPaymentIds: root.payment ? [root.payment] : [],
    session,
    includeDeleted: true,
    claimableOnly: true,
  });
  const allTxns = uniqueDocs([root], txns);
  const paymentIds = idsOf(payments);
  const txnIds = idsOf(allTxns);
  const dueIds = uniqueIds([
    root.savingsDue,
    ...allTxns.map((doc) => doc.savingsDue),
    ...payments.map((payment) => payment.savingsDue),
  ]);
  const { orphans, repoints } = await planDueReconciliation({
    dueIds,
    removedPaymentIds: paymentIds,
    removedTxnIds: txnIds,
    session,
  });
  const orphanDueIds = idsOf(orphans);
  const cascadeDueIds = uniqueIds(dueIds);
  const approvalDocs = await ApprovalRequest.find({
    entityType: 'savings_due',
    entityId: { $in: cascadeDueIds },
  }).session(session);
  const approvalIds = idsOf(approvalDocs);
  const notificationParams = {
    paymentIds,
    receiptNos: uniqueText(
      [...payments.map((p) => p.receiptNo), ...allTxns.map((t) => t.receiptNo)],
      true,
    ),
    dueIds: orphanDueIds,
  };
  const notificationDocs = await findLinkedNotifications(notificationParams, session);
  const notificationIds = idsOf(notificationDocs);
  const recalcAccountIds = uniqueIds(allTxns.map((txn) => txn.account));
  const files = [];
  for (const payment of payments) collectPaymentFiles(payment, files);

  // The root txn is included (counted + recorded), marked separately below.
  claim.collectionIds.savingsTransactions = txnIds;
  claim.collectionIds.payments = paymentIds;
  claim.collectionIds.savingsDues = orphanDueIds;
  claim.collectionIds.approvalRequests = approvalIds;
  claim.collectionIds.notifications = notificationIds;
  claim.dueReconciliation = { orphanDueIds, repoints };
  claim.notificationParams = notificationParams;
  claim.approvalIds = approvalIds;
  claim.recalcAccountIds = recalcAccountIds;
  claim.files = files;
  return claim;
}

/** Handler for a payments root. */
async function handlePayment({ root, session }) {
  const claim = emptyClaim();
  const { payments, txns } = await collectEntryDocs({
    memberId: root.member || null,
    seedPaymentIds: [root._id],
    seedTxnIds: root.transaction ? [root.transaction] : [],
    session,
    includeDeleted: true,
    claimableOnly: true,
  });
  const allPayments = uniqueDocs([root], payments);
  const paymentIds = idsOf(allPayments);
  const txnIds = idsOf(txns);
  const dueIds = uniqueIds([
    root.savingsDue,
    ...allPayments.map((doc) => doc.savingsDue),
    ...txns.map((doc) => doc.savingsDue),
  ]);
  const { orphans, repoints } = await planDueReconciliation({
    dueIds,
    removedPaymentIds: paymentIds,
    removedTxnIds: txnIds,
    session,
  });
  const orphanDueIds = idsOf(orphans);
  const cascadeDueIds = uniqueIds(dueIds);
  const approvalDocs = await ApprovalRequest.find({
    entityType: 'savings_due',
    entityId: { $in: cascadeDueIds },
  }).session(session);
  const approvalIds = idsOf(approvalDocs);
  const notificationParams = {
    paymentIds,
    receiptNos: uniqueText(
      [...allPayments.map((p) => p.receiptNo), ...txns.map((t) => t.receiptNo)],
      true,
    ),
    dueIds: orphanDueIds,
  };
  const notificationDocs = await findLinkedNotifications(notificationParams, session);
  const notificationIds = idsOf(notificationDocs);
  const recalcAccountIds = uniqueIds(txns.map((txn) => txn.account));
  const files = [];
  for (const payment of allPayments) collectPaymentFiles(payment, files);

  claim.collectionIds.payments = paymentIds;
  claim.collectionIds.savingsTransactions = txnIds;
  claim.collectionIds.savingsDues = orphanDueIds;
  claim.collectionIds.approvalRequests = approvalIds;
  claim.collectionIds.notifications = notificationIds;
  claim.dueReconciliation = { orphanDueIds, repoints };
  claim.notificationParams = notificationParams;
  claim.approvalIds = approvalIds;
  claim.recalcAccountIds = recalcAccountIds;
  claim.files = files;
  return claim;
}

/** Handler for a savings-dues root. */
async function handleSavingsDue({ root, session }) {
  const claim = emptyClaim();
  const { linkedPayments, linkedTxns, paymentsToTake, txnsToTake } =
    await collectDueLinkedEntries({ due: root, session, includeDeleted: true, claimableOnly: true });
  const paymentsToDelete = paymentsToTake;
  const txnsToDelete = txnsToTake;
  const paymentIds = idsOf(paymentsToDelete);
  const txnIds = idsOf(txnsToDelete);
  const approvalDocs = await ApprovalRequest.find({
    entityType: 'savings_due',
    entityId: root._id,
  }).session(session);
  const approvalIds = idsOf(approvalDocs);
  const notificationParams = {
    paymentIds,
    receiptNos: uniqueText(
      [...paymentsToDelete.map((p) => p.receiptNo), ...txnsToDelete.map((t) => t.receiptNo)],
      true,
    ),
    dueIds: [root._id],
  };
  const notificationDocs = await findLinkedNotifications(notificationParams, session);
  const notificationIds = idsOf(notificationDocs);
  const recalcAccountIds = uniqueIds(txnsToDelete.map((txn) => txn.account));
  const files = [];
  for (const payment of paymentsToDelete) collectPaymentFiles(payment, files);

  claim.collectionIds.payments = paymentIds;
  claim.collectionIds.savingsTransactions = txnIds;
  claim.collectionIds.savingsDues = [root._id];
  claim.collectionIds.approvalRequests = approvalIds;
  claim.collectionIds.notifications = notificationIds;
  claim.dueReconciliation = { orphanDueIds: [], repoints: [] };
  claim.notificationParams = notificationParams;
  claim.approvalIds = approvalIds;
  claim.recalcAccountIds = recalcAccountIds;
  claim.files = files;
  return claim;
}

/** Handler for a members root. */
async function handleMember({ root, session, actor }) {
  const claim = emptyClaim();
  const linkedUsers = await User.find({
    $or: [{ _id: root.userId }, { memberId: root._id }],
  }).session(session);
  const linkedUserIds = uniqueIds(linkedUsers.map((u) => u._id));

  // Guards before creating the batch.
  if (linkedUsers.some((user) => String(user._id) === String(actor._id))) {
    throw ApiError.badRequest(
      'You cannot soft delete your own member record.',
      'SELF_DELETION_FORBIDDEN',
    );
  }
  if (linkedUsers.some((user) => user.role === ROLES.SUPER_ADMIN)) {
    throw ApiError.badRequest(
      'Cannot soft delete a member linked to a Super Admin user.',
      'SUPER_ADMIN_DELETE_FORBIDDEN',
    );
  }

  const userEntries = linkedUsers.map((user) => ({
    user: user._id,
    wasActive: Boolean(user.isActive),
  }));

  const accounts = await SavingsAccount.find({ member: root._id }).session(session);
  const memberAccounts = await MemberSavingsAccount.find({ member: root._id }).session(session);
  const dues = await SavingsDue.find({ member: root._id }).session(session);
  const payments = await Payment.find({ member: root._id }).session(session);
  const txns = await SavingsTransaction.find({ member: root._id }).session(session);
  const reminders = await SavingsReminder.find({ member: root._id }).session(session);
  const enrollments = await SchemeEnrollment.find({ member: root._id }).session(session);
  const documents = await Document.find({
    $or: [{ member: root._id }, { mentionedMember: root._id }],
  }).session(session);
  const dueIds = idsOf(dues);

  const files = [];
  collectMemberFiles(root, files);
  for (const document of documents) collectDocumentFiles(document, files);
  for (const payment of payments) collectPaymentFiles(payment, files);

  const accountIds = uniqueIds([
    ...accounts.map((a) => a._id),
    ...memberAccounts.map((a) => a._id),
  ]);
  const receiptNos = uniqueText([
    ...payments.map((p) => p.receiptNo),
    ...txns.map((t) => t.receiptNo),
  ], true);

  const approvalDocs = await ApprovalRequest.find({
    entityType: 'savings_due',
    entityId: { $in: dueIds },
  }).session(session);
  const approvalIds = idsOf(approvalDocs);
  const notificationParams = {
    paymentIds: idsOf(payments),
    receiptNos,
    dueIds,
    userIds: linkedUserIds,
    documentIds: idsOf(documents),
    memberIds: [root._id],
    memberCodes: [String(root._id), root.code],
    accountIds,
  };
  const notificationDocs = await findLinkedNotifications(notificationParams, session);
  const notificationIds = idsOf(notificationDocs);

  // Deactivate linked active users (soft delete rolls back linked portal state).
  for (const user of linkedUsers) {
    if (Boolean(user.isActive)) {
      await User.updateOne(
        { _id: user._id, isActive: true },
        { $set: { isActive: false }, $inc: { tokenVersion: 1 } },
        { session },
      );
    }
  }

  claim.collectionIds.members = [root._id];
  claim.collectionIds.savingsAccounts = idsOf(accounts).filter(
    (id) => String(id) !== String(root._id),
  );
  claim.collectionIds.memberSavingsAccounts = idsOf(memberAccounts);
  claim.collectionIds.savingsDues = dueIds;
  claim.collectionIds.payments = idsOf(payments);
  claim.collectionIds.savingsTransactions = idsOf(txns);
  claim.collectionIds.savingsReminders = idsOf(reminders);
  claim.collectionIds.schemeEnrollments = idsOf(enrollments);
  claim.collectionIds.documents = idsOf(documents);
  claim.collectionIds.approvalRequests = approvalIds;
  claim.collectionIds.notifications = notificationIds;
  claim.userEntries = userEntries;
  // All member accounts are claimed (deleted), so no surviving account is recalculated.
  claim.recalcAccountIds = [];
  claim.files = files;
  return claim;
}

/** Handler for a savings-accounts root. */
async function handleSavingsAccount({ root, session }) {
  const claim = emptyClaim();
  const memberFilter = root.member ? { member: root.member } : {};
  const txns = await SavingsTransaction.find({
    ...memberFilter,
    account: root._id,
  }).session(session);
  const txnIds = idsOf(txns);
  const txnPaymentRefs = uniqueIds(txns.map((txn) => txn.payment));
  const paymentConditions = [];
  if (txnIds.length) paymentConditions.push({ transaction: { $in: txnIds } });
  if (txnPaymentRefs.length) paymentConditions.push({ _id: { $in: txnPaymentRefs } });
  const payments = paymentConditions.length
    ? await Payment.find({ ...memberFilter, $or: paymentConditions }).session(session)
    : [];
  const paymentIds = idsOf(payments);
  const dueRefs = uniqueIds([
    ...txns.map((t) => t.savingsDue),
    ...payments.map((p) => p.savingsDue),
  ]);
  const dueConditions = [];
  if (dueRefs.length) dueConditions.push({ _id: { $in: dueRefs } });
  if (paymentIds.length) dueConditions.push({ payment: { $in: paymentIds } });
  const dues = dueConditions.length
    ? await SavingsDue.find({ ...memberFilter, $or: dueConditions }).session(session)
    : [];
  const dueIds = idsOf(dues);

  const { orphans, repoints } = await planDueReconciliation({
    dueIds,
    removedPaymentIds: paymentIds,
    removedTxnIds: txnIds,
    session,
  });
  const orphanDueIds = idsOf(orphans);
  const cascadeDueIds = uniqueIds(dueIds);
  const approvalDocs = await ApprovalRequest.find({
    entityType: 'savings_due',
    entityId: { $in: orphanDueIds },
  }).session(session);
  const approvalIds = idsOf(approvalDocs);
  const notificationParams = {
    paymentIds,
    receiptNos: uniqueText(
      [...payments.map((p) => p.receiptNo), ...txns.map((t) => t.receiptNo)],
      true,
    ),
    dueIds: orphanDueIds,
    accountIds: [root._id],
  };
  const notificationDocs = await findLinkedNotifications(notificationParams, session);
  const notificationIds = idsOf(notificationDocs);
  const recalcAccountIds = uniqueIds(txns.map((t) => t.account));

  const files = [];
  for (const payment of payments) collectPaymentFiles(payment, files);

  claim.collectionIds.savingsAccounts = [root._id];
  claim.collectionIds.savingsTransactions = txnIds;
  claim.collectionIds.payments = paymentIds;
  claim.collectionIds.savingsDues = orphanDueIds;
  claim.collectionIds.approvalRequests = approvalIds;
  claim.collectionIds.notifications = notificationIds;
  claim.dueReconciliation = { orphanDueIds, repoints };
  claim.notificationParams = notificationParams;
  claim.approvalIds = approvalIds;
  claim.recalcAccountIds = recalcAccountIds;
  claim.files = files;
  return claim;
}

/** Handler for a member-savings-accounts root: no due reconciliation. */
async function handleMemberSavingsAccount({ root, session }) {
  const claim = emptyClaim();
  const memberFilter = root.member ? { member: root.member } : {};
  const dues = await SavingsDue.find({
    ...memberFilter,
    savingsAccount: root._id,
  }).session(session);
  const dueIds = idsOf(dues);
  const { payments, txns } = await collectMemberSavingsAccountChain({
    memberAccount: root,
    dues,
    session,
    includeDeleted: true,
    claimableOnly: true,
  });
  const paymentIds = idsOf(payments);
  const txnIds = idsOf(txns);

  const approvalDocs = await ApprovalRequest.find({
    entityType: 'savings_due',
    entityId: { $in: dueIds },
  }).session(session);
  const approvalIds = idsOf(approvalDocs);
  const notificationParams = {
    paymentIds,
    receiptNos: uniqueText(
      [...payments.map((p) => p.receiptNo), ...txns.map((t) => t.receiptNo)],
      true,
    ),
    dueIds,
    accountIds: [root._id],
  };
  const notificationDocs = await findLinkedNotifications(notificationParams, session);
  const notificationIds = idsOf(notificationDocs);

  const files = [];
  for (const payment of payments) collectPaymentFiles(payment, files);

  claim.collectionIds.memberSavingsAccounts = [root._id];
  claim.collectionIds.savingsDues = dueIds;
  claim.collectionIds.payments = paymentIds;
  claim.collectionIds.savingsTransactions = txnIds;
  claim.collectionIds.approvalRequests = approvalIds;
  claim.collectionIds.notifications = notificationIds;
  claim.recalcAccountIds = uniqueIds(txns.map((t) => t.account));
  claim.files = files;
  return claim;
}

const HANDLERS = Object.freeze({
  members: handleMember,
  'savings-accounts': handleSavingsAccount,
  'member-savings-accounts': handleMemberSavingsAccount,
  payments: handlePayment,
  'savings-transactions': handleSavingsTransaction,
  'savings-dues': handleSavingsDue,
});

/**
 * Soft delete a root record within a transaction, tagging the whole affected
 * claim set with a single DeletionBatch. Returns `{ deleted, batchId, root }`.
 */
export async function softDeleteEntity(entity, id, actor, req) {
  assertSoftDeleteActor(actor);
  const config = getRecordEntity(entity);
  if (!mongoose.isValidObjectId(id)) {
    throw ApiError.badRequest('Invalid record id.', 'INVALID_IDENTIFIER');
  }

  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      const Model = config.model;
      const root = await Model.findById(id).session(session);
      if (!root) {
        throw ApiError.notFound('Record not found.', config.notFoundCode);
      }

      const now = new Date();
      const batchId = new mongoose.Types.ObjectId();
      const actorId = actor._id;
      const rootKey = ROOT_COLLECTION_KEY[entity];

      const handler = HANDLERS[entity];
      if (!handler) {
        throw ApiError.badRequest(
          `No soft-delete handler for entity "${entity}".`,
          'INVALID_DELETE_ENTITY',
        );
      }
      const claim = await handler({ root, session, actor });

      const counts = countsFromClaim(claim);
      const reconciledDueIds = claim.dueReconciliation.repoints
        .filter((r) => r.changed)
        .map((r) => r.due._id);
      const touchedAccountIds = claim.recalcAccountIds;

      const affected = {
        members: claim.collectionIds.members,
        savingsAccounts: claim.collectionIds.savingsAccounts,
        memberSavingsAccounts: claim.collectionIds.memberSavingsAccounts,
        savingsTransactions: claim.collectionIds.savingsTransactions,
        payments: claim.collectionIds.payments,
        savingsDues: claim.collectionIds.savingsDues,
        savingsReminders: claim.collectionIds.savingsReminders,
        schemeEnrollments: claim.collectionIds.schemeEnrollments,
        documents: claim.collectionIds.documents,
        approvalRequests: claim.collectionIds.approvalRequests,
        notifications: claim.collectionIds.notifications,
        users: claim.userEntries,
      };
      const meta = {
        touchedAccountIds,
        reconciledDueIds,
        counts,
      };

      await DeletionBatch.create({
        _id: batchId,
        entity,
        rootModel: config.modelName,
        rootId: root._id,
        actor: actorId,
        actorRole: actor.role,
        status: 'deleted',
        deletedAt: now,
        affected,
        meta,
      });

      // Conditional mark: non-root collections (deletedAsRoot: false). The root
      // id is excluded from its own collection so it can be marked separately
      // with deletedAsRoot: true.
      for (const key of COLLECTION_KEYS) {
        if (key === 'users') continue;
        const model = MODEL_BY_KEY[key];
        let ids = claim.collectionIds[key];
        if (key === rootKey) {
          ids = ids.filter((id) => String(id) !== String(root._id));
        }
        if (ids.length) {
          await markCollection(model, ids, session, now, actorId, batchId);
        }
      }

      // Mark the root last (deletedAsRoot: true).
      await markRoot(Model, root._id, session, now, actorId, batchId);

      // Apply changed due repoints to still-active dues.
      await applyRepoints(claim.dueReconciliation.repoints, session);

      // Recalculate surviving active accounts.
      await recalcAccounts(claim.recalcAccountIds, session);

      // Audit.
      const summary = `${config.singular} soft deleted (${counts.payments} payment(s), ${counts.savingsTransactions} transaction(s), ${counts.savingsDues} due(s), ${counts.notifications} notification(s), ${counts.approvalRequests} approval request(s)).`;
      await writeAudit({
        actor: actorId,
        action: `${config.singular}.soft_deleted`,
        entityType: config.modelName,
        entityId: root._id,
        before: root,
        summary,
        req,
        session,
      });

      result = {
        deleted: counts,
        batchId: String(batchId),
        root: rootPayload(root, entity, now),
        meta: { reconciledDueIds, touchedAccountIds },
      };
    });
  } finally {
    await session.endSession();
  }

  // Files are retained on soft delete; nothing to clean up here.
  return result;
}

export default { softDeleteEntity };
