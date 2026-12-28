import mongoose from 'mongoose';
import Member from '../models/Member.js';
import SavingsAccount from '../models/SavingsAccount.js';
import SavingsTransaction from '../models/SavingsTransaction.js';
import SavingsDue from '../models/SavingsDue.js';
import Expense from '../models/Expense.js';
import Payment from '../models/Payment.js';
import ApprovalRequest from '../models/ApprovalRequest.js';
import MemberSavingsAccount from '../models/MemberSavingsAccount.js';
import {
  EXPENSE_STATUS,
  MEMBER_SAVINGS_ACCOUNT_STATUS,
  MEMBER_STATUS,
  PAYMENT_STATUS,
  TRANSACTION_STATUS,
  TRANSACTION_TYPES,
  SAVINGS_DUE_STATUS,
} from '../config/constants.js';
import { ensureCurrentPeriodDues, refreshOverdueDuesIfNeeded } from './savings.service.js';
import { getAllMonthlySavingsStates } from './monthly-savings.service.js';
import { runReminderSafetyNet } from './savings-reminder.service.js';

const PENDING_EXPENSE_STATUSES = [
  EXPENSE_STATUS.PENDING_TREASURER,
  EXPENSE_STATUS.PENDING_GS,
  EXPENSE_STATUS.PENDING_PRESIDENT,
];

function startOfToday() {
  const now = new Date();
  const dhaka = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Dhaka' }));
  dhaka.setHours(0, 0, 0, 0);
  return dhaka;
}

function startOfMonth() {
  const date = startOfToday();
  date.setDate(1);
  return date;
}

/**
 * Live administrative metrics. All monetary values are returned in paisa so
 * the client can localise them with the shared money formatter.
 */
export async function getDashboardMetrics(actor, req) {
  await ensureCurrentPeriodDues(actor, req);
  await refreshOverdueDuesIfNeeded();

  const sixMonthsAgo = startOfMonth();
  sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 5);

  const [
    totalMembers,
    activeMembers,
    collectionAgg,
    todayCollectionAgg,
    monthCollectionAgg,
    monthlyCollection,
    monthlyDueAgg,
    monthlyExpenseAgg,
    dueAgg,
    pendingDueCount,
    expenseAgg,
    pendingExpenseApprovals,
    pendingPaymentSlips,
    pendingApprovalRequests,
    savingsAgg,
    totalDues,
  ] = await Promise.all([
    Member.countDocuments({}),
    Member.countDocuments({ status: MEMBER_STATUS.ACTIVE }),
    SavingsTransaction.aggregate([
      { $match: { status: TRANSACTION_STATUS.POSTED, type: TRANSACTION_TYPES.DEPOSIT } },
      { $group: { _id: null, total: { $sum: '$amountPaisa' } } },
    ]),
    SavingsTransaction.aggregate([
      {
        $match: {
          status: TRANSACTION_STATUS.POSTED,
          type: TRANSACTION_TYPES.DEPOSIT,
          createdAt: { $gte: startOfToday() },
        },
      },
      { $group: { _id: null, total: { $sum: '$amountPaisa' } } },
    ]),
    SavingsTransaction.aggregate([
      {
        $match: {
          status: TRANSACTION_STATUS.POSTED,
          type: TRANSACTION_TYPES.DEPOSIT,
          createdAt: { $gte: startOfMonth() },
        },
      },
      { $group: { _id: null, total: { $sum: '$amountPaisa' } } },
    ]),
    SavingsTransaction.aggregate([
      {
        $match: {
          status: TRANSACTION_STATUS.POSTED,
          type: TRANSACTION_TYPES.DEPOSIT,
          createdAt: { $gte: sixMonthsAgo },
        },
      },
      {
        $group: {
          _id: {
            year: { $year: '$createdAt' },
            month: { $month: '$createdAt' },
          },
          totalPaisa: { $sum: '$amountPaisa' },
          count: { $sum: 1 },
        },
      },
      { $sort: { '_id.year': 1, '_id.month': 1 } },
    ]),
    SavingsDue.aggregate([
      {
        $match: {
          status: { $in: [SAVINGS_DUE_STATUS.DUE, SAVINGS_DUE_STATUS.OVERDUE, SAVINGS_DUE_STATUS.PAID] },
          dueDate: { $gte: sixMonthsAgo },
        },
      },
      {
        $group: {
          _id: {
            year: { $year: '$dueDate' },
            month: { $month: '$dueDate' },
          },
          totalPaisa: { $sum: '$totalDuePaisa' },
          count: { $sum: 1 },
        },
      },
      { $sort: { '_id.year': 1, '_id.month': 1 } },
    ]),
    Expense.aggregate([
      {
        $match: {
          status: EXPENSE_STATUS.APPROVED,
          $or: [
            { expenseDate: { $gte: sixMonthsAgo } },
            { expenseDate: null, createdAt: { $gte: sixMonthsAgo } },
          ],
        },
      },
      {
        $group: {
          _id: {
            year: { $year: { $ifNull: ['$expenseDate', '$createdAt'] } },
            month: { $month: { $ifNull: ['$expenseDate', '$createdAt'] } },
          },
          totalPaisa: { $sum: '$amountPaisa' },
          count: { $sum: 1 },
        },
      },
      { $sort: { '_id.year': 1, '_id.month': 1 } },
    ]),
    SavingsDue.aggregate([
      {
        $facet: {
          totalDue: [
            { $match: { status: { $in: ['due', 'overdue'] } } },
            { $group: { _id: null, total: { $sum: '$totalDuePaisa' } } },
          ],
          overdue: [
            {
              $match: {
                $or: [
                  { status: 'overdue' },
                  { status: 'due', dueDate: { $lt: new Date() } },
                ],
              },
            },
            { $group: { _id: null, total: { $sum: '$totalDuePaisa' } } },
          ],
        },
      },
    ]),
    SavingsDue.countDocuments({ status: { $in: ['due', 'overdue'] } }),
    Expense.aggregate([
      { $match: { status: EXPENSE_STATUS.APPROVED } },
      { $group: { _id: null, total: { $sum: '$amountPaisa' } } },
    ]),
    Expense.countDocuments({ status: { $in: PENDING_EXPENSE_STATUSES } }),
    Payment.countDocuments({ status: PAYMENT_STATUS.PENDING }),
    ApprovalRequest.countDocuments({ status: 'pending' }),
    SavingsAccount.aggregate([
      { $match: { status: 'active' } },
      { $group: { _id: null, total: { $sum: '$balancePaisa' } } },
    ]),
    SavingsDue.countDocuments({ status: { $in: ['due', 'overdue'] } }),
  ]);

  const totalCollection = collectionAgg[0]?.total || 0;
  const todayCollection = todayCollectionAgg[0]?.total || 0;
  const monthCollection = monthCollectionAgg[0]?.total || 0;
  const totalDue = dueAgg[0]?.totalDue[0]?.total || 0;
  const totalOverdue = dueAgg[0]?.overdue[0]?.total || 0;
  const totalExpenses = expenseAgg[0]?.total || 0;
  const totalSavingsBalance = savingsAgg[0]?.total || 0;

  return {
    totalMembers,
    activeMembers,
    totalCollection,
    todayCollection,
    monthCollection,
    monthlyCollection: monthlyCollection.map((row) => ({
      year: row._id.year,
      month: row._id.month,
      period: `${row._id.year}-${String(row._id.month).padStart(2, '0')}`,
      totalPaisa: row.totalPaisa,
      count: row.count,
    })),
    monthlyDue: monthlyDueAgg.map((row) => ({
      year: row._id.year,
      month: row._id.month,
      period: `${row._id.year}-${String(row._id.month).padStart(2, '0')}`,
      totalPaisa: row.totalPaisa,
      count: row.count,
    })),
    monthlyExpense: monthlyExpenseAgg.map((row) => ({
      year: row._id.year,
      month: row._id.month,
      period: `${row._id.year}-${String(row._id.month).padStart(2, '0')}`,
      totalPaisa: row.totalPaisa,
      count: row.count,
    })),
    totalDue,
    totalOverdue,
    totalDues,
    pendingDueCount,
    totalExpenses,
    availableFund: totalCollection - totalExpenses,
    totalSavingsBalance,
    pendingPaymentSlips,
    pendingExpenseApprovals,
    pendingApprovals: pendingPaymentSlips + pendingExpenseApprovals + pendingApprovalRequests,
    pendingApprovalRequests,
  };
}

/** Recent posted savings transactions for the dashboard feed. */
export async function getRecentTransactions(limit = 8) {
  return SavingsTransaction.find({ status: TRANSACTION_STATUS.POSTED })
    .sort({ createdAt: -1 })
    .limit(Math.min(Number(limit) || 8, 50))
    .populate('member', 'code fullName fullNameBn phone')
    .populate('account', 'accountNo type')
    .populate('postedBy', 'name')
    .lean();
}

/** Combined pending queue: manual slips and expenses awaiting a stage. */
export async function getPendingApprovals(limit = 8) {
  const perType = Math.min(Number(limit) || 8, 25);
  const [slips, expenses] = await Promise.all([
    Payment.find({ status: PAYMENT_STATUS.PENDING })
      .sort({ createdAt: -1 })
      .limit(perType)
      .populate('member', 'code fullName fullNameBn phone')
      .populate('savingsDue', 'dueNo period totalDuePaisa')
      .populate('createdBy', 'name role')
      .lean(),
    Expense.find({ status: { $in: PENDING_EXPENSE_STATUSES } })
      .sort({ createdAt: -1 })
      .limit(perType)
      .populate('createdBy', 'name role')
      .lean(),
  ]);

  return [
    ...slips.map((row) => ({ ...row, kind: 'payment_slip' })),
    ...expenses.map((row) => ({ ...row, kind: 'expense' })),
  ]
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .slice(0, perType);
}

/** Overdue members for the "needs attention" panel. */
export async function getOverdueMembers(limit = 8, actor, req) {
  await refreshOverdueDuesIfNeeded({ notify: false });
  return SavingsDue.find({ status: 'overdue' })
    .sort({ dueDate: 1 })
    .limit(Math.min(Number(limit) || 8, 50))
    .populate('member', 'code fullName fullNameBn phone')
    .lean();
}

/**
 * Aggregated member dashboard data for authenticated members.
 * Returns personal savings, dues, transactions, and profile info.
 */
export async function getMemberDashboard(memberId, actor, req) {
  await ensureCurrentPeriodDues(actor, req);
  await refreshOverdueDuesIfNeeded();

  const monthlySavings = await getAllMonthlySavingsStates(memberId);
  const monthlySummary = monthlySavings.reduce(
    (summary, account) => {
      const accountSummary = account.summary || {};
      summary.unpaidCount += accountSummary.unpaidCount || 0;
      summary.dueCount += accountSummary.dueCount || 0;
      summary.overdueCount += accountSummary.overdueCount || 0;
      summary.pendingCount += accountSummary.pendingCount || 0;
      summary.principalPaisa += accountSummary.principalPaisa || 0;
      summary.lateFeePaisa += accountSummary.lateFeePaisa || 0;
      summary.totalPaisa += accountSummary.totalPaisa || 0;
      summary.dueTotalPaisa += accountSummary.dueTotalPaisa || 0;
      summary.overdueTotalPaisa += accountSummary.overdueTotalPaisa || 0;
      return summary;
    },
    {
      unpaidCount: 0,
      dueCount: 0,
      overdueCount: 0,
      pendingCount: 0,
      principalPaisa: 0,
      lateFeePaisa: 0,
      totalPaisa: 0,
      dueTotalPaisa: 0,
      overdueTotalPaisa: 0,
    },
  );
  const firstMonthlySummary = monthlySavings[0]?.summary || {};
  monthlySummary.currentPeriod = firstMonthlySummary.currentPeriod || null;
  monthlySummary.deadline = firstMonthlySummary.deadline || null;
  monthlySummary.dueDay = firstMonthlySummary.dueDay ?? null;
  monthlySummary.lateFeePercent = firstMonthlySummary.lateFeePercent ?? null;
  monthlySummary.reminderWindowOpen = Boolean(firstMonthlySummary.reminderWindowOpen);

  await runReminderSafetyNet(actor, req).catch(() => {});

  const memberObjectId = new mongoose.Types.ObjectId(String(memberId));
  const monthStart = startOfMonth();

  const [accounts, duesResult, transactionsResult, monthlyDepositsAgg, savingsAccounts] = await Promise.all([
    SavingsAccount.find({ member: memberId }).sort({ createdAt: 1 }).lean(),
    SavingsDue.find({
      member: memberId,
      status: { $in: [SAVINGS_DUE_STATUS.DUE, SAVINGS_DUE_STATUS.OVERDUE] },
      savingsType: { $ne: 'monthly' },
    })
      .sort({ dueDate: 1 })
      .populate('member', 'code fullName phone')
      .populate('payment', 'paymentNo status receiptNo')
      .lean(),
    SavingsTransaction.find({
      member: memberId,
      status: TRANSACTION_STATUS.POSTED,
    })
      .sort({ createdAt: -1 })
      .limit(5)
      .populate('account', 'accountNo type')
      .populate('savingsDue', 'dueNo period')
      .populate('postedBy', 'name')
      .lean(),
    SavingsTransaction.aggregate([
      {
        $match: {
          member: memberObjectId,
          status: TRANSACTION_STATUS.POSTED,
          type: TRANSACTION_TYPES.DEPOSIT,
          createdAt: { $gte: monthStart },
        },
      },
      { $group: { _id: null, total: { $sum: '$amountPaisa' } } },
    ]),
    MemberSavingsAccount.find({
      member: memberId,
      status: MEMBER_SAVINGS_ACCOUNT_STATUS.APPROVED,
    })
      .sort({ accountNumber: 1 })
      .lean(),
  ]);

  // Calculate savings summary
  const totalBalance = accounts.reduce((sum, acc) => sum + (acc.balancePaisa || 0), 0);
  const activeAccounts = accounts.filter((acc) => acc.status === 'active').length;
  const monthlyDeposits = monthlyDepositsAgg[0]?.total || 0;

  // Dues summary (real dues only, excluding unpaid monthly)
  const overdueDues = duesResult.filter((d) => d.status === SAVINGS_DUE_STATUS.OVERDUE);
  const dueDues = duesResult.filter((d) => d.status === SAVINGS_DUE_STATUS.DUE);
  const totalOverdueAmount = overdueDues.reduce((sum, d) => sum + (d.totalDuePaisa || 0), 0);
  const totalDueAmount = dueDues.reduce((sum, d) => sum + (d.totalDuePaisa || 0), 0);

  // Merge with computed monthly obligations across all savings accounts
  const mergedOverdueCount = overdueDues.length + monthlySummary.overdueCount;
  const mergedOverdueAmount = totalOverdueAmount + monthlySummary.overdueTotalPaisa;
  const mergedDueCount = dueDues.length + monthlySummary.dueCount;
  const mergedDueAmount = totalDueAmount + monthlySummary.dueTotalPaisa;
  const mergedTotalItems = duesResult.length + monthlySummary.unpaidCount;
  const mergedTotalAmount = mergedOverdueAmount + mergedDueAmount;

  return {
    accounts: accounts.map((acc) => ({
      _id: acc._id,
      accountNo: acc.accountNo,
      type: acc.type,
      balancePaisa: acc.balancePaisa || 0,
      status: acc.status,
      createdAt: acc.createdAt,
    })),
    dues: {
      items: duesResult,
      summary: {
        totalOverdueCount: mergedOverdueCount,
        totalOverdueAmount: mergedOverdueAmount,
        totalDueCount: mergedDueCount,
        totalDueAmount: mergedDueAmount,
        totalItems: mergedTotalItems,
        totalAmount: mergedTotalAmount,
      },
    },
    monthlySavings,
    monthlySummary,
    savingsAccounts: savingsAccounts.map((acc) => ({
      _id: acc._id,
      accountNumber: acc.accountNumber,
      startPeriod: acc.startPeriod,
      status: acc.status,
    })),
    transactions: {
      items: transactionsResult.map((txn) => ({
        _id: txn._id,
        txnNo: txn.txnNo,
        date: txn.createdAt,
        type: txn.type,
        amountPaisa: txn.amountPaisa || 0,
        status: txn.status,
        account: txn.account,
        savingsDue: txn.savingsDue,
        postedBy: txn.postedBy,
      })),
      summary: {
        monthlyDeposits,
        totalBalance,
        activeAccounts,
      },
    },
  };
}

export default {
  getDashboardMetrics,
  getRecentTransactions,
  getPendingApprovals,
  getOverdueMembers,
  getMemberDashboard,
};
