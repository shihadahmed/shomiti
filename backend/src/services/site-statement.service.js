import SavingsTransaction from '../models/SavingsTransaction.js';
import SavingsDue from '../models/SavingsDue.js';
import Expense from '../models/Expense.js';
import Payment from '../models/Payment.js';
import ApiError from '../utils/ApiError.js';
import { dhakaCalendarDate } from '../utils/dhaka-date.js';
import {
  EXPENSE_STATUS,
  PAYMENT_METHOD_LABELS,
  PAYMENT_STATUS,
  SAVINGS_DUE_STATUS,
  SAVINGS_TYPE_LABELS,
  TRANSACTION_STATUS,
  TRANSACTION_TYPES,
} from '../config/constants.js';
import { buildSiteStatementPdf } from './receipt.service.js';

const PENDING_EXPENSE_STATUSES = new Set([
  EXPENSE_STATUS.PENDING_TREASURER,
  EXPENSE_STATUS.PENDING_GS,
  EXPENSE_STATUS.PENDING_PRESIDENT,
]);

const SAVINGS_CREDIT_TYPES = new Set([
  TRANSACTION_TYPES.DEPOSIT,
  TRANSACTION_TYPES.INTEREST,
  TRANSACTION_TYPES.ADJUSTMENT,
]);

const SAVINGS_DEBIT_TYPES = new Set([
  TRANSACTION_TYPES.WITHDRAWAL,
  TRANSACTION_TYPES.FEE,
]);

const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const YEAR_PATTERN = /^\d{4}$/;

function queryString(value) {
  if (value == null) return '';
  if (Array.isArray(value)) return String(value[0] ?? '').trim();
  return String(value).trim();
}

function isValidDateOnly(value) {
  if (!DATE_ONLY_PATTERN.test(value)) return false;
  const date = new Date(`${value}T12:00:00+06:00`);
  if (Number.isNaN(date.getTime())) return false;
  return dhakaCalendarDate(date) === value;
}

function startOfDhakaDay(value) {
  return new Date(`${value}T00:00:00.000+06:00`);
}

function endOfDhakaDay(value) {
  return new Date(`${value}T23:59:59.999+06:00`);
}

/** Resolve the requested year or From-To range into inclusive Dhaka boundaries. */
export function resolveStatementPeriod(query = {}) {
  const rawYear = queryString(query.year);
  const rawFrom = queryString(query.from);
  const rawTo = queryString(query.to);

  if (rawYear) {
    if (!YEAR_PATTERN.test(rawYear)) {
      throw ApiError.badRequest('Year must be a 4-digit number.', 'INVALID_YEAR');
    }
    const year = Number(rawYear);
    if (year < 1900 || year > 2100) {
      throw ApiError.badRequest('Year is out of range.', 'INVALID_YEAR');
    }
    const from = `${rawYear}-01-01`;
    const to = `${rawYear}-12-31`;
    return {
      mode: 'year',
      year,
      from,
      to,
      start: startOfDhakaDay(from),
      end: endOfDhakaDay(to),
    };
  }

  if (!rawFrom && !rawTo) {
    throw ApiError.badRequest(
      'Provide a year or a date range (from and to).',
      'MISSING_PERIOD',
    );
  }
  if (!rawFrom || !rawTo) {
    throw ApiError.badRequest(
      'Both from and to dates are required.',
      'INCOMPLETE_DATE_RANGE',
    );
  }
  if (!isValidDateOnly(rawFrom) || !isValidDateOnly(rawTo) || rawFrom > rawTo) {
    throw ApiError.badRequest(
      'Provide a valid date range using YYYY-MM-DD dates.',
      'INVALID_DATE_RANGE',
    );
  }

  return {
    mode: 'range',
    year: null,
    from: rawFrom,
    to: rawTo,
    start: startOfDhakaDay(rawFrom),
    end: endOfDhakaDay(rawTo),
  };
}

function humanize(value) {
  if (value == null || value === '') return '-';
  return String(value)
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

function methodLabel(method) {
  return PAYMENT_METHOD_LABELS[method]?.en || humanize(method);
}

function savingsTypeLabel(type) {
  return SAVINGS_TYPE_LABELS[type]?.en || humanize(type);
}

function toDate(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function effectiveDate(primary, fallback) {
  return toDate(primary) || toDate(fallback) || new Date(0);
}

function dhakaDateText(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '';
  return dhakaCalendarDate(date);
}

function personName(member) {
  return member?.fullName || member?.fullNameBn || '';
}

function memberDisplay(member) {
  return [member?.code || '', personName(member)].filter(Boolean).join(' ');
}

function sortByDateThen(rows, tieBreaker) {
  return rows.sort((left, right) => {
    const dateDiff = left.date - right.date;
    if (dateDiff !== 0) return dateDiff;
    return String(tieBreaker(left)).localeCompare(String(tieBreaker(right)), undefined, {
      numeric: true,
    });
  });
}

function normalizeSavingsTransactions(transactions) {
  return sortByDateThen(
    transactions.map((transaction) => {
      const date = effectiveDate(transaction.postedAt, transaction.createdAt);
      const member = transaction.member || null;
      return {
        date,
        dateText: dhakaDateText(date),
        txnNo: transaction.txnNo || '',
        memberCode: member?.code || '',
        memberName: personName(member),
        member: memberDisplay(member),
        type: transaction.type || '',
        typeLabel: humanize(transaction.type),
        method: transaction.method || '',
        methodLabel: methodLabel(transaction.method),
        amountPaisa: Number(transaction.amountPaisa || 0),
        status: transaction.status || '',
        statusLabel: humanize(transaction.status),
        receiptNo: transaction.receiptNo || '',
        note: transaction.note || '',
        period: transaction.savingsDue?.period || '',
        savingsType: transaction.savingsDue?.savingsType || '',
      };
    }),
    (row) => row.txnNo,
  );
}

function normalizeDues(dues) {
  return sortByDateThen(
    dues.map((due) => {
      const date = effectiveDate(due.dueDate, due.createdAt);
      const member = due.member || null;
      const paidAt = toDate(due.paidAt);
      return {
        date,
        dateText: dhakaDateText(date),
        dueNo: due.dueNo || '',
        memberCode: member?.code || '',
        memberName: personName(member),
        member: memberDisplay(member),
        savingsType: due.savingsType || '',
        savingsTypeLabel: savingsTypeLabel(due.savingsType),
        period: due.period || '',
        principalPaisa: Number(due.principalPaisa || 0),
        lateFeePaisa: Number(due.lateFeePaisa || 0),
        totalDuePaisa: Number(due.totalDuePaisa || 0),
        status: due.status || '',
        statusLabel: humanize(due.status),
        paidAt,
        paidAtText: paidAt ? dhakaDateText(paidAt) : '',
        paymentNo: due.payment?.paymentNo || due.payment?.receiptNo || '',
      };
    }),
    (row) => row.dueNo,
  );
}

function normalizeExpenses(expenses) {
  return sortByDateThen(
    expenses.map((expense) => {
      const date = effectiveDate(expense.expenseDate, expense.createdAt);
      return {
        date,
        dateText: dhakaDateText(date),
        expenseNo: expense.expenseNo || '',
        title: expense.title || '',
        category: expense.category || '',
        payee: expense.payee || '',
        paymentMethod: expense.paymentMethod || '',
        methodLabel: methodLabel(expense.paymentMethod),
        amountPaisa: Number(expense.amountPaisa || 0),
        status: expense.status || '',
        statusLabel: humanize(expense.status),
        voucherNo: expense.voucherNo || '',
      };
    }),
    (row) => row.expenseNo,
  );
}

function normalizePayments(payments) {
  return sortByDateThen(
    payments.map((payment) => {
      const date = effectiveDate(payment.paidAt, payment.createdAt);
      const member = payment.member || null;
      return {
        date,
        dateText: dhakaDateText(date),
        paymentNo: payment.paymentNo || '',
        receiptNo: payment.receiptNo || '',
        memberCode: member?.code || '',
        memberName: personName(member),
        member: memberDisplay(member),
        method: payment.method || '',
        methodLabel: methodLabel(payment.method),
        providerRef: payment.providerRef || '',
        amountPaisa: Number(payment.amountPaisa || 0),
        status: payment.status || '',
        statusLabel: humanize(payment.status),
      };
    }),
    (row) => row.paymentNo,
  );
}

export function summarizeSiteStatement({
  savingsTransactions = [],
  dues = [],
  expenses = [],
  payments = [],
}) {
  let savingsCreditPaisa = 0;
  let savingsDebitPaisa = 0;
  let savingsPostedCount = 0;

  for (const transaction of savingsTransactions) {
    if (transaction.status !== TRANSACTION_STATUS.POSTED) continue;
    savingsPostedCount += 1;
    if (SAVINGS_CREDIT_TYPES.has(transaction.type)) {
      savingsCreditPaisa += Number(transaction.amountPaisa || 0);
    } else if (SAVINGS_DEBIT_TYPES.has(transaction.type)) {
      savingsDebitPaisa += Number(transaction.amountPaisa || 0);
    }
  }

  const savingsNetPaisa = savingsCreditPaisa - savingsDebitPaisa;

  let duesBilledPaisa = 0;
  let duesPaidPaisa = 0;
  for (const due of dues) {
    if (due.status === SAVINGS_DUE_STATUS.CANCELLED) continue;
    const total = Number(due.totalDuePaisa || 0);
    duesBilledPaisa += total;
    if (due.status === SAVINGS_DUE_STATUS.PAID) {
      duesPaidPaisa += total;
    }
  }
  const duesOutstandingPaisa = duesBilledPaisa - duesPaidPaisa;

  let approvedExpensesPaisa = 0;
  let pendingExpensesPaisa = 0;
  let approvedExpenseCount = 0;
  let pendingExpenseCount = 0;
  for (const expense of expenses) {
    const amount = Number(expense.amountPaisa || 0);
    if (expense.status === EXPENSE_STATUS.APPROVED) {
      approvedExpensesPaisa += amount;
      approvedExpenseCount += 1;
    } else if (PENDING_EXPENSE_STATUSES.has(expense.status)) {
      pendingExpensesPaisa += amount;
      pendingExpenseCount += 1;
    }
  }

  let confirmedPaymentsPaisa = 0;
  let confirmedPaymentCount = 0;
  for (const payment of payments) {
    if (payment.status !== PAYMENT_STATUS.CONFIRMED) continue;
    confirmedPaymentsPaisa += Number(payment.amountPaisa || 0);
    confirmedPaymentCount += 1;
  }

  return {
    savings: {
      creditPaisa: savingsCreditPaisa,
      debitPaisa: savingsDebitPaisa,
      netPaisa: savingsNetPaisa,
      postedCount: savingsPostedCount,
      totalCount: savingsTransactions.length,
    },
    dues: {
      billedPaisa: duesBilledPaisa,
      paidPaisa: duesPaidPaisa,
      outstandingPaisa: duesOutstandingPaisa,
      totalCount: dues.length,
    },
    expenses: {
      approvedPaisa: approvedExpensesPaisa,
      pendingPaisa: pendingExpensesPaisa,
      approvedCount: approvedExpenseCount,
      pendingCount: pendingExpenseCount,
      totalCount: expenses.length,
    },
    payments: {
      confirmedPaisa: confirmedPaymentsPaisa,
      confirmedCount: confirmedPaymentCount,
      totalCount: payments.length,
    },
    netPeriodPaisa: savingsNetPaisa - approvedExpensesPaisa,
  };
}

async function fetchStatementRows(period) {
  const { start, end } = period;
  const [transactions, dues, expenses, payments] = await Promise.all([
    SavingsTransaction.find({
      $or: [
        { postedAt: { $gte: start, $lte: end } },
        { postedAt: null, createdAt: { $gte: start, $lte: end } },
      ],
    })
      .sort({ postedAt: 1, createdAt: 1, txnNo: 1 })
      .populate('member', 'code fullName fullNameBn')
      .populate('savingsDue', 'dueNo period savingsType')
      .lean(),
    SavingsDue.find({ dueDate: { $gte: start, $lte: end } })
      .sort({ dueDate: 1, dueNo: 1 })
      .populate('member', 'code fullName fullNameBn')
      .populate('payment', 'paymentNo receiptNo status')
      .lean(),
    Expense.find({
      deletedAt: null,
      $or: [
        { expenseDate: { $gte: start, $lte: end } },
        { expenseDate: null, createdAt: { $gte: start, $lte: end } },
      ],
    })
      // Expense does not use the soft-delete plugin, so its `deletedAt` path
      // is not in the schema. Bypass the global strictQuery stripping here.
      .setOptions({ strictQuery: false })
      .sort({ expenseDate: 1, createdAt: 1, expenseNo: 1 })
      .lean(),
    Payment.find({
      $or: [
        { paidAt: { $gte: start, $lte: end } },
        { paidAt: null, createdAt: { $gte: start, $lte: end } },
      ],
    })
      .sort({ paidAt: 1, createdAt: 1, paymentNo: 1 })
      .populate('member', 'code fullName fullNameBn')
      .lean(),
  ]);

  return { transactions, dues, expenses, payments };
}

export async function buildSiteStatement(period) {
  const raw = await fetchStatementRows(period);
  const savingsTransactions = normalizeSavingsTransactions(raw.transactions);
  const dues = normalizeDues(raw.dues);
  const expenses = normalizeExpenses(raw.expenses);
  const payments = normalizePayments(raw.payments);
  const summary = summarizeSiteStatement({
    savingsTransactions,
    dues,
    expenses,
    payments,
  });

  return {
    period: {
      mode: period.mode,
      year: period.year,
      from: period.from,
      to: period.to,
    },
    generatedAt: new Date().toISOString(),
    summary,
    savingsTransactions,
    dues,
    expenses,
    payments,
  };
}

function csvEscape(value) {
  const text = value == null ? '' : String(value);
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function csvLine(values) {
  return values.map(csvEscape).join(',');
}

function csvAmount(paisa) {
  return (Number(paisa || 0) / 100).toFixed(2);
}

export function buildSiteStatementCsv(statement) {
  const { period, summary } = statement;
  const lines = [];

  lines.push(csvLine(['Full-Site Financial Statement']));
  lines.push(csvLine(['Period From', period.from]));
  lines.push(csvLine(['Period To', period.to]));
  lines.push('');
  lines.push(csvLine(['Summary']));
  lines.push(csvLine(['Metric', 'Value']));
  lines.push(csvLine(['Savings Credit (BDT)', csvAmount(summary.savings.creditPaisa)]));
  lines.push(csvLine(['Savings Debit (BDT)', csvAmount(summary.savings.debitPaisa)]));
  lines.push(csvLine(['Savings Net (BDT)', csvAmount(summary.savings.netPaisa)]));
  lines.push(csvLine(['Savings Posted Count', summary.savings.postedCount]));
  lines.push(csvLine(['Dues Billed (BDT)', csvAmount(summary.dues.billedPaisa)]));
  lines.push(csvLine(['Dues Paid (BDT)', csvAmount(summary.dues.paidPaisa)]));
  lines.push(csvLine(['Dues Outstanding (BDT)', csvAmount(summary.dues.outstandingPaisa)]));
  lines.push(csvLine(['Approved Expenses (BDT)', csvAmount(summary.expenses.approvedPaisa)]));
  lines.push(csvLine(['Pending Expenses (BDT)', csvAmount(summary.expenses.pendingPaisa)]));
  lines.push(csvLine(['Confirmed Payments (BDT)', csvAmount(summary.payments.confirmedPaisa)]));
  lines.push(csvLine(['Net Period Position (BDT)', csvAmount(summary.netPeriodPaisa)]));
  lines.push('');

  lines.push(csvLine(['Savings Transactions']));
  lines.push(
    csvLine([
      'Date',
      'Txn No',
      'Member Code',
      'Member Name',
      'Type',
      'Method',
      'Amount (BDT)',
      'Status',
      'Receipt No',
      'Note',
    ]),
  );
  for (const row of statement.savingsTransactions) {
    lines.push(
      csvLine([
        row.dateText,
        row.txnNo,
        row.memberCode,
        row.memberName,
        row.type,
        row.method,
        csvAmount(row.amountPaisa),
        row.status,
        row.receiptNo,
        row.note,
      ]),
    );
  }
  lines.push('');

  lines.push(csvLine(['Savings Dues']));
  lines.push(
    csvLine([
      'Date',
      'Due No',
      'Member Code',
      'Member Name',
      'Type',
      'Period',
      'Principal (BDT)',
      'Late Fee (BDT)',
      'Total Due (BDT)',
      'Status',
      'Paid On',
    ]),
  );
  for (const row of statement.dues) {
    lines.push(
      csvLine([
        row.dateText,
        row.dueNo,
        row.memberCode,
        row.memberName,
        row.savingsType,
        row.period,
        csvAmount(row.principalPaisa),
        csvAmount(row.lateFeePaisa),
        csvAmount(row.totalDuePaisa),
        row.status,
        row.paidAtText,
      ]),
    );
  }
  lines.push('');

  lines.push(csvLine(['Expenses']));
  lines.push(
    csvLine([
      'Date',
      'Expense No',
      'Title',
      'Category',
      'Payee',
      'Method',
      'Amount (BDT)',
      'Status',
    ]),
  );
  for (const row of statement.expenses) {
    lines.push(
      csvLine([
        row.dateText,
        row.expenseNo,
        row.title,
        row.category,
        row.payee,
        row.paymentMethod,
        csvAmount(row.amountPaisa),
        row.status,
      ]),
    );
  }
  lines.push('');

  lines.push(csvLine(['Payments']));
  lines.push(
    csvLine([
      'Date',
      'Payment No',
      'Receipt No',
      'Member Code',
      'Member Name',
      'Method',
      'Provider Ref',
      'Amount (BDT)',
      'Status',
    ]),
  );
  for (const row of statement.payments) {
    lines.push(
      csvLine([
        row.dateText,
        row.paymentNo,
        row.receiptNo,
        row.memberCode,
        row.memberName,
        row.method,
        row.providerRef,
        csvAmount(row.amountPaisa),
        row.status,
      ]),
    );
  }

  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export async function exportSiteStatement(query = {}) {
  const rawFormat = queryString(query.format || 'pdf').toLowerCase() || 'pdf';
  if (!['pdf', 'csv'].includes(rawFormat)) {
    throw ApiError.badRequest(
      'Unsupported export format. Use pdf or csv.',
      'UNSUPPORTED_FORMAT',
    );
  }

  const period = resolveStatementPeriod(query);
  const statement = await buildSiteStatement(period);
  const filename = `site-statement-${period.from}-to-${period.to}.${rawFormat}`;

  if (rawFormat === 'csv') {
    return {
      buffer: Buffer.from(buildSiteStatementCsv(statement), 'utf8'),
      filename,
      contentType: 'text/csv; charset=utf-8',
    };
  }

  const buffer = await buildSiteStatementPdf(statement);
  return {
    buffer,
    filename,
    contentType: 'application/pdf',
  };
}

export default {
  resolveStatementPeriod,
  buildSiteStatement,
  summarizeSiteStatement,
  buildSiteStatementCsv,
  exportSiteStatement,
};
