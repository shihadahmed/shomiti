import mongoose from 'mongoose';
import fs from 'node:fs/promises';
import path from 'node:path';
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
import ApiError from '../utils/ApiError.js';
import { writeAudit } from '../utils/audit.js';
import { ROLES, SAVINGS_DUE_STATUS } from '../config/constants.js';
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

function idVariants(ids) {
  const result = [];
  const seen = new Set();
  for (const id of uniqueIds(ids)) {
    for (const value of [String(id), id]) {
      const key = `${typeof value}:${String(value)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(value);
    }
  }
  return result;
}

async function deleteManyById(Model, ids, session) {
  if (!ids.length) return { deletedCount: 0 };
  return Model.deleteMany({ _id: { $in: ids } }, { session });
}

const CLOUDINARY_RESOURCE_TYPES = new Set(['image', 'video', 'raw']);

function parseCloudinaryUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  let parsed;
  try {
    parsed = new URL(value.trim());
  } catch {
    return null;
  }
  if (parsed.hostname.toLowerCase() !== 'res.cloudinary.com') return null;
  const segments = parsed.pathname
    .split('/')
    .filter(Boolean)
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    });
  if (segments.length < 4) return null;
  const resourceType = segments[1];
  if (!CLOUDINARY_RESOURCE_TYPES.has(resourceType)) return null;
  let rest = segments.slice(3);
  const versionIndex = rest.findIndex((segment) => /^v\d+$/.test(segment));
  if (versionIndex !== -1) {
    rest = rest.slice(versionIndex + 1);
  }
  if (!rest.length) return null;
  let publicId = rest.join('/');
  if (resourceType === 'image' || resourceType === 'video') {
    publicId = publicId.replace(/\.[a-zA-Z0-9]{1,8}$/, '');
  }
  if (!publicId) return null;
  return { publicId, resourceType };
}

function pushLocalOrCloudinaryUrl(url, files, extra = {}) {
  if (typeof url !== 'string') return;
  const trimmed = url.trim();
  if (!trimmed) return;
  if (trimmed.startsWith('/private-uploads/') || trimmed.startsWith('/api/uploads/')) {
    files.push({ kind: 'local', url: trimmed, ...extra });
    return;
  }
  const parsed = parseCloudinaryUrl(trimmed);
  if (parsed) {
    files.push({
      kind: 'cloudinary',
      publicId: parsed.publicId,
      resourceType: parsed.resourceType,
      url: trimmed,
      ...extra,
    });
  }
}

function collectPaymentFiles(payment, files) {
  if (payment.slipPublicId) {
    files.push({
      kind: 'cloudinary',
      publicId: payment.slipPublicId,
      resourceType: String(payment.slipMimeType || '').startsWith('image/') ? 'image' : 'raw',
      source: 'payment',
    });
  } else if (payment.slipUrl) {
    pushLocalOrCloudinaryUrl(payment.slipUrl, files, { source: 'payment' });
  }
}

function collectMemberFiles(member, files) {
  const urls = [member.photo, member.nidDocument];
  for (const nominee of member.nominees || []) {
    urls.push(nominee.photo, nominee.nidDocument);
  }
  for (const url of urls) {
    pushLocalOrCloudinaryUrl(url, files, { source: 'member' });
  }
}

function collectDocumentFiles(doc, files) {
  const file = doc.file || {};
  if (file.publicId) {
    files.push({
      kind: 'cloudinary',
      publicId: file.publicId,
      resourceType: file.resourceType || 'raw',
      source: 'document',
    });
  } else if (file.url) {
    pushLocalOrCloudinaryUrl(file.url, files, { source: 'document' });
  }
  if (
    file.publicId
    && typeof file.url === 'string'
    && (file.url.startsWith('/private-uploads/') || file.url.startsWith('/api/uploads/'))
  ) {
    files.push({ kind: 'local', url: file.url, source: 'document' });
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
      const key = `cloudinary:${file.resourceType}:${file.publicId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      try {
        await cloudinary.uploader.destroy(file.publicId, { resource_type: file.resourceType });
      } catch (error) {
        console.warn(`[hard-delete] Could not remove Cloudinary file ${file.publicId}: ${error.message}`);
      }
    } else if (file.kind === 'local' || file.kind === 'url') {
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

  let scopeMemberId = memberId || null;
  const initialPaymentIds = uniqueIds(seedPaymentIds);
  const initialTxnIds = uniqueIds(seedTxnIds);

  if (initialPaymentIds.length) {
    const filter = { _id: { $in: initialPaymentIds } };
    if (scopeMemberId) filter.member = scopeMemberId;
    addPayments(await Payment.find(filter).session(session));
  }
  if (initialTxnIds.length) {
    const filter = { _id: { $in: initialTxnIds } };
    if (scopeMemberId) filter.member = scopeMemberId;
    addTxns(await SavingsTransaction.find(filter).session(session));
  }

  let changed = true;
  for (let pass = 0; pass < 25 && changed; pass += 1) {
    changed = false;
    if (!scopeMemberId) {
      const scopedDoc = [...txns.values(), ...payments.values()].find((doc) => doc.member);
      if (scopedDoc) {
        scopeMemberId = scopedDoc.member;
        changed = true;
      }
    }
    const memberFilter = scopeMemberId ? { member: scopeMemberId } : {};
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

    if (receiptNos.length) {
      const patterns = receiptNos.map(
        (receiptNo) => new RegExp(`^${escapeRegex(receiptNo)}$`, 'i'),
      );
      paymentQueries.push({ receiptNo: { $in: patterns } });
      txnQueries.push({ receiptNo: { $in: patterns } });
    }
    if (paymentNos.length) paymentQueries.push({ paymentNo: { $in: paymentNos } });
    if (txnNos.length) txnQueries.push({ txnNo: { $in: txnNos } });

    if (paymentQueries.length) {
      const foundPayments = await Payment.find({ ...memberFilter, $or: paymentQueries })
        .session(session);
      if (addPayments(foundPayments)) changed = true;
    }
    if (txnQueries.length) {
      const foundTxns = await SavingsTransaction.find({ ...memberFilter, $or: txnQueries })
        .session(session);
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
  userIds = [],
  documentIds = [],
  memberIds = [],
  memberCodes = [],
  accountIds = [],
  session,
}) {
  const conditions = [];
  const addIdMetadata = (metadataPath, ids) => {
    const values = idVariants(ids);
    if (values.length) conditions.push({ [metadataPath]: { $in: values } });
  };

  addIdMetadata('metadata.paymentId', paymentIds);
  addIdMetadata('metadata.dueId', dueIds);
  addIdMetadata('metadata.userId', userIds);
  addIdMetadata('metadata.documentId', documentIds);
  addIdMetadata('metadata.mentionedMemberId', memberIds);
  addIdMetadata('metadata.memberId', memberIds);
  addIdMetadata('metadata.accountId', accountIds);
  addIdMetadata('metadata.savingsAccountId', accountIds);
  addIdMetadata('metadata.memberSavingsAccountId', accountIds);

  const receipts = uniqueText(receiptNos, true);
  if (receipts.length) {
    conditions.push({
      'metadata.receiptNo': {
        $in: receipts.map((receiptNo) => new RegExp(`^${escapeRegex(receiptNo)}$`, 'i')),
      },
    });
  }
  const linkedUserIds = uniqueIds(userIds);
  if (linkedUserIds.length) conditions.push({ user: { $in: linkedUserIds } });

  const codes = uniqueText(memberCodes);
  if (codes.length) conditions.push({ 'metadata.memberCode': { $in: codes } });

  if (!conditions.length) return 0;

  const result = await Notification.deleteMany({ $or: conditions }, { session });
  return result.deletedCount || 0;
}

async function filterUnusedFiles(files, session) {
  if (!files.length) return files;
  const paymentFiles = files.filter((file) => file.source === 'payment');
  if (!paymentFiles.length) return files;
  const publicIds = uniqueText(
    paymentFiles.filter((file) => file.kind === 'cloudinary').map((file) => file.publicId),
  );
  const urls = uniqueText(
    paymentFiles
      .filter((file) => typeof file.url === 'string' && file.url.trim())
      .map((file) => file.url.trim()),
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
  return files.filter((file) => {
    if (file.source !== 'payment') return true;
    if (file.kind === 'cloudinary') {
      if (usedPublicIds.has(file.publicId)) return false;
      if (file.url && usedUrls.has(file.url.trim())) return false;
      return true;
    }
    if (typeof file.url === 'string' && usedUrls.has(file.url.trim())) return false;
    return true;
  });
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

  const memberFilter = due.member ? { member: due.member } : {};
  const paymentConditions = [{ savingsDue: due._id }];
  if (due.payment) paymentConditions.push({ _id: due.payment });
  const linkedPayments = await Payment.find({ ...memberFilter, $or: paymentConditions })
    .session(session);
  const linkedPaymentIds = idsOf(linkedPayments);

  const txnConditions = [{ savingsDue: due._id }];
  if (linkedPaymentIds.length) txnConditions.push({ payment: { $in: linkedPaymentIds } });
  const linkedTxns = await SavingsTransaction.find({ ...memberFilter, $or: txnConditions })
    .session(session);

  let deleteLinkedEntry = false;
  if (
    linkedPayments.length <= 1
    && linkedTxns.length <= 1
    && linkedPayments.length + linkedTxns.length > 0
  ) {
    const expanded = await collectEntryDocs({
      memberId: due.member || null,
      seedPaymentIds: linkedPaymentIds,
      seedTxnIds: idsOf(linkedTxns),
      session,
    });
    deleteLinkedEntry = expanded.payments.length === linkedPayments.length
      && expanded.txns.length === linkedTxns.length;
  }

  const paymentsToDelete = deleteLinkedEntry ? linkedPayments : [];
  const txnsToDelete = deleteLinkedEntry ? linkedTxns : [];
  const paymentIds = idsOf(paymentsToDelete);
  const txnIds = idsOf(txnsToDelete);
  const receiptNos = uniqueText([
    ...paymentsToDelete.map((payment) => payment.receiptNo),
    ...txnsToDelete.map((txn) => txn.receiptNo),
  ], true);
  const accountIds = uniqueIds(txnsToDelete.map((txn) => txn.account));
  const files = [];
  for (const payment of paymentsToDelete) collectPaymentFiles(payment, files);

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

  return { deleted, files: filesToCleanup };
}


async function hardDeleteSavingsAccount({ id, actor, req, session }) {
  const account = await SavingsAccount.findById(id).session(session);
  if (!account) {
    throw ApiError.notFound('Savings account not found.', 'SAVINGS_ACCOUNT_NOT_FOUND');
  }

  const memberFilter = account.member ? { member: account.member } : {};
  const txns = await SavingsTransaction.find({
    ...memberFilter,
    account: account._id,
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

  const dueConditions = [];
  const dueRefs = uniqueIds([
    ...txns.map((txn) => txn.savingsDue),
    ...payments.map((payment) => payment.savingsDue),
  ]);
  if (dueRefs.length) dueConditions.push({ _id: { $in: dueRefs } });
  if (paymentIds.length) dueConditions.push({ payment: { $in: paymentIds } });
  const dues = dueConditions.length
    ? await SavingsDue.find({ ...memberFilter, $or: dueConditions }).session(session)
    : [];
  const dueIds = idsOf(dues);

  const receiptNos = uniqueText([
    ...payments.map((payment) => payment.receiptNo),
    ...txns.map((txn) => txn.receiptNo),
  ], true);
  const files = [];
  for (const payment of payments) collectPaymentFiles(payment, files);

  await deleteManyById(SavingsTransaction, txnIds, session);
  await deleteManyById(Payment, paymentIds, session);
  const { deletedDueIds, deletedApprovalCount } = await reconcileDues({
    dueIds,
    removedPaymentIds: paymentIds,
    removedTxnIds: txnIds,
    session,
  });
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

  return { deleted, files: filesToCleanup };
}

async function hardDeleteMemberSavingsAccount({ id, actor, req, session }) {
  const memberAccount = await MemberSavingsAccount.findById(id).session(session);
  if (!memberAccount) {
    throw ApiError.notFound('Member savings account not found.', 'MEMBER_SAVINGS_ACCOUNT_NOT_FOUND');
  }

  const memberFilter = memberAccount.member ? { member: memberAccount.member } : {};
  const dues = await SavingsDue.find({
    ...memberFilter,
    savingsAccount: memberAccount._id,
  }).session(session);
  const dueIds = idsOf(dues);

  const paymentsMap = new Map();
  const txnsMap = new Map();
  const addPayments = (docs) => {
    for (const doc of docs || []) {
      if (!doc) continue;
      const key = String(doc._id);
      if (!paymentsMap.has(key)) paymentsMap.set(key, doc);
    }
  };
  const addTxns = (docs) => {
    for (const doc of docs || []) {
      if (!doc) continue;
      const key = String(doc._id);
      if (!txnsMap.has(key)) txnsMap.set(key, doc);
    }
  };

  if (dueIds.length) {
    const duePaymentRefs = uniqueIds(dues.map((due) => due.payment));
    for (let pass = 0; pass < 10; pass += 1) {
      const beforePayments = paymentsMap.size;
      const beforeTxns = txnsMap.size;
      const paymentIds = idsOf([...paymentsMap.values()]);
      const txnIds = idsOf([...txnsMap.values()]);
      const txnPaymentRefs = uniqueIds([...txnsMap.values()].map((txn) => txn.payment));
      const paymentTxnRefs = uniqueIds(
        [...paymentsMap.values()].map((payment) => payment.transaction),
      );

      const paymentConditions = [{ savingsDue: { $in: dueIds } }];
      if (duePaymentRefs.length) paymentConditions.push({ _id: { $in: duePaymentRefs } });
      if (txnIds.length) paymentConditions.push({ transaction: { $in: txnIds } });
      if (txnPaymentRefs.length) paymentConditions.push({ _id: { $in: txnPaymentRefs } });
      addPayments(await Payment.find({ ...memberFilter, $or: paymentConditions })
        .session(session));

      const txnConditions = [{ savingsDue: { $in: dueIds } }];
      if (paymentIds.length) txnConditions.push({ payment: { $in: paymentIds } });
      if (paymentTxnRefs.length) txnConditions.push({ _id: { $in: paymentTxnRefs } });
      addTxns(await SavingsTransaction.find({ ...memberFilter, $or: txnConditions })
        .session(session));

      if (paymentsMap.size === beforePayments && txnsMap.size === beforeTxns) break;
    }
  }

  const payments = [...paymentsMap.values()];
  const txns = [...txnsMap.values()];
  const paymentIds = idsOf(payments);
  const txnIds = idsOf(txns);
  const receiptNos = uniqueText([
    ...payments.map((payment) => payment.receiptNo),
    ...txns.map((txn) => txn.receiptNo),
  ], true);
  const accountIds = uniqueIds(txns.map((txn) => txn.account));
  const files = [];
  for (const payment of payments) collectPaymentFiles(payment, files);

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

  return { deleted, files: filesToCleanup };
}

async function hardDeleteMember({ id, actor, req, session }) {
  const member = await Member.findById(id).session(session);
  if (!member) {
    throw ApiError.notFound('Member not found.', 'MEMBER_NOT_FOUND');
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

  return { deleted, files: filesToCleanup };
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
