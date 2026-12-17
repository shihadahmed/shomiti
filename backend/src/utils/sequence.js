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

/** Formats a document number such as MEM-2026-0001. */
export function formatDocNo(prefix, sequence, date = new Date(), pad = 4) {
  const year = new Date(date).getFullYear();
  return `${prefix}-${year}-${String(sequence).padStart(pad, '0')}`;
}

export async function nextDocNo(prefix, key, options = {}) {
  const sequence = await nextSequence(key);
  return formatDocNo(prefix, sequence, options.date, options.pad);
}

/** Formats a member code, e.g. S01. */
export function formatMemberCode(sequence) {
  return `S${String(sequence).padStart(2, '0')}`;
}

/**
 * Allocates the next member code from a single shared sequence so concurrent
 * signups can never receive the same code.
 */
export async function nextMemberCode() {
  const sequence = await nextSequence('member-code');
  return formatMemberCode(sequence);
}

/** Counter key for a member's per-member receipt sequence. */
export function receiptCounterKey(memberId) {
  return `receipt:${memberId}`;
}

/** Formats a receipt number, e.g. RS01-DP1 for member S01. */
export function formatReceiptNo(memberCode, sequence) {
  return `R${String(memberCode).toUpperCase()}-DP${sequence}`;
}

/** Allocates the next receipt number for a member. */
export async function nextReceiptNo(member) {
  const sequence = await nextSequence(receiptCounterKey(member._id));
  return formatReceiptNo(member.code, sequence);
}

export default {
  nextSequence,
  formatDocNo,
  nextDocNo,
  formatMemberCode,
  nextMemberCode,
  receiptCounterKey,
  formatReceiptNo,
  nextReceiptNo,
};
