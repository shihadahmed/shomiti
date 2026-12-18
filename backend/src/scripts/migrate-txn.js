/**
 * Migrates existing SavingsTransaction txnNo values to the new format:
 * T{member.code}N{seq} (e.g., TS01N1, TS01N2 for member S01)
 *
 * Transactions are ordered by createdAt ascending per member to assign sequential numbers.
 *
 * Usage:
 *   npm run migrate:txn                (dry run)
 *   npm run migrate:txn -- --apply     (write changes)
 */

import mongoose from 'mongoose';
import config from '../config/env.js';
import Member from '../models/Member.js';
import SavingsTransaction from '../models/SavingsTransaction.js';
import Counter from '../models/Counter.js';
import { formatMemberTxnNo } from '../utils/sequence.js';

const TXN_NO_PATTERN = /^T[A-Z]\d{4}[A-L]N\d+$/;

function parseArgs() {
  const args = process.argv.slice(2);
  return {
    apply: args.includes('--apply'),
  };
}

async function migrate(apply = false) {
  await mongoose.connect(config.mongoUri);
  console.log(`Connected to MongoDB (${apply ? 'APPLY' : 'DRY RUN'})`);

  try {
    // Load all members to map _id -> code
    const members = await Member.find({})
      .select('_id code')
      .lean();

    const memberCodeMap = new Map();
    for (const member of members) {
      memberCodeMap.set(String(member._id), member.code);
    }

    console.log(`Loaded ${members.length} members`);

    // Fetch all transactions, grouped by member, ordered by createdAt
    const transactions = await SavingsTransaction.find({})
      .select('_id txnNo member createdAt')
      .sort({ member: 1, createdAt: 1, _id: 1 })
      .lean();

    console.log(`Found ${transactions.length} transactions`);

    // Group by member
    const byMember = new Map();
    for (const txn of transactions) {
      const memberId = String(txn.member);
      if (!byMember.has(memberId)) {
        byMember.set(memberId, []);
      }
      byMember.get(memberId).push(txn);
    }

    const updates = [];
    const countersToUpdate = new Map();

    for (const [memberId, txns] of byMember.entries()) {
      const memberCode = memberCodeMap.get(memberId);
      if (!memberCode) {
        console.warn(`Warning: Member ${memberId} not found, skipping ${txns.length} transaction(s)`);
        continue;
      }

      let seq = 0;
      for (const txn of txns) {
        seq += 1;
        const newTxnNo = formatMemberTxnNo(memberCode, seq);

        // Skip if already in correct format with correct sequence
        if (txn.txnNo === newTxnNo) {
          continue;
        }

        updates.push({
          filter: { _id: txn._id },
          update: { $set: { txnNo: newTxnNo } },
        });
      }

      // Track the highest sequence for this member to update the counter
      if (seq > 0) {
        countersToUpdate.set(memberCode.toUpperCase(), seq);
      }
    }

    console.log(`\n${updates.length} transaction(s) would be updated:`);
    for (const update of updates) {
      const txn = transactions.find(t => String(t._id) === String(update.filter._id));
      console.log(`  ${txn?.txnNo} -> ${update.update.$set.txnNo}`);
    }

    if (!apply) {
      console.log(`\nDry run: ${updates.length} transaction(s) would change. Re-run with --apply to write.`);
      return;
    }

    if (updates.length) {
      await SavingsTransaction.bulkWrite(
        updates.map(u => ({ updateOne: u })),
        { ordered: true },
      );
      console.log(`\nUpdated ${updates.length} transaction(s).`);
    }

    // Update counters so future transactions continue from the next number
    for (const [memberCode, maxSeq] of countersToUpdate.entries()) {
      await Counter.updateOne(
        { key: `txn:${memberCode}` },
        { $max: { seq: maxSeq } },
        { upsert: true },
      );
      console.log(`Synced counter txn:${memberCode} to sequence ${maxSeq}`);
    }

    console.log(`\nMigration complete. Updated ${updates.length} transaction(s) and synced ${countersToUpdate.size} counter(s).`);
  } finally {
    await mongoose.disconnect();
    console.log('Disconnected from MongoDB');
  }
}

const { apply } = parseArgs();
migrate(apply).catch((error) => {
  console.error('Migration failed:', error);
  process.exitCode = 1;
});

export default migrate;