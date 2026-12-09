import './helpers/test-env.js';
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import app from '../src/app.js';
import User from '../src/models/User.js';
import Member from '../src/models/Member.js';
import SavingsDue from '../src/models/SavingsDue.js';
import Payment from '../src/models/Payment.js';
import SavingsSettings from '../src/models/SavingsSettings.js';
import { removeObsoleteMonthlyDues } from '../src/services/monthly-savings.service.js';
import { ensureDuesForPeriod } from '../src/services/savings.service.js';
import { signAccessToken } from '../src/utils/jwt.js';
import { hashPassword } from '../src/utils/password.js';
import { currentMonthlyPeriod, currentHalfYearlyPeriod } from '../src/services/savings.service.js';

let mongoServer;
let admin;
let adminToken;
let member;

const makeMember = (overrides = {}) => ({
  code: `SNN-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
  fullName: 'Cleanup Test Member',
  nid: String(Date.now()) + Math.floor(Math.random() * 1000),
  phone: `017${String(Math.floor(Math.random() * 100000000)).padStart(8, '0')}`,
  status: 'active',
  ...overrides,
});

before(async () => {
  mongoServer = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });
  await mongoose.connect(mongoServer.getUri());

  admin = await User.create({
    name: 'Cleanup Admin',
    email: 'cleanup.admin@test.local',
    phone: '01700000222',
    role: 'super_admin',
    passwordHash: await hashPassword('Admin@12345'),
    isActive: true,
    status: 'active',
  });
  adminToken = signAccessToken(admin);

  member = await Member.create(makeMember());
});

after(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

beforeEach(async () => {
  await Promise.all([
    SavingsDue.deleteMany({}),
    Payment.deleteMany({}),
    SavingsSettings.deleteMany({}),
  ]);
});

describe('monthly savings cleanup and generation removal', () => {
  test('removeObsoleteMonthlyDues removes unpaid monthly dues without pending payments', async () => {
    const unpaidNoPayment = await SavingsDue.create({
      dueNo: 'DUE-UNPAID-NOPAY',
      member: member._id,
      savingsType: 'monthly',
      period: '2026-01',
      principalPaisa: 1000000,
      lateFeePaisa: 50000,
      lateFeePercent: 5,
      totalDuePaisa: 1050000,
      dueDate: new Date('2026-01-20T17:59:59.999Z'),
      status: 'due',
      createdBy: admin._id,
    });

    const unpaidWithPending = await SavingsDue.create({
      dueNo: 'DUE-UNPAID-PENDING',
      member: member._id,
      savingsType: 'monthly',
      period: '2026-02',
      principalPaisa: 1000000,
      lateFeePaisa: 50000,
      lateFeePercent: 5,
      totalDuePaisa: 1050000,
      dueDate: new Date('2026-02-20T17:59:59.999Z'),
      status: 'overdue',
      createdBy: admin._id,
    });
    await Payment.create({
      paymentNo: 'PAY-PENDING-1',
      member: member._id,
      savingsDue: unpaidWithPending._id,
      method: 'cash',
      amountPaisa: 1050000,
      status: 'pending',
      createdBy: admin._id,
    });

    const paid = await SavingsDue.create({
      dueNo: 'DUE-PAID-1',
      member: member._id,
      savingsType: 'monthly',
      period: '2026-03',
      principalPaisa: 1000000,
      lateFeePaisa: 0,
      lateFeePercent: 5,
      totalDuePaisa: 1000000,
      dueDate: new Date('2026-03-20T17:59:59.999Z'),
      status: 'paid',
      createdBy: admin._id,
    });

    const cancelled = await SavingsDue.create({
      dueNo: 'DUE-CANCELLED-1',
      member: member._id,
      savingsType: 'monthly',
      period: '2026-04',
      principalPaisa: 1000000,
      lateFeePaisa: 0,
      lateFeePercent: 5,
      totalDuePaisa: 1000000,
      dueDate: new Date('2026-04-20T17:59:59.999Z'),
      status: 'cancelled',
      createdBy: admin._id,
    });

    const halfYearly = await SavingsDue.create({
      dueNo: 'DUE-HALF-YEARLY-1',
      member: member._id,
      savingsType: 'half_yearly',
      period: '2026-H1',
      principalPaisa: 5000000,
      lateFeePaisa: 0,
      lateFeePercent: 5,
      totalDuePaisa: 5000000,
      dueDate: new Date('2026-06-30T17:59:59.999Z'),
      status: 'due',
      createdBy: admin._id,
    });

    const first = await removeObsoleteMonthlyDues();
    assert.equal(first.removedCount, 1);
    assert.equal(await SavingsDue.countDocuments({ _id: unpaidNoPayment._id }), 0);
    assert.equal(await SavingsDue.countDocuments({ _id: unpaidWithPending._id }), 1);
    assert.equal(await SavingsDue.countDocuments({ _id: paid._id }), 1);
    assert.equal(await SavingsDue.countDocuments({ _id: cancelled._id }), 1);
    assert.equal(await SavingsDue.countDocuments({ _id: halfYearly._id }), 1);

    const second = await removeObsoleteMonthlyDues();
    assert.equal(second.removedCount, 0);
  });

  test('ensureDuesForPeriod rejects monthly with MONTHLY_DUES_COMPUTED', async () => {
    await assert.rejects(
      () => ensureDuesForPeriod('monthly', currentMonthlyPeriod(), admin, null),
      /computed/i,
      'expected MONTHLY_DUES_COMPUTED',
    );
  });

  test('POST /api/savings/dues/generate rejects monthly, accepts half_yearly', async () => {
    const monthlyRes = await request(app)
      .post('/api/savings/dues/generate')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({ savingsType: 'monthly', period: currentMonthlyPeriod() });
    assert.equal(monthlyRes.status, 400);
    assert.equal(monthlyRes.body.error.code, 'MONTHLY_DUES_COMPUTED');

    const halfYearlyRes = await request(app)
      .post('/api/savings/dues/generate')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({ savingsType: 'half_yearly', period: currentHalfYearlyPeriod() });
    assert.equal(halfYearlyRes.status, 201);
    assert.equal(halfYearlyRes.body.data.count, 1);
  });

  test('cron cycle generates only half-yearly, no monthly', async () => {
    const res = await request(app)
      .post('/api/cron/run-savings-cycle')
      .set('x-cron-secret', 'test-cron-secret');
    assert.equal(res.status, 200);
    assert.equal(res.body.data.generatedCount, 1);
    assert.equal(res.body.data.breakdown.monthly, 0);
    assert.equal(res.body.data.breakdown.halfYearly, 1);
    assert.equal(await SavingsDue.countDocuments({ savingsType: 'monthly' }), 0);
    assert.equal(await SavingsDue.countDocuments({ savingsType: 'half_yearly' }), 1);
  });
});
