import mongoose from 'mongoose';
import fs from 'node:fs/promises';
import path from 'node:path';
import Member from '../../models/Member.js';
import User from '../../models/User.js';
import SavingsAccount from '../../models/SavingsAccount.js';
import MemberSavingsAccount from '../../models/MemberSavingsAccount.js';
import SavingsDue from '../../models/SavingsDue.js';
import Payment from '../../models/Payment.js';
import SavingsTransaction from '../../models/SavingsTransaction.js';
import SavingsReminder from '../../models/SavingsReminder.js';
import SchemeEnrollment from '../../models/SchemeEnrollment.js';
import Document from '../../models/Document.js';
import ApprovalRequest from '../../models/ApprovalRequest.js';
import Notification from '../../models/Notification.js';
import { recalculateAccountBalance } from '../savings.service.js';
import { PRIVATE_UPLOAD_ROOT, PUBLIC_UPLOAD_ROOT } from '../../middleware/upload.js';
import cloudinary from '../../config/cloudinary.js';
import { SAVINGS_DUE_STATUS } from '../../config/constants.js';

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

/** Active rows only: `deletedAt == null`. */
export function partitionActive(docs) {
  const active = [];
  const deleted = [];
  for (const doc of docs || []) {
    if (!doc) continue;
    if (doc.deletedAt == null) active.push(doc);
    else deleted.push(doc);
  }
  return { active, deleted };
}

function queryOptions(session, includeDeleted) {
  const opts = {};
  if (session) opts.session = session;
  if (includeDeleted === true) opts.includeDeleted = true;
  return opts;
}

async function deleteManyById(Model, ids, session) {
  if (!ids.length) return { deletedCount: 0 };
  return Model.deleteMany({ _id: { $in: ids } }, queryOptions(session, true));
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
 *
 * When `claimableOnly` is true, docs with `deletedAt != null` are ignored for
 * both the result and expansion (treats old deleted docs as absent).
 */
async function collectEntryDocs({
  memberId = null,
  seedPaymentIds = [],
  seedTxnIds = [],
  session,
  includeDeleted = true,
  claimableOnly = false,
}) {
  const payments = new Map();
  const txns = new Map();

  const isUsable = (doc) => !claimableOnly || doc.deletedAt == null;

  const addPayments = (docs) => {
    let changed = false;
    for (const doc of docs || []) {
      if (!doc || !isUsable(doc)) continue;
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
      if (!doc || !isUsable(doc)) continue;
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

  const opts = queryOptions(session, includeDeleted);

  if (initialPaymentIds.length) {
    const filter = { _id: { $in: initialPaymentIds } };
    if (scopeMemberId) filter.member = scopeMemberId;
    addPayments(await Payment.find(filter, null, opts));
  }
  if (initialTxnIds.length) {
    const filter = { _id: { $in: initialTxnIds } };
    if (scopeMemberId) filter.member = scopeMemberId;
    addTxns(await SavingsTransaction.find(filter, null, opts));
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

    const receiptNos = uniqueText(
      [
        ...currentPayments.map((payment) => payment.receiptNo),
        ...currentTxns.map((txn) => txn.receiptNo),
      ],
      true,
    );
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
      const foundPayments = await Payment.find(
        { ...memberFilter, $or: paymentQueries },
        null,
        opts,
      );
      if (addPayments(foundPayments)) changed = true;
    }
    if (txnQueries.length) {
      const foundTxns = await SavingsTransaction.find(
        { ...memberFilter, $or: txnQueries },
        null,
        opts,
      );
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

  const result = await Notification.deleteMany(
    { $or: conditions },
    queryOptions(session, true),
  );
  return result.deletedCount || 0;
}

/** Build the linked-notification $or filter from claim params, or null when empty. */
export function buildLinkedNotificationFilter(params = {}) {
  const {
    paymentIds = [],
    receiptNos = [],
    dueIds = [],
    userIds = [],
    documentIds = [],
    memberIds = [],
    memberCodes = [],
    accountIds = [],
  } = params;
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

  if (!conditions.length) return null;
  return { $or: conditions };
}

/** Find linked notifications (active scope by default; withDeleted when requested). */
export async function findLinkedNotifications(params, session, options = {}) {
  const { includeDeleted = false } = options;
  const filter = buildLinkedNotificationFilter(params);
  if (!filter) return [];
  return Notification.find(filter, null, queryOptions(session, includeDeleted));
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
  const { orphans, repoints } = await planDueReconciliation({
    dueIds,
    removedPaymentIds,
    removedTxnIds,
    session,
  });

  const deletedDueIds = [];
  let deletedApprovalCount = 0;

  for (const due of orphans) {
    const approvalResult = await ApprovalRequest.deleteMany(
      { entityType: 'savings_due', entityId: due._id },
      { session },
    );
    deletedApprovalCount += approvalResult.deletedCount || 0;
    await due.deleteOne({ session });
    deletedDueIds.push(due._id);
  }

  for (const { due, nextPaymentId, nextStatus, nextPaidAt, changed } of repoints) {
    if (!changed) continue;
    due.payment = nextPaymentId;
    due.status = nextStatus;
    due.paidAt = nextPaidAt;
    await due.save({ session });
  }

  return { deletedDueIds, deletedApprovalCount };
}

async function planDueReconciliation({
  dueIds,
  removedPaymentIds = [],
  removedTxnIds = [],
  session,
}) {
  const ids = uniqueIds(dueIds);
  if (!ids.length) return { orphans: [], repoints: [] };
  const dues = await SavingsDue.find({ _id: { $in: ids } }).session(session);
  const removedPaymentSet = new Set(uniqueIds(removedPaymentIds).map(String));
  const removedTxnSet = new Set(uniqueIds(removedTxnIds).map(String));
  const orphans = [];
  const repoints = [];

  for (const due of dues) {
    const remainingPayments = await Payment.find({
      savingsDue: due._id,
      _id: { $nin: [...removedPaymentSet] },
    })
      .sort({ createdAt: 1, _id: 1 })
      .session(session);
    const remainingTxnCount = await SavingsTransaction.countDocuments({
      savingsDue: due._id,
      _id: { $nin: [...removedTxnSet] },
    }).session(session);

    if (remainingPayments.length === 0 && remainingTxnCount === 0) {
      orphans.push(due);
      continue;
    }

    const latestPayment = remainingPayments[remainingPayments.length - 1] || null;
    const nextPaymentId = latestPayment ? latestPayment._id : null;
    const nextStatus = nextPaymentId ? SAVINGS_DUE_STATUS.PAID : SAVINGS_DUE_STATUS.DUE;
    const nextPaidAt = nextPaymentId
      ? latestPayment.paidAt || due.paidAt || new Date()
      : undefined;
    const changed =
      String(due.payment || '') !== String(nextPaymentId || '')
      || due.status !== nextStatus;

    repoints.push({ due, nextPaymentId, nextStatus, nextPaidAt, changed });
  }

  return { orphans, repoints };
}

async function recalcAccounts(accountIds, session) {
  for (const accountId of uniqueIds(accountIds)) {
    await recalculateAccountBalance(accountId, session);
  }
}

/**
 * Extracted from `hardDeleteMemberSavingsAccount`: collects all payments and
 * transactions linked to a set of dues via iterative expansion.
 */
async function collectMemberSavingsAccountChain({
  memberAccount,
  memberId,
  dues,
  session,
  includeDeleted = true,
  claimableOnly = false,
}) {
  const memberFilter = memberAccount.member ? { member: memberAccount.member } : {};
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

  const dueIds = idsOf(dues || []);
  const opts = queryOptions(session, includeDeleted);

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
      addPayments(await Payment.find({ ...memberFilter, $or: paymentConditions }, null, opts));

      const txnConditions = [{ savingsDue: { $in: dueIds } }];
      if (paymentIds.length) txnConditions.push({ payment: { $in: paymentIds } });
      if (paymentTxnRefs.length) txnConditions.push({ _id: { $in: paymentTxnRefs } });
      addTxns(await SavingsTransaction.find({ ...memberFilter, $or: txnConditions }, null, opts));

      if (paymentsMap.size === beforePayments && txnsMap.size === beforeTxns) break;
    }
  }

  const payments = [...paymentsMap.values()];
  const txns = [...txnsMap.values()];
  return { payments, txns };
}

/**
 * Active/withDeleted query per options for entries linked to a due, with the
 * same ownership rule (`<=1` each, at least one, expanded counts equal linked
 * counts). `includeDeleted: false` or `claimableOnly: true` excludes old
 * deleted docs.
 */
async function collectDueLinkedEntries({
  due,
  session,
  includeDeleted = true,
  claimableOnly = false,
}) {
  const memberFilter = due.member ? { member: due.member } : {};
  const paymentConditions = [{ savingsDue: due._id }];
  if (due.payment) paymentConditions.push({ _id: due.payment });
  const linkedPayments = await Payment.find(
    { ...memberFilter, $or: paymentConditions },
    null,
    queryOptions(session, includeDeleted),
  );
  const linkedPaymentIds = idsOf(linkedPayments);

  const txnConditions = [{ savingsDue: due._id }];
  if (linkedPaymentIds.length) txnConditions.push({ payment: { $in: linkedPaymentIds } });
  const linkedTxns = await SavingsTransaction.find(
    { ...memberFilter, $or: txnConditions },
    null,
    queryOptions(session, includeDeleted),
  );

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
      includeDeleted,
      claimableOnly,
    });
    deleteLinkedEntry =
      expanded.payments.length === linkedPayments.length
      && expanded.txns.length === linkedTxns.length;
  }

  const paymentsToTake = deleteLinkedEntry ? linkedPayments : [];
  const txnsToTake = deleteLinkedEntry ? linkedTxns : [];
  return { linkedPayments, linkedTxns, paymentsToTake, txnsToTake };
}

export {
  createCounts,
  idsOf,
  uniqueDocs,
  uniqueIds,
  uniqueText,
  escapeRegex,
  idVariants,
  deleteManyById,
  parseCloudinaryUrl,
  pushLocalOrCloudinaryUrl,
  collectPaymentFiles,
  collectMemberFiles,
  collectDocumentFiles,
  resolveLocalUploadPath,
  cleanupFiles,
  collectEntryDocs,
  deleteLinkedNotifications,
  filterUnusedFiles,
  reconcileDues,
  planDueReconciliation,
  recalcAccounts,
  collectMemberSavingsAccountChain,
  collectDueLinkedEntries,
};
