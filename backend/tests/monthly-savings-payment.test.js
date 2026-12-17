import './helpers/test-env.js';
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import app from '../src/app.js';
import User from '../src/models/User.js';
import Member from '../src/models/Member.js';
import SavingsAccount from '../src/models/SavingsAccount.js';
import SavingsDue from '../src/models/SavingsDue.js';
import Payment from '../src/models/Payment.js';
import SavingsTransaction from '../src/models/SavingsTransaction.js';
import SavingsSettings from '../src/models/SavingsSettings.js';
import Counter from '../src/models/Counter.js';
import { ensureChartOfAccounts } from '../src/services/ledger.service.js';
import { signAccessToken } from '../src/utils/jwt.js';
import { hashPassword } from '../src/utils/password.js';
import { updateSavingsSettings } from '../src/services/savings-settings.service.js';
import { currentMonthlyPeriod } from '../src/services/savings.service.js';

const TEST_YEAR = 2026;

let mongoServer;
let admin;
let adminToken;
let member;
let memberToken;
let otherMember;
let otherToken;

const withAuth = (req, token) =>
  req.set('Authorization', `Bearer ${token}`).set('X-Requested-With', 'XMLHttpRequest');

const makeMember = (overrides = {}) => ({
  code: `SNN-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
  fullName: 'Payment Test Member',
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
  await ensureChartOfAccounts();

  admin = await User.create({
    name: 'Payment Admin',
    email: 'payment.admin@test.local',
    phone: '01700000111',
    role: 'super_admin',
    passwordHash: await hashPassword('Admin@12345'),
    isActive: true,
    status: 'active',
  });
  adminToken = signAccessToken(admin);

  // Member whose joinDate is the first day of the current Dhaka month
  const now = new Date('2026-12-10T06:00:00.000Z'); // 10 Dec 2026, 12:00 Dhaka
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const get = (type) => Number(parts.find((p) => p.type === type)?.value);
  const joinDate = new Date(Date.UTC(get('year'), get('month') - 1, 1, 0, 0, 0, 0));

  member = await Member.create(makeMember({ joinDate, fullName: 'Portal Member' }));
  const memberUser = await User.create({
    name: 'Portal Member',
    email: 'portal.member@test.local',
    phone: '01700000112',
    role: 'member',
    passwordHash: await hashPassword('Member@12345'),
    isActive: true,
    status: 'active',
    memberId: member._id,
  });
  member.userId = memberUser._id;
  await member.save();
  memberToken = signAccessToken(memberUser);

  otherMember = await Member.create(makeMember({ fullName: 'Other Member' }));
  const otherUser = await User.create({
    name: 'Other Member',
    email: 'other.member@test.local',
    phone: '01700000113',
    role: 'member',
    passwordHash: await hashPassword('Member@12345'),
    isActive: true,
    status: 'active',
    memberId: otherMember._id,
  });
  otherMember.userId = otherUser._id;
  await otherMember.save();
  otherToken = signAccessToken(otherUser);

  await SavingsAccount.create([
    { accountNo: 'ACC-PORTAL', member: member._id, type: 'general', status: 'active' },
    { accountNo: 'ACC-OTHER', member: otherMember._id, type: 'general', status: 'active' },
  ]);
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
    SavingsSettings.deleteMany({}),
    Counter.deleteMany({ key: /^receipt:/ }),
  ]);
});

describe('monthly savings payment flow', () => {
  test('POST /my/months/:period/pay creates the due at live prices and completes payment', async () => {
    const period = currentMonthlyPeriod(new Date('2026-12-10T06:00:00.000Z'));

    const payRes = await withAuth(
      request(app)
        .post(`/api/savings/my/months/${period}/pay`)
        .field('method', 'bkash')
        .field('amount', '10000'),
      memberToken,
    );
    assert.equal(payRes.status, 201, JSON.stringify(payRes.body));
    assert.equal(payRes.body.data.payment.status, 'confirmed');

    const dueCount = await SavingsDue.countDocuments({ member: member._id, savingsType: 'monthly' });
    assert.equal(dueCount, 1);
    const due = await SavingsDue.findOne({ member: member._id, savingsType: 'monthly' });
    assert.equal(due.status, 'paid');
    assert.equal(due.principalPaisa, 1000000);

    const paymentCount = await Payment.countDocuments({ member: member._id });
    assert.equal(paymentCount, 1);
    const payment = await Payment.findOne({ member: member._id });
    assert.equal(payment.status, 'confirmed');
    assert.equal(payment.receiptNo, `R${member.code}-DP1`);

    const txnCount = await SavingsTransaction.countDocuments({ member: member._id });
    assert.equal(txnCount, 1);
    const txn = await SavingsTransaction.findOne({ member: member._id });
    assert.equal(txn.status, 'posted');
    assert.equal(txn.receiptNo, payment.receiptNo);

    const account = await SavingsAccount.findOne({ member: member._id });
    assert.equal(account.balancePaisa, 1000000);
  });

  test('paying the same month twice returns 409 DUE_ALREADY_PAID', async () => {
    const period = currentMonthlyPeriod(new Date('2026-12-10T06:00:00.000Z'));
    await withAuth(
      request(app)
        .post(`/api/savings/my/months/${period}/pay`)
        .field('method', 'bkash')
        .field('amount', '10000'),
      memberToken,
    );

    const second = await withAuth(
      request(app)
        .post(`/api/savings/my/months/${period}/pay`)
        .field('method', 'bkash')
        .field('amount', '10000'),
      memberToken,
    );
    assert.equal(second.status, 409);
    assert.equal(second.body.error.code, 'DUE_ALREADY_PAID');

    assert.equal(await SavingsDue.countDocuments({ member: member._id, status: 'paid' }), 1);
    assert.equal(await Payment.countDocuments({ member: member._id }), 1);
  });

  test('periods before join month and future periods are not payable', async () => {
    const period = currentMonthlyPeriod(new Date('2026-12-10T06:00:00.000Z'));
    const [year, month] = period.split('-').map(Number);
    const beforePeriod = month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, '0')}`;
    const futurePeriod = month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, '0')}`;

    const beforeRes = await withAuth(
      request(app)
        .post(`/api/savings/my/months/${beforePeriod}/pay`)
        .field('method', 'bkash')
        .field('amount', '10000'),
      memberToken,
    );
    assert.equal(beforeRes.status, 400);
    assert.equal(beforeRes.body.error.code, 'PERIOD_NOT_PAYABLE');

    const futureRes = await withAuth(
      request(app)
        .post(`/api/savings/my/months/${futurePeriod}/pay`)
        .field('method', 'bkash')
        .field('amount', '10000'),
      memberToken,
    );
    assert.equal(futureRes.status, 400);
    assert.equal(futureRes.body.error.code, 'PERIOD_NOT_PAYABLE');
  });

  test('live settings changes affect the amount at payment time', async () => {
    const period = currentMonthlyPeriod(new Date('2026-12-10T06:00:00.000Z'));
    await updateSavingsSettings({ year: TEST_YEAR, monthlyPrincipalPaisa: 1100000 }, admin, null);

    const payRes = await withAuth(
      request(app)
        .post(`/api/savings/my/months/${period}/pay`)
        .field('method', 'bkash')
        .field('amount', '11000'),
      memberToken,
    );
    assert.equal(payRes.status, 201);

    const due = await SavingsDue.findOne({ member: member._id, savingsType: 'monthly' });
    assert.equal(due.principalPaisa, 1100000);
    assert.equal(due.totalDuePaisa, 1100000);
    const payment = await Payment.findOne({ member: member._id });
    assert.equal(payment.amountPaisa, 1100000);
  });

  test('cash payment creates pending due and admin verify completes it', async () => {
    const period = currentMonthlyPeriod(new Date('2026-12-10T06:00:00.000Z'));
    const payRes = await withAuth(
      request(app)
        .post(`/api/savings/my/months/${period}/pay`)
        .field('method', 'cash')
        .field('amount', '10000')
        .attach('slip', Buffer.from('%PDF-1.4 test slip'), { filename: 'slip.pdf', contentType: 'application/pdf' }),
      memberToken,
    );
    assert.equal(payRes.status, 201);
    assert.equal(payRes.body.data.payment.status, 'pending');
    const paymentId = payRes.body.data.payment._id;

    // Second attempt blocked
    const second = await withAuth(
      request(app)
        .post(`/api/savings/my/months/${period}/pay`)
        .field('method', 'cash')
        .field('amount', '10000')
        .attach('slip', Buffer.from('%PDF-1.4 test slip'), { filename: 'slip2.pdf', contentType: 'application/pdf' }),
      memberToken,
    );
    assert.equal(second.status, 409);
    assert.equal(second.body.error.code, 'PAYMENT_ALREADY_PENDING');

    // Admin verifies
    const verifyRes = await withAuth(
      request(app).post(`/api/savings/payments/${paymentId}/verify`).send({ approved: true }),
      adminToken,
    );
    assert.equal(verifyRes.status, 200);

    const due = await SavingsDue.findOne({ member: member._id, savingsType: 'monthly' });
    assert.equal(due.status, 'paid');

    const verifiedPayment = await Payment.findById(paymentId);
    const txn = await SavingsTransaction.findOne({ member: member._id });
    assert.equal(verifiedPayment.receiptNo, `R${member.code}-DP1`);
    assert.equal(txn.receiptNo, verifiedPayment.receiptNo);
  });
});