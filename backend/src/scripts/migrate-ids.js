/**
 * One-time migration for member codes and receipt numbers.
 *
 * Members are re-coded as S01, S02, ... ordered by createdAt ascending
 * (tie-broken by _id). Each member's confirmed Payments and posted
 * SavingsTransactions are re-numbered as R{member.code}-DP1, R{member.code}-DP2,
 * ... ordered by paidAt || createdAt ascending. A Payment and its linked
 * SavingsTransaction keep sharing the same receipt number.
 *
 * The `member-code` and per-member `receipt:<member._id>` counters are advanced
 * so future members and receipts continue from the next sequence value.
 *
 * Usage:
 *   npm run migrate:ids                 (dry run)
 *   npm run migrate:ids -- --apply      (write changes)
 *   node src/scripts/migrate-ids.js --apply
 */

import mongoose from 'mongoose';
import config from '../config/env.js';
import Member from '../models/Member.js';
import Payment from '../models/Payment.js';
import SavingsTransaction from '../models/SavingsTransaction.js';
import Counter from '../models/Counter.js';
import {
  formatMemberCode,
  formatReceiptNo,
  receiptCounterKey,
} from '../utils/sequence.js';
import { PAYMENT_STATUS, TRANSACTION_STATUS } from '../config/constants.js';

function sortTimestamp(doc) {
  const raw = doc.paidAt || doc.createdAt;
  const date = raw ? new Date(raw) : null;
  return date && !Number.isNaN(date.getTime()) ? date.getTime() : 0;
}

function compareEvents(a, b) {
  if (a.sortAt !== b.sortAt) return a.sortAt - b.sortAt;
  return a.sortKey.localeCompare(b.sortKey);
}

async function buildReceiptPlan(member, newCode) {
  const payments = await Payment.find({
    member: member._id,
    status: PAYMENT_STATUS.CONFIRMED,
  }).lean();

  const confirmedPaymentIds = payments.map((payment) => payment._id);
  const transactionFilter = {
    member: member._id,
    $or: [{ status: TRANSACTION_STATUS.POSTED }],
  };
  if (confirmedPaymentIds.length) {
    transactionFilter.$or.push({ payment: { $in: confirmedPaymentIds } });
  }
  const transactions = await SavingsTransaction.find(transactionFilter).lean();

  const paymentIds = new Set(payments.map((payment) => String(payment._id)));
  const txnsByPayment = new Map();
  const standaloneTxns = [];

  for (const txn of transactions) {
    const paymentId = txn.payment ? String(txn.payment) : null;
    if (paymentId && paymentIds.has(paymentId)) {
      if (!txnsByPayment.has(paymentId)) txnsByPayment.set(paymentId, []);
      txnsByPayment.get(paymentId).push(txn);
    } else {
      standaloneTxns.push(txn);
    }
  }

  const events = [
    ...payments.map((payment) => ({
      kind: 'payment',
      doc: payment,
      sortAt: sortTimestamp(payment),
      sortKey: String(payment._id),
      txns: txnsByPayment.get(String(payment._id)) || [],
    })),
    ...standaloneTxns.map((txn) => ({
      kind: 'transaction',
      doc: txn,
      sortAt: sortTimestamp(txn),
      sortKey: String(txn._id),
      txns: [],
    })),
  ].sort(compareEvents);

  const paymentUpdates = [];
  const transactionUpdates = [];
  const changes = [];

  events.forEach((event, index) => {
    const receiptNo = formatReceiptNo(newCode, index + 1);

    if (event.kind === 'payment') {
      paymentUpdates.push({
        updateOne: {
          filter: { _id: event.doc._id },
          update: { $set: { receiptNo } },
        },
      });
      changes.push({
        type: 'Payment',
        id: event.doc._id,
        oldReceiptNo: event.doc.receiptNo,
        receiptNo,
      });

      for (const txn of event.txns) {
        transactionUpdates.push({
          updateOne: {
            filter: { _id: txn._id },
            update: { $set: { receiptNo } },
          },
        });
        changes.push({
          type: 'SavingsTransaction',
          id: txn._id,
          oldReceiptNo: txn.receiptNo,
          receiptNo,
        });
      }
    } else {
      transactionUpdates.push({
        updateOne: {
          filter: { _id: event.doc._id },
          update: { $set: { receiptNo } },
        },
      });
      changes.push({
        type: 'SavingsTransaction',
        id: event.doc._id,
        oldReceiptNo: event.doc.receiptNo,
        receiptNo,
      });
    }
  });

  return {
    receiptCount: events.length,
    paymentUpdates,
    transactionUpdates,
    changes,
  };
}

async function migrate(apply = false) {
  await mongoose.connect(config.mongoUri);
  console.log(`Connected to MongoDB (${apply ? 'APPLY' : 'DRY RUN'})`);

  try {
    const members = await Member.find({})
      .select('_id code fullName createdAt')
      .sort({ createdAt: 1, _id: 1 })
      .lean();

    const rows = [];
    for (let index = 0; index < members.length; index += 1) {
      const member = members[index];
      const code = formatMemberCode(index + 1);
      const receiptPlan = await buildReceiptPlan(member, code);
      rows.push({
        member,
        oldCode: member.code,
        code,
        ...receiptPlan,
      });
    }

    const totalReceipts = rows.reduce((sum, row) => sum + row.receiptCount, 0);

    for (const row of rows) {
      console.log(
        `Member ${row.member._id}: ${row.oldCode || '(no code)'} -> ${row.code} (${row.receiptCount} receipt(s))`,
      );
      for (const change of row.changes) {
        console.log(
          `  ${change.type} ${change.id}: ${change.oldReceiptNo || '(no receipt)'} -> ${change.receiptNo}`,
        );
      }
    }

    if (!apply) {
      console.log(
        `\nDry run: ${rows.length} member code(s) and ${totalReceipts} receipt(s) would change. Re-run with --apply to write.`,
      );
      return;
    }

    if (rows.length) {
      // Existing codes are unique, so stage every member on a temporary code
      // before writing the final sequential codes.
      await Member.bulkWrite(
        rows.map(({ member }) => ({
          updateOne: {
            filter: { _id: member._id },
            update: { $set: { code: `TMP-${String(member._id).toUpperCase()}` } },
          },
        })),
        { ordered: true },
      );

      await Member.bulkWrite(
        rows.map(({ member, code }) => ({
          updateOne: {
            filter: { _id: member._id },
            update: { $set: { code } },
          },
        })),
        { ordered: true },
      );
    }

    const paymentUpdates = rows.flatMap((row) => row.paymentUpdates);
    if (paymentUpdates.length) {
      await Payment.bulkWrite(paymentUpdates, { ordered: true });
    }

    const transactionUpdates = rows.flatMap((row) => row.transactionUpdates);
    if (transactionUpdates.length) {
      await SavingsTransaction.bulkWrite(transactionUpdates, { ordered: true });
    }

    const counterOps = [];
    if (rows.length) {
      counterOps.push({
        updateOne: {
          filter: { key: 'member-code' },
          update: { $max: { seq: rows.length } },
          upsert: true,
        },
      });
    }
    for (const row of rows) {
      if (row.receiptCount === 0) continue;
      counterOps.push({
        updateOne: {
          filter: { key: receiptCounterKey(row.member._id) },
          update: { $max: { seq: row.receiptCount } },
          upsert: true,
        },
      });
    }
    if (counterOps.length) {
      await Counter.bulkWrite(counterOps, { ordered: true });
    }

    console.log(
      `\nUpdated ${rows.length} member code(s), ${totalReceipts} receipt(s), and synced ${counterOps.length} counter(s).`,
    );
  } finally {
    await mongoose.disconnect();
    console.log('Disconnected from MongoDB');
  }
}

const apply = process.argv.includes('--apply');
migrate(apply).catch((error) => {
  console.error('Migration failed:', error);
  process.exitCode = 1;
});

export default migrate;
