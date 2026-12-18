import Counter from '../models/Counter.js';

/**
 * Allocates the next value for a named sequence.
 *
 * Counters are intentionally updated outside the caller's Mongo session: a
 * rolled-back financial transaction may leave a gap in the numbering, but it
 * can never produce a duplicate document number. Gaps are acceptable for
 * audit numbering; collisions are not.
 */
export async function nextSequence(key, { retries = 3 } = {}) {
  for (let attempt = 0; attempt < retries; attempt += 1) {
    try {
      await Counter.updateOne(
        { key },
        { $setOnInsert: { key, seq: 0 } },
        { upsert: true },
      );
      const counter = await Counter.findOneAndUpdate(
        { key },
        { $inc: { seq: 1 } },
        { returnDocument: 'after' },
      );
      if (!counter) throw new Error(`Counter "${key}" could not be incremented`);
      return counter.seq;
    } catch (error) {
      const isDuplicate = error?.code === 11000;
      if (!isDuplicate || attempt === retries - 1) throw error;
    }
  }
  throw new Error(`Counter "${key}" could not be allocated`);
}

/** Formats a document number such as MEM-2026-0001 (legacy format). */
export function formatDocNo(prefix, sequence, date = new Date(), pad = 4) {
  const year = new Date(date).getFullYear();
  return `${prefix}-${year}-${String(sequence).padStart(pad, '0')}`;
}

/** @deprecated Use specific sequence functions instead. */
export async function nextDocNo(prefix, key, options = {}) {
  const sequence = await nextSequence(key);
  return formatDocNo(prefix, sequence, options.date, options.pad);
}

/**
 * Member Code: S01, S02, ... (global counter, zero-padded 2 digits)
 * Counter key: member-code
 */
export function formatMemberCode(sequence) {
  return `S${String(sequence).padStart(2, '0')}`;
}

export async function nextMemberCode() {
  const sequence = await nextSequence('member-code');
  if (sequence > 99) {
    throw new Error('Member code sequence overflow (max 99).');
  }
  return formatMemberCode(sequence);
}

/**
 * Per-member transaction sequence: T{memberCode}N{seq}
 * Counter key: txn:{memberCode}
 */
export async function nextMemberTxnSeq(memberCode) {
  const key = `txn:${memberCode.toUpperCase()}`;
  return nextSequence(key);
}

export function formatMemberTxnNo(memberCode, sequence) {
  return `T${memberCode.toUpperCase()}N${sequence}`;
}

/**
 * Per-member receipt sequence: R{memberCode}-DP{seq}
 * Counter key: receipt:{memberCode}
 */
export async function nextMemberReceiptSeq(memberCode) {
  const key = `receipt:${memberCode.toUpperCase()}`;
  return nextSequence(key);
}

export function formatMemberReceiptNo(memberCode, sequence) {
  return `R${memberCode.toUpperCase()}-DP${sequence}`;
}

/**
 * Per-member receipt sequence using member _id for stability: R{memberCode}-DP{seq}
 * Counter key: receipt:{memberId}
 */
export function receiptCounterKey(memberId) {
  return `receipt:${memberId}`;
}

export function formatReceiptNo(memberCode, sequence) {
  return `R${String(memberCode).toUpperCase()}-DP${sequence}`;
}

export async function nextReceiptNo(member) {
  const sequence = await nextSequence(receiptCounterKey(member._id));
  return formatReceiptNo(member.code, sequence);
}

/**
 * Per-member savings account sequence: S{memberCode}N{seq}
 * Counter key: sav:{memberCode}
 */
export async function nextMemberSavingsAccountSeq(memberCode) {
  const key = `sav:${memberCode.toUpperCase()}`;
  return nextSequence(key);
}

export function formatMemberSavingsAccountNo(memberCode, sequence) {
  return `S${memberCode.toUpperCase()}N${sequence}`;
}

/**
 * Per-member payment sequence: P{memberCode}N{seq}
 * Counter key: pay:{memberCode}
 */
export async function nextMemberPaymentSeq(memberCode) {
  const key = `pay:${memberCode.toUpperCase()}`;
  return nextSequence(key);
}

export function formatMemberPaymentNo(memberCode, sequence) {
  return `P${memberCode.toUpperCase()}N${sequence}`;
}

/**
 * Per-member savings due sequence: D{memberCode}N{seq}
 * Counter key: due:{memberCode}
 */
export async function nextMemberDueSeq(memberCode) {
  const key = `due:${memberCode.toUpperCase()}`;
  return nextSequence(key);
}

export function formatMemberDueNo(memberCode, sequence) {
  return `D${memberCode.toUpperCase()}N${sequence}`;
}

/**
 * Monthly expense sequence: X{YY}{MM}N{seq}
 * Counter key: exp:{YYMM}
 */
export async function nextExpenseSeq(date = new Date()) {
  const d = new Date(date);
  const yy = String(d.getFullYear()).slice(-2);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const key = `exp:${yy}${mm}`;
  const sequence = await nextSequence(key);
  return `X${yy}${mm}N${sequence}`;
}

/**
 * Monthly journal entry sequence: J{YY}{MM}N{seq}
 * Counter key: jv:{YYMM}
 */
export async function nextJournalEntrySeq(date = new Date()) {
  const d = new Date(date);
  const yy = String(d.getFullYear()).slice(-2);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const key = `jv:${yy}${mm}`;
  const sequence = await nextSequence(key);
  return `J${yy}${mm}N${sequence}`;
}

/**
 * Global scheme enrollment sequence: ENR{seq} (zero-padded 2 digits)
 * Counter key: enr
 */
export async function nextEnrollmentNo() {
  const sequence = await nextSequence('enr');
  if (sequence > 99) {
    throw new Error('Scheme enrollment sequence overflow (max 99).');
  }
  return `ENR${String(sequence).padStart(2, '0')}`;
}

export default {
  nextSequence,
  formatDocNo,
  nextDocNo,
  formatMemberCode,
  nextMemberCode,
  nextMemberTxnSeq,
  formatMemberTxnNo,
  nextMemberReceiptSeq,
  formatMemberReceiptNo,
  receiptCounterKey,
  formatReceiptNo,
  nextReceiptNo,
  nextMemberSavingsAccountSeq,
  formatMemberSavingsAccountNo,
  nextMemberPaymentSeq,
  formatMemberPaymentNo,
  nextMemberDueSeq,
  formatMemberDueNo,
  nextExpenseSeq,
  nextJournalEntrySeq,
  nextEnrollmentNo,
};

/**
 * @deprecated Legacy member code format (C0001K) - kept for migration scripts only.
 * New format is S01, S02, ...
 */
export const MEMBER_CODE_BASE_YEAR = 2024;
const MONTH_LETTERS = 'ABCDEFGHIJKL';
const MEMBER_CODE_MAX_SEQUENCE = 9999;

/** @deprecated */
export function memberYearLetter(date = new Date()) {
  return String.fromCharCode(65 + (new Date(date).getFullYear() - MEMBER_CODE_BASE_YEAR));
}

/** @deprecated */
export function memberMonthLetter(date = new Date()) {
  return MONTH_LETTERS[new Date(date).getMonth()];
}

/** @deprecated Formats a six-character member code, e.g. C0001K for November 2026. */
export function formatLegacyMemberCode(sequence, date = new Date()) {
  return `${memberYearLetter(date)}${String(sequence).padStart(4, '0')}${memberMonthLetter(date)}`;
}