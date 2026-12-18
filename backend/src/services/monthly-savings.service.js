import mongoose from 'mongoose';
import Member from '../models/Member.js';
import SavingsDue from '../models/SavingsDue.js';
import Payment from '../models/Payment.js';
import SavingsAccount from '../models/SavingsAccount.js';
import SavingsTransaction from '../models/SavingsTransaction.js';
import MemberSavingsAccount from '../models/MemberSavingsAccount.js';
import ApiError from '../utils/ApiError.js';
import { PAYMENT_STATUS, ROLES, SAVINGS_TYPES, SAVINGS_DUE_STATUS, TRANSACTION_TYPES, TRANSACTION_STATUS, MEMBER_SAVINGS_ACCOUNT_STATUS, BUSINESS_RULES } from '../config/constants.js';
import {
  getSavingsSettings,
  settingsRules,
} from './savings-settings.service.js';
import { nextMemberDueSeq, formatMemberDueNo } from '../utils/sequence.js';
import { writeAudit } from '../utils/audit.js';
import { paySavingsDue } from './savings.service.js';
import { nowInDhaka } from './savings.service.js';

/** Extract year from YYYY-MM period string. */
function periodYear(period) {
  return Number(String(period).split('-')[0]);
}

const DHAKA_TZ = 'Asia/Dhaka';
/** Bangladesh has observed UTC+6 without DST since 2009. */
const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;

function assertObjectId(id, label) {
  if (!mongoose.isValidObjectId(id)) {
    throw ApiError.badRequest(`Invalid ${label} id.`, 'INVALID_IDENTIFIER');
  }
}

/** Dhaka wall-clock year/month/day of an instant. */
function dhakaDateParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: DHAKA_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const get = (type) => Number(parts.find((part) => part.type === type)?.value);
  return { year: get('year'), month: get('month'), day: get('day') };
}

/** Current Dhaka calendar month as YYYY-MM. */
export function periodOf(date = new Date()) {
  const { year, month } = dhakaDateParts(date);
  return `${year}-${String(month).padStart(2, '0')}`;
}

/** Current Dhaka day of month. */
export function dayOfMonth(date = new Date()) {
  return dhakaDateParts(date).day;
}

/** Exact UTC instant of 23:59:59.999 on a Dhaka calendar date (month 1-12). */
export function endOfDhakaDay(year, month, day) {
  return new Date(Date.UTC(year, month - 1, day, 23, 59, 59, 999) - DHAKA_OFFSET_MS);
}

/** Exact due instant for a YYYY-MM monthly period. */
export function monthlyDueDate(period, dueDay) {
  const [year, month] = String(period).split('-').map(Number);
  return endOfDhakaDay(year, month, dueDay);
}

function parseMonthlyPeriod(period) {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(String(period));
  if (!match) {
    throw ApiError.badRequest('Monthly period must use YYYY-MM format.', 'INVALID_PERIOD');
  }
  return { year: Number(match[1]), month: Number(match[2]) };
}

/** Inclusive list of YYYY-MM periods between two month keys. */
export function listMonthlyPeriods(startPeriod, endPeriod) {
  const start = parseMonthlyPeriod(startPeriod);
  const end = parseMonthlyPeriod(endPeriod);
  const periods = [];
  let year = start.year;
  let month = start.month;

  while (year < end.year || (year === end.year && month <= end.month)) {
    periods.push(`${year}-${String(month).padStart(2, '0')}`);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }

  return periods;
}

function toPaisaNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

/**
 * Builds the derived monthly obligation for one member's savings account.
 * No due rows are created here: the result is the source of truth the UI,
 * reminders and payment flow all read.
 */
export function buildMonthlyState({
  member,
  account,
  dueRows = [],
  pendingByDueId = new Map(),
  now = new Date(),
  rules,
}) {
  if (!rules) {
    throw new Error('buildMonthlyState requires savings rules.');
  }

  const accountStartPeriod = account?.startPeriod || periodOf(member.joinDate || member.createdAt || now);
  const currentPeriod = periodOf(now);
  let startPeriod = accountStartPeriod;
  if (rules.savingsStartPeriod && rules.savingsStartConfiguredAt) {
    if (accountStartPeriod < rules.savingsStartPeriod) {
      startPeriod = accountStartPeriod;
    } else if (member.createdAt && new Date(member.createdAt) <= new Date(rules.savingsStartConfiguredAt)) {
      startPeriod = rules.savingsStartPeriod;
    }
  }
  if (startPeriod > currentPeriod) startPeriod = currentPeriod;
  const periods = listMonthlyPeriods(startPeriod, currentPeriod);
  const dueByPeriod = new Map();
  for (const row of dueRows) {
    if (row?.period) dueByPeriod.set(row.period, row);
  }

  const principalPaisa = toPaisaNumber(rules.monthlyPrincipalPaisa);
  const lateFeePercent = toPaisaNumber(rules.lateFeePercent);
  const dueDay = Number(rules.monthlyDueDay);

  const unpaid = [];
  for (const period of periods) {
    const dueRow = dueByPeriod.get(period) || null;
    if (dueRow?.status === SAVINGS_DUE_STATUS.PAID || dueRow?.status === SAVINGS_DUE_STATUS.CANCELLED) continue;

    const dueDate = monthlyDueDate(period, dueDay);
    const isOverdue = now > dueDate;
    const waived = dueRow?.lateFeeWaived === true;
    const lateFeePaisa = isOverdue && !waived
      ? Math.round(principalPaisa * lateFeePercent / 100)
      : 0;

    unpaid.push({
      period,
      principalPaisa,
      lateFeePaisa,
      totalPaisa: principalPaisa + lateFeePaisa,
      dueDate,
      status: isOverdue ? SAVINGS_DUE_STATUS.OVERDUE : SAVINGS_DUE_STATUS.DUE,
      isCurrentPeriod: period === currentPeriod,
      dueId: dueRow?._id ? String(dueRow._id) : null,
      dueNo: dueRow?.dueNo || null,
      lateFeeWaived: waived,
      lateFeeWaivedPaisa: waived ? Number(dueRow?.lateFeeWaivedPaisa || 0) : 0,
      pendingPayment: dueRow?._id
        ? pendingByDueId.get(String(dueRow._id)) || null
        : null,
    });
  }

  const overdue = unpaid.filter((entry) => entry.status === SAVINGS_DUE_STATUS.OVERDUE);
  const notOverdue = unpaid.filter((entry) => entry.status !== SAVINGS_DUE_STATUS.OVERDUE);
  const sum = (rows, field) => rows.reduce((total, row) => total + row[field], 0);

  return {
    accountId: account?._id ? String(account._id) : null,
    accountNumber: account?.accountNumber || 1,
    memberId: String(member._id),
    joinPeriod: accountStartPeriod,
    startPeriod,
    periods: unpaid,
    summary: {
      unpaidCount: unpaid.length,
      dueCount: notOverdue.length,
      overdueCount: overdue.length,
      pendingCount: unpaid.filter((entry) => entry.pendingPayment).length,
      principalPaisa: sum(unpaid, 'principalPaisa'),
      lateFeePaisa: sum(unpaid, 'lateFeePaisa'),
      totalPaisa: sum(unpaid, 'totalPaisa'),
      dueTotalPaisa: sum(notOverdue, 'totalPaisa'),
      overdueTotalPaisa: sum(overdue, 'totalPaisa'),
      currentPeriod,
      deadline: monthlyDueDate(currentPeriod, dueDay),
      dueDay,
      lateFeePercent,
      reminderWindowOpen: dayOfMonth(now) >= 1 && dayOfMonth(now) <= dueDay,
    },
  };
}

/**
 * Loads a member's monthly due rows for all active savings accounts,
 * pending payments and live settings, then derives the current monthly obligation per account.
 * If period is provided, uses the config for that period's year.
 * Otherwise uses the latest active config.
 * Falls back to default BUSINESS_RULES if no settings configured (for backward compatibility with tests).
 */
export async function getAllMonthlySavingsStates(memberId, { now = new Date(), rules, period, accountId } = {}) {
  assertObjectId(memberId, 'member');

  const member = await Member.findById(memberId);
  if (!member) {
    throw ApiError.notFound('Member not found.', 'MEMBER_NOT_FOUND');
  }

  // Determine which year's config to use
  const targetYear = period ? periodYear(period) : undefined;
  const settings = await getSavingsSettings(targetYear);
  
  // Use default rules if no settings configured (backward compatibility)
  let effectiveRules = rules;
  if (!effectiveRules) {
    if (settings) {
      effectiveRules = settingsRules(settings);
    } else {
      effectiveRules = {
        monthlyPrincipalPaisa: BUSINESS_RULES.MONTHLY_PRINCIPAL_PAISA,
        halfYearlyPrincipalPaisa: BUSINESS_RULES.HALF_YEARLY_PRINCIPAL_PAISA,
        lateFeePercent: BUSINESS_RULES.LATE_FEE_PERCENT,
        monthlyDueDay: BUSINESS_RULES.MONTHLY_DUE_DAY,
        halfYearlyCycles: BUSINESS_RULES.HALF_YEARLY_CYCLES,
        savingsStartPeriod: null,
        savingsStartConfiguredAt: null,
      };
    }
  }

  // Get active savings accounts for this member
  let accounts;
  if (accountId) {
    const account = await MemberSavingsAccount.findById(accountId);
    if (!account || String(account.member) !== memberId) {
      throw ApiError.notFound('Savings account not found for this member.', 'ACCOUNT_NOT_FOUND');
    }
    accounts = [account];
  } else {
    accounts = await MemberSavingsAccount.find({
      member: memberId,
      status: MEMBER_SAVINGS_ACCOUNT_STATUS.APPROVED,
    }).sort({ accountNumber: 1 });
  }

  // If no approved accounts, ensure default account exists
  if (accounts.length === 0) {
    // This should not happen as default account is created on member creation
    // But handle gracefully
    accounts = [];
  }

  const allAccountsState = [];

  for (const account of accounts) {
    const dueRows = await SavingsDue.find({
      member: member._id,
      savingsAccount: account._id,
      savingsType: SAVINGS_TYPES.MONTHLY,
    })
      .select('period status dueNo lateFeeWaived lateFeeWaivedPaisa')
      .lean();

    const dueIds = dueRows.map((row) => row._id);
    const pendingPayments = dueIds.length
      ? await Payment.find({
          savingsDue: { $in: dueIds },
          status: PAYMENT_STATUS.PENDING,
        })
        .select('_id paymentNo savingsDue')
        .lean()
      : [];

    const pendingByDueId = new Map();
    for (const payment of pendingPayments) {
      pendingByDueId.set(String(payment.savingsDue), {
        _id: String(payment._id),
        paymentNo: payment.paymentNo,
      });
    }

    const accountState = buildMonthlyState({
      member,
      account,
      dueRows,
      pendingByDueId,
      now,
      rules: effectiveRules,
    });

    allAccountsState.push(accountState);
  }

  // If no accounts, return state calculated from member's join date for backward compatibility
  if (allAccountsState.length === 0) {
    // Create a virtual account representing the default savings account
    const virtualAccount = {
      _id: null,
      accountNumber: 1,
      startPeriod: periodOf(member.joinDate || member.createdAt || now),
    };
    
    const dueRows = await SavingsDue.find({
      member: member._id,
      savingsType: SAVINGS_TYPES.MONTHLY,
    })
      .select('period status dueNo lateFeeWaived lateFeeWaivedPaisa')
      .lean();

    const dueIds = dueRows.map((row) => row._id);
    const pendingPayments = dueIds.length
      ? await Payment.find({
          savingsDue: { $in: dueIds },
          status: PAYMENT_STATUS.PENDING,
        })
        .select('_id paymentNo savingsDue')
        .lean()
      : [];

    const pendingByDueId = new Map();
    for (const payment of pendingPayments) {
      pendingByDueId.set(String(payment.savingsDue), {
        _id: String(payment._id),
        paymentNo: payment.paymentNo,
      });
    }

    const accountState = buildMonthlyState({
      member,
      account: virtualAccount,
      dueRows,
      pendingByDueId,
      now,
      rules: effectiveRules,
    });

    allAccountsState.push(accountState);
  }

  return allAccountsState;
}

/**
 * Ensures a monthly SavingsDue row exists for the member/period/account at live prices.
 * Creates or refreshes the row only when payment starts.
 * Uses the config for the period's year to ensure historical rates are preserved.
 * @param {string} memberId - Member ID
 * @param {string} period - Period (YYYY-MM)
 * @param {Object} actor - Actor user
 * @param {Object} req - Request object
 * @param {Object} options - Options
 * @param {Date} options.now - Current date
 * @param {Object} options.session - MongoDB session
 * @param {string} options.accountId - Savings account ID
 * @param {boolean} options.allowPaidOverride - Allow override for paid months (correction entry) or for periods outside member's eligibility (historical entry by staff)
 * @param {boolean} options.isManualEntry - If true, force lateFeePaisa = 0 (manual entry by staff)
 */
export async function syncMonthlyDue(memberId, period, actor, req, { now = new Date(), session = null, accountId, allowPaidOverride = false, isManualEntry = false } = {}) {
  assertObjectId(memberId, 'member');
  const member = await Member.findById(memberId);
  if (!member) throw ApiError.notFound('Member not found.', 'MEMBER_NOT_FOUND');
  // Fetch all account states using the period's year config for the specific account
  const states = await getAllMonthlySavingsStates(memberId, { now, period, accountId });
  let accountState = states.find((s) => s.accountId === accountId);
  if (!accountState && states.length > 0) {
    accountState = states[0]; // fallback to first account
  }
  let periodEntry = accountState?.periods?.find((p) => p.period === period);
  
  // If no period entry (member not eligible for this period), check for existing paid/cancelled
  if (!periodEntry) {
    // Check if paid/cancelled exists for any account
    const paidExisting = await SavingsDue.findOne({ member: memberId, savingsType: SAVINGS_TYPES.MONTHLY, period, status: SAVINGS_DUE_STATUS.PAID });
    if (paidExisting) {
      if (allowPaidOverride) {
        // Return the paid due so a correction entry can be created
        return paidExisting;
      }
      throw ApiError.conflict('This month has already been paid.', 'DUE_ALREADY_PAID');
    }
    const cancelledExisting = await SavingsDue.findOne({ member: memberId, savingsType: SAVINGS_TYPES.MONTHLY, period, status: SAVINGS_DUE_STATUS.CANCELLED });
    if (cancelledExisting) {
      if (allowPaidOverride) {
        // Return the cancelled due so a correction entry can be created
        return cancelledExisting;
      }
      throw ApiError.conflict('This month has been cancelled.', 'DUE_CANCELLED');
    }
    
    // If allowPaidOverride is true (staff with savings.manual_entry_all permission),
    // allow creating a manual entry for any period, even outside member's eligibility
    if (!allowPaidOverride) {
      throw ApiError.badRequest('That month is not payable for this member.', 'PERIOD_NOT_PAYABLE');
    }
    
    // For historical entry by staff: calculate due amounts using year-matched config
    // Determine the savings account for this due
    const savingsAccountId = accountState?.accountId;
    
    // Use year-matched config for lateFeePercent, fall back to BUSINESS_RULES if no settings
    const settings = await getSavingsSettings(periodYear(period));
    let effectiveRules;
    if (settings) {
      effectiveRules = settingsRules(settings);
    } else {
      effectiveRules = {
        monthlyPrincipalPaisa: BUSINESS_RULES.MONTHLY_PRINCIPAL_PAISA,
        halfYearlyPrincipalPaisa: BUSINESS_RULES.HALF_YEARLY_PRINCIPAL_PAISA,
        lateFeePercent: BUSINESS_RULES.LATE_FEE_PERCENT,
        monthlyDueDay: BUSINESS_RULES.MONTHLY_DUE_DAY,
        halfYearlyCycles: BUSINESS_RULES.HALF_YEARLY_CYCLES,
        savingsStartPeriod: null,
        savingsStartConfiguredAt: null,
      };
    }
    const principalPaisa = effectiveRules.monthlyPrincipalPaisa;
    const lateFeePercent = effectiveRules.lateFeePercent;
    const dueDay = effectiveRules.monthlyDueDay;
    const dueDate = monthlyDueDate(period, dueDay);
    // Manual entries ALWAYS have zero late fee
    const lateFeePaisa = isManualEntry ? 0 : (now > dueDate ? Math.round(principalPaisa * lateFeePercent / 100) : 0);
    const totalPaisa = principalPaisa + lateFeePaisa;
    const status = isManualEntry ? SAVINGS_DUE_STATUS.DUE : (now > dueDate ? SAVINGS_DUE_STATUS.OVERDUE : SAVINGS_DUE_STATUS.DUE);
    
    // Create a virtual periodEntry for the upsert below (assign to outer variable)
    periodEntry = {
      principalPaisa,
      lateFeePaisa,
      lateFeePercent,
      totalPaisa,
      dueDate,
      status,
    };
  }

  if (periodEntry.pendingPayment) {
    throw ApiError.conflict('A payment for this month is already pending.', 'PAYMENT_ALREADY_PENDING');
  }

  // Determine the savings account for this due
  const savingsAccountId = accountState?.accountId;

  // Use year-matched config for lateFeePercent, fall back to BUSINESS_RULES if no settings
  const settings = await getSavingsSettings(periodYear(period));
  let effectiveRules;
  if (settings) {
    effectiveRules = settingsRules(settings);
  } else {
    effectiveRules = {
      monthlyPrincipalPaisa: BUSINESS_RULES.MONTHLY_PRINCIPAL_PAISA,
      halfYearlyPrincipalPaisa: BUSINESS_RULES.HALF_YEARLY_PRINCIPAL_PAISA,
      lateFeePercent: BUSINESS_RULES.LATE_FEE_PERCENT,
      monthlyDueDay: BUSINESS_RULES.MONTHLY_DUE_DAY,
      halfYearlyCycles: BUSINESS_RULES.HALF_YEARLY_CYCLES,
      savingsStartPeriod: null,
      savingsStartConfiguredAt: null,
    };
  }
  const principalPaisa = periodEntry.principalPaisa;
  // Manual entries ALWAYS have zero late fee
  const lateFeePaisa = isManualEntry ? 0 : periodEntry.lateFeePaisa;
  const lateFeePercent = effectiveRules.lateFeePercent;
  const totalDuePaisa = principalPaisa + lateFeePaisa;
  const dueDate = periodEntry.dueDate;
  // Manual entries don't have overdue status
  const status = isManualEntry ? SAVINGS_DUE_STATUS.DUE : periodEntry.status;

  try {
    const due = await SavingsDue.findOneAndUpdate(
      { member: memberId, savingsAccount: savingsAccountId, savingsType: SAVINGS_TYPES.MONTHLY, period, status: { $nin: [SAVINGS_DUE_STATUS.PAID, SAVINGS_DUE_STATUS.CANCELLED] } },
      {
        $set: { principalPaisa, lateFeePaisa, lateFeePercent, totalDuePaisa, dueDate, status },
        $setOnInsert: {
          dueNo: formatMemberDueNo(member.code, await nextMemberDueSeq(member.code)),
          member: memberId,
          savingsAccount: savingsAccountId,
          savingsType: SAVINGS_TYPES.MONTHLY,
          period,
          lateFeeWaived: false,
          createdBy: actor._id,
        },
      },
      { new: true, upsert: true, session },
    );
    if (!due) {
      throw new Error('syncMonthlyDue: upsert did not return a document');
    }

    await writeAudit({
      actor: actor._id,
      action: 'savings_due.monthly_synced',
      entityType: 'SavingsDue',
      entityId: due._id,
      after: {
        dueNo: due.dueNo,
        member: String(due.member),
        savingsAccount: due.savingsAccount ? String(due.savingsAccount) : null,
        savingsType: due.savingsType,
        period: due.period,
        principalPaisa: due.principalPaisa,
        lateFeePaisa: due.lateFeePaisa,
        lateFeePercent: due.lateFeePercent,
        totalDuePaisa: due.totalDuePaisa,
        dueDate: due.dueDate,
        status: due.status,
      },
      req,
      session,
    });

    return due;
  } catch (error) {
    if (error?.code === 11000) {
      const existing = await SavingsDue.findOne({ member: memberId, savingsAccount: savingsAccountId, savingsType: SAVINGS_TYPES.MONTHLY, period });
      if (existing?.status === SAVINGS_DUE_STATUS.PAID && !allowPaidOverride) {
        throw ApiError.conflict('This month has already been paid.', 'DUE_ALREADY_PAID');
      }
      if (existing?.status === SAVINGS_DUE_STATUS.CANCELLED && !allowPaidOverride) {
        throw ApiError.conflict('This month has been cancelled.', 'DUE_CANCELLED');
      }
      if (allowPaidOverride && (existing?.status === SAVINGS_DUE_STATUS.PAID || existing?.status === SAVINGS_DUE_STATUS.CANCELLED)) {
        return existing;
      }
    }
    throw error;
  }
}

/**
 * Member-initiated payment for a computed monthly period.
 * Creates the due at live prices, then delegates to the existing paySavingsDue.
 */
export async function payMonthlySaving(period, payload, actor, req, { idempotencyKey, accountId } = {}) {
  if (!actor?.memberId) {
    throw ApiError.forbidden('Your account is not linked to a member.', 'MEMBER_NOT_LINKED');
  }
  const memberId = String(actor.memberId);

  if (actor?.role === ROLES.MEMBER && period < periodOf(new Date())) {
    throw ApiError.forbidden(
      'Past monthly savings can only be recorded by staff.',
      'HISTORICAL_PAYMENT_STAFF_ONLY',
    );
  }

  const due = await syncMonthlyDue(memberId, period, actor, req, { accountId });
  const amountTaka = String(due.totalDuePaisa / 100);
  return paySavingsDue(due._id, { ...payload, amount: amountTaka }, actor, req, { idempotencyKey });
}

/**
 * Removes obsolete unpaid monthly SavingsDue rows that have no pending payments.
 * Keeps paid, cancelled, waived, and rows with pending payments.
 */
export async function removeObsoleteMonthlyDues() {
  const pendingDueIds = await Payment.find({
    status: 'pending',
    savingsDue: { $ne: null },
  }).distinct('savingsDue');

  const result = await SavingsDue.deleteMany({
    savingsType: 'monthly',
    status: { $in: ['due', 'overdue'] },
    lateFeeWaived: { $ne: true },
    _id: { $nin: pendingDueIds },
  });

  return { removedCount: result.deletedCount };
}

/**
 * Backward-compatible function that returns monthly savings state for a single account.
 * If multiple accounts exist, returns the first account's state (accountNumber=1 or default).
 * For new multi-account logic, use getAllMonthlySavingsStates instead.
 */
export async function getMonthlySavingsState(memberId, { now = new Date(), rules, period } = {}) {
  const states = await getAllMonthlySavingsStates(memberId, { now, rules, period });
  // Return the first account state (default account) for backward compatibility
  return states[0] || {
    periods: [],
    summary: {
      unpaidCount: 0,
      dueCount: 0,
      overdueCount: 0,
      pendingCount: 0,
      principalPaisa: 0,
      lateFeePaisa: 0,
      totalPaisa: 0,
      dueTotalPaisa: 0,
      overdueTotalPaisa: 0,
      currentPeriod: periodOf(now),
      deadline: null,
      dueDay: 20,
      lateFeePercent: 5,
      reminderWindowOpen: false,
    },
  };
}

export default {
  periodOf,
  dayOfMonth,
  endOfDhakaDay,
  monthlyDueDate,
  listMonthlyPeriods,
  buildMonthlyState,
  getMonthlySavingsState,
  getAllMonthlySavingsStates,
  syncMonthlyDue,
  payMonthlySaving,
  removeObsoleteMonthlyDues,
};
