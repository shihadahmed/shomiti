import mongoose from 'mongoose';
import fs from 'node:fs/promises';
import path from 'node:path';
import SavingsDue from '../models/SavingsDue.js';
import Payment from '../models/Payment.js';
import SavingsTransaction from '../models/SavingsTransaction.js';
import ApprovalRequest from '../models/ApprovalRequest.js';
import Notification from '../models/Notification.js';
import ApiError from '../utils/ApiError.js';
import { writeAudit } from '../utils/audit.js';
import { SAVINGS_DUE_STATUS } from '../config/constants.js';
import { recalculateAccountBalance } from './savings.service.js';
import { PRIVATE_UPLOAD_ROOT, PUBLIC_UPLOAD_ROOT } from '../middleware/upload.js';
import cloudinary from '../config/cloudinary.js';

function createCounts() {
  return {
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
}

function idsOf(docs) {
  return docs.map((doc) => doc._id);
}

function uniqueDocs(...lists) {
  const seen = new Map();
  for (const list of lists) {
    for (const doc of list || []) {
      if (!doc) continue;
      const key = String(doc._id);
      if (!seen.has(key)) seen.set(key, doc);
    }
  }
  return [...seen.values()];
}

function uniqueIds(values) {
  const seen = new Set();
  const result = [];
  for (const value of values) {
    if (!value) continue;
    const key = String(value);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(value);
  }
  return result;
}

function uniqueText(values, ignoreCase = false) {
  const seen = new Set();
  const result = [];
  for (const value of values) {
    if (typeof value !== 'string') continue;
    const trimmed = value.trim();
    if (!trimmed) continue;
    const key = ignoreCase ? trimmed.toLowerCase() : trimmed;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function deleteManyById(Model, ids, session) {
  if (!ids.length) return { deletedCount: 0 };
  return Model.deleteMany({ _id: { $in: ids } }, { session });
}

function collectPaymentFiles(payment, files) {
  if (payment.slipPublicId) {
    files.push({
      kind: 'cloudinary',
      publicId: payment.slipPublicId,
      resourceType: String(payment.slipMimeType || '').startsWith('image/') ? 'image' : 'raw',
    });
  } else if (payment.slipUrl) {
    files.push({ kind: 'url', url: payment.slipUrl });
  }
}

function resolveLocalUploadPath(url) {
  if (typeof url !== 'string') return null;
  let root;
  let relative;
  if (url.startsWith('/private-uploads/')) {
    root = PRIVATE_UPLOAD_ROOT;
    relative = url.slice('/private-uploads/'.length);
  } else if (url.startsWith('/api/uploads/')) {
    root = PUBLIC_UPLOAD_ROOT;
    relative = url.slice('/api/uploads/'.length);
  } else {
    return null;
  }
  const normalizedRoot = path.resolve(root);
  const absolute = path.resolve(normalizedRoot, relative);
  if (absolute !== normalizedRoot && !absolute.startsWith(`${normalizedRoot}${path.sep}`)) {
    return null;
  }
  return absolute;
}

async function cleanupFiles(files) {
  const seen = new Set();
  for (const file of files || []) {
    if (file.kind === 'cloudinary') {
      const key = `cloudinary:${file.publicId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      try {
        await cloudinary.uploader.destroy(file.publicId, { resource_type: file.resourceType });
      } catch (error) {
        console.warn(`[hard-delete] Could not remove Cloudinary file ${file.publicId}: ${error.message}`);
      }
    } else if (file.kind === 'url') {
      const localPath = resolveLocalUploadPath(file.url);
      if (!localPath) continue;
      const key = `local:${localPath}`;
      if (seen.has(key)) continue;
      seen.add(key);
      try {
        await fs.unlink(localPath);
      } catch (error) {
        if (error.code !== 'ENOENT') {
          console.warn(`[hard-delete] Could not remove local file ${localPath}: ${error.message}`);
        }
      }
    }
  }
}

/**
 * Expand a receipt entry to every Payment / SavingsTransaction that belongs to
 * the same member and shares a receiptNo (case-insensitive), linked id or
 * fallback number. Never crosses members and never uses SavingsDue as a join.
 */
async function collectEntryDocs({
  memberId = null,
  seedPaymentIds = [],
  seedTxnIds = [],
  session,
}) {
  const payments = new Map();
  const txns = new Map();

  const addPayments = (docs) => {
    let changed = false;
    for (const doc of docs || []) {
      if (!doc) continue;
      const key = String(doc._id);
      if (!payments.has(key)) {
        payments.set(key, doc);
        changed = true;
      }
    }
    return changed;
  };

  const addTxns = (docs) => {
    let changed = false;
    for (const doc of docs || []) {
      if (!doc) continue;
      const key = String(doc._id);
      if (!txns.has(key)) {
        txns.set(key, doc);
        changed = true;
      }
    }
    return changed;
  };

  const initialPaymentIds = uniqueIds(seedPaymentIds);
  const initialTxnIds = uniqueIds(seedTxnIds);
  if (initialPaymentIds.length) {
    addPayments(await Payment.find({ _id: { $in: initialPaymentIds } }).session(session));
  }
  if (initialTxnIds.length) {
    addTxns(
      await SavingsTransaction.find({ _id: { $in: initialTxnIds } }).session(session),
    );
  }

  let scopeMemberId = memberId || null;
  let changed = true;
  for (let pass = 0; pass < 10 && changed; pass += 1) {
    changed = false;
    const previousScope = scopeMemberId ? String(scopeMemberId) : null;
    if (!scopeMemberId) {
      const scopedDoc = [...txns.values(), ...payments.values()].find((doc) => doc.member);
      if (scopedDoc) {
        scopeMemberId = scopedDoc.member;
        changed = true;
      }
    }
    if ((scopeMemberId ? String(scopeMemberId) : null) !== previousScope) {
      changed = true;
    }

    const currentPayments = [...payments.values()];
    const currentTxns = [...txns.values()];
    const paymentIds = idsOf(currentPayments);
    const txnIds = idsOf(currentTxns);

    const paymentQueries = [];
    const txnQueries = [];
    if (txnIds.length) paymentQueries.push({ transaction: { $in: txnIds } });
    if (paymentIds.length) txnQueries.push({ payment: { $in: paymentIds } });
    const linkedPaymentIds = uniqueIds(currentTxns.map((txn) => txn.payment));
    const linkedTxnIds = uniqueIds(currentPayments.map((payment) => payment.transaction));
    if (linkedPaymentIds.length) paymentQueries.push({ _id: { $in: linkedPaymentIds } });
    if (linkedTxnIds.length) txnQueries.push({ _id: { $in: linkedTxnIds } });

    const receiptNos = uniqueText([
      ...currentPayments.map((payment) => payment.receiptNo),
      ...currentTxns.map((txn) => txn.receiptNo),
    ], true);
    const paymentNos = uniqueText(currentPayments.map((payment) => payment.paymentNo));
    const txnNos = uniqueText(currentTxns.map((txn) => txn.txnNo));

    if (scopeMemberId && receiptNos.length) {
      const patterns = receiptNos.map(
        (receiptNo) => new RegExp(`^${escapeRegex(receiptNo)}$`, 'i'),
      );
      paymentQueries.push({ member: scopeMemberId, receiptNo: { $in: patterns } });
      txnQueries.push({ member: scopeMemberId, receiptNo: { $in: patterns } });
    }
    if (scopeMemberId && paymentNos.length) {
      paymentQueries.push({ member: scopeMemberId, paymentNo: { $in: paymentNos } });
    }
    if (scopeMemberId && txnNos.length) {
      txnQueries.push({ member: scopeMemberId, txnNo: { $in: txnNos } });
    }

    if (paymentQueries.length) {
      const foundPayments = await Payment.find({ $or: paymentQueries }).session(session);
      if (addPayments(foundPayments)) changed = true;
    }
    if (txnQueries.length) {
      const foundTxns = await SavingsTransaction.find({ $or: txnQueries }).session(session);
      if (addTxns(foundTxns)) changed = true;
    }
  }

  return {
    payments: [...payments.values()],
    txns: [...txns.values()],
  };
}

async function deleteLinkedNotifications({
  paymentIds = [],
  receiptNos = [],
  dueIds = [],
  session,
}) {
  const conditions = [];
  const paymentRefs = uniqueIds(paymentIds);
  if (paymentRefs.length) {
    conditions.push({
      'metadata.paymentId': {
        $in: [...new Set([...paymentRefs.map(String), ...paymentRefs])],
      },
    });
  }
  const receipts = uniqueText(receiptNos, true);
  if (receipts.length) {
    conditions.push({
      'metadata.receiptNo': {
        $in: receipts.map((receiptNo) => new RegExp(`^${escapeRegex(receiptNo)}$`, 'i')),
      },
    });
  }
  const dueRefs = uniqueIds(dueIds);
  if (dueRefs.length) {
    conditions.push({
      'metadata.dueId': {
        $in: [...new Set([...dueRefs.map(String), ...dueRefs])],
      },
    });
  }
  if (!conditions.length) return 0;

  const result = await Notification.deleteMany({ $or: conditions }, { session });
  return result.deletedCount || 0;
}

async function filterUnusedFiles(files, session) {
  if (!files.length) return files;
  const publicIds = uniqueText(
    files.filter((file) => file.kind === 'cloudinary').map((file) => file.publicId),
  );
  const urls = uniqueText(
    files.filter((file) => file.kind === 'url').map((file) => file.url),
  );
  const conditions = [];
  if (publicIds.length) conditions.push({ slipPublicId: { $in: publicIds } });
  if (urls.length) conditions.push({ slipUrl: { $in: urls } });
  if (!conditions.length) return files;

  const survivingPayments = await Payment.find({ $or: conditions })
    .select('slipPublicId slipUrl')
    .session(session);
  const usedPublicIds = new Set(
    survivingPayments.map((payment) => payment.slipPublicId).filter(Boolean),
  );
  const usedUrls = new Set(
    survivingPayments.map((payment) => payment.slipUrl).filter(Boolean),
  );
  return files.filter((file) => (
    file.kind === 'cloudinary'
      ? !usedPublicIds.has(file.publicId)
      : !usedUrls.has(file.url)
  ));
}

/**
 * Remove or re-point dues touched by a deletion.
 * A due is deleted only when nothing else references it (entry-only rule).
 */
async function reconcileDues({ dueIds, removedPaymentIds = [], removedTxnIds = [], session }) {
  const ids = uniqueIds(dueIds);
  if (!ids.length) return { deletedDueIds: [], deletedApprovalCount: 0 };
  const dues = await SavingsDue.find({ _id: { $in: ids } }).session(session);
  const deletedDueIds = [];
  let deletedApprovalCount = 0;

  for (const due of dues) {
    const remainingPayments = await Payment.find({
      savingsDue: due._id,
      _id: { $nin: removedPaymentIds },
    })
      .sort({ createdAt: 1, _id: 1 })
      .session(session);
    const remainingTxnCount = await SavingsTransaction.countDocuments({
      savingsDue: due._id,
      _id: { $nin: removedTxnIds },
    }).session(session);

    if (remainingPayments.length === 0 && remainingTxnCount === 0) {
      const approvalResult = await ApprovalRequest.deleteMany(
        { entityType: 'savings_due', entityId: due._id },
        { session },
      );
      deletedApprovalCount += approvalResult.deletedCount || 0;
      await due.deleteOne({ session });
      deletedDueIds.push(due._id);
      continue;
    }

    const latestPayment = remainingPayments[remainingPayments.length - 1] || null;
    const nextPaymentId = latestPayment ? latestPayment._id : null;
    const nextStatus = nextPaymentId ? SAVINGS_DUE_STATUS.PAID : SAVINGS_DUE_STATUS.DUE;
    if (
      String(due.payment || '') !== String(nextPaymentId || '')
      || due.status !== nextStatus
    ) {
      due.payment = nextPaymentId;
      due.status = nextStatus;
      due.paidAt = nextPaymentId
        ? (latestPayment.paidAt || due.paidAt || new Date())
        : undefined;
      await due.save({ session });
    }
  }

  return { deletedDueIds, deletedApprovalCount };
}

async function recalcAccounts(accountIds, session) {
  for (const accountId of uniqueIds(accountIds)) {
    await recalculateAccountBalance(accountId, session);
  }
}

async function hardDeleteSavingsTransaction({ id, actor, req, session }) {
  const txn = await SavingsTransaction.findById(id).session(session);
  if (!txn) {
    throw ApiError.notFound('Savings transaction not found.', 'SAVINGS_TRANSACTION_NOT_FOUND');
  }

  const { payments, txns } = await collectEntryDocs({
    memberId: txn.member || null,
    seedTxnIds: [txn._id],
    seedPaymentIds: txn.payment ? [txn.payment] : [],
    session,
  });
  const paymentIds = idsOf(payments);
  const txnIds = uniqueIds([txn._id, ...idsOf(txns)]);
  const dueIds = uniqueIds([
    txn.savingsDue,
    ...txns.map((doc) => doc.savingsDue),
    ...payments.map((payment) => payment.savingsDue),
  ]);
  const accountIds = uniqueIds([txn.account, ...txns.map((doc) => doc.account)]);
  const receiptNos = uniqueText([
    txn.receiptNo,
    ...txns.map((doc) => doc.receiptNo),
    ...payments.map((payment) => payment.receiptNo),
  ], true);

  const files = [];
  for (const payment of payments) collectPaymentFiles(payment, files);

  await deleteManyById(Payment, paymentIds, session);
  await deleteManyById(SavingsTransaction, txnIds, session);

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

  return { deleted, files: filesToCleanup };
}

async function hardDeletePayment({ id, actor, req, session }) {
  const payment = await Payment.findById(id).session(session);
  if (!payment) throw ApiError.notFound('Payment not found.', 'PAYMENT_NOT_FOUND');

  const { payments, txns } = await collectEntryDocs({
    memberId: payment.member || null,
    seedPaymentIds: [payment._id],
    seedTxnIds: payment.transaction ? [payment.transaction] : [],
    session,
  });
  const paymentIds = uniqueIds([payment._id, ...idsOf(payments)]);
  const txnIds = idsOf(txns);
  const dueIds = uniqueIds([
    payment.savingsDue,
    ...payments.map((doc) => doc.savingsDue),
    ...txns.map((doc) => doc.savingsDue),
  ]);
  const accountIds = uniqueIds(txns.map((doc) => doc.account));
  const receiptNos = uniqueText([
    payment.receiptNo,
    ...payments.map((doc) => doc.receiptNo),
    ...txns.map((doc) => doc.receiptNo),
  ], true);

  const files = [];
  for (const doc of uniqueDocs([payment], payments)) collectPaymentFiles(doc, files);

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

  return { deleted, files: filesToCleanup };
}

async function hardDeleteSavingsDue({ id, actor, req, session }) {
  const due = await SavingsDue.findById(id).session(session);
  if (!due) throw ApiError.notFound('Savings due not found.', 'SAVINGS_DUE_NOT_FOUND');

  const linkedPayment = await Payment.findOne({ savingsDue: due._id })
    .select('_id')
    .session(session);
  if (linkedPayment) {
    throw ApiError.conflict(
      'Cannot permanently delete a savings due that still has linked payments.',
      'SAVINGS_DUE_HAS_ENTRIES',
    );
  }
  const linkedTxn = await SavingsTransaction.findOne({ savingsDue: due._id })
    .select('_id')
    .session(session);
  if (linkedTxn) {
    throw ApiError.conflict(
      'Cannot permanently delete a savings due that still has linked transactions.',
      'SAVINGS_DUE_HAS_ENTRIES',
    );
  }

  const approvalResult = await ApprovalRequest.deleteMany(
    { entityType: 'savings_due', entityId: due._id },
    { session },
  );
  await due.deleteOne({ session });
  const notificationCount = await deleteLinkedNotifications({
    dueIds: [due._id],
    session,
  });

  const deleted = createCounts();
  deleted.savingsDues = 1;
  deleted.approvalRequests = approvalResult.deletedCount || 0;
  deleted.notifications = notificationCount;

  await writeAudit({
    actor: actor._id,
    action: 'savings_due.hard_deleted',
    entityType: 'SavingsDue',
    entityId: due._id,
    before: due,
    summary: `Permanently deleted unreferenced savings due ${due.dueNo} (${deleted.approvalRequests} approval request(s), ${notificationCount} notification(s)).`,
    req,
    session,
  });

  return { deleted, files: [] };
}

const HANDLERS = {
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

  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      result = await handler({ id, actor, req, session });
    });
  } finally {
    await session.endSession();
  }

  await cleanupFiles(result.files);
  return result.deleted;
}

export default { hardDeleteEntity };
