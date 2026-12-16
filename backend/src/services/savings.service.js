import mongoose from 'mongoose';
import path from 'node:path';
import Member from '../models/Member.js';
import MemberSavingsAccount from '../models/MemberSavingsAccount.js';
import SavingsAccount from '../models/SavingsAccount.js';
import SavingsTransaction from '../models/SavingsTransaction.js';
import SavingsDue from '../models/SavingsDue.js';
import Payment from '../models/Payment.js';
import SavingsScheme from '../models/SavingsScheme.js';
import ApiError from '../utils/ApiError.js';
import { getPagination, paginationMeta } from '../utils/pagination.js';
import { nextDocNo } from '../utils/sequence.js';
import { writeAudit } from '../utils/audit.js';
import { toPaisa } from '../utils/money.js';
import { parseDhakaDateInput, dhakaCalendarDate } from '../utils/dhaka-date.js';
import {
  ACCOUNT_CODES,
  MEMBER_STATUS,
  NOTIFICATION_TYPE,
  PAYMENT_METHOD_ACCOUNTS,
  PAYMENT_STATUS,
  ROLES,
  TRANSACTION_STATUS,
  TRANSACTION_TYPES,
  SAVINGS_TYPES,
  SAVINGS_TYPE_LABELS,
  SAVINGS_DUE_STATUS,
  BUSINESS_RULES,
  MEMBER_SAVINGS_ACCOUNT_STATUS,
} from '../config/constants.js';
import { postJournal } from './ledger.service.js';
import {
  getSavingsSettings,
  settingsRules,
} from './savings-settings.service.js';
import { notifyMemberUser } from './notification.service.js';
import { storePaymentSlip, PRIVATE_UPLOAD_ROOT } from '../middleware/upload.js';
import { getAllMonthlySavingsStates, syncMonthlyDue } from './monthly-savings.service.js';

/** Extract year from YYYY-MM or YYYY-H1/YYYY-H2 period string. */
function periodYear(period) {
  return Number(String(period).split('-')[0]);
}

const DHAKA_TZ = 'Asia/Dhaka';

function assertObjectId(id, label) {
  if (!mongoose.isValidObjectId(id)) {
    throw ApiError.badRequest(`Invalid ${label} id.`, 'INVALID_IDENTIFIER');
  }
}

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Bangladesh has observed UTC+6 without DST since 2009. */
const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;

/** Get current time in Asia/Dhaka */
export function nowInDhaka() {
  return new Date(new Date().toLocaleString('en-US', { timeZone: DHAKA_TZ }));
}

/** Current Dhaka period as YYYY-MM string. */
function currentDhakaPeriod() {
  const { year, month } = dhakaDateParts(new Date());
  return `${year}-${String(month).padStart(2, '0')}`;
}

/** Check if actor may pay a due (blocks member past-month payments). */
function assertMemberMayPay(due, actor) {
  if (actor?.role !== ROLES.MEMBER) return;
  if (due.savingsType !== SAVINGS_TYPES.MONTHLY) return;
  if (due.period < currentDhakaPeriod()) {
    throw ApiError.forbidden(
      'Past monthly savings can only be recorded by staff.',
      'HISTORICAL_PAYMENT_STAFF_ONLY',
    );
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

/** Exact UTC instant of 23:59:59.999 on a Dhaka calendar date (month 1-12). */
function dhakaEndOfDay(year, month, day) {
  return new Date(Date.UTC(year, month - 1, day, 23, 59, 59, 999) - DHAKA_OFFSET_MS);
}

/** Due date for a monthly period (YYYY-MM) at 23:59:59.999 Asia/Dhaka. */
function monthlyDueDate(period, dueDay = BUSINESS_RULES.MONTHLY_DUE_DAY) {
  const [year, month] = String(period).split('-').map(Number);
  return dhakaEndOfDay(year, month, dueDay);
}

/**
 * In-memory automation state. `cooldowns` rate-limits lazy evaluation per
 * process, the lock maps de-duplicate concurrent work so several page loads
 * arriving together share a single generation/refresh pass.
 */
const cooldowns = {
  monthly: 0,
  halfYearly: 0,
  overdue: 0,
};
const cooldownLocks = {
  monthly: null,
  halfYearly: null,
  overdue: null,
};
const generationLocks = new Map();
let overdueLock = null;
const COOLDOWN_MS = Number(process.env.SAVINGS_AUTOMATION_COOLDOWN_MS ?? 5 * 60 * 1000);

/** Shift a period by N months (negative N goes backwards). */
export function shiftPeriod(period, N = 1) {
  const [year, month] = period.split('-').map(Number);
  let y = year;
  let m = month + N;
  while (m > 12) {
    m -= 12;
    y += 1;
  }
  while (m <= 0) {
    m += 12;
    y -= 1;
  }
  return `${y}-${String(m).padStart(2, '0')}`;
}

/** Get current monthly period in YYYY-MM format (Asia/Dhaka). */
export function currentMonthlyPeriod(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: DHAKA_TZ,
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(date);
  const get = (type) => parts.find((part) => part.type === type)?.value;
  const year = Number(get('year'));
  const month = Number(get('month'));
  return `${year}-${String(month).padStart(2, '0')}`;
}

/** Convert a Date into YYYY-MM period string in Asia/Dhaka. */
function periodOf(date = new Date()) {
  return currentMonthlyPeriod(date);
}

/** List all YYYY-MM periods inclusively from startPeriod to endPeriod. */
function listMonthlyPeriods(startPeriod, endPeriod) {
  if (!startPeriod || !endPeriod || startPeriod > endPeriod) return [];
  const result = [];
  let cursor = startPeriod;
  while (cursor <= endPeriod) {
    result.push(cursor);
    cursor = shiftPeriod(cursor, 1);
  }
  return result;
}

/** Get current half-yearly period in YYYY-H1 or YYYY-H2 format (Asia/Dhaka). */
export function currentHalfYearlyPeriod(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: DHAKA_TZ,
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(date);
  const get = (type) => parts.find((part) => part.type === type)?.value;
  const year = Number(get('year'));
  const month = Number(get('month'));
  return `${year}-${month <= 6 ? 'H1' : 'H2'}`;
}

/**
 * Run `task` at most once per cooldown window, sharing the in-flight promise
 * with any concurrent caller so only one pass touches the database.
 * Returns `null` when the cooldown is still active.
 */
async function runWithCooldown(kind, task) {
  if (cooldownLocks[kind]) return cooldownLocks[kind];
  if (Date.now() - cooldowns[kind] < COOLDOWN_MS) return null;

  cooldowns[kind] = Date.now();
  cooldownLocks[kind] = Promise.resolve()
    .then(task)
    .finally(() => {
      cooldownLocks[kind] = null;
    });

  return cooldownLocks[kind];
}

/**
 * Lazy guarantee that the current half-yearly dues exist for every active member.
 * Monthly dues are computed from join date and paid months, not generated in advance.
 * Called from member/staff savings and dashboard endpoints.
 * Failures are logged and swallowed: a broken automation pass must never take
 * down the page that triggered it.
 *
 * @returns {Promise<{monthly: number, halfYearly: number}>} created due counts
 */
export async function ensureCurrentPeriodDues(actor, req, { notify = true } = {}) {
  const results = { monthly: 0, halfYearly: 0 };

  try {
    const outcome = await runWithCooldown('halfYearly', () =>
      ensureDuesForPeriod(SAVINGS_TYPES.HALF_YEARLY, currentHalfYearlyPeriod(), actor, req, { notify }));
    if (outcome) results.halfYearly = outcome.createdCount;
  } catch (error) {
    console.error(`[savings-automation] halfYearly due generation failed: ${error.message}`);
  }

  return results;
}

/**
 * Serialized overdue refresh: marks unpaid past-due records as overdue, applies
 * the configured late fee and sends one in-app notification per due.
 * Always runs (no cooldown) so the HTTP cron endpoint can force a pass.
 */
export async function refreshOverdueDuesNow({ notify = true } = {}) {
  if (!overdueLock) {
    overdueLock = refreshOverdueDues(new Date(), { notify })
      .finally(() => {
        overdueLock = null;
      });
  }
  return overdueLock;
}

/**
 * Cooldown-gated overdue refresh for lazy evaluation on page loads.
 * Returns the number of dues moved to overdue (0 when the cooldown is active).
 */
export async function refreshOverdueDuesIfNeeded({ notify = true } = {}) {
  const count = await runWithCooldown('overdue', () => refreshOverdueDuesNow({ notify }));
  return count ?? 0;
}

/** Calculate due date for a savings type and period (23:59:59.999 Asia/Dhaka) */
function calculateDueDate(savingsType, period, referenceDate = new Date(), rules = BUSINESS_RULES) {
  if (savingsType === SAVINGS_TYPES.MONTHLY) {
    // period format: "YYYY-MM"
    const [year, month] = period.split('-').map(Number);
    return dhakaEndOfDay(year, month, rules.monthlyDueDay ?? BUSINESS_RULES.MONTHLY_DUE_DAY);
  }
  if (savingsType === SAVINGS_TYPES.HALF_YEARLY) {
    // period format: "YYYY-H1" (Jan 1 - Jun 30) or "YYYY-H2" (Jul 1 - Dec 31)
    const [year, half] = period.split('-');
    const cycle = BUSINESS_RULES.HALF_YEARLY_CYCLES[half === 'H1' ? 0 : 1];
    return dhakaEndOfDay(Number(year), cycle.month, cycle.day);
  }
  // ONE_TIME: due at the end of today in Dhaka
  const { year, month, day } = dhakaDateParts(referenceDate);
  return dhakaEndOfDay(year, month, day);
}

/** Calculate late fee from the configured percentage. */
function calculateLateFee(principalPaisa, percent = BUSINESS_RULES.LATE_FEE_PERCENT) {
  return Math.round(principalPaisa * (Number(percent) || 0) / 100);
}

function savingsTypeLabel(savingsType) {
  return SAVINGS_TYPE_LABELS[savingsType]?.en || savingsType;
}

/**
 * Moves every past-due due to `overdue` and recalculates its late fee.
 * Called before due listings, payment attempts and dashboard aggregation so
 * the rule stays correct even when no background job has run.
 */
export async function refreshOverdueDues(referenceDate = new Date(), { rules, notify = true } = {}) {
  const effectiveRules = rules || settingsRules(await getSavingsSettings());
  const overdue = await SavingsDue.find({
    status: SAVINGS_DUE_STATUS.DUE,
    dueDate: { $lt: referenceDate },
    lateFeeWaived: { $ne: true },
  }).select('_id member dueNo savingsType period principalPaisa lateFeePercent');

  if (!overdue.length) return 0;

  const changes = overdue.map((due) => {
    const lateFeePercent = due.lateFeePercent ?? effectiveRules.lateFeePercent;
    const lateFeePaisa = calculateLateFee(due.principalPaisa, lateFeePercent);
    return {
      due,
      lateFeePercent,
      lateFeePaisa,
      totalDuePaisa: due.principalPaisa + lateFeePaisa,
    };
  });

  await SavingsDue.bulkWrite(
    changes.map(({ due, lateFeePercent, lateFeePaisa, totalDuePaisa }) => ({
      updateOne: {
        filter: { _id: due._id, status: SAVINGS_DUE_STATUS.DUE, lateFeeWaived: { $ne: true } },
        update: {
          $set: {
            status: SAVINGS_DUE_STATUS.OVERDUE,
            lateFeePercent,
            lateFeePaisa,
            totalDuePaisa,
          },
        },
      },
    })),
  );

  if (notify) {
    await Promise.allSettled(
      changes.map(({ due, lateFeePaisa, totalDuePaisa }) =>
        notifyOverdueDue(due, lateFeePaisa, totalDuePaisa)),
    );
  }

  return overdue.length;
}

function assertValidPeriod(savingsType, period) {
  if (savingsType === SAVINGS_TYPES.MONTHLY && !/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) {
    throw ApiError.badRequest('Monthly period must use YYYY-MM format.', 'INVALID_PERIOD');
  }
  if (savingsType === SAVINGS_TYPES.HALF_YEARLY && !/^\d{4}-H[12]$/.test(period)) {
    throw ApiError.badRequest('Half-yearly period must use YYYY-H1 or YYYY-H2.', 'INVALID_PERIOD');
  }
  if (!period || String(period).length > 20) {
    throw ApiError.badRequest('A valid savings period is required.', 'INVALID_PERIOD');
  }
}

/** Get principal amount for a savings type */
function getPrincipalForType(savingsType, rules = BUSINESS_RULES) {
  if (savingsType === SAVINGS_TYPES.MONTHLY) return rules.monthlyPrincipalPaisa;
  if (savingsType === SAVINGS_TYPES.HALF_YEARLY) return rules.halfYearlyPrincipalPaisa;
  return 0; // ONE_TIME is variable
}

/** Generate or get SavingsDue for a member/type/period */
export async function ensureSavingsDue(
  memberId,
  savingsType,
  period,
  actor,
  req,
  { session, notify = true, rules } = {},
) {
  const member = await Member.findById(memberId).session(session || null);
  if (!member) throw ApiError.notFound('Member not found.', 'MEMBER_NOT_FOUND');
  if (member.status !== MEMBER_STATUS.ACTIVE) {
    throw ApiError.conflict('Only active members can have dues.', 'MEMBER_NOT_ACTIVE');
  }

  let effectiveRules = rules;
  if (!effectiveRules) {
    const settings = await getSavingsSettings();
    if (!settings) {
      throw ApiError.badRequest(
        'No savings configuration exists. Create a configuration before creating dues.',
        'NO_SAVINGS_CONFIG',
      );
    }
    effectiveRules = settingsRules(settings);
  }
  const principalPaisa = getPrincipalForType(savingsType, effectiveRules);
  if (principalPaisa === 0 && savingsType !== SAVINGS_TYPES.ONE_TIME) {
    throw ApiError.badRequest('Invalid savings type for fixed dues.', 'INVALID_SAVINGS_TYPE');
  }

  const dueDate = calculateDueDate(savingsType, period, new Date(), effectiveRules);
  const isPastDue = new Date() > dueDate;
  const lateFeePaisa = isPastDue
    ? calculateLateFee(principalPaisa, effectiveRules.lateFeePercent)
    : 0;
  const totalDuePaisa = principalPaisa + lateFeePaisa;

  const existing = await SavingsDue.findOne({ member: memberId, savingsType, period }).session(session || null);
  if (existing) {
    // Update late fee only for dues that are transitioning to overdue.
    if (existing.lateFeeWaived !== true && existing.status === SAVINGS_DUE_STATUS.DUE && new Date() > existing.dueDate) {
      const lateFeePercent = existing.lateFeePercent ?? effectiveRules.lateFeePercent;
      existing.lateFeePercent = lateFeePercent;
      existing.lateFeePaisa = calculateLateFee(existing.principalPaisa, lateFeePercent);
      existing.totalDuePaisa = existing.principalPaisa + existing.lateFeePaisa;
      existing.status = SAVINGS_DUE_STATUS.OVERDUE;
      await existing.save({ session: session || null });
    }
    existing.$locals.wasCreated = false;
    return existing;
  }

  const dueNo = await nextDocNo('DUE', 'savings-due', { date: dueDate });

  const [due] = await SavingsDue.create(
    [
      {
        dueNo,
        member: memberId,
        savingsType,
        period,
        principalPaisa,
        lateFeePaisa,
        lateFeePercent: effectiveRules.lateFeePercent,
        totalDuePaisa,
        dueDate,
        status: isPastDue ? SAVINGS_DUE_STATUS.OVERDUE : SAVINGS_DUE_STATUS.DUE,
        createdBy: actor._id,
      },
    ],
    session ? { session } : {},
  );

  await writeAudit({
    actor: actor._id,
    action: 'savings_due.created',
    entityType: 'SavingsDue',
    entityId: due._id,
    after: due,
    req,
    session,
  });

  due.$locals.wasCreated = true;

  if (notify && !session) {
    await notifyDueGenerated(due, actor, req);
  }

  return due;
}

/**
 * Ensure SavingsDue records for every active member for one period.
 * Atomic per member thanks to the unique (member, savingsType, period) index;
 * a per-period in-memory lock makes concurrent callers share one pass.
 *
 * @returns {Promise<{dues: Array, createdCount: number}>}
 */
export async function ensureDuesForPeriod(
  savingsType,
  period,
  actor,
  req,
  { notify = true } = {},
) {
  assertValidPeriod(savingsType, period);
  if (savingsType === SAVINGS_TYPES.MONTHLY) {
    throw ApiError.badRequest(
      'Monthly savings are computed from paid months and are created when a payment starts.',
      'MONTHLY_DUES_COMPUTED',
    );
  }
  const lockKey = `${savingsType}:${period}`;
  if (generationLocks.has(lockKey)) return generationLocks.get(lockKey);

  const run = (async () => {
    // Use year-matched config for the period's year
    const targetYear = periodYear(period);
    const settings = await getSavingsSettings(targetYear);
    if (!settings) {
      throw ApiError.badRequest(
        `No savings configuration exists for year ${targetYear}. Create a configuration for this year before generating dues.`,
        'NO_SAVINGS_CONFIG_FOR_YEAR',
      );
    }
    const rules = settingsRules(settings);
    const session = await mongoose.startSession();
    let created = [];
    try {
      const dues = await session.withTransaction(async () => {
        const members = await Member.find({ status: MEMBER_STATUS.ACTIVE }).session(session);
        const result = [];
        created = [];
        for (const member of members) {
          const due = await ensureSavingsDue(member._id, savingsType, period, actor, req, {
            session,
            notify: false,
            rules,
          });
          result.push(due);
          if (due.$locals.wasCreated) created.push(due);
        }
        return result;
      });

      if (notify && created.length) {
        await Promise.allSettled(created.map((due) => notifyDueGenerated(due, actor, req)));
      }

      return { dues, createdCount: created.length };
    } finally {
      await session.endSession();
    }
  })().finally(() => {
    generationLocks.delete(lockKey);
  });

  generationLocks.set(lockKey, run);
  return run;
}

/** Backwards-compatible batch helper: returns the period's dues. */
export async function generateDuesForPeriod(
  savingsType,
  period,
  actor,
  req,
  options = {},
) {
  const { dues } = await ensureDuesForPeriod(savingsType, period, actor, req, options);
  return dues;
}

/** Pay a SavingsDue - MUST pay full amount (principal + late fee) */
export async function paySavingsDue(
  dueId,
  payload,
  actor,
  req,
  { idempotencyKey, paidAt, allowPaidOverride = false, isManualEntry = false } = {},
) {
  if (idempotencyKey) {
    const existing = await Payment.findOne({ idempotencyKey });
    if (existing) {
      if (actor?.role === ROLES.MEMBER && String(existing.member) !== String(actor.memberId)) {
        throw ApiError.forbidden('You can only view your own payments.', 'PAYMENT_NOT_OWNED');
      }
      return { payment: existing, duplicate: true };
    }
  }

  const due = await SavingsDue.findById(dueId);
  if (!due) throw ApiError.notFound('Savings due not found.', 'DUE_NOT_FOUND');
  if (actor?.role === ROLES.MEMBER && String(due.member) !== String(actor.memberId)) {
    throw ApiError.forbidden('You can only pay your own savings dues.', 'DUE_NOT_OWNED');
  }
  assertMemberMayPay(due, actor);

  // Allow creating correction entries for paid/cancelled dues if allowPaidOverride is true
  // (only staff with savings.manual_entry_all permission can do this)
  if (due.status === SAVINGS_DUE_STATUS.PAID && !allowPaidOverride) {
    throw ApiError.conflict('This due has already been paid.', 'DUE_ALREADY_PAID');
  }
  if (due.status === SAVINGS_DUE_STATUS.CANCELLED && !allowPaidOverride) {
    throw ApiError.conflict('This due has been cancelled.', 'DUE_CANCELLED');
  }

  // For manual entries, late fee is always 0, skip recalculation
  if (!isManualEntry) {
    if (due.lateFeeWaived !== true && due.status === SAVINGS_DUE_STATUS.DUE && new Date() > due.dueDate) {
      let lateFeePercent = due.lateFeePercent;
      if (lateFeePercent === undefined || lateFeePercent === null) {
        lateFeePercent = settingsRules(await getSavingsSettings()).lateFeePercent;
      }
      due.lateFeePercent = lateFeePercent;
      due.lateFeePaisa = calculateLateFee(due.principalPaisa, lateFeePercent);
      due.totalDuePaisa = due.principalPaisa + due.lateFeePaisa;
      due.status = SAVINGS_DUE_STATUS.OVERDUE;
      await due.save();
    }
  }

  // Enforce full payment (no partial payments)
  const requiredAmount = due.totalDuePaisa;
  const paidAmount = toPaisa(payload.amount);
  if (paidAmount !== requiredAmount) {
    throw ApiError.badRequest(
      `Partial payments not allowed. Exact amount due: ${formatMoney(requiredAmount)}`,
      'PARTIAL_PAYMENT_NOT_ALLOWED',
      { requiredAmount, paidAmount },
    );
  }

  const member = await Member.findById(due.member);
  if (!member) throw ApiError.notFound('Member not found.', 'MEMBER_NOT_FOUND');

  // Find or create active SavingsAccount & default MemberSavingsAccount automatically
  let account = await SavingsAccount.findOne({ member: member._id, status: 'active' }).sort({ createdAt: 1 });
  if (!account) {
    let memberSavingsAccount = await MemberSavingsAccount.findOne({
      member: member._id,
      status: MEMBER_SAVINGS_ACCOUNT_STATUS.APPROVED,
    }).sort({ accountNumber: 1 });

    if (!memberSavingsAccount) {
      [memberSavingsAccount] = await MemberSavingsAccount.create([
        {
          member: member._id,
          accountNumber: 1,
          startPeriod: periodOf(member.joinDate || member.createdAt || new Date()),
          status: MEMBER_SAVINGS_ACCOUNT_STATUS.APPROVED,
          approvedBy: actor._id,
          approvedAt: new Date(),
        },
      ]);
    }

    const accountNo = await nextDocNo('SAV', 'savings-account', { date: new Date() });
    [account] = await SavingsAccount.create([
      {
        accountNo,
        member: member._id,
        balancePaisa: 0,
        status: 'active',
        savingsAccount: memberSavingsAccount._id,
        createdBy: actor._id,
      },
    ]);
  }
  if (!account) throw ApiError.notFound('No active savings account for this member.', 'ACCOUNT_NOT_FOUND');

  const method = payload.method;
  // Manual entries: instant confirmation, no offline verification needed
  const needsOfflineVerification = isManualEntry ? false : (method === 'cash' || method === 'bank_transfer');
  const slip = payload.slipFile
    ? await storePaymentSlip(payload.slipFile, { memberId: due.member })
    : null;

  const businessDate = paidAt || nowInDhaka();
  const session = await mongoose.startSession();

  try {
    const result = await session.withTransaction(async () => {
      if (idempotencyKey) {
        const duplicate = await Payment.findOne({ idempotencyKey }).session(session);
        if (duplicate) return { payment: duplicate, duplicate: true };
      }

      const paymentNo = await nextDocNo('PAY', 'payment', { date: nowInDhaka() });
      const receiptNo = await nextDocNo('RCP', 'receipt', { date: nowInDhaka() });

      // For correction entries (already paid dues), mark as correction
      const isCorrection =
        allowPaidOverride &&
        (due.status === SAVINGS_DUE_STATUS.PAID || due.status === SAVINGS_DUE_STATUS.CANCELLED);
      const paymentNote = isCorrection
        ? (payload.note ? `CORRECTION: ${payload.note}` : 'Correction entry for already paid month')
        : payload.note;

      const [payment] = await Payment.create(
        [
          {
            paymentNo,
            member: member._id,
            savingsDue: due._id,
            method,
            amountPaisa: paidAmount,
            status: needsOfflineVerification ? PAYMENT_STATUS.PENDING : PAYMENT_STATUS.CONFIRMED,
            providerRef: payload.providerRef,
            senderNumber: payload.senderNumber,
            bankName: payload.bankName,
            note: paymentNote,
            slipUrl: slip?.url,
            slipPublicId: slip?.publicId || undefined,
            slipMimeType: slip?.mimeType || undefined,
            receiptNo: needsOfflineVerification ? undefined : receiptNo,
            createdBy: actor._id,
            paidAt: needsOfflineVerification ? (paidAt || undefined) : businessDate,
            confirmedBy: needsOfflineVerification ? undefined : actor._id,
            confirmedAt: needsOfflineVerification ? undefined : nowInDhaka(),
            isCorrection,
          },
        ],
        { session },
      );

      // Create the savings transaction (deposit)
      const txnNo = await nextDocNo('TXN', 'savings-txn', { date: nowInDhaka() });
      const [txn] = await SavingsTransaction.create(
        [
          {
            txnNo,
            member: member._id,
            account: account._id,
            savingsDue: due._id,
            type: TRANSACTION_TYPES.DEPOSIT,
            amountPaisa: paidAmount,
            method,
            status: needsOfflineVerification
              ? TRANSACTION_STATUS.PENDING_APPROVAL
              : TRANSACTION_STATUS.POSTED,
            payment: payment._id,
            receiptNo: needsOfflineVerification ? undefined : receiptNo,
            note: payload.note,
            idempotencyKey: idempotencyKey || undefined,
            createdBy: actor._id,
            postedBy: needsOfflineVerification ? undefined : actor._id,
            postedAt: needsOfflineVerification ? undefined : businessDate,
          },
        ],
        { session },
      );

      payment.transaction = txn._id;
      await payment.save({ session });

      if (!needsOfflineVerification) {
        // Post to ledger immediately
        await applyPosting({ txn, actor, session, effectiveDate: businessDate });

        // Mark due as paid
        due.status = SAVINGS_DUE_STATUS.PAID;
        due.paidAt = businessDate;
        due.payment = payment._id;
        await due.save({ session });

        await writeAudit({
          actor: actor._id,
          action: 'savings_due.paid',
          entityType: 'SavingsDue',
          entityId: due._id,
          after: due,
          req,
          session,
        });
      } else {
        // Offline payment - needs verification
        await writeAudit({
          actor: actor._id,
          action: 'savings_due.payment_submitted',
          entityType: 'Payment',
          entityId: payment._id,
          after: payment,
          req,
          session,
        });
      }

      return { payment, transaction: txn, needsOfflineVerification };
    });

    const populated = await Payment.findById(result.payment._id)
      .populate('member', 'code fullName phone')
      .populate('savingsDue', 'dueNo period totalDuePaisa')
      .populate('transaction', 'txnNo receiptNo')
      .populate('createdBy', 'name');

    return { ...result, payment: populated };
  } catch (error) {
    if (error?.code === 11000 && idempotencyKey) {
      const existing = await Payment.findOne({ idempotencyKey });
      if (existing) {
        if (actor?.role === ROLES.MEMBER && String(existing.member) !== String(actor.memberId)) {
          throw ApiError.forbidden('You can only view your own payments.', 'PAYMENT_NOT_OWNED');
        }
        return { payment: existing, duplicate: true };
      }
    }
    throw error;
  } finally {
    await session.endSession();
  }
}

/** Verify/approve an offline payment (cash/bank slip) */
export async function verifyPayment(paymentId, { approved, rejectionReason }, actor, req) {
  const isApproved = approved === true || approved === 'true';
  if (!isApproved && (!rejectionReason || !String(rejectionReason).trim())) {
    throw ApiError.badRequest(
      'A rejection reason is mandatory.',
      'REJECTION_REASON_REQUIRED',
    );
  }

  const session = await mongoose.startSession();

  try {
    const payment = await session.withTransaction(async () => {
      const pmt = await Payment.findById(paymentId).session(session);
      if (!pmt) throw ApiError.notFound('Payment not found.', 'PAYMENT_NOT_FOUND');
      if (pmt.status !== PAYMENT_STATUS.PENDING) {
        throw ApiError.conflict('Payment is no longer pending verification.', 'PAYMENT_NOT_PENDING');
      }

      if (!isApproved) {
        pmt.status = PAYMENT_STATUS.FAILED;
        pmt.rejectionReason = String(rejectionReason).trim().slice(0, 500);
        pmt.confirmedBy = actor._id;
        pmt.confirmedAt = nowInDhaka();
        await pmt.save({ session });

        // Also reject the transaction
        if (pmt.transaction) {
          const txn = await SavingsTransaction.findById(pmt.transaction).session(session);
          if (txn) {
            txn.status = TRANSACTION_STATUS.REJECTED;
            await txn.save({ session });
          }
        }

        await writeAudit({
          actor: actor._id,
          action: 'payment.rejected',
          entityType: 'Payment',
          entityId: pmt._id,
          after: pmt,
          req,
          session,
        });

        return pmt;
      }

      // Approved - post to ledger
      const effectiveDate = pmt.paidAt || nowInDhaka();
      pmt.status = PAYMENT_STATUS.CONFIRMED;
      pmt.confirmedBy = actor._id;
      pmt.confirmedAt = nowInDhaka();
      pmt.paidAt = effectiveDate;

      if (!pmt.receiptNo) {
        pmt.receiptNo = await nextDocNo('RCP', 'receipt', { date: nowInDhaka() });
      }
      await pmt.save({ session });

      // Post the transaction
      const txn = await SavingsTransaction.findById(pmt.transaction).session(session);
      if (txn) {
        await applyPosting({ txn, actor, session, effectiveDate });
        txn.receiptNo = pmt.receiptNo;
        await txn.save({ session });
      }

      // Mark due as paid
      if (pmt.savingsDue) {
        const due = await SavingsDue.findById(pmt.savingsDue).session(session);
        if (due) {
          due.status = SAVINGS_DUE_STATUS.PAID;
          due.paidAt = effectiveDate;
          due.payment = pmt._id;
          await due.save({ session });
        }
      }

      await writeAudit({
        actor: actor._id,
        action: 'payment.approved',
        entityType: 'Payment',
        entityId: pmt._id,
        after: pmt,
        req,
        session,
      });

      return pmt;
    });

    await notifyPaymentDecision(payment, actor, req);

    return payment;
  } finally {
    await session.endSession();
  }
}

/** Apply posting to ledger (used internally) */
async function applyPosting({ txn, actor, session, effectiveDate = nowInDhaka() }) {
  const account = await SavingsAccount.findById(txn.account).session(session);
  if (!account) throw ApiError.notFound('Savings account not found.', 'ACCOUNT_NOT_FOUND');
  if (account.status !== 'active') throw ApiError.conflict('Savings account is closed.', 'ACCOUNT_CLOSED');

  const amount = txn.amountPaisa;

  if (txn.type === TRANSACTION_TYPES.WITHDRAWAL) {
    if (account.balancePaisa < amount) {
      throw ApiError.badRequest('Insufficient savings balance for this withdrawal.', 'INSUFFICIENT_BALANCE');
    }
    account.balancePaisa -= amount;
  } else {
    account.balancePaisa += amount;
  }

  await account.save({ session });

  txn.status = TRANSACTION_STATUS.POSTED;
  txn.balanceAfterPaisa = account.balancePaisa;
  txn.postedBy = actor._id;
  txn.postedAt = effectiveDate;
  if (!txn.receiptNo) {
    txn.receiptNo = await nextDocNo('RCP', 'receipt', { date: effectiveDate });
  }
  await txn.save({ session });

  const assetCode = PAYMENT_METHOD_ACCOUNTS[txn.method];
  const journalLines = txn.type === TRANSACTION_TYPES.DEPOSIT
    ? [
        { code: assetCode, debitPaisa: amount },
        { code: ACCOUNT_CODES.MEMBER_SAVINGS_PAYABLE, creditPaisa: amount },
      ]
    : [
        { code: ACCOUNT_CODES.MEMBER_SAVINGS_PAYABLE, debitPaisa: amount },
        { code: assetCode, creditPaisa: amount },
      ];

  const entry = await postJournal({
    description: `${txn.type === TRANSACTION_TYPES.DEPOSIT ? 'Savings deposit' : 'Savings withdrawal'} ${txn.txnNo}`,
    lines: journalLines,
    sourceType: 'savings_transaction',
    sourceId: txn._id,
    postedBy: actor._id,
    date: effectiveDate,
    numberingDate: new Date(),
    session,
  });

  if (txn.payment) {
    const payment = await Payment.findById(txn.payment).session(session);
    if (payment) {
      payment.status = PAYMENT_STATUS.CONFIRMED;
      payment.confirmedBy = actor._id;
      payment.confirmedAt = nowInDhaka();
      payment.paidAt = payment.paidAt || nowInDhaka();
      await payment.save({ session });
    }
  }

  return entry;
}

/** Manual bank-slip / cash payment queue for the approvals module. */
export async function listPaymentSlips(query = {}) {
  const { page, limit, skip } = getPagination(query);
  const filter = {};

  if (query.status && query.status !== 'all') filter.status = query.status;
  if (query.method) filter.method = query.method;
  if (query.search?.trim()) {
    const regex = new RegExp(escapeRegex(query.search.trim()), 'i');
    filter.$or = [
      { paymentNo: regex },
      { providerRef: regex },
      { senderNumber: regex },
      { bankName: regex },
      { receiptNo: regex },
    ];
  }

  const [items, total] = await Promise.all([
    Payment.find(filter)
      .sort({ status: 1, createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate('member', 'code fullName fullNameBn phone')
      .populate('savingsDue', 'dueNo period savingsType principalPaisa lateFeePaisa totalDuePaisa dueDate status')
      .populate('transaction', 'txnNo receiptNo status')
      .populate('createdBy', 'name role')
      .populate('confirmedBy', 'name role'),
    Payment.countDocuments(filter),
  ]);

  return { items, meta: paginationMeta(total, page, limit) };
}

export async function getPaymentSlipById(id) {
  assertObjectId(id, 'payment');
  const payment = await Payment.findById(id)
    .populate('member', 'code fullName fullNameBn phone address')
    .populate('savingsDue')
    .populate('transaction')
    .populate('createdBy', 'name role')
    .populate('confirmedBy', 'name role');
  if (!payment) throw ApiError.notFound('Payment not found.', 'PAYMENT_NOT_FOUND');
  return payment;
}

/** Payment detail constrained to the owning member for portal accounts. */
export async function getPaymentForActor(id, actor) {
  const payment = await getPaymentSlipById(id);
  const ownerId = payment.member?._id || payment.member;
  if (actor?.role === ROLES.MEMBER && String(ownerId) !== String(actor.memberId)) {
    throw ApiError.forbidden('You can only view your own payments.', 'PAYMENT_NOT_OWNED');
  }
  return payment;
}

/** Member-facing payment history. */
export async function listMemberPayments(memberId, query = {}) {
  assertObjectId(memberId, 'member');
  const { page, limit } = getPagination(query);
  const skip = (page - 1) * limit;
  const filter = { member: memberId };

  if (query.status && query.status !== 'all') filter.status = query.status;
  if (query.method) filter.method = query.method;
  if (query.search?.trim()) {
    const regex = new RegExp(escapeRegex(query.search.trim()), 'i');
    filter.$or = [{ paymentNo: regex }, { receiptNo: regex }, { providerRef: regex }];
  }

  const [items, total] = await Promise.all([
    Payment.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate('savingsDue', 'dueNo period savingsType principalPaisa lateFeePaisa totalDuePaisa dueDate status')
      .populate('transaction', 'txnNo receiptNo status'),
    Payment.countDocuments(filter),
  ]);

  return { items, meta: paginationMeta(total, page, limit) };
}

/**
 * Offline payment submission (cash/bank transfer). Creates the due on demand
 * when a member pays ahead of the cron-generated batch, then delegates to the
 * normal payment pipeline so ledger, audit and notification rules stay unified.
 * For monthly savings, creates the due at payment time with live pricing.
 */
export async function createOfflinePayment(payload, actor, req, { idempotencyKey } = {}) {
  let memberId = payload.memberId;
  if (actor?.role === ROLES.MEMBER) {
    if (!actor.memberId) {
      throw ApiError.forbidden('Your account is not linked to a member.', 'MEMBER_NOT_LINKED');
    }
    memberId = String(actor.memberId);
  }

  let dueId = payload.dueId;
  if (!dueId) {
    if (!memberId) {
      throw ApiError.badRequest('Please choose a member for this payment.', 'MEMBER_REQUIRED');
    }
    if (payload.savingsType === SAVINGS_TYPES.MONTHLY) {
      const due = await syncMonthlyDue(memberId, payload.period, actor, req);
      dueId = due._id;
    } else {
      // Use year-matched config for the period's year
      const targetYear = periodYear(payload.period);
      const settings = await getSavingsSettings(targetYear);
      if (!settings) {
        throw ApiError.badRequest(
          `No savings configuration exists for year ${targetYear}. Create a configuration for this year before creating dues.`,
          'NO_SAVINGS_CONFIG_FOR_YEAR',
        );
      }
      const rules = settingsRules(settings);
      const due = await ensureSavingsDue(
        memberId,
        payload.savingsType,
        payload.period,
        actor,
        req,
        { notify: false, rules },
      );
      dueId = due._id;
    }
  }

  return paySavingsDue(
    dueId,
    { ...payload, memberId: undefined },
    actor,
    req,
    { idempotencyKey },
  );
}

/**
 * Manual savings entry for any member (staff with savings.manual_entry_all permission).
 * Creates or finds the due with zero late fee, then processes payment through the standard pipeline.
 */
export async function createManualSavingsEntry(payload, actor, req, { idempotencyKey, accountId } = {}) {
  const {
    memberId,
    savingsType,
    period,
    amount,
    method,
    paidAt,
    providerRef,
    senderNumber,
    bankName,
    note,
    isCustomAmount,
    waiveLateFee,
    allowPaidOverride,
  } = payload;

  // Parse and validate payment date
  const parsedPaidAt = paidAt ? parseDhakaDateInput(paidAt) : null;
  if (parsedPaidAt) {
    const today = dhakaCalendarDate(new Date());
    const inputDay = dhakaCalendarDate(parsedPaidAt);
    const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(String(paidAt));
    if ((dateOnly && inputDay > today) || (!dateOnly && parsedPaidAt > new Date())) {
      throw ApiError.badRequest('Payment date cannot be in the future.', 'INVALID_PAYMENT_DATE');
    }
  }

  // Validate accountId if provided
  if (accountId) {
    const account = await MemberSavingsAccount.findById(accountId);
    if (!account || String(account.member) !== memberId) {
      throw ApiError.badRequest('Invalid savings account for this member.', 'INVALID_ACCOUNT');
    }
    if (account.status !== 'approved') {
      throw ApiError.badRequest('Cannot create manual entry for non-approved savings account.', 'ACCOUNT_NOT_APPROVED');
    }
  }

  // Branch on savings type: monthly uses syncMonthlyDue with zero late fee;
  // non-monthly uses the find/create flow with zero late fee.
  let due;
  if (savingsType === SAVINGS_TYPES.MONTHLY) {
    if (parsedPaidAt && dhakaCalendarDate(parsedPaidAt).slice(0, 7) < period) {
      throw ApiError.badRequest('Payment date cannot be before the savings month.', 'INVALID_PAYMENT_DATE');
    }
    // Manual entries ALWAYS have zero late fee
    due = await syncMonthlyDue(memberId, period, actor, req, {
      accountId,
      allowPaidOverride,
      isManualEntry: true,
    });
  } else {
    if (waiveLateFee) {
      throw ApiError.badRequest('Late fees can only be waived on monthly savings.', 'WAIVER_NOT_ALLOWED');
    }
    due = await SavingsDue.findOne({ member: memberId, savingsType, period });

    if (due) {
      if (due.status === SAVINGS_DUE_STATUS.PAID && !allowPaidOverride) {
        throw ApiError.conflict('This due has already been paid.', 'DUE_ALREADY_PAID');
      }
      if (due.status === SAVINGS_DUE_STATUS.DUE || due.status === SAVINGS_DUE_STATUS.OVERDUE) {
        const existingPayment = await Payment.findOne({ savingsDue: due._id, status: PAYMENT_STATUS.PENDING });
        if (existingPayment) {
          throw ApiError.conflict('A pending manual entry already exists for this due.', 'DUPLICATE_PENDING_ENTRY');
        }
      }
    }

    if (!due) {
      const targetYear = periodYear(period);
      const rules = settingsRules(await getSavingsSettings(targetYear));
      const principalPaisa = isCustomAmount ? toPaisa(amount) : getPrincipalForType(savingsType, rules);

      const effectivePrincipalPaisa = (savingsType === SAVINGS_TYPES.ONE_TIME || isCustomAmount)
        ? toPaisa(amount)
        : principalPaisa;

      const dueDate = calculateDueDate(savingsType, period, paidAt ? new Date(paidAt) : new Date(), rules);
      // Manual entries ALWAYS have zero late fee
      const lateFeePaisa = 0;
      const lateFeePercent = rules.lateFeePercent;
      const totalDuePaisa = effectivePrincipalPaisa + lateFeePaisa;

      const dueNo = await nextDocNo('DUE', 'savings-due', { date: dueDate });

      [due] = await SavingsDue.create([{
        dueNo,
        member: memberId,
        savingsAccount: accountId || null,
        savingsType,
        period,
        principalPaisa: effectivePrincipalPaisa,
        lateFeePaisa,
        lateFeePercent,
        totalDuePaisa,
        dueDate,
        status: SAVINGS_DUE_STATUS.DUE,
        createdBy: actor._id,
      }]);

      await writeAudit({
        actor: actor._id,
        action: 'savings_due.created',
        entityType: 'SavingsDue',
        entityId: due._id,
        after: due,
        req,
      });
    }
  }

  // Process payment through standard pipeline (principal only, late fee is always 0)
  const paymentAmount = due.totalDuePaisa;

  const result = await paySavingsDue(
    due._id,
    {
      amount: paymentAmount / 100,
      method,
      providerRef,
      senderNumber,
      bankName,
      note: note || 'Manual savings entry',
    },
    actor,
    req,
    { idempotencyKey, paidAt: parsedPaidAt || undefined, allowPaidOverride, isManualEntry: true },
  );

  // Enhance audit log with manual entry specifics
  if (result.payment) {
    await writeAudit({
      actor: actor._id,
      action: 'savings.manual_entry_created',
      entityType: 'Payment',
      entityId: result.payment._id,
      before: null,
      after: {
        ...result.payment.toObject(),
        performedBy: actor._id,
        targetMember: memberId,
        amountPaisa: paymentAmount,
        method,
        manualEntry: true,
        paidAt: paidAt || null,
        waiveLateFee: Boolean(waiveLateFee),
        allowPaidOverride: Boolean(allowPaidOverride),
        lateFeeWaivedPaisa: due.lateFeeWaived ? due.lateFeeWaivedPaisa : 0,
        period: due.period,
      },
      req,
    });
  }

  return { ...result, due };
}

/**
 * Manual half-yearly savings entry for any member (staff with savings.manual_entry_all permission).
 */
export async function createManualHalfYearlyEntry(payload, actor, req, { idempotencyKey, accountId } = {}) {
  const { memberId, period, method, paidAt, providerRef, senderNumber, bankName, note, waiveLateFee } = payload;

  if (!/^\d{4}-H[12]$/.test(period)) {
    throw ApiError.badRequest('Half-yearly period must use YYYY-H1 or YYYY-H2 format.', 'INVALID_PERIOD');
  }

  const parsedPaidAt = paidAt ? parseDhakaDateInput(paidAt) : null;
  if (parsedPaidAt) {
    const today = dhakaCalendarDate(new Date());
    const inputDay = dhakaCalendarDate(parsedPaidAt);
    if (inputDay > today) {
      throw ApiError.badRequest('Payment date cannot be in the future.', 'INVALID_PAYMENT_DATE');
    }
  }

  if (accountId) {
    const account = await MemberSavingsAccount.findById(accountId);
    if (!account || String(account.member) !== memberId) {
      throw ApiError.badRequest('Invalid savings account for this member.', 'INVALID_ACCOUNT');
    }
    if (account.status !== 'approved') {
      throw ApiError.badRequest('Cannot create manual entry for non-approved savings account.', 'ACCOUNT_NOT_APPROVED');
    }
  }

  let due = await SavingsDue.findOne({
    member: memberId,
    savingsType: SAVINGS_TYPES.HALF_YEARLY,
    period,
    savingsAccount: accountId || { $exists: false },
  });

  if (due) {
    if (due.status === SAVINGS_DUE_STATUS.PAID) {
      throw ApiError.conflict('This due has already been paid.', 'DUE_ALREADY_PAID');
    }
    const existingPayment = await Payment.findOne({ savingsDue: due._id, status: PAYMENT_STATUS.PENDING });
    if (existingPayment) {
      throw ApiError.conflict('A pending manual entry already exists for this due.', 'DUPLICATE_PENDING_ENTRY');
    }
  }

  if (!due) {
    const targetYear = periodYear(period);
    const rules = settingsRules(await getSavingsSettings(targetYear));
    const principalPaisa = getPrincipalForType(SAVINGS_TYPES.HALF_YEARLY, rules);

    const dueDate = calculateDueDate(SAVINGS_TYPES.HALF_YEARLY, period, parsedPaidAt || new Date(), rules);
    const lateFeePercent = rules.lateFeePercent;
    const lateFeePaisa = 0; // Manual entries have zero late fee
    const totalDuePaisa = principalPaisa + lateFeePaisa;

    const dueNo = await nextDocNo('DUE', 'savings-due', { date: dueDate });

    [due] = await SavingsDue.create([{
      dueNo,
      member: memberId,
      savingsAccount: accountId || null,
      savingsType: SAVINGS_TYPES.HALF_YEARLY,
      period,
      principalPaisa,
      lateFeePaisa,
      lateFeePercent,
      totalDuePaisa,
      dueDate,
      status: SAVINGS_DUE_STATUS.DUE,
      createdBy: actor._id,
    }]);

    await writeAudit({ actor: actor._id, action: 'savings_due.created', entityType: 'SavingsDue', entityId: due._id, after: due, req });
  }

  if (waiveLateFee) {
    if (!(actor?.permissions || []).includes('savings.manual_entry_all')) {
      throw ApiError.forbidden('Waiving a late fee requires manual entry permission.', 'WAIVER_NOT_ALLOWED');
    }
    if (due.lateFeePaisa > 0) {
      const waivedPaisa = due.lateFeePaisa;
      due.lateFeePaisa = 0;
      due.totalDuePaisa = due.principalPaisa;
      due.lateFeeWaived = true;
      due.lateFeeWaivedPaisa = waivedPaisa;
      due.lateFeeWaivedBy = actor._id;
      due.lateFeeWaivedAt = new Date();
      await due.save();
      await writeAudit({
        actor: actor._id,
        action: 'savings.late_fee_waived',
        entityType: 'SavingsDue',
        entityId: due._id,
        after: { member: String(due.member), period: due.period, dueNo: due.dueNo, lateFeeWaivedPaisa: waivedPaisa, lateFeePercent: due.lateFeePercent, waivedBy: actor._id },
        req,
      });
    }
  }

  const paymentAmount = due.totalDuePaisa;
  const result = await paySavingsDue(
    due._id,
    {
      amount: paymentAmount / 100,
      method,
      providerRef,
      senderNumber,
      bankName,
      note: note || 'Manual half-yearly savings entry',
    },
    actor,
    req,
    { idempotencyKey, paidAt: parsedPaidAt || undefined, isManualEntry: true },
  );

  if (result.payment) {
    await writeAudit({
      actor: actor._id,
      action: 'savings.manual_entry_created',
      entityType: 'Payment',
      entityId: result.payment._id,
      before: null,
      after: {
        ...result.payment.toObject(),
        performedBy: actor._id,
        targetMember: memberId,
        amountPaisa: paymentAmount,
        method,
        manualEntry: true,
        paidAt: paidAt || null,
        waiveLateFee: Boolean(waiveLateFee),
        lateFeeWaivedPaisa: due.lateFeeWaived ? due.lateFeeWaivedPaisa : 0,
        period: due.period,
        savingsType: 'half_yearly',
      },
      req,
    });
  }

  return { ...result, due };
}

/** Resolve the stored slip for an authenticated viewer (local file or remote URL). */
export async function getPaymentSlipFile(id, actor) {
  const payment = await getPaymentForActor(id, actor);
  if (!payment.slipUrl) {
    throw ApiError.notFound('No payment slip was uploaded for this payment.', 'SLIP_NOT_FOUND');
  }

  if (payment.slipUrl.startsWith('/private-uploads/')) {
    const relativePath = payment.slipUrl
      .replace('/private-uploads/', '')
      .split('/')
      .join(path.sep);
    const absolutePath = path.resolve(PRIVATE_UPLOAD_ROOT, relativePath);
    const rootWithSeparator = `${path.resolve(PRIVATE_UPLOAD_ROOT)}${path.sep}`;
    if (!absolutePath.startsWith(rootWithSeparator)) {
      throw ApiError.forbidden('Invalid payment slip path.', 'INVALID_SLIP_PATH');
    }
    return {
      storage: 'local',
      absolutePath,
      mimeType: payment.slipMimeType || 'application/octet-stream',
      fileName: path.basename(absolutePath),
    };
  }

  return {
    storage: 'remote',
    url: payment.slipUrl,
    mimeType: payment.slipMimeType || 'application/octet-stream',
  };
}

export async function listDues(query = {}) {
  await refreshOverdueDuesIfNeeded();
  const { page, limit, skip } = getPagination(query);
  const filter = {};

  if (query.memberId) {
    assertObjectId(query.memberId, 'member');
    filter.member = query.memberId;
  }
  if (query.savingsType) filter.savingsType = query.savingsType;
  if (query.status) filter.status = query.status;
  if (query.period) filter.period = query.period;
  if (query.overdue === 'true') {
    filter.status = { $in: [SAVINGS_DUE_STATUS.DUE, SAVINGS_DUE_STATUS.OVERDUE] };
    filter.dueDate = { $lt: new Date() };
  }
  if (query.excludeUnpaidMonthly === 'true') {
    filter.$nor = [
      { savingsType: 'monthly', status: { $in: [SAVINGS_DUE_STATUS.DUE, SAVINGS_DUE_STATUS.OVERDUE] } },
    ];
  }
  if (query.search?.trim()) {
    filter.dueNo = new RegExp(escapeRegex(query.search.trim()), 'i');
  }

  const [items, total] = await Promise.all([
    SavingsDue.find(filter)
      .sort({ dueDate: 1, createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate('member', 'code fullName phone')
      .populate('payment', 'paymentNo status receiptNo')
      .populate('createdBy', 'name'),
    SavingsDue.countDocuments(filter),
  ]);

  return { items, meta: paginationMeta(total, page, limit) };
}

export async function getDueById(id) {
  assertObjectId(id, 'due');
  const due = await SavingsDue.findById(id)
    .populate('member', 'code fullName phone address')
    .populate('payment')
    .populate('createdBy', 'name');
  if (!due) throw ApiError.notFound('Savings due not found.', 'DUE_NOT_FOUND');
  return due;
}

export async function listTransactions(query = {}) {
  const { page, limit, skip } = getPagination(query);
  const filter = {};

  if (query.memberId) {
    assertObjectId(query.memberId, 'member');
    filter.member = query.memberId;
  }
  if (query.status) filter.status = query.status;
  if (query.type) filter.type = query.type;
  if (query.method) filter.method = query.method;
  if (query.search?.trim()) {
    filter.txnNo = new RegExp(escapeRegex(query.search.trim()), 'i');
  }
  if (query.from || query.to) {
    filter.createdAt = {};
    if (query.from) filter.createdAt.$gte = new Date(query.from);
    if (query.to) {
      const end = new Date(query.to);
      end.setHours(23, 59, 59, 999);
      filter.createdAt.$lte = end;
    }
  }

  const [items, total] = await Promise.all([
    SavingsTransaction.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate('member', 'code fullName phone')
      .populate('account', 'accountNo type')
      .populate('savingsDue', 'dueNo period')
      .populate('createdBy', 'name')
      .populate('postedBy', 'name'),
    SavingsTransaction.countDocuments(filter),
  ]);

  return { items, meta: paginationMeta(total, page, limit) };
}

export async function getTransactionById(id) {
  assertObjectId(id, 'transaction');
  const txn = await SavingsTransaction.findById(id)
    .populate('member', 'code fullName phone address')
    .populate('account', 'accountNo type balancePaisa')
    .populate('payment')
    .populate('savingsDue', 'dueNo period totalDuePaisa')
    .populate('createdBy', 'name')
    .populate('postedBy', 'name');

  if (!txn) throw ApiError.notFound('Transaction not found.', 'TRANSACTION_NOT_FOUND');
  return txn;
}

export async function listAccounts(memberId) {
  assertObjectId(memberId, 'member');
  return SavingsAccount.find({ member: memberId }).sort({ createdAt: 1 });
}

/** Member savings dashboard: accounts, balances, dues summary, recent transactions */
export async function getMemberSavingsDashboard(memberId) {
  assertObjectId(memberId, 'member');

  const schemeService = await import('./scheme.service.js');
  const monthlyAccounts = await getAllMonthlySavingsStates(memberId);

  const [accounts, duesSummary, recentTransactions, schemes] = await Promise.all([
    SavingsAccount.find({ member: memberId, status: 'active' }).sort({ createdAt: 1 }),
    SavingsDue.aggregate([
      {
        $match: {
          member: new mongoose.Types.ObjectId(memberId),
          status: { $in: [SAVINGS_DUE_STATUS.DUE, SAVINGS_DUE_STATUS.OVERDUE] },
          savingsType: { $ne: 'monthly' },
        },
      },
      { $group: { _id: '$status', count: { $sum: 1 }, total: { $sum: '$totalDuePaisa' } } },
    ]),
    SavingsTransaction.find({ member: memberId })
      .sort({ createdAt: -1 })
      .limit(5)
      .populate('savingsDue', 'dueNo period')
      .populate('account', 'accountNo')
      .populate('payment', 'paymentNo receiptNo status'),
    schemeService.getMemberSchemes(memberId),
  ]);

  const totalBalance = accounts.reduce((sum, a) => sum + (a.balancePaisa || 0), 0);
  const dueCount = duesSummary.find((d) => d._id === SAVINGS_DUE_STATUS.DUE)?.count || 0;
  const overdueCount = duesSummary.find((d) => d._id === SAVINGS_DUE_STATUS.OVERDUE)?.count || 0;
  const dueTotal =
    (duesSummary.find((d) => d._id === SAVINGS_DUE_STATUS.DUE)?.total || 0) +
    (duesSummary.find((d) => d._id === SAVINGS_DUE_STATUS.OVERDUE)?.total || 0);

  const monthlySummary = monthlyAccounts.reduce(
    (acc, account) => {
      acc.dueCount += account.summary.dueCount || 0;
      acc.overdueCount += account.summary.overdueCount || 0;
      acc.totalPaisa += account.summary.totalPaisa || 0;
      return acc;
    },
    { dueCount: 0, overdueCount: 0, totalPaisa: 0 },
  );

  const mergedDueCount = dueCount + monthlySummary.dueCount;
  const mergedOverdueCount = overdueCount + monthlySummary.overdueCount;
  const mergedTotalDueCount = mergedDueCount + mergedOverdueCount;
  const mergedTotalDuePaisa = dueTotal + monthlySummary.totalPaisa;

  const memberSavingsAccounts = await MemberSavingsAccount.find({
    member: memberId,
    status: MEMBER_SAVINGS_ACCOUNT_STATUS.APPROVED,
  })
    .sort({ accountNumber: 1 })
    .lean();

  return {
    accounts: accounts.map((a) => ({
      _id: a._id,
      accountNo: a.accountNo,
      type: a.type,
      balancePaisa: a.balancePaisa,
      interestRate: a.interestRate,
      status: a.status,
    })),
    totalBalancePaisa: totalBalance,
    duesSummary: {
      dueCount: mergedDueCount,
      overdueCount: mergedOverdueCount,
      totalDueCount: mergedTotalDueCount,
      totalDuePaisa: mergedTotalDuePaisa,
    },
    monthly: monthlyAccounts,
    monthlySummary,
    recentTransactions: recentTransactions.map((t) => ({
      _id: t._id,
      txnNo: t.txnNo,
      type: t.type,
      amountPaisa: t.amountPaisa,
      method: t.method,
      status: t.status,
      createdAt: t.createdAt,
      receiptNo: t.receiptNo,
      paymentId: t.payment?._id || t.payment,
      paymentStatus: t.payment?.status,
      paymentNo: t.payment?.paymentNo,
      savingsDue: t.savingsDue,
      account: t.account,
    })),
    enrolledSchemes: schemes.map((s) => ({
      _id: s._id,
      name: s.name,
      type: s.type,
      interestRate: s.interestRate,
      startDate: s.startDate,
    })),
    savingsAccounts: memberSavingsAccounts.map((a) => ({
      _id: a._id,
      accountNumber: a.accountNumber,
      startPeriod: a.startPeriod,
      status: a.status,
    })),
  };
}

/**
 * Get historical member dues for all active members from a start period.
 */
export async function getHistoricalMemberDues(query = {}) {
  const {
    page = 1,
    limit = 20,
    search = '',
    period: filterPeriod = null,
    startPeriod: overrideStartPeriod = null,
    includePaid = false,
  } = query;
  const skip = (page - 1) * limit;

  const settings = await getSavingsSettings();
  const rules = settingsRules(settings);
  const currentPeriod = periodOf(new Date());

  let effectiveStartPeriod = overrideStartPeriod || rules.savingsStartPeriod || currentPeriod;
  if (effectiveStartPeriod > currentPeriod) effectiveStartPeriod = currentPeriod;

  const memberFilter = { status: MEMBER_STATUS.ACTIVE };
  if (search) {
    const escaped = escapeRegex(search);
    memberFilter.$or = [
      { fullName: { $regex: escaped, $options: 'i' } },
      { fullNameBn: { $regex: escaped, $options: 'i' } },
      { code: { $regex: escaped, $options: 'i' } },
      { phone: { $regex: escaped, $options: 'i' } },
    ];
  }

  const members = await Member.find(memberFilter)
    .select('fullName fullNameBn code phone joinDate createdAt')
    .sort({ code: 1 })
    .skip(skip)
    .limit(limit)
    .lean();

  const memberIds = members.map((m) => m._id);
  const savingsAccounts = await MemberSavingsAccount.find({
    member: { $in: memberIds },
    status: MEMBER_SAVINGS_ACCOUNT_STATUS.APPROVED,
  })
    .sort({ member: 1, accountNumber: 1 })
    .lean();

  const accountsByMember = new Map();
  for (const account of savingsAccounts) {
    const memberIdStr = String(account.member);
    if (!accountsByMember.has(memberIdStr)) {
      accountsByMember.set(memberIdStr, []);
    }
    accountsByMember.get(memberIdStr).push(account);
  }

  const dueRows = await SavingsDue.find({
    member: { $in: memberIds },
    savingsType: SAVINGS_TYPES.MONTHLY,
  })
    .select('member savingsAccount period status dueNo principalPaisa lateFeePaisa lateFeeWaived lateFeeWaivedPaisa')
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

  const results = [];
  const principalPaisa = Number(rules.monthlyPrincipalPaisa || 0);
  const lateFeePercent = Number(rules.lateFeePercent || 0);
  const dueDay = Number(rules.monthlyDueDay || 20);
  const now = new Date();

  for (const member of members) {
    const memberIdStr = String(member._id);
    const memberAccounts = accountsByMember.get(memberIdStr) || [];

    const accountsToProcess =
      memberAccounts.length > 0
        ? memberAccounts
        : [
            {
              _id: null,
              accountNumber: 1,
              startPeriod: periodOf(member.joinDate || member.createdAt || now),
            },
          ];

    for (const account of accountsToProcess) {
      const accountStartPeriod =
        account.startPeriod || periodOf(member.joinDate || member.createdAt || now);
      let memberStartPeriod = accountStartPeriod;
      if (effectiveStartPeriod && accountStartPeriod < effectiveStartPeriod) {
        memberStartPeriod = accountStartPeriod;
      } else if (effectiveStartPeriod) {
        memberStartPeriod = effectiveStartPeriod;
      }
      if (memberStartPeriod > currentPeriod) memberStartPeriod = currentPeriod;

      const periods = listMonthlyPeriods(memberStartPeriod, currentPeriod);
      const dueByPeriod = new Map();
      for (const row of dueRows) {
        if (
          String(row.member) === memberIdStr &&
          row.period &&
          String(row.savingsAccount || '') === String(account._id || '')
        ) {
          dueByPeriod.set(row.period, row);
        }
      }

      const allMonths = [];
      for (const period of periods) {
        if (filterPeriod && period !== filterPeriod) continue;

        const dueRow = dueByPeriod.get(period) || null;

        if (
          !includePaid &&
          (dueRow?.status === SAVINGS_DUE_STATUS.PAID ||
            dueRow?.status === SAVINGS_DUE_STATUS.CANCELLED)
        ) {
          continue;
        }

        const dueDate = monthlyDueDate(period, dueDay);
        const isOverdue = now > dueDate;
        const waived = dueRow?.lateFeeWaived === true;

        let status = isOverdue ? SAVINGS_DUE_STATUS.OVERDUE : SAVINGS_DUE_STATUS.DUE;
        let lateFeePaisa =
          isOverdue && !waived ? Math.round((principalPaisa * lateFeePercent) / 100) : 0;

        if (dueRow) {
          status = dueRow.status;
          if (status === SAVINGS_DUE_STATUS.PAID) {
            lateFeePaisa = Number(dueRow.lateFeePaisa || 0);
          } else if (status === SAVINGS_DUE_STATUS.CANCELLED) {
            lateFeePaisa = 0;
          }
        }

        allMonths.push({
          period,
          principalPaisa: dueRow?.principalPaisa || principalPaisa,
          lateFeePaisa,
          totalPaisa: (dueRow?.principalPaisa || principalPaisa) + lateFeePaisa,
          dueDate,
          status,
          isCurrentPeriod: period === currentPeriod,
          dueId: dueRow?._id ? String(dueRow._id) : null,
          dueNo: dueRow?.dueNo || null,
          lateFeeWaived: waived,
          lateFeeWaivedPaisa: waived ? Number(dueRow?.lateFeeWaivedPaisa || 0) : 0,
          pendingPayment: dueRow?._id ? pendingByDueId.get(String(dueRow._id)) || null : null,
          accountNumber: account.accountNumber,
          accountId: account._id ? String(account._id) : null,
          isPaid: status === SAVINGS_DUE_STATUS.PAID,
          isCancelled: status === SAVINGS_DUE_STATUS.CANCELLED,
        });
      }

      if (allMonths.length === 0) continue;

      const overdue = allMonths.filter((m) => m.status === SAVINGS_DUE_STATUS.OVERDUE);
      const due = allMonths.filter((m) => m.status === SAVINGS_DUE_STATUS.DUE);
      const paid = allMonths.filter((m) => m.status === SAVINGS_DUE_STATUS.PAID);
      const cancelled = allMonths.filter((m) => m.status === SAVINGS_DUE_STATUS.CANCELLED);
      const sum = (rows, field) => rows.reduce((total, row) => total + (row[field] || 0), 0);

      results.push({
        member: {
          _id: memberIdStr,
          fullName: member.fullName,
          fullNameBn: member.fullNameBn,
          code: member.code,
          phone: member.phone,
          joinPeriod: memberStartPeriod,
        },
        account: {
          accountNumber: account.accountNumber,
          accountId: account._id ? String(account._id) : null,
          startPeriod: account.startPeriod,
        },
        unpaidMonths: allMonths,
        summary: {
          unpaidCount: allMonths.filter(
            (m) => m.status !== SAVINGS_DUE_STATUS.PAID && m.status !== SAVINGS_DUE_STATUS.CANCELLED,
          ).length,
          dueCount: due.length,
          overdueCount: overdue.length,
          paidCount: paid.length,
          cancelledCount: cancelled.length,
          pendingCount: allMonths.filter((m) => m.pendingPayment).length,
          principalPaisa: sum(allMonths, 'principalPaisa'),
          lateFeePaisa: sum(allMonths, 'lateFeePaisa'),
          totalPaisa: sum(allMonths, 'totalPaisa'),
          dueTotalPaisa: sum(due, 'totalPaisa'),
          overdueTotalPaisa: sum(overdue, 'totalPaisa'),
        },
      });
    }
  }

  return {
    items: results,
    meta: {
      total: results.length,
      page,
      limit,
      pages: Math.ceil(results.length / limit) || 1,
    },
    settings: {
      startPeriod: effectiveStartPeriod,
      currentPeriod,
      monthlyPrincipalPaisa: principalPaisa,
      lateFeePercent,
      dueDay,
    },
  };
}

/** Get member transaction statement with summary */
export async function getMemberStatement(memberId, query = {}) {
  assertObjectId(memberId, 'member');
  const { page, limit, skip } = getPagination(query);

  const filter = { member: memberId };

  if (query.type) filter.type = query.type;
  if (query.account) filter.account = query.account;
  if (query.from || query.to) {
    filter.createdAt = {};
    if (query.from) filter.createdAt.$gte = new Date(query.from);
    if (query.to) {
      const end = new Date(query.to);
      end.setHours(23, 59, 59, 999);
      filter.createdAt.$lte = end;
    }
  }

  const [items, total] = await Promise.all([
    SavingsTransaction.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate('account', 'accountNo type')
      .populate('savingsDue', 'dueNo period')
      .populate('postedBy', 'name')
      .lean(),
    SavingsTransaction.countDocuments(filter),
  ]);

  const summaryAgg = await SavingsTransaction.aggregate([
    { $match: filter },
    {
      $group: {
        _id: null,
        totalCredit: {
          $sum: {
            $cond: [{ $in: ['$type', ['deposit', 'interest']] }, '$amountPaisa', 0],
          },
        },
        totalDebit: {
          $sum: {
            $cond: [{ $in: ['$type', ['withdrawal', 'fee']] }, '$amountPaisa', 0],
          },
        },
        balance: {
          $sum: {
            $switch: {
              branches: [
                { case: { $eq: ['$type', 'deposit'] }, then: '$amountPaisa' },
                { case: { $eq: ['$type', 'withdrawal'] }, then: { $multiply: ['$amountPaisa', -1] } },
                { case: { $eq: ['$type', 'interest'] }, then: '$amountPaisa' },
                { case: { $eq: ['$type', 'fee'] }, then: { $multiply: ['$amountPaisa', -1] } },
                { case: { $eq: ['$type', 'adjustment'] }, then: '$amountPaisa' },
              ],
              default: 0,
            },
          },
        },
      },
    },
  ]);

  const summary = summaryAgg[0] || { totalCredit: 0, totalDebit: 0, balance: 0 };

  return {
    items,
    summary: {
      totalCredit: summary.totalCredit || 0,
      totalDebit: summary.totalDebit || 0,
      balance: summary.balance || 0,
    },
    meta: paginationMeta(total, page, limit),
  };
}

/** Member + statement data used to render the downloadable PDF. */
export async function getStatementPdfData(memberId, query = {}) {
  assertObjectId(memberId, 'member');
  const member = await Member.findById(memberId)
    .select('code fullName fullNameBn phone email address')
    .lean();
  if (!member) throw ApiError.notFound('Member not found.', 'MEMBER_NOT_FOUND');

  const statement = await getMemberStatement(memberId, { ...query, limit: 10000 });
  return { member, statement };
}

/** Notify a member that a new recurring due was generated. */
async function notifyDueGenerated(due, actor, req) {
  const typeLabel = savingsTypeLabel(due.savingsType);
  const dueDate = due.dueDate instanceof Date ? due.dueDate : new Date(due.dueDate);
  const formattedDate = dueDate.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: DHAKA_TZ,
  });

  await notifyMemberUser({
    memberId: due.member,
    type: NOTIFICATION_TYPE.DUE_GENERATED,
    title: 'New savings due generated',
    message: `A ${typeLabel} savings due of ৳${formatMoney(due.totalDuePaisa)} for ${due.period} has been generated. Due date: ${formattedDate}.`,
    link: '/savings/my/dues',
    metadata: { dueId: String(due._id), period: due.period, savingsType: due.savingsType },
    actor: actor?._id,
    req,
  });
}

/** Notify a member that an unpaid due has moved to overdue. */
async function notifyOverdueDue(due, lateFeePaisa, totalDuePaisa) {
  const typeLabel = savingsTypeLabel(due.savingsType);
  await notifyMemberUser({
    memberId: due.member,
    type: NOTIFICATION_TYPE.DUE_OVERDUE,
    title: 'Savings due overdue',
    message: `Your ${typeLabel} savings due for ${due.period} is overdue. A late fee of ৳${formatMoney(lateFeePaisa)} has been added. Total due: ৳${formatMoney(totalDuePaisa)}.`,
    link: '/savings/my/dues',
    metadata: {
      dueId: String(due._id),
      period: due.period,
      savingsType: due.savingsType,
      lateFeePaisa,
      totalDuePaisa,
    },
  });
}

/** Notify a member about the final decision on their manual payment slip. */
async function notifyPaymentDecision(payment, actor, req) {
  const approved = payment.status === PAYMENT_STATUS.CONFIRMED;
  const reason = payment.rejectionReason ? ` Reason: ${payment.rejectionReason}` : '';
  await notifyMemberUser({
    memberId: payment.member,
    type: approved
      ? NOTIFICATION_TYPE.PAYMENT_APPROVED
      : NOTIFICATION_TYPE.PAYMENT_REJECTED,
    title: approved ? 'Payment slip approved' : 'Payment slip rejected',
    message: approved
      ? `Your payment ${payment.paymentNo} of ৳${formatMoney(payment.amountPaisa)} has been approved. Receipt: ${payment.receiptNo}.`
      : `Your payment ${payment.paymentNo} of ৳${formatMoney(payment.amountPaisa)} was rejected.${reason}`,
    link: '/savings/my',
    metadata: {
      paymentId: String(payment._id),
      status: payment.status,
      receiptNo: payment.receiptNo,
    },
    actor: actor?._id,
    req,
  });
}

/** Helper for formatting in service */
export function formatMoney(paisa) {
  return (Math.round(paisa || 0) / 100).toLocaleString('en-BD', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export default {
  ensureSavingsDue,
  refreshOverdueDues,
  refreshOverdueDuesNow,
  refreshOverdueDuesIfNeeded,
  generateDuesForPeriod,
  ensureDuesForPeriod,
  ensureCurrentPeriodDues,
  currentMonthlyPeriod,
  currentHalfYearlyPeriod,
  paySavingsDue,
  verifyPayment,
  listPaymentSlips,
  getPaymentSlipById,
  listDues,
  getDueById,
  listTransactions,
  getTransactionById,
  listAccounts,
  getMemberSavingsDashboard,
  getMemberStatement,
  getHistoricalMemberDues,
  formatMoney,
};