import '../helpers/test-env.js';
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import User from '../../src/models/User.js';
import Member from '../../src/models/Member.js';
import SavingsDue from '../../src/models/SavingsDue.js';
import Payment from '../../src/models/Payment.js';
import SavingsTransaction from '../../src/models/SavingsTransaction.js';
import JournalEntry from '../../src/models/JournalEntry.js';
import Expense from '../../src/models/Expense.js';
import AuditLog from '../../src/models/AuditLog.js';
import * as savingsService from '../../src/services/savings.service.js';
import * as expenseService from '../../src/services/expense.service.js';
import { hashPassword } from '../../src/utils/password.js';
import { EXPENSE_STATUS } from '../../src/config/constants.js';

let mongoServer;
let adminUser;
let member;
let memberId;
let actor;
let req;

before(async () => {
  mongoServer = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });
  await mongoose.connect(mongoServer.getUri());

  // Create admin user
  adminUser = await User.create({
    name: 'Test Admin',
    email: 'admin@test.local',
    phone: '01700000001',
    role: 'super_admin',
    passwordHash: await hashPassword('Test@12345'),
    isActive: true,
    status: 'active',
  });
  actor = adminUser;
  req = { ip: '127.0.0.1', get: () => 'test-agent' };

  // Create member with join date in 2025
  member = await Member.create({
    code: 'SNN-TEST001',
    fullName: 'Test Member',
    fullNameBn: 'টেস্ট মেম্বার',
    nid: '1234567890123',
    phone: '01712345678',
    status: 'active',
    joinDate: new Date('2025-10-15'),
  });
  memberId = member._id;
});

after(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

beforeEach(async () => {
  await Promise.all([
    SavingsDue.deleteMany({}),
    Payment.deleteMany({}),
    SavingsTransaction.deleteMany({}),
    JournalEntry.deleteMany({}),
    Expense.deleteMany({}),
    AuditLog.deleteMany({}),
  ]);
});

describe('Historical entries integration', () => {
  test('Staff records 3 historical monthly savings months', async () => {
    // Record Nov 2025, Dec 2025, Jan 2026
    const periods = ['2025-11', '2025-12', '2026-01'];
    
    for (const period of periods) {
      const paidAt = `${period}-15`; // 15th of each month
      const result = await savingsService.createManualSavingsEntry({
        memberId: String(memberId),
        savingsType: 'monthly',
        period,
        method: 'cash',
        paidAt,
        note: 'Historical test entry',
      }, actor, req);
      
      assert.strictEqual(result.due.period, period);
      assert.strictEqual(result.due.savingsType, 'monthly');
      assert.strictEqual(result.payment.status, 'confirmed');
    }
    
    // Verify 3 dues PAID
    const dues = await SavingsDue.find({ member: memberId, savingsType: 'monthly' });
    assert.strictEqual(dues.length, 3);
    dues.forEach(due => {
      assert.strictEqual(due.status, 'paid');
    });
    
    // Verify 3 payments CONFIRMED
    const payments = await Payment.find({ member: memberId });
    assert.strictEqual(payments.length, 3);
    payments.forEach(payment => {
      assert.strictEqual(payment.status, 'confirmed');
    });
    
    // Verify 3 ledger journals dated on paidAt
    const journals = await JournalEntry.find({ sourceType: 'savings_transaction' });
    assert.strictEqual(journals.length, 3);
    
    // Verify receipts downloadable (by checking payments have receiptNo)
    payments.forEach(payment => {
      assert(payment.receiptNo, 'Payment should have receiptNo');
    });
    
    // Verify audit logs
    const auditLogs = await AuditLog.find({ 
      action: 'savings.manual_entry_created',
      entityType: 'Payment'
    });
    assert.strictEqual(auditLogs.length, 3);
    auditLogs.forEach(log => {
      assert(log.after.performedBy);
      assert(log.after.targetMember);
      assert(log.after.paidAt);
    });
  });

  test('Monthly late fee waiver logs to audit trail', async () => {
    // First create an overdue monthly due (without payment)
    const period = '2025-10';
    const due = await savingsService.syncMonthlyDue(String(memberId), period, actor, req);
    
    // Now pay with waiver
    const result = await savingsService.createManualSavingsEntry({
      memberId: String(memberId),
      savingsType: 'monthly',
      period,
      method: 'cash',
      paidAt: '2025-11-01',
      waiveLateFee: true,
      note: 'Waived entry',
    }, actor, req);
    
    assert.strictEqual(result.due.lateFeeWaived, true);
    assert(result.due.lateFeeWaivedPaisa > 0);
    
    // Verify audit log for waiver
    const waiverAudit = await AuditLog.findOne({ 
      action: 'savings.late_fee_waived', 
      entityId: result.due._id 
    });
    assert(waiverAudit, 'Waiver audit log should exist');
    assert.strictEqual(waiverAudit.after.waivedBy.toString(), String(actor._id));
    assert(waiverAudit.after.lateFeeWaivedPaisa > 0);
  });

  test('Staff records historical half-yearly savings 2025-H2', async () => {
    const result = await savingsService.createManualHalfYearlyEntry({
      memberId: String(memberId),
      period: '2025-H2',
      paidAt: '2025-12-15',
      method: 'bank_transfer',
      bankName: 'Test Bank',
      note: 'Historical half-yearly',
    }, actor, req);
    
    assert.strictEqual(result.due.period, '2025-H2');
    assert.strictEqual(result.due.savingsType, 'half_yearly');
    assert.strictEqual(result.payment.status, 'confirmed');
    assert.strictEqual(result.payment.method, 'bank_transfer');
    
    // Verify ledger journal dated on paidAt
    const journal = await JournalEntry.findOne({ sourceId: result.payment.transaction });
    assert(journal, 'Journal entry should exist');
    // The journal date should be the paidAt date (2025-12-15 in Dhaka)
    const expectedDate = new Date('2025-12-15T06:00:00.000Z'); // Dhaka noon
    assert.strictEqual(journal.date.getTime(), expectedDate.getTime());
    
    // Verify receipt downloadable
    assert(result.payment.receiptNo, 'Payment should have receiptNo');
  });

  test('Half-yearly late fee waiver', async () => {
    const result = await savingsService.createManualHalfYearlyEntry({
      memberId: String(memberId),
      period: '2025-H1',
      paidAt: '2025-06-20',
      method: 'cash',
      waiveLateFee: true,
      note: 'Waived half-yearly',
    }, actor, req);
    
    assert.strictEqual(result.due.lateFeeWaived, true);
    assert(result.due.lateFeeWaivedPaisa > 0);
    
    // Verify audit log for waiver
    const waiverAudit = await AuditLog.findOne({ 
      action: 'savings.late_fee_waived', 
      entityId: result.due._id 
    });
    assert(waiverAudit, 'Waiver audit log should exist for half-yearly');
  });

  test('Staff records backdated expense 2025-11-20', async () => {
    // Create expense with historical date
    const expense = await expenseService.createExpense({
      title: 'Historical Office Rent',
      category: 'Office Rent',
      amount: '5000',
      expenseDate: '2025-11-20',
      voucherNo: 'VR-2025-11-001',
      paymentMethod: 'cash',
      payee: 'Landlord',
      description: 'Historical rent payment',
    }, actor, req);
    
    assert.strictEqual(expense.expenseDate.getTime(), new Date('2025-11-20T06:00:00.000Z').getTime());
    assert.strictEqual(expense.voucherNo, 'VR-2025-11-001');
    assert.strictEqual(expense.status, EXPENSE_STATUS.DRAFT);
    
    // Submit for approval
    await expenseService.submitExpense(expense._id, actor, req);
    
    // Approve through 3 tiers (treasurer -> GS -> President)
    // For simplicity, using super_admin to approve all tiers
    let approvedExpense = await expenseService.approveExpense(expense._id, { comment: 'Treasurer approved' }, actor, req);
    assert.strictEqual(approvedExpense.status, EXPENSE_STATUS.PENDING_GS);
    
    approvedExpense = await expenseService.approveExpense(approvedExpense._id, { comment: 'GS approved' }, actor, req);
    assert.strictEqual(approvedExpense.status, EXPENSE_STATUS.PENDING_PRESIDENT);
    
    approvedExpense = await expenseService.approveExpense(approvedExpense._id, { comment: 'President approved' }, actor, req);
    assert.strictEqual(approvedExpense.status, EXPENSE_STATUS.APPROVED);
    
    // Verify ledger journal dated on expenseDate (not createdAt)
    const journal = await JournalEntry.findById(approvedExpense.journalEntry);
    assert(journal, 'Journal entry should exist after approval');
    const expectedExpenseDate = new Date('2025-11-20T06:00:00.000Z');
    assert.strictEqual(journal.date.getTime(), expectedExpenseDate.getTime());
    
    // Verify voucher would be downloadable (check expense is approved)
    assert.strictEqual(approvedExpense.status, EXPENSE_STATUS.APPROVED);
  });

  test('Expense list filters by expenseDate range and paymentSource', async () => {
    // Create expenses with different dates
    await expenseService.createExpense({
      title: 'Expense Oct',
      category: 'Office Rent',
      amount: '1000',
      expenseDate: '2025-10-15',
      paymentMethod: 'cash',
    }, actor, req);
    
    await expenseService.createExpense({
      title: 'Expense Nov',
      category: 'Office Rent',
      amount: '2000',
      expenseDate: '2025-11-15',
      paymentMethod: 'bank_transfer',
    }, actor, req);
    
    await expenseService.createExpense({
      title: 'Expense Dec',
      category: 'Office Rent',
      amount: '3000',
      expenseDate: '2025-12-15',
      paymentMethod: 'cash',
    }, actor, req);
    
    // Filter by expenseDate range
    const result = await expenseService.listExpenses({
      expenseDateFrom: '2025-11-01',
      expenseDateTo: '2025-11-30',
    });
    
    assert.strictEqual(result.items.length, 1);
    assert.strictEqual(result.items[0].title, 'Expense Nov');
    const expenseDate = new Date(result.items[0].expenseDate);
    assert(expenseDate >= new Date('2025-11-01'));
    assert(expenseDate <= new Date('2025-11-30T23:59:59.999Z'));
    
    // Filter by paymentSource
    const cashResult = await expenseService.listExpenses({ paymentSource: 'cash' });
    assert.strictEqual(cashResult.items.length, 2); // Oct and Dec
    cashResult.items.forEach(e => assert.strictEqual(e.paymentMethod, 'cash'));
    
    // Combined filter
    const combined = await expenseService.listExpenses({
      expenseDateFrom: '2025-11-01',
      expenseDateTo: '2025-11-30',
      paymentSource: 'cash',
    });
    assert.strictEqual(combined.items.length, 0); // Nov expense is bank_transfer
  });

  test('Member role denied on manual entry endpoints', async () => {
    // Create member user
    const memberUser = await User.create({
      name: 'Test Member',
      email: 'member@test.local',
      phone: '01700000002',
      role: 'member',
      passwordHash: await hashPassword('Test@12345'),
      isActive: true,
      status: 'active',
      memberId: member._id,
    });
    
    const memberReq = { ip: '127.0.0.1', get: () => 'test-agent' };
    
    // Member tries monthly manual entry
    await assert.rejects(
      savingsService.createManualSavingsEntry({
        memberId: String(memberId),
        savingsType: 'monthly',
        period: '2025-11',
        method: 'cash',
      }, memberUser, memberReq),
      { code: 'FORBIDDEN' }
    );
    
    // Member tries half-yearly manual entry
    await assert.rejects(
      savingsService.createManualHalfYearlyEntry({
        memberId: String(memberId),
        period: '2025-H2',
        method: 'cash',
      }, memberUser, memberReq),
      { code: 'FORBIDDEN' }
    );
    
    // Member tries to access expenses list (should be filtered or denied)
    // Note: expenses.listExpenses with member user would filter by userId
    const memberActor = { ...memberUser, _id: memberUser._id };
    const result = await expenseService.listExpenses({}, memberActor, memberReq);
    // Should return empty or filtered results
    assert(Array.isArray(result.items));
  });

  test('Duplicate monthly entry blocked', async () => {
    // First entry
    await savingsService.createManualSavingsEntry({
      memberId: String(memberId),
      savingsType: 'monthly',
      period: '2025-11',
      method: 'cash',
      paidAt: '2025-11-15',
    }, actor, req);
    
    // Second entry for same member+period should fail
    await assert.rejects(
      savingsService.createManualSavingsEntry({
        memberId: String(memberId),
        savingsType: 'monthly',
        period: '2025-11',
        method: 'cash',
      }, actor, req),
      { code: 'DUE_ALREADY_PAID' }
    );
  });

  test('Duplicate half-yearly entry blocked', async () => {
    // First entry
    await savingsService.createManualHalfYearlyEntry({
      memberId: String(memberId),
      period: '2025-H2',
      method: 'cash',
      paidAt: '2025-12-15',
    }, actor, req);
    
    // Second entry for same member+period should fail
    await assert.rejects(
      savingsService.createManualHalfYearlyEntry({
        memberId: String(memberId),
        period: '2025-H2',
        method: 'cash',
      }, actor, req),
      { code: 'DUPLICATE_HALF_YEARLY_ENTRY' }
    );
  });

  test('Duplicate one-time entry for same month is rejected', async () => {
    // First one-time entry
    await savingsService.createManualSavingsEntry({
      memberId: String(memberId),
      savingsType: 'one_time',
      period: '2025-11-15',
      amount: '5000',
      method: 'cash',
      paidAt: '2025-11-15',
      note: 'First one-time entry',
    }, actor, req);

    // Second one-time entry in same month should fail
    await assert.rejects(
      savingsService.createManualSavingsEntry({
        memberId: String(memberId),
        savingsType: 'one_time',
        period: '2025-11-20',
        amount: '3000',
        method: 'cash',
        paidAt: '2025-11-20',
        note: 'Second one-time entry in same month',
      }, actor, req),
      { code: 'DUPLICATE_ONE_TIME_ENTRY' }
    );
  });

  test('Third half-yearly entry in same year is rejected', async () => {
    // First half-yearly entry (H1)
    await savingsService.createManualHalfYearlyEntry({
      memberId: String(memberId),
      period: '2025-H1',
      method: 'cash',
      paidAt: '2025-06-15',
      note: 'First half-yearly entry',
    }, actor, req);

    // Second half-yearly entry (H2) - should succeed
    await savingsService.createManualHalfYearlyEntry({
      memberId: String(memberId),
      period: '2025-H2',
      method: 'cash',
      paidAt: '2025-12-15',
      note: 'Second half-yearly entry',
    }, actor, req);

    // Third half-yearly entry in same year (H1 again) - should fail
    await assert.rejects(
      savingsService.createManualHalfYearlyEntry({
        memberId: String(memberId),
        period: '2025-H1',
        method: 'cash',
        paidAt: '2025-06-20',
        note: 'Third half-yearly entry in same year',
      }, actor, req),
      { code: 'MAX_HALF_YEARLY_ENTRIES_REACHED' }
    );
  });

  test('One-time entry in different month is allowed', async () => {
    // First one-time entry in November
    await savingsService.createManualSavingsEntry({
      memberId: String(memberId),
      savingsType: 'one_time',
      period: '2025-11-15',
      amount: '5000',
      method: 'cash',
      paidAt: '2025-11-15',
      note: 'First one-time entry',
    }, actor, req);

    // Second one-time entry in December - should succeed
    const result = await savingsService.createManualSavingsEntry({
      memberId: String(memberId),
      savingsType: 'one_time',
      period: '2025-12-15',
      amount: '3000',
      method: 'cash',
      paidAt: '2025-12-15',
      note: 'Second one-time entry in different month',
    }, actor, req);

    assert.strictEqual(result.due.period, '2025-12-15');
    assert.strictEqual(result.due.savingsType, 'one_time');
    assert.strictEqual(result.payment.status, 'confirmed');
  });
});