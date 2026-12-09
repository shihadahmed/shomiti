import mongoose from 'mongoose';
import Member from '../models/Member.js';
import SavingsDue from '../models/SavingsDue.js';
import Payment from '../models/Payment.js';
import ApiError from '../utils/ApiError.js';
import { PAYMENT_STATUS, SAVINGS_TYPES, SAVINGS_DUE_STATUS } from '../config/constants.js';
import {
  getSavingsSettings,
  settingsRules,
} from './savings-settings.service.js';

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
 * Builds the derived monthly obligation for one member.
 * No due rows are created here: the result is the source of truth the UI,
 * reminders and payment flow all read.
 */
export function buildMonthlyState({
  member,
  dueRows = [],
  pendingByDueId = new Map(),
  now = new Date(),
  rules,
}) {
  if (!rules) {
    throw new Error('buildMonthlyState requires savings rules.');
  }

  const startPeriod = periodOf(member.joinDate || member.createdAt || now);
  const currentPeriod = periodOf(now);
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
    if (dueRow?.status === SAVINGS_DUE_STATUS.PAID) continue;

    const dueDate = monthlyDueDate(period, dueDay);
    const isOverdue = now > dueDate;
    const lateFeePaisa = isOverdue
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
      pendingPayment: dueRow?._id
        ? pendingByDueId.get(String(dueRow._id)) || null
        : null,
    });
  }

  const overdue = unpaid.filter((entry) => entry.status === SAVINGS_DUE_STATUS.OVERDUE);
  const notOverdue = unpaid.filter((entry) => entry.status !== SAVINGS_DUE_STATUS.OVERDUE);
  const sum = (rows, field) => rows.reduce((total, row) => total + row[field], 0);

  return {
    memberId: String(member._id),
    joinPeriod: startPeriod,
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
 * Loads a member's monthly due rows, pending payments and live settings,
 * then derives the current monthly obligation.
 */
export async function getMonthlySavingsState(memberId, { now = new Date(), rules } = {}) {
  assertObjectId(memberId, 'member');

  const member = await Member.findById(memberId);
  if (!member) {
    throw ApiError.notFound('Member not found.', 'MEMBER_NOT_FOUND');
  }

  const effectiveRules = rules || settingsRules(await getSavingsSettings());
  const dueRows = await SavingsDue.find({
    member: member._id,
    savingsType: SAVINGS_TYPES.MONTHLY,
  })
    .select('period status dueNo')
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

  return buildMonthlyState({
    member,
    dueRows,
    pendingByDueId,
    now,
    rules: effectiveRules,
  });
}

export default {
  periodOf,
  dayOfMonth,
  endOfDhakaDay,
  monthlyDueDate,
  listMonthlyPeriods,
  buildMonthlyState,
  getMonthlySavingsState,
};
