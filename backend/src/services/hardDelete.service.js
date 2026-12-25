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
import ApiError from '../utils/ApiError.js';
import { writeAudit } from '../utils/audit.js';
import { ROLES } from '../config/constants.js';
import { withDeleted } from '../utils/softDeleteScope.js';
import {
  createCounts,
  idsOf,
  uniqueDocs,
  uniqueIds,
  uniqueText,
  deleteManyById,
  collectPaymentFiles,
  collectMemberFiles,
  collectDocumentFiles,
  collectEntryDocs,
  collectMemberSavingsAccountChain,
  collectDueLinkedEntries,
  reconcileDues,
  recalcAccounts,
  deleteLinkedNotifications,
  filterUnusedFiles,
  cleanupFiles,
} from './deletion/deletionHelpers.js';
import { BATCH_DOC_COLLECTIONS, loadBatchDocuments } from './deletion/batchDocs.service.js';

const MODEL_BY_ENTITY = Object.freeze({
  members: Member,
  'savings-accounts': SavingsAccount,
  'member-savings-accounts': MemberSavingsAccount,
  payments: Payment,
  'savings-transactions': SavingsTransaction,
  'savings-dues': SavingsDue,
});

const MODEL_BY_NAME = Object.freeze({
  Member,
  User,
  SavingsAccount,
  MemberSavingsAccount,
  SavingsDue,
  Payment,
  SavingsTransaction,
  SavingsReminder,
  SchemeEnrollment,
  Document,
  ApprovalRequest,
  Notification,
});

/**
 * Collect distinct deletionBatch ids from a list of docs where the field is non-null.
 */
function collectBatchIds(docs) {
  const ids = new Set();
  for (const doc of docs || []) {
    if (doc && doc.deletionBatch) ids.add(String(doc.deletionBatch));
  }
  return ids;
}

/**
 * Purge a single soft-deleted deletion batch as a whole unit.
 * Physically deletes all docs in the batch, deletes users, marks batch purged.
 * Returns { deleted: counts, files }.
 * When force is true (closure from active handler), skips completeness check.
 */
async function purgeRootBatch(batch, actor, session, req, entity, force = false, deletedIds = null) {
  const Model = MODEL_BY_NAME[batch.rootModel];
  const rootId = batch.rootId;
  const rootModelName = batch.rootModel;
  const actorId = actor._id;
  const now = new Date();

  // Load root doc to verify it exists and is a deletion root
  const rootDoc = await Model.findById(rootId, null, { ...withDeleted(), session });
  if (!rootDoc || rootDoc.deletedAsRoot !== true) {
    throw ApiError.conflict('Deletion batch is unavailable.', 'DELETION_BATCH_UNAVAILABLE');
  }

  // Collect docs via loadBatchDocuments (for files, users, and completeness check)
  const { docs, users, missingCoreIds, missingUserIds } =
    await loadBatchDocuments(batch, session);

  // When force is false (direct purge or closure from active handler), require
  // completeness — but treat docs deleted by the current operation as accounted
  // for (they existed before the handler removed them within the same txn).
  if (!force) {
    const trulyMissingCore = missingCoreIds.filter(
      (id) => deletedIds && !deletedIds.has(id),
    );
    if (trulyMissingCore.length || missingUserIds.length) {
      throw ApiError.conflict('Deletion batch is incomplete.', 'DELETION_BATCH_UNAVAILABLE');
    }
  }

  // Member batch guard re-check against loaded users
  if (entity === 'members') {
    for (const { doc } of users) {
      if (String(doc._id) === String(actorId)) {
        throw ApiError.badRequest(
          'You cannot permanently delete your own member record.',
          'SELF_DELETION_FORBIDDEN',
        );
      }
      if (doc.role === ROLES.SUPER_ADMIN) {
        throw ApiError.badRequest(
          'Cannot permanently delete a member linked to a Super Admin user.',
          'SUPER_ADMIN_DELETE_FORBIDDEN',
        );
      }
    }
  }

  // Collect files from remaining docs with this batch tag
  const files = [];
  for (const payment of docs.payments || []) collectPaymentFiles(payment, files);
  for (const memberDoc of docs.members || []) collectMemberFiles(memberDoc, files);
  for (const document of docs.documents || []) collectDocumentFiles(document, files);

  // Physically delete all docs with deletionBatch = batch._id across all collections
  const deletedCounts = {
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
  };

  for (const { key, model } of BATCH_DOC_COLLECTIONS) {
    if (key === 'users') continue;
    const result = await model.deleteMany(
      { deletionBatch: batch._id },
      { ...withDeleted(), session },
    );
    deletedCounts[key] = result.deletedCount;
  }

  // Delete users (both wasActive true and false)
  const userIds = idsOf(users.map((u) => u.doc));
  if (userIds.length) {
    await User.deleteMany({ _id: { $in: userIds } }, { session });
    deletedCounts.users = userIds.length;
  }

  // Mark batch purged
  const batchResult = await DeletionBatch.updateOne(
    { _id: batch._id, status: 'deleted' },
    { $set: { status: 'purged', purgedAt: now, purgedBy: actorId } },
  );
  if (batchResult.modifiedCount !== 1) {
    throw ApiError.conflict('Deletion batch is unavailable.', 'DELETION_BATCH_UNAVAILABLE');
  }

  // Write audit
  const summary = `${entity} purged soft-deleted batch (${deletedCounts.payments} payment(s), ${deletedCounts.savingsTransactions} transaction(s), ${deletedCounts.savingsDues} due(s), ${deletedCounts.users} user(s)).`;
  await writeAudit({
    actor: actorId,
    action: `${entity}.hard_deleted`,
    entityType: rootModelName || 'Record',
    entityId: rootId,
    before: rootDoc,
    summary,
    req,
    session,
  });
  await writeAudit({
    actor: actorId,
    action: 'deletion_batch.purged',
    entityType: 'DeletionBatch',
    entityId: batch._id,
    before: { status: 'deleted', entity: batch.entity, rootId: batch.rootId },
    after: { status: 'purged', purgedAt: now, purgedBy: actorId },
    summary: `Purged soft-deleted batch for ${batch.entity} root ${batch.rootId} (${deletedCounts.payments} payment(s), ${deletedCounts.savingsTransactions} transaction(s), ${deletedCounts.savingsDues} due(s), ${deletedCounts.users} user(s)).`,
    req,
    session,
  });

  return {
    deleted: deletedCounts,
    files,
  };
}

/**
 * Transitively close over deleted batches referenced by a set of doc ids,
 * purge each complete batch, and return all purged batch ids and combined counts.
 */
async function closeAndPurgeBatches(initialBatchIds, actor, session, req, deletedIds = null) {
  const batchIdsToProcess = new Set(initialBatchIds);
  const processedBatchIds = new Set();
  const allDeletedCounts = {
    members: 0, users: 0, savingsAccounts: 0, savingsTransactions: 0,
    payments: 0, savingsDues: 0, memberSavingsAccounts: 0, savingsReminders: 0,
    schemeEnrollments: 0, documents: 0, approvalRequests: 0, notifications: 0,
  };
  const allFiles = [];

  let changed = true;
  while (changed) {
    changed = false;
    for (const batchId of batchIdsToProcess) {
      if (processedBatchIds.has(batchId)) continue;
      processedBatchIds.add(batchId);

      const batch = await DeletionBatch.findById(batchId);
      if (!batch) {
        throw ApiError.conflict('Deletion batch is unavailable.', 'DELETION_BATCH_UNAVAILABLE');
      }
      if (batch.status !== 'deleted') {
        continue;
      }

      changed = true;
      const purgeResult = await purgeRootBatch(batch, actor, session, req, batch.entity, false, deletedIds);

      for (const key of Object.keys(allDeletedCounts)) {
        allDeletedCounts[key] += (purgeResult.deleted[key] || 0);
      }
      allFiles.push(...purgeResult.files);

      // Load batch docs to discover nested batch ids
      const { docs } = await loadBatchDocuments(batch, session);
      for (const { key } of BATCH_DOC_COLLECTIONS) {
        if (key === 'users') continue;
        const collectionDocs = docs[key] || [];
        for (const doc of collectionDocs) {
          if (doc.deletionBatch) {
            batchIdsToProcess.add(String(doc.deletionBatch));
          }
        }
      }
    }
  }

  return { deletedCounts: allDeletedCounts, files: allFiles };
}

async function hardDeleteSavingsTransaction({ id, actor, req, session }) {
  const txn = await SavingsTransaction.findById(id, null, { ...withDeleted(), session });
  if (!txn) {
    throw ApiError.notFound('Savings transaction not found.', 'SAVINGS_TRANSACTION_NOT_FOUND');
  }

  if (txn.deletedAt != null) {
    if (txn.deletedAsRoot !== true) {
      throw ApiError.conflict('Record is not a deletion root.', 'NOT_A_DELETION_ROOT');
    }
    const batch = await DeletionBatch.findById(txn.deletionBatch);
    if (!batch || batch.status !== 'deleted' || batch.entity !== 'savings-transactions'
      || batch.rootModel !== 'SavingsTransaction' || String(batch.rootId) !== String(txn._id)) {
      throw ApiError.conflict('Deletion batch is unavailable.', 'DELETION_BATCH_UNAVAILABLE');
    }
    return purgeRootBatch(batch, actor, session, req, 'savings-transactions');
  }

  const { payments, txns } = await collectEntryDocs({
    memberId: txn.member || null,
    seedTxnIds: [txn._id],
    seedPaymentIds: txn.payment ? [txn.payment] : [],
    session,
    includeDeleted: true,
  });
  const allTxns = uniqueDocs([txn], txns);
  const paymentIds = idsOf(payments);
  const txnIds = idsOf(allTxns);
  const dueIds = uniqueIds([
    txn.savingsDue,
    ...allTxns.map((doc) => doc.savingsDue),
    ...payments.map((payment) => payment.savingsDue),
  ]);
  const accountIds = uniqueIds([txn.account, ...allTxns.map((doc) => doc.account)]);
  const receiptNos = uniqueText([
    txn.receiptNo,
    ...allTxns.map((doc) => doc.receiptNo),
    ...payments.map((payment) => payment.receiptNo),
  ], true);

  const files = [];
  for (const payment of payments) collectPaymentFiles(payment, files);

  const batchIds = collectBatchIds([txn, ...allTxns, ...payments]);

  await deleteManyById(Payment, paymentIds, session);
  await deleteManyById(SavingsTransaction, txnIds, session);

  const { deletedDueIds, deletedApprovalCount } = await reconcileDues({
    dueIds,
    removedPaymentIds: paymentIds,
    removedTxnIds: txnIds,
    session });
  await recalcAccounts(accountIds, session);
  const notificationCount = await deleteLinkedNotifications({
    paymentIds,
    receiptNos,
    dueIds: deletedDueIds,
    session,
  });

  const deletedIds = new Set([
    ...paymentIds.map(String),
    ...txnIds.map(String),
    ...deletedDueIds.map(String),
  ]);

  const filesToCleanup = await filterUnusedFiles(files, session);

  const deleted = createCounts();
  deleted.savingsTransactions = txnIds.length;
  deleted.payments = paymentIds.length;
  deleted.savingsDues = deletedDueIds.length;
  deleted.approvalRequests = deletedApprovalCount;
  deleted.notifications = notificationCount;

  await writeAudit({
    actor: actor._id,
    action: 'savings_transaction.hard_deleted',
    entityType: 'SavingsTransaction',
    entityId: txn._id,
    before: txn,
    summary: `Permanently deleted savings transaction ${txn.txnNo} (${paymentIds.length} payment(s), ${deletedDueIds.length} due(s), ${notificationCount} notification(s)).`,
    req,
    session,
  });

  return { deleted, files: filesToCleanup, batchIds, deletedIds };
}

async function hardDeletePayment({ id, actor, req, session }) {
  const payment = await Payment.findById(id, null, { ...withDeleted(), session });
  if (!payment) throw ApiError.notFound('Payment not found.', 'PAYMENT_NOT_FOUND');

  if (payment.deletedAt != null) {
    if (payment.deletedAsRoot !== true) {
      throw ApiError.conflict('Record is not a deletion root.', 'NOT_A_DELETION_ROOT');
    }
    const batch = await DeletionBatch.findById(payment.deletionBatch);
    if (!batch || batch.status !== 'deleted' || batch.entity !== 'payments'
      || batch.rootModel !== 'Payment' || String(batch.rootId) !== String(payment._id)) {
      throw ApiError.conflict('Deletion batch is unavailable.', 'DELETION_BATCH_UNAVAILABLE');
    }
    return purgeRootBatch(batch, actor, session, req, 'payments');
  }

  const { payments, txns } = await collectEntryDocs({
    memberId: payment.member || null,
    seedPaymentIds: [payment._id],
    seedTxnIds: payment.transaction ? [payment.transaction] : [],
    session,
    includeDeleted: true,
  });
  const allPayments = uniqueDocs([payment], payments);
  const paymentIds = idsOf(allPayments);
  const txnIds = idsOf(txns);
  const dueIds = uniqueIds([
    payment.savingsDue,
    ...allPayments.map((doc) => doc.savingsDue),
    ...txns.map((doc) => doc.savingsDue),
  ]);
  const accountIds = uniqueIds(txns.map((doc) => doc.account));
  const receiptNos = uniqueText([
    payment.receiptNo,
    ...allPayments.map((doc) => doc.receiptNo),
    ...txns.map((doc) => doc.receiptNo),
  ], true);

  const files = [];
  for (const doc of allPayments) collectPaymentFiles(doc, files);

  const batchIds = collectBatchIds([payment, ...allPayments, ...txns]);

  await deleteManyById(SavingsTransaction, txnIds, session);
  await deleteManyById(Payment, paymentIds, session);

  const { deletedDueIds, deletedApprovalCount } = await reconcileDues({
    dueIds,
    removedPaymentIds: paymentIds,
    removedTxnIds: txnIds,
    session,
  });
  await recalcAccounts(accountIds, session);
  const notificationCount = await deleteLinkedNotifications({
    paymentIds,
    receiptNos,
    dueIds: deletedDueIds,
    session,
  });

  const deletedIds = new Set([
    ...paymentIds.map(String),
    ...txnIds.map(String),
    ...deletedDueIds.map(String),
  ]);

  const filesToCleanup = await filterUnusedFiles(files, session);

  const deleted = createCounts();
  deleted.payments = paymentIds.length;
  deleted.savingsTransactions = txnIds.length;
  deleted.savingsDues = deletedDueIds.length;
  deleted.approvalRequests = deletedApprovalCount;
  deleted.notifications = notificationCount;

  await writeAudit({
    actor: actor._id,
    action: 'payment.hard_deleted',
    entityType: 'Payment',
    entityId: payment._id,
    before: payment,
    summary: `Permanently deleted payment ${payment.paymentNo} (${txnIds.length} transaction(s), ${deletedDueIds.length} due(s), ${notificationCount} notification(s)).`,
    req,
    session,
  });

  return { deleted, files: filesToCleanup, batchIds, deletedIds };
}

async function hardDeleteSavingsDue({ id, actor, req, session }) {
  const due = await SavingsDue.findById(id, null, { ...withDeleted(), session });
  if (!due) throw ApiError.notFound('Savings due not found.', 'SAVINGS_DUE_NOT_FOUND');

  if (due.deletedAt != null) {
    if (due.deletedAsRoot !== true) {
      throw ApiError.conflict('Record is not a deletion root.', 'NOT_A_DELETION_ROOT');
    }
    const batch = await DeletionBatch.findById(due.deletionBatch);
    if (!batch || batch.status !== 'deleted' || batch.entity !== 'savings-dues'
      || batch.rootModel !== 'SavingsDue' || String(batch.rootId) !== String(due._id)) {
      throw ApiError.conflict('Deletion batch is unavailable.', 'DELETION_BATCH_UNAVAILABLE');
    }
    return purgeRootBatch(batch, actor, session, req, 'savings-dues');
  }

  const { linkedPayments, linkedTxns, paymentsToTake, txnsToTake } =
    await collectDueLinkedEntries({ due, session, includeDeleted: true });
  const paymentsToDelete = paymentsToTake;
  const txnsToDelete = txnsToTake;
  const paymentIds = idsOf(paymentsToDelete);
  const txnIds = idsOf(txnsToDelete);
  const receiptNos = uniqueText([
    ...paymentsToDelete.map((payment) => payment.receiptNo),
    ...txnsToDelete.map((txn) => txn.receiptNo),
  ], true);
  const accountIds = uniqueIds(txnsToDelete.map((txn) => txn.account));
  const files = [];
  for (const payment of paymentsToDelete) collectPaymentFiles(payment, files);

  const batchIds = collectBatchIds([due, ...paymentsToDelete, ...txnsToDelete]);

  const deletedIds = new Set([
    ...paymentIds.map(String),
    ...txnIds.map(String),
    String(due._id),
  ]);

  const approvalResult = await ApprovalRequest.deleteMany(
    { entityType: 'savings_due', entityId: due._id },
    { session },
  );
  await deleteManyById(Payment, paymentIds, session);
  await deleteManyById(SavingsTransaction, txnIds, session);
  await due.deleteOne({ session });
  await recalcAccounts(accountIds, session);
  const notificationCount = await deleteLinkedNotifications({
    paymentIds,
    receiptNos,
    dueIds: [due._id],
    session,
  });
  const filesToCleanup = await filterUnusedFiles(files, session);

  const deleted = createCounts();
  deleted.savingsDues = 1;
  deleted.payments = paymentIds.length;
  deleted.savingsTransactions = txnIds.length;
  deleted.approvalRequests = approvalResult.deletedCount || 0;
  deleted.notifications = notificationCount;

  await writeAudit({
    actor: actor._id,
    action: 'savings_due.hard_deleted',
    entityType: 'SavingsDue',
    entityId: due._id,
    before: due,
    summary: `Permanently deleted savings due ${due.dueNo} (${paymentIds.length} payment(s), ${txnIds.length} transaction(s), ${deleted.approvalRequests} approval request(s), ${notificationCount} notification(s)).`,
    req,
    session,
  });

  return { deleted, files: filesToCleanup, batchIds, deletedIds };
}

async function hardDeleteSavingsAccount({ id, actor, req, session }) {
  const account = await SavingsAccount.findById(id, null, { ...withDeleted(), session });
  if (!account) {
    throw ApiError.notFound('Savings account not found.', 'SAVINGS_ACCOUNT_NOT_FOUND');
  }

  if (account.deletedAt != null) {
    if (account.deletedAsRoot !== true) {
      throw ApiError.conflict('Record is not a deletion root.', 'NOT_A_DELETION_ROOT');
    }
    const batch = await DeletionBatch.findById(account.deletionBatch);
    if (!batch || batch.status !== 'deleted' || batch.entity !== 'savings-accounts'
      || batch.rootModel !== 'SavingsAccount' || String(batch.rootId) !== String(account._id)) {
      throw ApiError.conflict('Deletion batch is unavailable.', 'DELETION_BATCH_UNAVAILABLE');
    }
    return purgeRootBatch(batch, actor, session, req, 'savings-accounts');
  }

  const memberFilter = account.member ? { member: account.member } : {};
  const txns = await SavingsTransaction.find({
    ...memberFilter,
    account: account._id,
  }, null, { ...withDeleted(), session }).session(session);
  const txnIds = idsOf(txns);
  const txnPaymentRefs = uniqueIds(txns.map((txn) => txn.payment));

  const paymentConditions = [];
  if (txnIds.length) paymentConditions.push({ transaction: { $in: txnIds } });
  if (txnPaymentRefs.length) paymentConditions.push({ _id: { $in: txnPaymentRefs } });
  const payments = paymentConditions.length
    ? await Payment.find({ ...memberFilter, $or: paymentConditions }, null, { ...withDeleted(), session }).session(session)
    : [];
  const paymentIds = idsOf(payments);

  const dueConditions = [];
  const dueRefs = uniqueIds([
    ...txns.map((t) => t.savingsDue),
    ...payments.map((p) => p.savingsDue),
  ]);
  if (dueRefs.length) dueConditions.push({ _id: { $in: dueRefs } });
  if (paymentIds.length) dueConditions.push({ payment: { $in: paymentIds } });
  const dues = dueConditions.length
    ? await SavingsDue.find({ ...memberFilter, $or: dueConditions }, null, { ...withDeleted(), session }).session(session)
    : [];
  const dueIds = idsOf(dues);

  const receiptNos = uniqueText([
    ...payments.map((payment) => payment.receiptNo),
    ...txns.map((txn) => txn.receiptNo),
  ], true);
  const files = [];
  for (const payment of payments) collectPaymentFiles(payment, files);

  const batchIds = collectBatchIds([account, ...txns, ...payments, ...dues]);

  await deleteManyById(SavingsTransaction, txnIds, session);
  await deleteManyById(Payment, paymentIds, session);
  const { deletedDueIds, deletedApprovalCount } = await reconcileDues({
    dueIds,
    removedPaymentIds: paymentIds,
    removedTxnIds: txnIds,
    session,
  });

  const deletedIds = new Set([
    ...txnIds.map(String),
    ...paymentIds.map(String),
    ...deletedDueIds.map(String),
    String(account._id),
  ]);

  await account.deleteOne({ session });

  const survivingAccountIds = uniqueIds(txns.map((txn) => txn.account))
    .filter((accountId) => String(accountId) !== String(account._id));
  await recalcAccounts(survivingAccountIds, session);
  const notificationCount = await deleteLinkedNotifications({
    paymentIds,
    receiptNos,
    dueIds: deletedDueIds,
    accountIds: [account._id],
    session,
  });
  const filesToCleanup = await filterUnusedFiles(files, session);

  const deleted = createCounts();
  deleted.savingsAccounts = 1;
  deleted.savingsTransactions = txnIds.length;
  deleted.payments = paymentIds.length;
  deleted.savingsDues = deletedDueIds.length;
  deleted.approvalRequests = deletedApprovalCount;
  deleted.notifications = notificationCount;

  await writeAudit({
    actor: actor._id,
    action: 'savings_account.hard_deleted',
    entityType: 'SavingsAccount',
    entityId: account._id,
    before: account,
    summary: `Permanently deleted savings account ${account.accountNo} (${txnIds.length} transaction(s), ${paymentIds.length} payment(s), ${deletedDueIds.length} due(s), ${notificationCount} notification(s)).`,
    req,
    session,
  });

  return { deleted, files: filesToCleanup, batchIds, deletedIds };
}

async function hardDeleteMemberSavingsAccount({ id, actor, req, session }) {
  const memberAccount = await MemberSavingsAccount.findById(id, null, { ...withDeleted(), session });
  if (!memberAccount) {
    throw ApiError.notFound('Member savings account not found.', 'MEMBER_SAVINGS_ACCOUNT_NOT_FOUND');
  }

  if (memberAccount.deletedAt != null) {
    if (memberAccount.deletedAsRoot !== true) {
      throw ApiError.conflict('Record is not a deletion root.', 'NOT_A_DELETION_ROOT');
    }
    const batch = await DeletionBatch.findById(memberAccount.deletionBatch);
    if (!batch || batch.status !== 'deleted' || batch.entity !== 'member-savings-accounts'
      || batch.rootModel !== 'MemberSavingsAccount' || String(batch.rootId) !== String(memberAccount._id)) {
      throw ApiError.conflict('Deletion batch is unavailable.', 'DELETION_BATCH_UNAVAILABLE');
    }
    return purgeRootBatch(batch, actor, session, req, 'member-savings-accounts');
  }

  const memberFilter = memberAccount.member ? { member: memberAccount.member } : {};
  const dues = await SavingsDue.find({
    ...memberFilter,
    savingsAccount: memberAccount._id,
  }, null, { ...withDeleted(), session }).session(session);
  const dueIds = idsOf(dues);

  const { payments, txns } = await collectMemberSavingsAccountChain({
    memberAccount,
    dues,
    session,
    includeDeleted: true,
  });
  const paymentIds = idsOf(payments);
  const txnIds = idsOf(txns);
  const receiptNos = uniqueText([
    ...payments.map((payment) => payment.receiptNo),
    ...txns.map((txn) => txn.receiptNo),
  ], true);
  const accountIds = uniqueIds(txns.map((txn) => txn.account));
  const files = [];
  for (const payment of payments) collectPaymentFiles(payment, files);

  const batchIds = collectBatchIds([memberAccount, ...dues, ...payments, ...txns]);

  const approvalResult = await ApprovalRequest.deleteMany(
    dueIds.length
      ? { entityType: 'savings_due', entityId: { $in: dueIds } }
      : { _id: { $in: [] } },
    { session },
  );
  await deleteManyById(SavingsTransaction, txnIds, session);
  await deleteManyById(Payment, paymentIds, session);
  await deleteManyById(SavingsDue, dueIds, session);
  await memberAccount.deleteOne({ session });
  await recalcAccounts(accountIds, session);

  const deletedIds = new Set([
    ...paymentIds.map(String),
    ...txnIds.map(String),
    ...dueIds.map(String),
    String(memberAccount._id),
  ]);

  const notificationCount = await deleteLinkedNotifications({
    paymentIds,
    receiptNos,
    dueIds,
    accountIds: [memberAccount._id],
    session,
  });
  const filesToCleanup = await filterUnusedFiles(files, session);

  const deleted = createCounts();
  deleted.memberSavingsAccounts = 1;
  deleted.savingsDues = dueIds.length;
  deleted.payments = paymentIds.length;
  deleted.savingsTransactions = txnIds.length;
  deleted.approvalRequests = approvalResult.deletedCount || 0;
  deleted.notifications = notificationCount;

  await writeAudit({
    actor: actor._id,
    action: 'member_savings_account.hard_deleted',
    entityType: 'MemberSavingsAccount',
    entityId: memberAccount._id,
    before: memberAccount,
    summary: `Permanently deleted member savings account #${memberAccount.accountNumber} (${dueIds.length} due(s), ${paymentIds.length} payment(s), ${txnIds.length} transaction(s), ${notificationCount} notification(s)).`,
    req,
    session,
  });

  return { deleted, files: filesToCleanup, batchIds, deletedIds };
}

async function hardDeleteMember({ id, actor, req, session }) {
  const member = await Member.findById(id, null, { ...withDeleted(), session });
  if (!member) {
    throw ApiError.notFound('Member not found.', 'MEMBER_NOT_FOUND');
  }

  if (member.deletedAt != null) {
    if (member.deletedAsRoot !== true) {
      throw ApiError.conflict('Record is not a deletion root.', 'NOT_A_DELETION_ROOT');
    }
    const batch = await DeletionBatch.findById(member.deletionBatch);
    if (!batch || batch.status !== 'deleted' || batch.entity !== 'members'
      || batch.rootModel !== 'Member' || String(batch.rootId) !== String(member._id)) {
      throw ApiError.conflict('Deletion batch is unavailable.', 'DELETION_BATCH_UNAVAILABLE');
    }
    return purgeRootBatch(batch, actor, session, req, 'members');
  }

  const usersByMember = await User.find({ memberId: member._id }).session(session);
  const linkedUserIds = uniqueIds([member.userId, ...idsOf(usersByMember)]);
  const users = linkedUserIds.length
    ? await User.find({ _id: { $in: linkedUserIds } }).session(session)
    : [];

  if (users.some((user) => String(user._id) === String(actor._id))) {
    throw ApiError.badRequest(
      'You cannot permanently delete your own member record.',
      'SELF_DELETION_FORBIDDEN',
    );
  }
  if (users.some((user) => user.role === ROLES.SUPER_ADMIN)) {
    throw ApiError.badRequest(
      'Cannot permanently delete a member linked to a Super Admin user.',
      'SUPER_ADMIN_DELETE_FORBIDDEN',
    );
  }

  const accounts = await SavingsAccount.find({ member: member._id }).session(session);
  const memberAccounts = await MemberSavingsAccount.find({ member: member._id }).session(session);
  const dues = await SavingsDue.find({ member: member._id }).session(session);
  const payments = await Payment.find({ member: member._id }).session(session);
  const txns = await SavingsTransaction.find({ member: member._id }).session(session);
  const reminders = await SavingsReminder.find({ member: member._id }).session(session);
  const enrollments = await SchemeEnrollment.find({ member: member._id }).session(session);
  const documents = await Document.find({
    $or: [{ member: member._id }, { mentionedMember: member._id }],
  }).session(session);
  const dueIds = idsOf(dues);

  const approvalResult = dueIds.length
    ? await ApprovalRequest.deleteMany(
      { entityType: 'savings_due', entityId: { $in: dueIds } },
      { session },
    )
    : { deletedCount: 0 };

  const files = [];
  collectMemberFiles(member, files);
  for (const document of documents) collectDocumentFiles(document, files);
  for (const payment of payments) collectPaymentFiles(payment, files);

  const accountIds = uniqueIds([
    ...accounts.map((account) => account._id),
    ...memberAccounts.map((account) => account._id),
  ]);
  const receiptNos = uniqueText([
    ...payments.map((payment) => payment.receiptNo),
    ...txns.map((txn) => txn.receiptNo),
  ], true);

  const notificationCount = await deleteLinkedNotifications({
    paymentIds: idsOf(payments),
    receiptNos,
    dueIds,
    userIds: linkedUserIds,
    documentIds: idsOf(documents),
    memberIds: [member._id],
    memberCodes: [String(member._id), member.code],
    accountIds,
    session,
  });

  await deleteManyById(Payment, idsOf(payments), session);
  await deleteManyById(SavingsTransaction, idsOf(txns), session);
  await deleteManyById(SavingsDue, dueIds, session);
  await deleteManyById(MemberSavingsAccount, idsOf(memberAccounts), session);
  await deleteManyById(SavingsAccount, idsOf(accounts), session);
  await deleteManyById(SavingsReminder, idsOf(reminders), session);
  await deleteManyById(SchemeEnrollment, idsOf(enrollments), session);
  await deleteManyById(Document, idsOf(documents), session);
  await deleteManyById(User, idsOf(users), session);
  await member.deleteOne({ session });

  const deletedIds = new Set([
    ...idsOf(payments).map(String),
    ...idsOf(txns).map(String),
    ...dueIds.map(String),
    ...idsOf(memberAccounts).map(String),
    ...idsOf(accounts).map(String),
    ...idsOf(reminders).map(String),
    ...idsOf(enrollments).map(String),
    ...idsOf(documents).map(String),
    ...idsOf(users).map(String),
    String(member._id),
  ]);

  const filesToCleanup = await filterUnusedFiles(files, session);

  const deleted = createCounts();
  deleted.members = 1;
  deleted.users = users.length;
  deleted.savingsAccounts = accounts.length;
  deleted.savingsTransactions = txns.length;
  deleted.payments = payments.length;
  deleted.savingsDues = dues.length;
  deleted.memberSavingsAccounts = memberAccounts.length;
  deleted.savingsReminders = reminders.length;
  deleted.schemeEnrollments = enrollments.length;
  deleted.documents = documents.length;
  deleted.approvalRequests = approvalResult.deletedCount || 0;
  deleted.notifications = notificationCount;

  await writeAudit({
    actor: actor._id,
    action: 'member.hard_deleted',
    entityType: 'Member',
    entityId: member._id,
    before: member,
    summary: `Permanently deleted member ${member.code} (${users.length} user(s), ${accounts.length} account(s), ${dues.length} due(s), ${payments.length} payment(s), ${txns.length} transaction(s), ${documents.length} document(s), ${notificationCount} notification(s)).`,
    req,
    session,
  });

  const batchIds = collectBatchIds([
    member, ...accounts, ...memberAccounts, ...dues, ...payments, ...txns,
    ...reminders, ...enrollments, ...documents,
  ]);

  return { deleted, files: filesToCleanup, batchIds, deletedIds };
}

const HANDLERS = {
  members: hardDeleteMember,
  'savings-accounts': hardDeleteSavingsAccount,
  'member-savings-accounts': hardDeleteMemberSavingsAccount,
  payments: hardDeletePayment,
  'savings-transactions': hardDeleteSavingsTransaction,
  'savings-dues': hardDeleteSavingsDue,
};

export async function hardDeleteEntity(entity, id, actor, req) {
  const handler = HANDLERS[entity];
  if (!handler) {
    throw ApiError.badRequest(`Unknown permanent delete entity "${entity}".`, 'INVALID_DELETE_ENTITY');
  }
  if (!mongoose.isValidObjectId(id)) {
    throw ApiError.badRequest('Invalid record id.', 'INVALID_IDENTIFIER');
  }

  const Model = MODEL_BY_ENTITY[entity];
  if (!Model) {
    throw ApiError.badRequest(`Unknown permanent delete entity "${entity}".`, 'INVALID_DELETE_ENTITY');
  }

  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      // First try loading as active (without withDeleted scope).
      const root = await Model.findById(id, null, { session });
      if (!root) {
        // Not active - try soft-deleted root lookup.
        const deletedRoot = await Model.findById(id, null, { ...withDeleted(), session });
        if (!deletedRoot) {
          // Root doc may have been raw-deleted; try to find batch by rootId.
          const batch = await DeletionBatch.findOne({
            rootId: id,
            entity,
            rootModel: Model.modelName,
          });
          if (!batch || batch.status !== 'deleted') {
            throw ApiError.notFound('Record not found.', getRecordEntity(entity).notFoundCode);
          }
          result = await purgeRootBatch(batch, actor, session, req, entity);
        } else if (deletedRoot.deletedAsRoot !== true) {
          throw ApiError.conflict('Record is not a deletion root.', 'NOT_A_DELETION_ROOT');
        } else {
          if (!deletedRoot.deletionBatch) {
            throw ApiError.conflict('Deletion batch is unavailable.', 'DELETION_BATCH_UNAVAILABLE');
          }
          const batch = await DeletionBatch.findById(deletedRoot.deletionBatch);
          if (
            !batch
            || batch.status !== 'deleted'
            || batch.entity !== entity
            || batch.rootModel !== Model.modelName
            || String(batch.rootId) !== String(deletedRoot._id)
            || String(deletedRoot.deletionBatch) !== String(batch._id)
          ) {
            throw ApiError.conflict('Deletion batch is unavailable.', 'DELETION_BATCH_UNAVAILABLE');
          }
          result = await purgeRootBatch(batch, actor, session, req, entity);
        }
      } else {
        // Active root: call handler, then close over any deleted batches discovered.
        result = await handler({ id, actor, req, session });
        if (result.batchIds && result.batchIds.size > 0) {
          const closure = await closeAndPurgeBatches(
            result.batchIds,
            actor,
            session,
            req,
            result.deletedIds,
          );
          for (const key of Object.keys(result.deleted)) {
            result.deleted[key] += (closure.deletedCounts[key] || 0);
          }
          result.files.push(...closure.files);
        }
      }
    });
  } finally {
    await session.endSession();
  }

  await cleanupFiles(result.files);
  return result.deleted;
}

function getRecordEntity(entity) {
  const map = Object.freeze({
    members: { notFoundCode: 'MEMBER_NOT_FOUND' },
    'savings-accounts': { notFoundCode: 'SAVINGS_ACCOUNT_NOT_FOUND' },
    'member-savings-accounts': { notFoundCode: 'MEMBER_SAVINGS_ACCOUNT_NOT_FOUND' },
    payments: { notFoundCode: 'PAYMENT_NOT_FOUND' },
    'savings-transactions': { notFoundCode: 'SAVINGS_TRANSACTION_NOT_FOUND' },
    'savings-dues': { notFoundCode: 'SAVINGS_DUE_NOT_FOUND' },
  });
  return map[entity] || { notFoundCode: 'INVALID_DELETE_ENTITY' };
}

export default { hardDeleteEntity };
