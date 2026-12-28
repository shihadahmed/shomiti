import './helpers/test-env.js';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import app from '../src/app.js';
import User from '../src/models/User.js';
import Role from '../src/models/Role.js';
import Member from '../src/models/Member.js';
import SavingsAccount from '../src/models/SavingsAccount.js';
import SavingsTransaction from '../src/models/SavingsTransaction.js';
import SavingsDue from '../src/models/SavingsDue.js';
import Expense from '../src/models/Expense.js';
import MemberSavingsAccount from '../src/models/MemberSavingsAccount.js';
import SavingsSettings from '../src/models/SavingsSettings.js';
import Notification from '../src/models/Notification.js';
import { DEFAULT_SYSTEM_ROLES } from '../src/config/constants.js';
import { signAccessToken } from '../src/utils/jwt.js';
import { hashPassword } from '../src/utils/password.js';
import { periodOf } from '../src/services/monthly-savings.service.js';
import { shiftPeriod, currentHalfYearlyPeriod } from '../src/services/savings.service.js';

let mongoServer;
let admin;
let member;
let memberUser;
let account;
const tokens = {};

const withAuth = (req, token) => req
  .set('Authorization', `Bearer ${token}`)
  .set('X-Requested-With', 'XMLHttpRequest');

let seq = 0;
async function createUser(role, name, memberId) {
  seq += 1;
  const user = await User.create({
    name,
    email: `dash.${role}.${seq}.${Date.now()}@test.local`,
    phone: `018${String(20000000 + seq).padStart(8, '0')}`,
    role,
    passwordHash: await hashPassword('Test@12345'),
    isActive: true,
    status: 'active',
    ...(memberId ? { memberId } : {}),
  });
  return { user, token: signAccessToken(user) };
}

const CURRENT_PERIOD = periodOf(new Date());
const JOIN_PERIOD = shiftPeriod(CURRENT_PERIOD, -2);

before(async () => {
  mongoServer = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });
  await mongoose.connect(mongoServer.getUri());

  await Role.create(DEFAULT_SYSTEM_ROLES);

  const adminCreated = await createUser('super_admin', 'Dashboard Admin');
  admin = adminCreated.user;
  tokens.superAdmin = adminCreated.token;

  for (const role of ['treasurer', 'general_secretary', 'president']) {
    const created = await createUser(role, `Dashboard ${role}`);
    tokens[role] = created.token;
  }

  const joinDate = new Date(`${JOIN_PERIOD}-15T00:00:00.000Z`);
  member = await Member.create({
    code: 'SNN-DASH01',
    fullName: 'Dashboard Member',
    nid: '90000000000000123',
    phone: '01922222222',
    status: 'active',
    joinDate,
  });

  const memberCreated = await createUser('member', 'Dashboard Member User', member._id);
  memberUser = memberCreated.user;
  tokens.member = memberCreated.token;
  member.userId = memberUser._id;
  await member.save();

  const unlinked = await createUser('member', 'Unlinked Member User');
  tokens.unlinkedMember = unlinked.token;

  await SavingsSettings.create({
    year: Number(CURRENT_PERIOD.split('-')[0]),
    status: 'active',
    monthlyPrincipalPaisa: 1000000,
    halfYearlyPrincipalPaisa: 5000000,
    monthlyDueDay: 20,
    lateFeePercent: 5,
    savingsStartPeriod: JOIN_PERIOD,
    savingsStartConfiguredAt: new Date(),
    updatedBy: admin._id,
  });

  await MemberSavingsAccount.create({
    member: member._id,
    accountNumber: 1,
    startPeriod: JOIN_PERIOD,
    status: 'approved',
  });

  account = await SavingsAccount.create({
    accountNo: 'ACC-DASH01',
    member: member._id,
    type: 'general',
    balancePaisa: 500000,
    status: 'active',
  });

  // Six posted deposits this month — more than the recent-transactions page size.
  await SavingsTransaction.create(
    Array.from({ length: 6 }, (_, index) => ({
      txnNo: `TXN-DASH-${index + 1}`,
      member: member._id,
      account: account._id,
      type: 'deposit',
      amountPaisa: 11000,
      method: 'cash',
      status: 'posted',
      createdBy: admin._id,
      postedBy: admin._id,
    })),
  );

  // Current half-yearly due (future) and an overdue one-time due.
  await SavingsDue.create([
    {
      dueNo: 'DUE-DASH-HY',
      member: member._id,
      savingsType: 'half_yearly',
      period: currentHalfYearlyPeriod(),
      principalPaisa: 500000,
      totalDuePaisa: 500000,
      dueDate: new Date('2099-12-31T17:59:59.999Z'),
      status: 'due',
      createdBy: admin._id,
    },
    {
      dueNo: 'DUE-DASH-OT',
      member: member._id,
      savingsType: 'one_time',
      period: '2026-01',
      principalPaisa: 700000,
      lateFeePaisa: 0,
      totalDuePaisa: 700000,
      dueDate: new Date('2026-01-31T17:59:59.999Z'),
      status: 'overdue',
      createdBy: admin._id,
    },
  ]);

  await Expense.create({
    expenseNo: 'EXP-DASH-01',
    title: 'Dashboard Expense',
    category: 'office',
    amountPaisa: 25000,
    status: 'approved',
    createdBy: admin._id,
  });
});

after(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

describe('role-aware dashboard endpoints', () => {
  test('member gets their own dashboard with real financial data', async () => {
    const res = await withAuth(request(app).get('/api/dashboard/my'), tokens.member);
    assert.equal(res.status, 200, JSON.stringify(res.body));

    const data = res.body.data;
    assert.ok(data, 'expected dashboard data');

    // Savings summary
    assert.equal(data.transactions.summary.totalBalance, 500000);
    assert.equal(data.transactions.summary.activeAccounts, 1);
    assert.equal(data.transactions.summary.monthlyDeposits, 66000);
    assert.equal(data.accounts.length, 1);
    assert.ok(data.transactions.items.length > 0);

    // Dues are merged across real dues and computed monthly obligations.
    assert.ok(data.dues.summary.totalItems >= 5);
    assert.ok(data.dues.summary.totalOverdueCount >= 3);
    assert.ok(data.dues.summary.totalOverdueAmount > 0);
    assert.ok(data.dues.summary.totalDueCount >= 1);
    assert.ok(data.dues.summary.totalDueAmount > 0);
    assert.ok(
      data.dues.items.every((item) => item.savingsType !== 'monthly' || item.status === 'paid'),
      'unpaid monthly rows must stay out of dues.items',
    );

    // Multi-account monthly shape consumed by MemberDashboard.
    assert.ok(Array.isArray(data.monthlySavings), 'monthlySavings must be an array');
    assert.ok(data.monthlySavings.length >= 1);
    assert.ok(Array.isArray(data.monthlySavings[0].periods));
    assert.ok(data.monthlySummary);
    assert.ok(data.monthlySummary.unpaidCount >= 3);
    assert.ok(data.monthlySummary.totalPaisa > 0);
    assert.ok(data.monthlySummary.deadline);
  });

  test('member cannot access the staff metrics endpoint', async () => {
    const res = await withAuth(request(app).get('/api/dashboard'), tokens.member);
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, 'STAFF_ONLY');
  });

  test('unlinked member gets MEMBER_NOT_LINKED', async () => {
    const res = await withAuth(request(app).get('/api/dashboard/my'), tokens.unlinkedMember);
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, 'MEMBER_NOT_LINKED');
  });

  test('every staff role gets real metrics from the staff dashboard endpoint', async () => {
    for (const role of ['superAdmin', 'treasurer', 'general_secretary', 'president']) {
      const res = await withAuth(request(app).get('/api/dashboard'), tokens[role]);
      assert.equal(res.status, 200, `${role}: ${JSON.stringify(res.body)}`);

      const metrics = res.body.data;
      assert.equal(metrics.totalMembers, 1);
      assert.equal(metrics.totalSavingsBalance, 500000);
      assert.ok(metrics.todayCollection > 0);
      assert.ok(metrics.monthCollection > 0);
      assert.ok(metrics.totalDue > 0);
      assert.ok(metrics.totalOverdue > 0);
      assert.equal(metrics.totalExpenses, 25000);
      assert.equal(metrics.availableFund, metrics.monthCollection - metrics.totalExpenses);
      assert.ok(Array.isArray(metrics.monthlyCollection));
      assert.ok(metrics.monthlyCollection.length > 0);
      assert.ok(Array.isArray(metrics.monthlyDue));
      assert.ok(metrics.monthlyDue.length > 0);
      assert.ok(Array.isArray(metrics.monthlyExpense));
      assert.ok(metrics.monthlyExpense.length > 0);
    }
  });

  test('dashboard reminders safety net does not create reminder notifications on GET', async () => {
    await withAuth(request(app).get('/api/dashboard/my'), tokens.member);
    const count = await Notification.countDocuments({ type: 'savings_reminder' });
    assert.equal(count, 0);
  });
});
