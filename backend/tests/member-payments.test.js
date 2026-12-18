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
import SavingsSettings from '../src/models/SavingsSettings.js';
import Role from '../src/models/Role.js';
import { DEFAULT_SYSTEM_ROLES } from '../src/config/constants.js';
import { ensureChartOfAccounts } from '../src/services/ledger.service.js';
import { signAccessToken } from '../src/utils/jwt.js';
import { hashPassword } from '../src/utils/password.js';
import { currentMonthlyPeriod, currentHalfYearlyPeriod } from '../src/services/savings.service.js';

let mongoServer;
let adminToken;
let memberToken;
let otherToken;
let member;
let otherMember;

const withAuth = (req, token) => req
  .set('Authorization', `Bearer ${token}`)
  .set('X-Requested-With', 'XMLHttpRequest');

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
  await Role.create(DEFAULT_SYSTEM_ROLES);

  const admin = await User.create({
    name: 'Payments Admin',
    email: 'payments.admin@test.local',
    phone: '01700000888',
    role: 'super_admin',
    passwordHash: await hashPassword('Admin@12345'),
    isActive: true,
    status: 'active',
  });
  adminToken = signAccessToken(admin);

  member = await Member.create(makeMember({ fullName: 'Portal Member' }));
  const memberUser = await User.create({
    name: 'Portal Member',
    email: 'portal.member@test.local',
    phone: '01700000889',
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
    phone: '01700000890',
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
    SavingsSettings.deleteMany({}),
  ]);
});

describe('member payments and receipts', () => {
  test('a member submits an offline slip payment and staff can verify it', async () => {
    const period = currentMonthlyPeriod();
    const submit = await withAuth(
      request(app)
        .post('/api/savings/payments/offline')
        .field('savingsType', 'monthly')
        .field('period', period)
        .field('amount', '10000')
        .field('method', 'bank_transfer')
        .attach('slip', Buffer.from('%PDF-1.4 test slip'), {
          filename: 'slip.pdf',
          contentType: 'application/pdf',
        }),
      memberToken,
    );

    assert.equal(submit.status, 201, JSON.stringify(submit.body));
    const paymentId = submit.body.data.payment._id;
    assert.equal(submit.body.data.payment.status, 'pending');

    const mine = await withAuth(request(app).get('/api/savings/my/payments'), memberToken);
    assert.equal(mine.status, 200);
    assert.equal(mine.body.data.items.length, 1);

    const slip = await withAuth(
      request(app).get(`/api/savings/payments/${paymentId}/slip`),
      memberToken,
    );
    assert.equal(slip.status, 200);
    assert.match(slip.headers['content-type'], /application\/pdf/);

    const forbiddenSlip = await withAuth(
      request(app).get(`/api/savings/payments/${paymentId}/slip`),
      otherToken,
    );
    assert.equal(forbiddenSlip.status, 403);

    const verify = await withAuth(
      request(app)
        .post(`/api/savings/payments/${paymentId}/verify`)
        .send({ approved: true }),
      adminToken,
    );
    assert.equal(verify.status, 200, JSON.stringify(verify.body));

    const receipt = await withAuth(
      request(app).get(`/api/savings/payments/${paymentId}/receipt`),
      memberToken,
    );
    assert.equal(receipt.status, 200);
    assert.match(receipt.headers['content-type'], /application\/pdf/);
    assert.equal(receipt.body.subarray(0, 4).toString(), '%PDF');

    const forbiddenReceipt = await withAuth(
      request(app).get(`/api/savings/payments/${paymentId}/receipt`),
      otherToken,
    );
    assert.equal(forbiddenReceipt.status, 403);
  });

  test('a member cannot pay another member\'s due', async () => {
    const generate = await withAuth(
      request(app)
        .post('/api/savings/dues/generate')
        .send({ savingsType: 'half_yearly', period: currentHalfYearlyPeriod() }),
      adminToken,
    );
    assert.equal(generate.status, 201, JSON.stringify(generate.body));
    const otherDue = generate.body.data.items.find(
      (due) => String(due.member) === String(otherMember._id),
    );
    assert.ok(otherDue);

    const response = await withAuth(
      request(app)
        .post(`/api/savings/dues/${otherDue._id}/pay`)
        .send({ amount: '50000', method: 'bkash' }),
      memberToken,
    );

    assert.equal(response.status, 403);
  });

  test('members cannot read or update savings settings', async () => {
    const read = await withAuth(request(app).get('/api/savings/settings'), memberToken);
    assert.equal(read.status, 403);

    const update = await withAuth(
      request(app)
        .patch('/api/savings/settings')
        .send({ monthlyDueDay: 25 }),
      memberToken,
    );
    assert.equal(update.status, 403);
  });

  test('staff update settings and members can download a statement PDF', async () => {
    const currentYear = new Date().getFullYear();
    const update = await withAuth(
      request(app)
        .patch('/api/savings/settings')
        .send({ year: currentYear, monthlyDueDay: 25, lateFeePercent: 7.5 }),
      adminToken,
    );
    assert.equal(update.status, 200, JSON.stringify(update.body));
    assert.equal(update.body.data.settings.monthlyDueDay, 25);

    const statement = await withAuth(
      request(app).get('/api/savings/statement/pdf'),
      memberToken,
    );
    assert.equal(statement.status, 200);
    assert.match(statement.headers['content-type'], /application\/pdf/);
    assert.equal(statement.body.subarray(0, 4).toString(), '%PDF');

    const myStatement = await withAuth(
      request(app).get('/api/savings/my/statement/pdf'),
      memberToken,
    );
    assert.equal(myStatement.status, 200);
    assert.match(myStatement.headers['content-type'], /application\/pdf/);
    assert.equal(myStatement.body.subarray(0, 4).toString(), '%PDF');
  });

  test('staff can download a statement PDF for a specific member', async () => {
    const statement = await withAuth(
      request(app).get(`/api/savings/members/${otherMember._id}/statement/pdf`),
      adminToken,
    );
    assert.equal(statement.status, 200);
    assert.match(statement.headers['content-type'], /application\/pdf/);
    assert.equal(statement.body.subarray(0, 4).toString(), '%PDF');

    const forbidden = await withAuth(
      request(app).get(`/api/savings/members/${otherMember._id}/statement/pdf`),
      memberToken,
    );
    assert.equal(forbidden.status, 403);
  });
});
