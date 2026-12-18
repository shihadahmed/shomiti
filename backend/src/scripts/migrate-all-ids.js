/**
 * Migration script to reformat all ID/serial numbers to the new compact format
 * and sync Counter keys for future allocations.
 *
 * Usage:
 *   Dry run (default): npm run migrate:all-ids
 *   Apply changes:     npm run migrate:all-ids -- --apply
 */

import mongoose from 'mongoose';
import Counter from '../models/Counter.js';
import Member from '../models/Member.js';
import SavingsAccount from '../models/SavingsAccount.js';
import SavingsTransaction from '../models/SavingsTransaction.js';
import SavingsDue from '../models/SavingsDue.js';
import Payment from '../models/Payment.js';
import Expense from '../models/Expense.js';
import JournalEntry from '../models/JournalEntry.js';
import SchemeEnrollment from '../models/SchemeEnrollment.js';

const APPLY = process.argv.includes('--apply');

function log(...args) {
  console.log('[MIGRATE]', new Date().toISOString(), ...args);
}

function dryLog(...args) {
  console.log('[MIGRATE DRY-RUN]', new Date().toISOString(), ...args);
}

const printer = APPLY ? log : dryLog;

async function connectDB() {
  const uri = process.env.MONGODB_URI || 'mongodb://localhost:27017/shomiti';
  await mongoose.connect(uri);
  log('Connected to MongoDB');
}

async function disconnectDB() {
  await mongoose.disconnect();
  log('Disconnected from MongoDB');
}

/**
 * Sync a counter key to a specific sequence value (or max of existing + 1)
 */
async function syncCounter(key, seq) {
  if (APPLY) {
    await Counter.findOneAndUpdate(
      { key },
      { $set: { seq } },
      { upsert: true, new: true },
    );
  }
}

/**
 * Get the maximum sequence value from a set of formatted IDs
 */
function extractMaxSeq(ids, prefixLen, suffixPattern) {
  let max = 0;
  for (const id of ids) {
    if (!id) continue;
    // Try to extract numeric sequence from the end
    const match = id.match(suffixPattern);
    if (match) {
      const seq = parseInt(match[1], 10);
      if (!isNaN(seq) && seq > max) max = seq;
    }
  }
  return max;
}

/**
 * MIGRATE MEMBER CODES: S01, S02, ...
 */
async function migrateMemberCodes() {
  printer('\n=== Migrating Member Codes ===');
  const members = await Member.find({}).select('_id code').lean();
  
  // Sort by current code to maintain order
  members.sort((a, b) => {
    const numA = parseInt(a.code?.replace(/[^0-9]/g, '') || '0', 10);
    const numB = parseInt(b.code?.replace(/[^0-9]/g, '') || '0', 10);
    return numA - numB;
  });

  let maxSeq = 0;
  const updates = [];

  for (let i = 0; i < members.length; i++) {
    const member = members[i];
    const newSeq = i + 1;
    const newCode = `S${String(newSeq).padStart(2, '0')}`;
    
    if (member.code !== newCode) {
      updates.push({ memberId: member._id, oldCode: member.code, newCode });
      printer(`  ${member.code} -> ${newCode}`);
    }
    maxSeq = Math.max(maxSeq, newSeq);
  }

  if (APPLY && updates.length > 0) {
    const bulkOps = updates.map(u => ({
      updateOne: {
        filter: { _id: u.memberId },
        update: { $set: { code: u.newCode } },
      },
    }));
    await Member.bulkWrite(bulkOps);
    log(`Updated ${updates.length} member codes`);
  } else if (!APPLY) {
    log(`Would update ${updates.length} member codes`);
  }

  // Sync counter
  await syncCounter('member-code', maxSeq);
  log(`Synced counter member-code to ${maxSeq}`);

  return { updates: updates.length, maxSeq };
}

/**
 * MIGRATE SAVINGS ACCOUNT NOS: S{memberCode}N{seq}
 */
async function migrateSavingsAccountNos() {
  printer('\n=== Migrating Savings Account Numbers ===');
  const accounts = await SavingsAccount.find({}).select('_id accountNo member').lean();
  
  // Need member codes to build new account numbers
  const memberIds = [...new Set(accounts.map(a => a.member))];
  const members = await Member.find({ _id: { $in: memberIds } }).select('_id code').lean();
  const memberCodeMap = new Map(members.map(m => [String(m._id), m.code]));

  const byMember = new Map();
  for (const acc of accounts) {
    const memberCode = memberCodeMap.get(String(acc.member));
    if (!memberCode) continue;
    if (!byMember.has(memberCode)) byMember.set(memberCode, []);
    byMember.get(memberCode).push(acc);
  }

  let maxSeqByMember = new Map();
  const updates = [];

  for (const [memberCode, accs] of byMember) {
    // Sort by current accountNo to maintain order
    accs.sort((a, b) => {
      const numA = parseInt(a.accountNo?.replace(/[^0-9]/g, '') || '0', 10);
      const numB = parseInt(b.accountNo?.replace(/[^0-9]/g, '') || '0', 10);
      return numA - numB;
    });

    for (let i = 0; i < accs.length; i++) {
      const acc = accs[i];
      const newSeq = i + 1;
      const newAccountNo = `S${memberCode}N${newSeq}`;
      
      if (acc.accountNo !== newAccountNo) {
        updates.push({ accountId: acc._id, oldNo: acc.accountNo, newNo: newAccountNo });
        printer(`  ${acc.accountNo} -> ${newAccountNo}`);
      }
      maxSeqByMember.set(memberCode, Math.max(maxSeqByMember.get(memberCode) || 0, newSeq));
    }
  }

  if (APPLY && updates.length > 0) {
    const bulkOps = updates.map(u => ({
      updateOne: {
        filter: { _id: u.accountId },
        update: { $set: { accountNo: u.newNo } },
      },
    }));
    await SavingsAccount.bulkWrite(bulkOps);
    log(`Updated ${updates.length} savings account numbers`);
  } else if (!APPLY) {
    log(`Would update ${updates.length} savings account numbers`);
  }

  // Sync counters
  for (const [memberCode, seq] of maxSeqByMember) {
    await syncCounter(`sav:${memberCode.toUpperCase()}`, seq);
    log(`Synced counter sav:${memberCode} to ${seq}`);
  }

  return { updates: updates.length };
}

/**
 * MIGRATE TRANSACTION NOS: T{memberCode}N{seq}
 */
async function migrateTransactionNos() {
  printer('\n=== Migrating Transaction Numbers ===');
  const txns = await SavingsTransaction.find({}).select('_id txnNo member').lean();
  
  const memberIds = [...new Set(txns.map(t => t.member))];
  const members = await Member.find({ _id: { $in: memberIds } }).select('_id code').lean();
  const memberCodeMap = new Map(members.map(m => [String(m._id), m.code]));

  const byMember = new Map();
  for (const txn of txns) {
    const memberCode = memberCodeMap.get(String(txn.member));
    if (!memberCode) continue;
    if (!byMember.has(memberCode)) byMember.set(memberCode, []);
    byMember.get(memberCode).push(txn);
  }

  let maxSeqByMember = new Map();
  const updates = [];

  for (const [memberCode, txnList] of byMember) {
    txnList.sort((a, b) => {
      const numA = parseInt(a.txnNo?.match(/N(\d+)$/)?.[1] || '0', 10);
      const numB = parseInt(b.txnNo?.match(/N(\d+)$/)?.[1] || '0', 10);
      return numA - numB;
    });

    for (let i = 0; i < txnList.length; i++) {
      const txn = txnList[i];
      const newSeq = i + 1;
      const newTxnNo = `T${memberCode}N${newSeq}`;
      
      if (txn.txnNo !== newTxnNo) {
        updates.push({ txnId: txn._id, oldNo: txn.txnNo, newNo: newTxnNo });
        printer(`  ${txn.txnNo} -> ${newTxnNo}`);
      }
      maxSeqByMember.set(memberCode, Math.max(maxSeqByMember.get(memberCode) || 0, newSeq));
    }
  }

  if (APPLY && updates.length > 0) {
    const bulkOps = updates.map(u => ({
      updateOne: {
        filter: { _id: u.txnId },
        update: { $set: { txnNo: u.newNo } },
      },
    }));
    await SavingsTransaction.bulkWrite(bulkOps);
    log(`Updated ${updates.length} transaction numbers`);
  } else if (!APPLY) {
    log(`Would update ${updates.length} transaction numbers`);
  }

  // Sync counters
  for (const [memberCode, seq] of maxSeqByMember) {
    await syncCounter(`txn:${memberCode.toUpperCase()}`, seq);
    log(`Synced counter txn:${memberCode} to ${seq}`);
  }

  return { updates: updates.length };
}

/**
 * MIGRATE RECEIPT NOS: R{memberCode}-DP{seq}
 * (on both Payment and SavingsTransaction)
 */
async function migrateReceiptNos() {
  printer('\n=== Migrating Receipt Numbers ===');
  
  // Migrate Payment.receiptNo
  const payments = await Payment.find({ receiptNo: { $exists: true, $ne: null } })
    .select('_id receiptNo member')
    .lean();
  
  const memberIds = [...new Set(payments.map(p => p.member))];
  const members = await Member.find({ _id: { $in: memberIds } }).select('_id code').lean();
  const memberCodeMap = new Map(members.map(m => [String(m._id), m.code]));

  const byMember = new Map();
  for (const pmt of payments) {
    const memberCode = memberCodeMap.get(String(pmt.member));
    if (!memberCode) continue;
    if (!byMember.has(memberCode)) byMember.set(memberCode, []);
    byMember.get(memberCode).push(pmt);
  }

  let maxSeqByMember = new Map();
  const paymentUpdates = [];

  for (const [memberCode, pmtList] of byMember) {
    pmtList.sort((a, b) => {
      const numA = parseInt(a.receiptNo?.match(/DP(\d+)$/)?.[1] || '0', 10);
      const numB = parseInt(b.receiptNo?.match(/DP(\d+)$/)?.[1] || '0', 10);
      return numA - numB;
    });

    for (let i = 0; i < pmtList.length; i++) {
      const pmt = pmtList[i];
      const newSeq = i + 1;
      const newReceiptNo = `R${memberCode}-DP${newSeq}`;
      
      if (pmt.receiptNo !== newReceiptNo) {
        paymentUpdates.push({ pmtId: pmt._id, oldNo: pmt.receiptNo, newNo: newReceiptNo });
        printer(`  Payment: ${pmt.receiptNo} -> ${newReceiptNo}`);
      }
      maxSeqByMember.set(memberCode, Math.max(maxSeqByMember.get(memberCode) || 0, newSeq));
    }
  }

  // Migrate SavingsTransaction.receiptNo
  const txns = await SavingsTransaction.find({ receiptNo: { $exists: true, $ne: null } })
    .select('_id receiptNo member')
    .lean();

  const txnByMember = new Map();
  for (const txn of txns) {
    const memberCode = memberCodeMap.get(String(txn.member));
    if (!memberCode) continue;
    if (!txnByMember.has(memberCode)) txnByMember.set(memberCode, []);
    txnByMember.get(memberCode).push(txn);
  }

  const txnUpdates = [];

  for (const [memberCode, txnList] of txnByMember) {
    txnList.sort((a, b) => {
      const numA = parseInt(a.receiptNo?.match(/DP(\d+)$/)?.[1] || '0', 10);
      const numB = parseInt(b.receiptNo?.match(/DP(\d+)$/)?.[1] || '0', 10);
      return numA - numB;
    });

    for (let i = 0; i < txnList.length; i++) {
      const txn = txnList[i];
      const newSeq = i + 1;
      const newReceiptNo = `R${memberCode}-DP${newSeq}`;
      
      if (txn.receiptNo !== newReceiptNo) {
        txnUpdates.push({ txnId: txn._id, oldNo: txn.receiptNo, newNo: newReceiptNo });
        printer(`  Transaction: ${txn.receiptNo} -> ${newReceiptNo}`);
      }
      maxSeqByMember.set(memberCode, Math.max(maxSeqByMember.get(memberCode) || 0, newSeq));
    }
  }

  if (APPLY && (paymentUpdates.length > 0 || txnUpdates.length > 0)) {
    const paymentOps = paymentUpdates.map(u => ({
      updateOne: { filter: { _id: u.pmtId }, update: { $set: { receiptNo: u.newNo } } },
    }));
    const txnOps = txnUpdates.map(u => ({
      updateOne: { filter: { _id: u.txnId }, update: { $set: { receiptNo: u.newNo } } },
    }));
    
    if (paymentOps.length > 0) await Payment.bulkWrite(paymentOps);
    if (txnOps.length > 0) await SavingsTransaction.bulkWrite(txnOps);
    
    log(`Updated ${paymentUpdates.length} payment receipt numbers`);
    log(`Updated ${txnUpdates.length} transaction receipt numbers`);
  } else if (!APPLY) {
    log(`Would update ${paymentUpdates.length} payment receipt numbers`);
    log(`Would update ${txnUpdates.length} transaction receipt numbers`);
  }

  // Sync counters
  for (const [memberCode, seq] of maxSeqByMember) {
    await syncCounter(`receipt:${memberCode.toUpperCase()}`, seq);
    log(`Synced counter receipt:${memberCode} to ${seq}`);
  }

  return { paymentUpdates: paymentUpdates.length, txnUpdates: txnUpdates.length };
}

/**
 * MIGRATE PAYMENT NOS: P{memberCode}N{seq}
 */
async function migratePaymentNos() {
  printer('\n=== Migrating Payment Numbers ===');
  const payments = await Payment.find({}).select('_id paymentNo member').lean();
  
  const memberIds = [...new Set(payments.map(p => p.member))];
  const members = await Member.find({ _id: { $in: memberIds } }).select('_id code').lean();
  const memberCodeMap = new Map(members.map(m => [String(m._id), m.code]));

  const byMember = new Map();
  for (const pmt of payments) {
    const memberCode = memberCodeMap.get(String(pmt.member));
    if (!memberCode) continue;
    if (!byMember.has(memberCode)) byMember.set(memberCode, []);
    byMember.get(memberCode).push(pmt);
  }

  let maxSeqByMember = new Map();
  const updates = [];

  for (const [memberCode, pmtList] of byMember) {
    pmtList.sort((a, b) => {
      const numA = parseInt(a.paymentNo?.match(/N(\d+)$/)?.[1] || '0', 10);
      const numB = parseInt(b.paymentNo?.match(/N(\d+)$/)?.[1] || '0', 10);
      return numA - numB;
    });

    for (let i = 0; i < pmtList.length; i++) {
      const pmt = pmtList[i];
      const newSeq = i + 1;
      const newPaymentNo = `P${memberCode}N${newSeq}`;
      
      if (pmt.paymentNo !== newPaymentNo) {
        updates.push({ pmtId: pmt._id, oldNo: pmt.paymentNo, newNo: newPaymentNo });
        printer(`  ${pmt.paymentNo} -> ${newPaymentNo}`);
      }
      maxSeqByMember.set(memberCode, Math.max(maxSeqByMember.get(memberCode) || 0, newSeq));
    }
  }

  if (APPLY && updates.length > 0) {
    const bulkOps = updates.map(u => ({
      updateOne: { filter: { _id: u.pmtId }, update: { $set: { paymentNo: u.newNo } } },
    }));
    await Payment.bulkWrite(bulkOps);
    log(`Updated ${updates.length} payment numbers`);
  } else if (!APPLY) {
    log(`Would update ${updates.length} payment numbers`);
  }

  // Sync counters
  for (const [memberCode, seq] of maxSeqByMember) {
    await syncCounter(`pay:${memberCode.toUpperCase()}`, seq);
    log(`Synced counter pay:${memberCode} to ${seq}`);
  }

  return { updates: updates.length };
}

/**
 * MIGRATE SAVINGS DUE NOS: D{memberCode}N{seq}
 */
async function migrateDueNos() {
  printer('\n=== Migrating Savings Due Numbers ===');
  const dues = await SavingsDue.find({}).select('_id dueNo member').lean();
  
  const memberIds = [...new Set(dues.map(d => d.member))];
  const members = await Member.find({ _id: { $in: memberIds } }).select('_id code').lean();
  const memberCodeMap = new Map(members.map(m => [String(m._id), m.code]));

  const byMember = new Map();
  for (const due of dues) {
    const memberCode = memberCodeMap.get(String(due.member));
    if (!memberCode) continue;
    if (!byMember.has(memberCode)) byMember.set(memberCode, []);
    byMember.get(memberCode).push(due);
  }

  let maxSeqByMember = new Map();
  const updates = [];

  for (const [memberCode, dueList] of byMember) {
    dueList.sort((a, b) => {
      const numA = parseInt(a.dueNo?.match(/N(\d+)$/)?.[1] || '0', 10);
      const numB = parseInt(b.dueNo?.match(/N(\d+)$/)?.[1] || '0', 10);
      return numA - numB;
    });

    for (let i = 0; i < dueList.length; i++) {
      const due = dueList[i];
      const newSeq = i + 1;
      const newDueNo = `D${memberCode}N${newSeq}`;
      
      if (due.dueNo !== newDueNo) {
        updates.push({ dueId: due._id, oldNo: due.dueNo, newNo: newDueNo });
        printer(`  ${due.dueNo} -> ${newDueNo}`);
      }
      maxSeqByMember.set(memberCode, Math.max(maxSeqByMember.get(memberCode) || 0, newSeq));
    }
  }

  if (APPLY && updates.length > 0) {
    const bulkOps = updates.map(u => ({
      updateOne: { filter: { _id: u.dueId }, update: { $set: { dueNo: u.newNo } } },
    }));
    await SavingsDue.bulkWrite(bulkOps);
    log(`Updated ${updates.length} savings due numbers`);
  } else if (!APPLY) {
    log(`Would update ${updates.length} savings due numbers`);
  }

  // Sync counters
  for (const [memberCode, seq] of maxSeqByMember) {
    await syncCounter(`due:${memberCode.toUpperCase()}`, seq);
    log(`Synced counter due:${memberCode} to ${seq}`);
  }

  return { updates: updates.length };
}

/**
 * MIGRATE EXPENSE NOS: X{YY}{MM}N{seq}
 */
async function migrateExpenseNos() {
  printer('\n=== Migrating Expense Numbers ===');
  const expenses = await Expense.find({}).select('_id expenseNo expenseDate').lean();
  
  // Group by YYMM
  const byMonth = new Map();
  for (const exp of expenses) {
    if (!exp.expenseDate) continue;
    const date = new Date(exp.expenseDate);
    const yy = String(date.getFullYear()).slice(-2);
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const key = `${yy}${mm}`;
    if (!byMonth.has(key)) byMonth.set(key, []);
    byMonth.get(key).push(exp);
  }

  let maxSeqByMonth = new Map();
  const updates = [];

  for (const [key, expList] of byMonth) {
    expList.sort((a, b) => {
      const numA = parseInt(a.expenseNo?.match(/N(\d+)$/)?.[1] || '0', 10);
      const numB = parseInt(b.expenseNo?.match(/N(\d+)$/)?.[1] || '0', 10);
      return numA - numB;
    });

    for (let i = 0; i < expList.length; i++) {
      const exp = expList[i];
      const newSeq = i + 1;
      const newExpenseNo = `X${key}N${newSeq}`;
      
      if (exp.expenseNo !== newExpenseNo) {
        updates.push({ expId: exp._id, oldNo: exp.expenseNo, newNo: newExpenseNo });
        printer(`  ${exp.expenseNo} -> ${newExpenseNo}`);
      }
      maxSeqByMonth.set(key, Math.max(maxSeqByMonth.get(key) || 0, newSeq));
    }
  }

  if (APPLY && updates.length > 0) {
    const bulkOps = updates.map(u => ({
      updateOne: { filter: { _id: u.expId }, update: { $set: { expenseNo: u.newNo } } },
    }));
    await Expense.bulkWrite(bulkOps);
    log(`Updated ${updates.length} expense numbers`);
  } else if (!APPLY) {
    log(`Would update ${updates.length} expense numbers`);
  }

  // Sync counters
  for (const [key, seq] of maxSeqByMonth) {
    await syncCounter(`exp:${key}`, seq);
    log(`Synced counter exp:${key} to ${seq}`);
  }

  return { updates: updates.length };
}

/**
 * MIGRATE JOURNAL ENTRY NOS: J{YY}{MM}N{seq}
 */
async function migrateJournalEntryNos() {
  printer('\n=== Migrating Journal Entry Numbers ===');
  const entries = await JournalEntry.find({}).select('_id entryNo date').lean();
  
  // Group by YYMM
  const byMonth = new Map();
  for (const entry of entries) {
    const date = new Date(entry.date);
    const yy = String(date.getFullYear()).slice(-2);
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const key = `${yy}${mm}`;
    if (!byMonth.has(key)) byMonth.set(key, []);
    byMonth.get(key).push(entry);
  }

  let maxSeqByMonth = new Map();
  const updates = [];

  for (const [key, entryList] of byMonth) {
    entryList.sort((a, b) => {
      const numA = parseInt(a.entryNo?.match(/N(\d+)$/)?.[1] || '0', 10);
      const numB = parseInt(b.entryNo?.match(/N(\d+)$/)?.[1] || '0', 10);
      return numA - numB;
    });

    for (let i = 0; i < entryList.length; i++) {
      const entry = entryList[i];
      const newSeq = i + 1;
      const newEntryNo = `J${key}N${newSeq}`;
      
      if (entry.entryNo !== newEntryNo) {
        updates.push({ entryId: entry._id, oldNo: entry.entryNo, newNo: newEntryNo });
        printer(`  ${entry.entryNo} -> ${newEntryNo}`);
      }
      maxSeqByMonth.set(key, Math.max(maxSeqByMonth.get(key) || 0, newSeq));
    }
  }

  if (APPLY && updates.length > 0) {
    const bulkOps = updates.map(u => ({
      updateOne: { filter: { _id: u.entryId }, update: { $set: { entryNo: u.newNo } } },
    }));
    await JournalEntry.bulkWrite(bulkOps);
    log(`Updated ${updates.length} journal entry numbers`);
  } else if (!APPLY) {
    log(`Would update ${updates.length} journal entry numbers`);
  }

  // Sync counters
  for (const [key, seq] of maxSeqByMonth) {
    await syncCounter(`jv:${key}`, seq);
    log(`Synced counter jv:${key} to ${seq}`);
  }

  return { updates: updates.length };
}

/**
 * MIGRATE SCHEME ENROLLMENT NOS: ENR{seq} (zero-padded 2 digits)
 */
async function migrateEnrollmentNos() {
  printer('\n=== Migrating Scheme Enrollment Numbers ===');
  const enrollments = await SchemeEnrollment.find({}).select('_id enrollmentNo').lean();
  
  // Sort by current enrollmentNo
  enrollments.sort((a, b) => {
    const numA = parseInt(a.enrollmentNo?.replace(/[^0-9]/g, '') || '0', 10);
    const numB = parseInt(b.enrollmentNo?.replace(/[^0-9]/g, '') || '0', 10);
    return numA - numB;
  });

  let maxSeq = 0;
  const updates = [];

  for (let i = 0; i < enrollments.length; i++) {
    const enr = enrollments[i];
    const newSeq = i + 1;
    const newEnrollmentNo = `ENR${String(newSeq).padStart(2, '0')}`;
    
    if (enr.enrollmentNo !== newEnrollmentNo) {
      updates.push({ enrId: enr._id, oldNo: enr.enrollmentNo, newNo: newEnrollmentNo });
      printer(`  ${enr.enrollmentNo} -> ${newEnrollmentNo}`);
    }
    maxSeq = Math.max(maxSeq, newSeq);
  }

  if (APPLY && updates.length > 0) {
    const bulkOps = updates.map(u => ({
      updateOne: { filter: { _id: u.enrId }, update: { $set: { enrollmentNo: u.newNo } } },
    }));
    await SchemeEnrollment.bulkWrite(bulkOps);
    log(`Updated ${updates.length} enrollment numbers`);
  } else if (!APPLY) {
    log(`Would update ${updates.length} enrollment numbers`);
  }

  // Sync counter
  await syncCounter('enr', maxSeq);
  log(`Synced counter enr to ${maxSeq}`);

  return { updates: updates.length, maxSeq };
}

async function main() {
  try {
    await connectDB();

    if (!APPLY) {
      console.log('\n========================================');
      console.log('DRY RUN MODE - No changes will be written');
      console.log('Run with --apply to execute migration');
      console.log('========================================\n');
    }

    const results = {
      members: await migrateMemberCodes(),
      savingsAccounts: await migrateSavingsAccountNos(),
      transactions: await migrateTransactionNos(),
      receipts: await migrateReceiptNos(),
      payments: await migratePaymentNos(),
      dues: await migrateDueNos(),
      expenses: await migrateExpenseNos(),
      journalEntries: await migrateJournalEntryNos(),
      enrollments: await migrateEnrollmentNos(),
    };

    console.log('\n=== MIGRATION SUMMARY ===');
    for (const [key, value] of Object.entries(results)) {
      console.log(`${key}:`, value);
    }

    if (!APPLY) {
      console.log('\n========================================');
      console.log('DRY RUN COMPLETE - No changes written');
      console.log('Run with --apply to execute migration');
      console.log('========================================\n');
    } else {
      console.log('\n=== MIGRATION COMPLETE ===');
    }

  } catch (error) {
    console.error('Migration failed:', error);
    process.exit(1);
  } finally {
    await disconnectDB();
  }
}

main();