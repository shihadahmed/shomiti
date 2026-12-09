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

let mongoServer;
let member;
let memberToken;

const makeMember = (overrides = {}) => ({
  code: `SNN-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
  fullName: 'Lazy Test Member',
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

  member = await Member.create(makeMember());
  const user = await User.create({
    name: 'Lazy Portal Member',
    email: 'lazy.member@test.local',
    phone: '01700000555',
    role: 'member',
    passwordHash: await hashPassword('Member@12345'),
    isActive: true,
    status: 'active',
    memberId: member._id,
  });
  member.userId = user._id;
  await member.save();
  memberToken = signAccessToken(user);
});

after(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

beforeEach(async () => {
  await Promise.all([SavingsDue.deleteMany({}), SavingsSettings.deleteMany({})]);
});

describe('lazy member dues generation', () => {
  test('opening My Dues generates the current half-yearly due, monthly is computed', async () => {
    const res = await request(app)
      .get('/api/savings/my/dues')
      .set('Authorization', `Bearer ${memberToken}`)
      .set('X-Requested-With', 'XMLHttpRequest');

    assert.equal(res.status, 200);
    // Half-yearly due is created, monthly is computed
    const halfYearlyDues = res.body.data.items.filter((item) => item.savingsType === 'half_yearly');
    assert.equal(halfYearlyDues.length, 1);

    assert.ok(res.body.data.monthly);
    assert.ok(res.body.data.monthly.periods.length >= 1);
    assert.ok(res.body.data.monthly.periods.some((p) => p.period === currentMonthlyPeriod()));
  });

  test('repeated dashboard loads never create duplicate half-yearly dues', async () => {
    for (let i = 0; i < 3; i += 1) {
      const res = await request(app)
        .get('/api/savings/my')
        .set('Authorization', `Bearer ${memberToken}`)
        .set('X-Requested-With', 'XMLHttpRequest');
      assert.equal(res.status, 200);
    }

    assert.equal(await SavingsDue.countDocuments({ member: member._id, savingsType: 'half_yearly' }), 1);
    assert.equal(await SavingsDue.countDocuments({ member: member._id, savingsType: 'monthly' }), 0);
  });
});
