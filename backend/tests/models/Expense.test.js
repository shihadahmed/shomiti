import '../helpers/test-env.js';
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import User from '../../src/models/User.js';
import Expense from '../../src/models/Expense.js';
import { hashPassword } from '../../src/utils/password.js';

let mongoServer;
let userId;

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
});

after(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

beforeEach(async () => {
  await Expense.deleteMany({});
});

describe('Expense model', () => {
  test('Expense model accepts expenseDate and voucherNo', async () => {
    const expense = await Expense.create({
      expenseNo: 'EXP-001',
      title: 'Test Expense',
      category: 'Office Rent',
      amountPaisa: 500000,
      expenseDate: new Date('2025-11-15'),
      voucherNo: 'VOUCHER-2025-001',
      createdBy: userId,
    });
    assert.deepStrictEqual(expense.expenseDate, new Date('2025-11-15'));
    assert.strictEqual(expense.voucherNo, 'VOUCHER-2025-001');
  });
});