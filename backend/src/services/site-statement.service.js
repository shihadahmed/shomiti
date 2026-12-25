import SavingsTransaction from '../models/SavingsTransaction.js';
import SavingsDue from '../models/SavingsDue.js';
import Expense from '../models/Expense.js';
import Payment from '../models/Payment.js';
import Member from '../models/Member.js';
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
const OBJECT_ID_PATTERN = /^[0-9a-fA-F]{24}$/;
const STATEMENT_SECTION_ORDER = ['savings', 'dues', 'expenses', 'payments'];
const STATEMENT_SUBJECTS = ['all', ...STATEMENT_SECTION_ORDER];
const STATEMENT_SUBJECT_LABELS = {
  all: 'All',
  savings: 'Savings',
  dues: 'Dues',
  expenses: 'Expenses',
  payments: 'Payments',
};
const MEMBER_EXPENSE_NOTE = 'Expenses are site-wide and excluded from member-filtered statements.';

function queryString(value) {
  if (value == null) return '';
  if (Array.isArray(value)) return String(value[0] ?? '').trim();
  return String(value).trim();
}

export function normalizeStatementSubject(value) {
  const normalized = queryString(value).toLowerCase() || 'all';
  if (!STATEMENT_SUBJECTS.includes(normalized)) {
    throw ApiError.badRequest(
      'Unsupported statement subject. Use all, savings, dues, expenses, or payments.',
      'INVALID_SUBJECT',
    );
  }
  return normalized;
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

export async function resolveStatementMember(query = {}) {
  const memberId = queryString(query.memberId);
  if (!memberId) return null;
  if (!OBJECT_ID_PATTERN.test(memberId)) {
    throw ApiError.badRequest('Member id is invalid.', 'INVALID_MEMBER_ID');
  }
  const member = await Member.findById(memberId)
    .select('code fullName fullNameBn')
    .lean();
  if (!member) {
    throw ApiError.notFound('Member not found.', 'MEMBER_NOT_FOUND');
  }
  return {
    id: String(member._id),
    code: member.code || '',
    name: personName(member),
    display: memberDisplay(member),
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

async function fetchStatementRows(period, { sections = STATEMENT_SECTION_ORDER, memberId = null } = {}) {
  const { start, end } = period;
  const included = new Set(sections);
  const memberMatch = memberId ? { member: memberId } : {};
  const [transactions, dues, expenses, payments] = await Promise.all([
    included.has('savings')
      ? SavingsTransaction.find({
        ...memberMatch,
        $or: [
          { postedAt: { $gte: start, $lte: end } },
          { postedAt: null, createdAt: { $gte: start, $lte: end } },
        ],
      })
        .sort({ postedAt: 1, createdAt: 1, txnNo: 1 })
        .populate('member', 'code fullName fullNameBn')
        .populate('savingsDue', 'dueNo period savingsType')
        .lean()
      : [],
    included.has('dues')
      ? SavingsDue.find({ ...memberMatch, dueDate: { $gte: start, $lte: end } })
        .sort({ dueDate: 1, dueNo: 1 })
        .populate('member', 'code fullName fullNameBn')
        .populate('payment', 'paymentNo receiptNo status')
        .lean()
      : [],
    included.has('expenses') && !memberId
      ? Expense.find({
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
        .lean()
      : [],
    included.has('payments')
      ? Payment.find({
        ...memberMatch,
        $or: [
          { paidAt: { $gte: start, $lte: end } },
          { paidAt: null, createdAt: { $gte: start, $lte: end } },
        ],
      })
        .sort({ paidAt: 1, createdAt: 1, paymentNo: 1 })
        .populate('member', 'code fullName fullNameBn')
        .lean()
      : [],
  ]);

  return { transactions, dues, expenses, payments };
}

export async function buildSiteStatement(period, options = {}) {
  const subject = normalizeStatementSubject(options.subject);
  const member = options.member || null;
  const sections = subject === 'all' ? [...STATEMENT_SECTION_ORDER] : [subject];
  const raw = await fetchStatementRows(period, {
    sections,
    memberId: member?.id || null,
  });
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
    subject,
    sections,
    member,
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

function statementSubject(statement) {
  const normalized = queryString(statement?.subject).toLowerCase() || 'all';
  return STATEMENT_SUBJECTS.includes(normalized) ? normalized : 'all';
}

function statementSections(statement) {
  const subject = statementSubject(statement);
  const requested = Array.isArray(statement?.sections) && statement.sections.length
    ? statement.sections
    : (subject === 'all' ? STATEMENT_SECTION_ORDER : [subject]);
  return STATEMENT_SECTION_ORDER.filter((section) => requested.includes(section));
}

function statementMemberLabel(member) {
  if (!member) return 'All Members';
  if (typeof member === 'string') return member;
  return member.display
    || [member.code, member.name || member.fullName].filter(Boolean).join(' ')
    || 'Member';
}

function statementTitle(statement, subject = statementSubject(statement)) {
  const label = STATEMENT_SUBJECT_LABELS[subject] || 'All';
  if (subject === 'all') {
    return statement?.member ? 'Member Financial Statement' : 'Full-Site Financial Statement';
  }
  return `${statement?.member ? 'Member ' : ''}${label} Statement`;
}

export function buildSiteStatementCsv(statement) {
  const { period, summary } = statement;
  const subject = statementSubject(statement);
  const sections = statementSections(statement);
  const lines = [];

  lines.push(csvLine([statementTitle(statement, subject)]));
  lines.push(csvLine(['Period From', period.from]));
  lines.push(csvLine(['Period To', period.to]));
  lines.push(csvLine(['Member', statementMemberLabel(statement.member)]));
  lines.push(csvLine(['Subject', STATEMENT_SUBJECT_LABELS[subject]]));
  if (statement.member) {
    lines.push(csvLine(['Note', MEMBER_EXPENSE_NOTE]));
  }
  lines.push('');
  lines.push(csvLine(['Summary']));
  lines.push(csvLine(['Metric', 'Value']));
  if (sections.includes('savings')) {
    lines.push(csvLine(['Savings Credit (BDT)', csvAmount(summary.savings.creditPaisa)]));
    lines.push(csvLine(['Savings Debit (BDT)', csvAmount(summary.savings.debitPaisa)]));
    lines.push(csvLine(['Savings Net (BDT)', csvAmount(summary.savings.netPaisa)]));
    lines.push(csvLine(['Savings Posted Count', summary.savings.postedCount]));
  }
  if (sections.includes('dues')) {
    lines.push(csvLine(['Dues Billed (BDT)', csvAmount(summary.dues.billedPaisa)]));
    lines.push(csvLine(['Dues Paid (BDT)', csvAmount(summary.dues.paidPaisa)]));
    lines.push(csvLine(['Dues Outstanding (BDT)', csvAmount(summary.dues.outstandingPaisa)]));
  }
  if (sections.includes('expenses')) {
    lines.push(csvLine(['Approved Expenses (BDT)', csvAmount(summary.expenses.approvedPaisa)]));
    lines.push(csvLine(['Pending Expenses (BDT)', csvAmount(summary.expenses.pendingPaisa)]));
  }
  if (sections.includes('payments')) {
    lines.push(csvLine(['Confirmed Payments (BDT)', csvAmount(summary.payments.confirmedPaisa)]));
  }
  if (sections.includes('savings') && sections.includes('expenses') && !statement.member) {
    lines.push(csvLine(['Net Period Position (BDT)', csvAmount(summary.netPeriodPaisa)]));
  }
  lines.push('');

  if (sections.includes('savings')) {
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
  }

  if (sections.includes('dues')) {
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
  }

  if (sections.includes('expenses')) {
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
  }

  if (sections.includes('payments')) {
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
  }

  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

function safeFilenamePart(value) {
  return String(value || '')
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function buildStatementFilename(period, format, subject, member) {
  const parts = ['site-statement'];
  if (subject !== 'all') parts.push(subject);
  if (member) {
    const memberPart = safeFilenamePart(member.code || member.id || 'member');
    if (memberPart) parts.push(memberPart);
  }
  parts.push(`${period.from}-to-${period.to}.${format}`);
  return parts.join('-');
}

export async function exportSiteStatement(query = {}) {
  const rawFormat = queryString(query.format || 'pdf').toLowerCase() || 'pdf';
  if (!['pdf', 'csv'].includes(rawFormat)) {
    throw ApiError.badRequest(
      'Unsupported export format. Use pdf or csv.',
      'UNSUPPORTED_FORMAT',
    );
  }

  const subject = normalizeStatementSubject(query.subject);
  const period = resolveStatementPeriod(query);
  const member = await resolveStatementMember(query);
  const statement = await buildSiteStatement(period, { subject, member });
  const filename = buildStatementFilename(period, rawFormat, subject, member);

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
  normalizeStatementSubject,
  resolveStatementMember,
  buildSiteStatement,
  summarizeSiteStatement,
  buildSiteStatementCsv,
  exportSiteStatement,
};
