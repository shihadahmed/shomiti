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
import SavingsSettings from '../src/models/SavingsSettings.js';
import { signAccessToken } from '../src/utils/jwt.js';
import { hashPassword } from '../src/utils/password.js';
import { currentMonthlyPeriod, currentHalfYearlyPeriod } from '../src/services/savings.service.js';

const CRON_SECRET = 'test-cron-secret';

let mongoServer;
let adminToken;
let member;

const makeMember = (overrides = {}) => ({
  code: `SNN-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
  fullName: 'Cron Test Member',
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

  const admin = await User.create({
    name: 'Cron Admin',
    email: 'cron.admin@test.local',
    phone: '01700000666',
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
  await SavingsDue.deleteMany({});
  await SavingsSettings.deleteMany({});
  await Member.updateOne({ _id: member._id }, { status: 'active' });
});

describe('cron endpoint security', () => {
  test('rejects a request without a secret', async () => {
    const res = await request(app).post('/api/cron/run-savings-cycle');

    assert.equal(res.status, 401);
    assert.equal(res.body.error.code, 'CRON_SECRET_REQUIRED');
  });

  test('rejects a wrong secret', async () => {
    const res = await request(app)
      .post('/api/cron/run-savings-cycle')
      .set('x-cron-secret', 'wrong-secret');

    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, 'INVALID_CRON_SECRET');
  });
});

describe('cron savings cycle', () => {
  test('generates only half-yearly dues with a valid header secret', async () => {
    const res = await request(app)
      .post('/api/cron/run-savings-cycle')
      .set('x-cron-secret', CRON_SECRET);

    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.data.generatedCount, 1);
    assert.equal(res.body.data.overdueUpdatedCount, 0);
    assert.equal(res.body.data.period.monthly, currentMonthlyPeriod());
    assert.equal(res.body.data.period.halfYearly, currentHalfYearlyPeriod());
    assert.equal(res.body.data.breakdown.monthly, 0);
    assert.equal(res.body.data.breakdown.halfYearly, 1);

    assert.equal(
      await SavingsDue.countDocuments({ member: member._id, period: currentMonthlyPeriod() }),
      0,
    );
    assert.equal(
      await SavingsDue.countDocuments({ member: member._id, period: currentHalfYearlyPeriod() }),
      1,
    );
  });

  test('is idempotent on a second run and accepts the secret in the query string', async () => {
    await request(app)
      .post('/api/cron/run-savings-cycle')
      .set('x-cron-secret', CRON_SECRET);

    const res = await request(app)
      .get('/api/cron/run-savings-cycle')
      .query({ secret: CRON_SECRET });

    assert.equal(res.status, 200);
    assert.equal(res.body.data.generatedCount, 0);
    assert.equal(await SavingsDue.countDocuments({ member: member._id }), 1);
  });

  test('a later admin dues load applies the 5% late fee to an overdue half-yearly due', async () => {
    await request(app)
      .post('/api/cron/run-savings-cycle')
      .set('x-cron-secret', CRON_SECRET);

    const late = await SavingsDue.create({
      dueNo: 'DUE-CRON-LATE-1',
      member: member._id,
      savingsType: 'half_yearly',
      period: '2020-H1',
      principalPaisa: 5000000,
      lateFeePaisa: 0,
      lateFeePercent: 5,
      totalDuePaisa: 5000000,
      dueDate: new Date('2020-07-01T00:00:00.000Z'),
      status: 'due',
      createdBy: (await User.findOne({ role: 'super_admin' }))._id,
    });

    const res = await request(app)
      .get('/api/savings/dues')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('X-Requested-With', 'XMLHttpRequest');

    assert.equal(res.status, 200);

    const row = res.body.data.items.find((item) => String(item._id) === String(late._id));
    assert.ok(row, 'expected the overdue due in the list');
    assert.equal(row.status, 'overdue');
    assert.equal(row.lateFeePaisa, 250000);
    assert.equal(row.totalDuePaisa, 5250000);
  });
});
