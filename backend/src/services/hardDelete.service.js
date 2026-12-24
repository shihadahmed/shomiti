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
import ApiError from '../utils/ApiError.js';
import { writeAudit } from '../utils/audit.js';
import { ROLES } from '../config/constants.js';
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

  const { linkedPayments, linkedTxns, paymentsToTake, txnsToTake } =
    await collectDueLinkedEntries({ due, session });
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

  const { payments, txns } = await collectMemberSavingsAccountChain({
    memberAccount,
    dues,
    session,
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
