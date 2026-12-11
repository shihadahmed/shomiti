import '../helpers/test-env.js';
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import User from '../../src/models/User.js';
import Expense from '../../src/models/Expense.js';
import { hashPassword } from '../../src/utils/password.js';
import * as expenseService from '../../src/services/expense.service.js';

let mongoServer;
let userId;
let actor;
let req;

before(async () => {
  mongoServer = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });
  await mongoose.connect(mongoServer.getUri());

  const user = await User.create({
    name: 'Test User',
    email: 'test.user@test.local',
    phone: '01700000001',
    role: 'super_admin',
    passwordHash: await hashPassword('Test@12345'),
    isActive: true,
    status: 'active',
  });
  userId = user._id;
  actor = user;
  req = { ip: '127.0.0.1', get: () => 'test-agent' };
});

after(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

beforeEach(async () => {
  await Expense.deleteMany({});
});

describe('expense service - historical date support', () => {
  test('createExpense stores expenseDate and voucherNo', async () => {
    const expense = await expenseService.createExpense({
      title: 'Historical Rent',
      category: 'Office Rent',
      amount: '5000',
      expenseDate: '2025-11-15',
      voucherNo: 'VR-2025-11-001',
      paymentMethod: 'cash',
    }, actor, req);
    // parseDhakaDateInput treats date-only as noon Dhaka (06:00 UTC)
    assert.deepStrictEqual(expense.expenseDate, new Date('2025-11-15T06:00:00.000Z'));
    assert.strictEqual(expense.voucherNo, 'VR-2025-11-001');
  });

  test('createExpense rejects future expenseDate', async () => {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const tomorrowStr = tomorrow.toISOString().split('T')[0];
    
    await assert.rejects(
      expenseService.createExpense({
        title: 'Future Expense',
        category: 'Office Rent',
        amount: '1000',
        expenseDate: tomorrowStr,
        paymentMethod: 'cash',
      }, actor, req),
      { code: 'INVALID_EXPENSE_DATE' }
    );
  });

  test('createExpense defaults expenseDate to now when not provided', async () => {
    const expense = await expenseService.createExpense({
      title: 'Current Expense',
      category: 'Office Rent',
      amount: '1000',
      paymentMethod: 'cash',
    }, actor, req);
    
    // expenseDate should be set and be a valid Date
    assert(expense.expenseDate !== undefined);
    assert(expense.expenseDate instanceof Date);
    assert(!isNaN(expense.expenseDate.getTime()));
  });

  test('listExpenses filters by expenseDateFrom/To', async () => {
    // Create expenses with different expenseDates
    await expenseService.createExpense({
      title: 'Expense 1',
      category: 'Office Rent',
      amount: '1000',
      expenseDate: '2025-10-15',
      paymentMethod: 'cash',
    }, actor, req);
    await expenseService.createExpense({
      title: 'Expense 2',
      category: 'Office Rent',
      amount: '2000',
      expenseDate: '2025-11-15',
      paymentMethod: 'cash',
    }, actor, req);
    await expenseService.createExpense({
      title: 'Expense 3',
      category: 'Office Rent',
      amount: '3000',
      expenseDate: '2025-12-15',
      paymentMethod: 'cash',
    }, actor, req);

    const result = await expenseService.listExpenses({
      expenseDateFrom: '2025-11-01',
      expenseDateTo: '2025-11-30',
    });
    
    assert.strictEqual(result.items.length, 1);
    assert.strictEqual(result.items[0].title, 'Expense 2');
    // Check date is within range
    const expenseDate = new Date(result.items[0].expenseDate);
    assert(expenseDate >= new Date('2025-11-01'));
    assert(expenseDate <= new Date('2025-11-30T23:59:59.999Z'));
  });

  test('listExpenses filters by paymentSource', async () => {
    await expenseService.createExpense({
      title: 'Cash Expense',
      category: 'Office Rent',
      amount: '1000',
      paymentMethod: 'cash',
    }, actor, req);
    await expenseService.createExpense({
      title: 'Bank Expense',
      category: 'Office Rent',
      amount: '2000',
      paymentMethod: 'bank_transfer',
    }, actor, req);
    await expenseService.createExpense({
      title: 'Bkash Expense',
      category: 'Office Rent',
      amount: '3000',
      paymentMethod: 'bkash',
    }, actor, req);

    const result = await expenseService.listExpenses({ paymentSource: 'cash' });
    
    assert.strictEqual(result.items.length, 1);
    assert.strictEqual(result.items[0].title, 'Cash Expense');
    assert.strictEqual(result.items[0].paymentMethod, 'cash');
  });

  test('listExpenses combines expenseDate and paymentSource filters', async () => {
    await expenseService.createExpense({
      title: 'Cash Nov',
      category: 'Office Rent',
      amount: '1000',
      expenseDate: '2025-11-15',
      paymentMethod: 'cash',
    }, actor, req);
    await expenseService.createExpense({
      title: 'Bank Nov',
      category: 'Office Rent',
      amount: '2000',
      expenseDate: '2025-11-20',
      paymentMethod: 'bank_transfer',
    }, actor, req);
    await expenseService.createExpense({
      title: 'Cash Dec',
      category: 'Office Rent',
      amount: '3000',
      expenseDate: '2025-12-15',
      paymentMethod: 'cash',
    }, actor, req);

    const result = await expenseService.listExpenses({
      expenseDateFrom: '2025-11-01',
      expenseDateTo: '2025-11-30',
      paymentSource: 'cash',
    });
    
    assert.strictEqual(result.items.length, 1);
    assert.strictEqual(result.items[0].title, 'Cash Nov');
    assert.strictEqual(result.items[0].paymentMethod, 'cash');
  });
});