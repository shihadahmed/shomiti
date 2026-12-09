import './helpers/test-env.js';
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import User from '../src/models/User.js';
import Member from '../src/models/Member.js';
import SavingsDue from '../src/models/SavingsDue.js';
import SavingsSettings from '../src/models/SavingsSettings.js';
import Notification from '../src/models/Notification.js';
import {
  ensureCurrentPeriodDues,
  ensureDuesForPeriod,
  refreshOverdueDuesNow,
  currentMonthlyPeriod,
  currentHalfYearlyPeriod,
} from '../src/services/savings.service.js';
import { monthlyDueDate, syncMonthlyDue } from '../src/services/monthly-savings.service.js';
import { hashPassword } from '../src/utils/password.js';

let mongoServer;
let admin;
let member;
let memberPasswordHash;

const makeMember = (overrides = {}) => ({
  code: `SNN-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
  fullName: 'Automation Test Member',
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
    name: 'Automation Admin',
    email: 'automation.admin@test.local',
    phone: '01700000777',
    role: 'super_admin',
    passwordHash: await hashPassword('Admin@12345'),
    isActive: true,
    status: 'active',
  });
  memberPasswordHash = await hashPassword('Member@12345');
});

after(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

beforeEach(async () => {
  await Promise.all([
    SavingsDue.deleteMany({}),
    SavingsSettings.deleteMany({}),
    Notification.deleteMany({}),
    Member.deleteMany({}),
    User.deleteMany({ role: 'member' }),
  ]);
  member = await Member.create(makeMember());
  // Portal login linked to the member so overdue notifications are delivered.
  await User.create({
    name: 'Automation Portal Member',
    email: `automation.member.${Date.now()}@test.local`,
    phone: `018${String(Math.floor(Math.random() * 100000000)).padStart(8, '0')}`,
    role: 'member',
    passwordHash: memberPasswordHash,
    isActive: true,
    status: 'active',
    memberId: member._id,
  });
});

describe('on-demand period automation', () => {
  test('generates only the current half-yearly due for every active member', async () => {
    const result = await ensureCurrentPeriodDues(admin, null, { notify: false });

    assert.equal(result.monthly, 0);
    assert.equal(result.halfYearly, 1);

    const halfYearly = await SavingsDue.findOne({
      member: member._id,
      savingsType: 'half_yearly',
      period: currentHalfYearlyPeriod(),
    });

    assert.ok(halfYearly, 'expected a current half-yearly due');
    assert.equal(halfYearly.principalPaisa, 5000000);
    assert.equal(await SavingsDue.countDocuments({ savingsType: 'monthly' }), 0);
  });

  test('a second lazy pass inside the cooldown creates nothing', async () => {
    const first = await ensureCurrentPeriodDues(admin, null, { notify: false });
    assert.equal(first.halfYearly, 1);

    const second = await ensureCurrentPeriodDues(admin, null, { notify: false });
    assert.equal(second.halfYearly, 0);

    assert.equal(
      await SavingsDue.countDocuments({
        savingsType: 'half_yearly',
        period: currentHalfYearlyPeriod(),
      }),
      1,
    );
  });

  test('ensureDuesForPeriod is idempotent for an explicit half-yearly period', async () => {
    const first = await ensureDuesForPeriod('half_yearly', '2030-H1', admin, null, {
      notify: false,
    });
    const second = await ensureDuesForPeriod('half_yearly', '2030-H1', admin, null, {
      notify: false,
    });

    assert.equal(first.createdCount, 1);
    assert.equal(second.createdCount, 0);
    assert.equal(await SavingsDue.countDocuments({ period: '2030-H1' }), 1);
  });

  test('due dates are 23:59:59.999 Asia/Dhaka regardless of server timezone', async () => {
    const halfYearly = await ensureDuesForPeriod('half_yearly', '2030-H1', admin, null, {
      notify: false,
    });
    const halfYearlyDue = halfYearly.dues[0];
    // Monthly due date is tested via the helper directly (no member needed)
    const monthlyDue = monthlyDueDate('2030-04', 20);

    // 23:59:59.999 Dhaka (UTC+6) is 17:59:59.999 UTC on the same date.
    assert.equal(halfYearlyDue.dueDate.toISOString(), '2030-06-30T17:59:59.999Z');
    assert.equal(monthlyDue.toISOString(), '2030-04-20T17:59:59.999Z');
    assert.equal(
      halfYearlyDue.dueDate.toLocaleDateString('en-GB', { timeZone: 'Asia/Dhaka' }),
      '30/06/2030',
    );
  });

  test('inactive members never receive lazy dues', async () => {
    await Member.create(makeMember({ status: 'inactive' }));

    const result = await ensureCurrentPeriodDues(admin, null, { notify: false });
    assert.equal(result.halfYearly, 1);
    assert.equal(
      await SavingsDue.countDocuments({
        savingsType: 'half_yearly',
        period: currentHalfYearlyPeriod(),
      }),
      1,
    );
  });
});

describe('overdue automation', () => {
  test('marks unpaid dues overdue, adds the 5% late fee and notifies once', async () => {
    const due = await SavingsDue.create({
      dueNo: 'DUE-AUTOMATION-1',
      member: member._id,
      savingsType: 'half_yearly',
      period: '2020-H1',
      principalPaisa: 5000000,
      lateFeePaisa: 0,
      lateFeePercent: 5,
      totalDuePaisa: 5000000,
      dueDate: new Date('2020-07-01T00:00:00.000Z'),
      status: 'due',
      createdBy: admin._id,
    });

    const updated = await refreshOverdueDuesNow({ notify: true });
    assert.equal(updated, 1);

    const reloaded = await SavingsDue.findById(due._id);
    assert.equal(reloaded.status, 'overdue');
    assert.equal(reloaded.lateFeePaisa, 250000);
    assert.equal(reloaded.totalDuePaisa, 5250000);

    const notifications = await Notification.find({ type: 'due_overdue' });
    assert.equal(notifications.length, 1);
    assert.equal(notifications[0].metadata.lateFeePaisa, 250000);

    // A second pass cannot re-notify or double-charge an already overdue due.
    const secondPass = await refreshOverdueDuesNow({ notify: true });
    assert.equal(secondPass, 0);
    assert.equal(await Notification.countDocuments({ type: 'due_overdue' }), 1);
  });

  test('concurrent refresh calls share one pass', async () => {
    await SavingsDue.create({
      dueNo: 'DUE-AUTOMATION-2',
      member: member._id,
      savingsType: 'half_yearly',
      period: '2020-H2',
      principalPaisa: 5000000,
      lateFeePaisa: 0,
      lateFeePercent: 5,
      totalDuePaisa: 5000000,
      dueDate: new Date('2021-01-01T00:00:00.000Z'),
      status: 'due',
      createdBy: admin._id,
    });

    const [a, b] = await Promise.all([
      refreshOverdueDuesNow({ notify: false }),
      refreshOverdueDuesNow({ notify: false }),
    ]);

    assert.equal(a, 1);
    assert.equal(b, 1);
  });
});
