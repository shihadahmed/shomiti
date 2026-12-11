import './helpers/test-env.js';
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import User from '../src/models/User.js';
import Member from '../src/models/Member.js';
import SavingsDue from '../src/models/SavingsDue.js';
import SavingsSettings from '../src/models/SavingsSettings.js';
import {
  getMonthlySavingsState,
  monthlyDueDate,
  syncMonthlyDue,
  removeObsoleteMonthlyDues,
} from '../src/services/monthly-savings.service.js';
import {
  ensureSavingsDue,
  refreshOverdueDues,
} from '../src/services/savings.service.js';
import { hashPassword } from '../src/utils/password.js';

const NOW = new Date('2026-12-10T06:00:00.000Z');
const PERIOD = '2026-10';
const PRINCIPAL = 1000000;
const WAIVED_FEE = 50000;

let mongoServer;
let admin;
let member;
let due;

const makeMember = (overrides = {}) => ({
  code: `SNN-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
  fullName: 'Waiver Test Member',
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
    name: 'Waiver Admin',
    email: 'waiver.admin@test.local',
    phone: '01700000777',
    role: 'super_admin',
    passwordHash: await hashPassword('Admin@12345'),
    isActive: true,
    status: 'active',
  });
});

after(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

beforeEach(async () => {
  await Promise.all([
    SavingsDue.deleteMany({}),
    SavingsSettings.deleteMany({}),
    Member.deleteMany({}),
  ]);
  member = await Member.create(makeMember({ joinDate: new Date('2026-10-15T00:00:00.000Z') }));
  due = await SavingsDue.create({
    dueNo: `DUE-WAIVED-${Date.now()}`,
    member: member._id,
    savingsType: 'monthly',
    period: PERIOD,
    principalPaisa: PRINCIPAL,
    lateFeePaisa: 0,
    lateFeePercent: 5,
    totalDuePaisa: PRINCIPAL,
    dueDate: monthlyDueDate(PERIOD, 20),
    status: 'due',
    lateFeeWaived: true,
    lateFeeWaivedPaisa: WAIVED_FEE,
    lateFeeWaivedBy: admin._id,
    lateFeeWaivedAt: NOW,
    createdBy: admin._id,
  });
});

describe('waived monthly dues', () => {
  test('the computed state reports a zero late fee', async () => {
    const state = await getMonthlySavingsState(member._id, { now: NOW });
    const entry = state.periods.find((row) => row.period === PERIOD);
    assert.equal(entry.lateFeePaisa, 0);
    assert.equal(entry.totalPaisa, PRINCIPAL);
    assert.equal(entry.lateFeeWaived, true);
    assert.equal(entry.lateFeeWaivedPaisa, WAIVED_FEE);
  });

  test('refreshOverdueDues does not re-add the fee', async () => {
    await refreshOverdueDues(NOW, { notify: false });
    const stored = await SavingsDue.findById(due._id);
    assert.equal(stored.lateFeePaisa, 0);
    assert.equal(stored.totalDuePaisa, PRINCIPAL);
    assert.equal(stored.lateFeeWaived, true);
  });

  test('ensureSavingsDue does not re-add the fee', async () => {
    await ensureSavingsDue(member._id, 'monthly', PERIOD, admin, null, { notify: false });
    const stored = await SavingsDue.findById(due._id);
    assert.equal(stored.lateFeePaisa, 0);
    assert.equal(stored.totalDuePaisa, PRINCIPAL);
  });

  test('syncMonthlyDue keeps the zero fee and the waiver flag', async () => {
    const synced = await syncMonthlyDue(member._id, PERIOD, admin, null, { now: NOW });
    assert.equal(synced.lateFeePaisa, 0);
    assert.equal(synced.totalDuePaisa, PRINCIPAL);
    assert.equal(synced.lateFeeWaived, true);
  });

  test('cleanup does not delete the waived row', async () => {
    await removeObsoleteMonthlyDues();
    const stored = await SavingsDue.findById(due._id);
    assert.ok(stored);
  });
});