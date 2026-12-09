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
  periodOf,
} from '../src/services/monthly-savings.service.js';
import { updateSavingsSettings } from '../src/services/savings-settings.service.js';
import { hashPassword } from '../src/utils/password.js';

const NOW = new Date('2026-12-10T06:00:00.000Z'); // 10 Dec 2026, 12:00 Dhaka

let mongoServer;
let admin;

const makeMember = (overrides = {}) => ({
  code: `SNN-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
  fullName: 'Monthly Savings Test Member',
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
    name: 'Monthly Savings Admin',
    email: 'monthly.admin@test.local',
    phone: '01700000444',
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
});

describe('monthly savings computation', () => {
  test('counts the join month through the current month and prices overdue months', async () => {
    const member = await Member.create(
      makeMember({ joinDate: new Date('2025-11-15T00:00:00.000Z') }),
    );

    const state = await getMonthlySavingsState(member._id, { now: NOW });

    const periods = state.periods.map((entry) => entry.period);
    assert.equal(periods.length, 14);
    assert.equal(periods[0], '2025-11');
    assert.equal(periods[periods.length - 1], '2026-12');

    for (const entry of state.periods) {
      assert.equal(entry.principalPaisa, 1000000);
      if (entry.period === '2026-12') {
        assert.equal(entry.lateFeePaisa, 0);
        assert.equal(entry.status, 'due');
        assert.equal(entry.isCurrentPeriod, true);
      } else {
        assert.equal(entry.lateFeePaisa, 50000);
        assert.equal(entry.status, 'overdue');
      }
    }

    assert.deepEqual(
      {
        unpaidCount: state.summary.unpaidCount,
        dueCount: state.summary.dueCount,
        overdueCount: state.summary.overdueCount,
        pendingCount: state.summary.pendingCount,
        principalPaisa: state.summary.principalPaisa,
        lateFeePaisa: state.summary.lateFeePaisa,
        totalPaisa: state.summary.totalPaisa,
        dueTotalPaisa: state.summary.dueTotalPaisa,
        overdueTotalPaisa: state.summary.overdueTotalPaisa,
        currentPeriod: state.summary.currentPeriod,
        dueDay: state.summary.dueDay,
        lateFeePercent: state.summary.lateFeePercent,
        reminderWindowOpen: state.summary.reminderWindowOpen,
      },
      {
        unpaidCount: 14,
        dueCount: 1,
        overdueCount: 13,
        pendingCount: 0,
        principalPaisa: 14000000,
        lateFeePaisa: 650000,
        totalPaisa: 14650000,
        dueTotalPaisa: 1000000,
        overdueTotalPaisa: 13650000,
        currentPeriod: '2026-12',
        dueDay: 20,
        lateFeePercent: 5,
        reminderWindowOpen: true,
      },
    );
    assert.equal(state.summary.deadline.toISOString(), '2026-12-20T17:59:59.999Z');
    assert.equal(state.joinPeriod, '2025-11');
  });

  test('excludes months that already have a paid due', async () => {
    const member = await Member.create(
      makeMember({ joinDate: new Date('2025-11-15T00:00:00.000Z') }),
    );
    await SavingsDue.create({
      dueNo: 'DUE-PAID-2025-12',
      member: member._id,
      savingsType: 'monthly',
      period: '2025-12',
      principalPaisa: 1000000,
      lateFeePaisa: 0,
      lateFeePercent: 5,
      totalDuePaisa: 1000000,
      dueDate: new Date('2025-12-20T17:59:59.999Z'),
      status: 'paid',
      createdBy: admin._id,
    });

    const state = await getMonthlySavingsState(member._id, { now: NOW });

    assert.equal(state.periods.length, 13);
    assert.ok(!state.periods.some((entry) => entry.period === '2025-12'));
    assert.equal(state.summary.principalPaisa, 13000000);
  });

  test('recalculates principal, due day and late fee from live settings', async () => {
    const member = await Member.create(
      makeMember({ joinDate: new Date('2025-11-15T00:00:00.000Z') }),
    );

    await updateSavingsSettings(
      {
        monthlyPrincipalPaisa: 1200000,
        monthlyDueDay: 25,
        lateFeePercent: 7.5,
      },
      admin,
      null,
    );

    const state = await getMonthlySavingsState(member._id, { now: NOW });

    assert.equal(state.periods[0].period, '2025-11');
    assert.equal(state.periods[0].principalPaisa, 1200000);
    assert.equal(state.periods[0].lateFeePaisa, 90000);
    assert.equal(state.periods[state.periods.length - 1].period, '2026-12');
    assert.equal(state.periods[state.periods.length - 1].totalPaisa, 1200000);
    assert.equal(state.summary.totalPaisa, 17970000);
    assert.equal(state.summary.deadline.toISOString(), '2026-12-25T17:59:59.999Z');
  });

  test('uses exact Asia/Dhaka boundaries for due dates and period keys', async () => {
    assert.equal(
      monthlyDueDate('2026-04', 20).toISOString(),
      '2026-04-20T17:59:59.999Z',
    );
    assert.equal(periodOf(new Date('2026-12-31T18:00:00.000Z')), '2027-01');
    assert.equal(periodOf(new Date('2026-12-31T17:59:59.999Z')), '2026-12');
  });
});
