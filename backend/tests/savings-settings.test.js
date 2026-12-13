import './helpers/test-env.js';
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import User from '../src/models/User.js';
import Member from '../src/models/Member.js';
import SavingsDue from '../src/models/SavingsDue.js';
import Notification from '../src/models/Notification.js';
import AuditLog from '../src/models/AuditLog.js';
import SavingsSettings from '../src/models/SavingsSettings.js';
import {
  getSavingsSettings,
  getSavingsSettingsHistory,
  updateSavingsSettings,
} from '../src/services/savings-settings.service.js';
import {
  ensureSavingsDue,
  generateDuesForPeriod,
  refreshOverdueDues,
} from '../src/services/savings.service.js';
import { monthlyDueDate, syncMonthlyDue } from '../src/services/monthly-savings.service.js';
import { hashPassword } from '../src/utils/password.js';

let mongoServer;
let admin;

const baseMember = (overrides = {}) => ({
  code: `SNN-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
  fullName: 'Settings Test Member',
  nid: String(Date.now()) + Math.floor(Math.random() * 1000),
  phone: `017${String(Math.floor(Math.random() * 100000000)).padStart(8, '0')}`,
  status: 'active',
  ...overrides,
});

// Current year for test payloads
const TEST_YEAR = new Date().getFullYear();
const NEXT_YEAR = TEST_YEAR + 1;

before(async () => {
  mongoServer = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });
  await mongoose.connect(mongoServer.getUri());

  admin = await User.create({
    name: 'Settings Admin',
    email: 'settings.admin@test.local',
    phone: '01700000999',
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
    SavingsSettings.deleteMany({}),
    SavingsDue.deleteMany({}),
    Notification.deleteMany({}),
    AuditLog.deleteMany({}),
    Member.deleteMany({}),
  ]);
});

describe('savings settings - strict immutability', () => {
  test('returns null when no settings exist for a year', async () => {
    const settings = await getSavingsSettings(TEST_YEAR);
    assert.equal(settings, null, 'expected null when no config exists');
  });

  test('creates new settings for a year and marks it active', async () => {
    const created = await updateSavingsSettings(
      {
        year: TEST_YEAR,
        monthlyPrincipalPaisa: 1200000,
        halfYearlyPrincipalPaisa: 6000000,
        monthlyDueDay: 25,
        lateFeePercent: 7.5,
      },
      admin,
      null,
    );

    assert.equal(created.year, TEST_YEAR);
    assert.equal(created.status, 'active');
    assert.equal(created.monthlyPrincipalPaisa, 1200000);
    assert.equal(created.monthlyDueDay, 25);
    assert.equal(created.lateFeePercent, 7.5);

    const audit = await AuditLog.findOne({ action: 'savings_settings.created' }).lean();
    assert.ok(audit, 'expected a settings audit entry');
    assert.equal(audit.before, null);
    assert.equal(audit.after.year, TEST_YEAR);
    assert.equal(audit.after.status, 'active');
  });

  test('rejects creating settings for a year that already has a config (409 Conflict)', async () => {
    // First create
    await updateSavingsSettings(
      {
        year: TEST_YEAR,
        monthlyPrincipalPaisa: 1200000,
        halfYearlyPrincipalPaisa: 6000000,
        monthlyDueDay: 25,
        lateFeePercent: 7.5,
      },
      admin,
      null,
    );

    // Attempt to create again for same year - should fail
    await assert.rejects(
      () => updateSavingsSettings(
        {
          year: TEST_YEAR,
          monthlyPrincipalPaisa: 1500000,
          halfYearlyPrincipalPaisa: 7000000,
          monthlyDueDay: 28,
          lateFeePercent: 10,
        },
        admin,
        null,
      ),
      (error) => error.code === 'CONFIG_YEAR_EXISTS',
      'expected 409 conflict for existing year'
    );
  });

  test('creating a new year deactivates previous active config', async () => {
    // Create config for TEST_YEAR
    const first = await updateSavingsSettings(
      {
        year: TEST_YEAR,
        monthlyPrincipalPaisa: 1000000,
        halfYearlyPrincipalPaisa: 5000000,
        monthlyDueDay: 20,
        lateFeePercent: 5,
      },
      admin,
      null,
    );
    assert.equal(first.status, 'active');

    // Create config for NEXT_YEAR
    const second = await updateSavingsSettings(
      {
        year: NEXT_YEAR,
        monthlyPrincipalPaisa: 1200000,
        halfYearlyPrincipalPaisa: 6000000,
        monthlyDueDay: 25,
        lateFeePercent: 7.5,
      },
      admin,
      null,
    );
    assert.equal(second.status, 'active');
    assert.equal(second.year, NEXT_YEAR);

    // Verify first is now inactive
    const firstReloaded = await SavingsSettings.findById(first._id).lean();
    assert.equal(firstReloaded.status, 'inactive');
    assert.ok(firstReloaded.deactivatedAt instanceof Date);

    // Verify second is active
    const secondReloaded = await SavingsSettings.findById(second._id).lean();
    assert.equal(secondReloaded.status, 'active');
  });

  test('rejects invalid due day', async () => {
    await assert.rejects(
      () => updateSavingsSettings({ year: TEST_YEAR, monthlyDueDay: 31 }, admin, null),
      /due day/i,
    );
  });

  test('new dues use the configured due day and principal from year-matched config', async () => {
    await updateSavingsSettings(
      { year: TEST_YEAR, monthlyPrincipalPaisa: 1100000, monthlyDueDay: 25 },
      admin,
      null,
    );
    const member = await Member.create(baseMember());

    const due = await ensureSavingsDue(member._id, 'monthly', `${TEST_YEAR}-01`, admin, null, {
      notify: false,
    });

    assert.equal(due.principalPaisa, 1100000);
    assert.equal(due.dueDate.getDate(), 25);
    assert.equal(due.lateFeePercent, 5);
  });

  test('monthlyDueDate creates due date with custom due day', async () => {
    const dueDate = monthlyDueDate('2030-04', 25);
    assert.equal(dueDate.toISOString(), '2030-04-25T17:59:59.999Z');
    assert.equal(dueDate.getDate(), 25);
  });

  test('getSavingsSettings returns latest active when no year specified', async () => {
    await updateSavingsSettings(
      { year: TEST_YEAR, monthlyPrincipalPaisa: 1000000, halfYearlyPrincipalPaisa: 5000000, monthlyDueDay: 20, lateFeePercent: 5 },
      admin,
      null,
    );
    await updateSavingsSettings(
      { year: NEXT_YEAR, monthlyPrincipalPaisa: 1200000, halfYearlyPrincipalPaisa: 6000000, monthlyDueDay: 25, lateFeePercent: 7.5 },
      admin,
      null,
    );

    const settings = await getSavingsSettings();
    assert.equal(settings.year, NEXT_YEAR);
    assert.equal(settings.status, 'active');
  });

  test('getSavingsSettingsHistory returns all configs sorted newest-first', async () => {
    await updateSavingsSettings(
      { year: TEST_YEAR, monthlyPrincipalPaisa: 1000000, halfYearlyPrincipalPaisa: 5000000, monthlyDueDay: 20, lateFeePercent: 5 },
      admin,
      null,
    );
    await updateSavingsSettings(
      { year: NEXT_YEAR, monthlyPrincipalPaisa: 1200000, halfYearlyPrincipalPaisa: 6000000, monthlyDueDay: 25, lateFeePercent: 7.5 },
      admin,
      null,
    );

    const history = await getSavingsSettingsHistory();
    assert.equal(history.length, 2);
    assert.equal(history[0].year, NEXT_YEAR);
    assert.equal(history[1].year, TEST_YEAR);
    assert.equal(history[0].status, 'active');
    assert.equal(history[1].status, 'inactive');
  });
});

describe('due generation with year-matched config', () => {
  // Use NEXT_YEAR for future half-yearly period (valid year)
  const FUTURE_YEAR = NEXT_YEAR;
  const FUTURE_HALF = `${FUTURE_YEAR}-H1`;

  test('generates one due per active member and is idempotent', async () => {
    await updateSavingsSettings(
      { year: FUTURE_YEAR, monthlyPrincipalPaisa: 1000000, halfYearlyPrincipalPaisa: 5000000, monthlyDueDay: 20, lateFeePercent: 5 },
      admin,
      null,
    );
    const activeA = await Member.create(baseMember());
    const activeB = await Member.create(baseMember());
    await Member.create(baseMember({ status: 'inactive' }));

    const first = await generateDuesForPeriod('half_yearly', FUTURE_HALF, admin, null, {
      notify: false,
    });
    const second = await generateDuesForPeriod('half_yearly', FUTURE_HALF, admin, null, {
      notify: false,
    });

    assert.equal(first.length, 2);
    assert.equal(second.length, 2);
    assert.equal(await SavingsDue.countDocuments({ period: FUTURE_HALF }), 2);
    const members = await SavingsDue.find({ period: FUTURE_HALF }).distinct('member');
    assert.deepEqual(
      members.map(String).sort(),
      [String(activeA._id), String(activeB._id)].sort(),
    );
  });

  test('notifies linked member users when a due is generated', async () => {
    await updateSavingsSettings(
      { year: FUTURE_YEAR, monthlyPrincipalPaisa: 1000000, halfYearlyPrincipalPaisa: 5000000, monthlyDueDay: 20, lateFeePercent: 5 },
      admin,
      null,
    );
    const member = await Member.create(baseMember());
    await User.create({
      name: 'Linked Member',
      email: 'linked.member@test.local',
      phone: '01711112222',
      role: 'member',
      passwordHash: await hashPassword('Member@12345'),
      isActive: true,
      status: 'active',
      memberId: member._id,
    });

    await generateDuesForPeriod('half_yearly', FUTURE_HALF, admin, null, { notify: true });

    const notification = await Notification.findOne({
      type: 'due_generated',
      user: { $exists: true },
    }).lean();
    assert.ok(notification, 'expected a due_generated notification');
    assert.match(notification.message, new RegExp(FUTURE_HALF));
  });

  test('notifies when a due becomes overdue with the late fee', async () => {
    // Create config for TEST_YEAR (past year for overdue test)
    await updateSavingsSettings(
      { year: TEST_YEAR, monthlyPrincipalPaisa: 1000000, halfYearlyPrincipalPaisa: 5000000, monthlyDueDay: 20, lateFeePercent: 5 },
      admin,
      null,
    );
    const member = await Member.create(baseMember());
    const linked = await User.create({
      name: 'Overdue Member',
      email: 'overdue.member@test.local',
      phone: '01711113333',
      role: 'member',
      passwordHash: await hashPassword('Member@12345'),
      isActive: true,
      status: 'active',
      memberId: member._id,
    });

    // Create a past half-yearly due manually (using TEST_YEAR which has config)
    const pastHalf = `${TEST_YEAR}-H1`;
    await SavingsDue.create({
      dueNo: `DUE-OVERDUE-${Date.now()}`,
      member: member._id,
      savingsType: 'half_yearly',
      period: pastHalf,
      principalPaisa: 5000000,
      lateFeePaisa: 0,
      totalDuePaisa: 5000000,
      lateFeePercent: 5,
      dueDate: new Date(`${TEST_YEAR}-07-01T00:00:00.000Z`),
      status: 'due',
      createdBy: admin._id,
    });

    // Refresh overdue with a future date - use year after TEST_YEAR to ensure it's past due
    const futureDate = new Date(`${NEXT_YEAR + 1}-01-01T00:00:00.000Z`);
    await refreshOverdueDues(futureDate, { notify: true });

    const notification = await Notification.findOne({
      type: 'due_overdue',
      user: linked._id,
    }).lean();
    assert.ok(notification, 'expected an overdue notification');
    assert.match(notification.message, /250,000|250000|late fee/i);
  });
});

describe('savings start period with strict immutability', () => {
  const RATE_FIELDS = {
    monthlyPrincipalPaisa: 1200000,
    halfYearlyPrincipalPaisa: 6000000,
    monthlyDueDay: 20,
    lateFeePercent: 5,
  };

  test('first save stores the month and a roster cutoff', async () => {
    const settings = await updateSavingsSettings(
      { year: TEST_YEAR, ...RATE_FIELDS, savingsStartPeriod: '2025-10' },
      admin,
      null,
    );
    assert.equal(settings.savingsStartPeriod, '2025-10');
    assert.ok(settings.savingsStartConfiguredAt instanceof Date);
  });

  test('changing or re-saving the month keeps the original cutoff', async () => {
    const first = await updateSavingsSettings(
      { year: TEST_YEAR, ...RATE_FIELDS, savingsStartPeriod: '2025-10' },
      admin,
      null,
    );
    const cutoff = first.savingsStartConfiguredAt.getTime();

    const same = await updateSavingsSettings(
      { year: TEST_YEAR, savingsStartPeriod: '2025-10' },
      admin,
      null,
    );
    assert.equal(same.savingsStartConfiguredAt.getTime(), cutoff);

    const changed = await updateSavingsSettings(
      { year: TEST_YEAR, savingsStartPeriod: '2025-01' },
      admin,
      null,
    );
    assert.equal(changed.savingsStartPeriod, '2025-01');
    assert.equal(changed.savingsStartConfiguredAt.getTime(), cutoff);
  });

  test('clearing removes the month and the cutoff; re-setting takes a new cutoff', async () => {
    await updateSavingsSettings(
      { year: TEST_YEAR, ...RATE_FIELDS, savingsStartPeriod: '2025-10' },
      admin,
      null,
    );
    const cleared = await updateSavingsSettings(
      { year: TEST_YEAR, savingsStartPeriod: null },
      admin,
      null,
    );
    assert.equal(cleared.savingsStartPeriod, null);
    assert.equal(cleared.savingsStartConfiguredAt, null);

    const again = await updateSavingsSettings(
      { year: TEST_YEAR, savingsStartPeriod: '2025-11' },
      admin,
      null,
    );
    assert.ok(again.savingsStartConfiguredAt instanceof Date);
  });

  test('rejects malformed, pre-2000 and future months', async () => {
    for (const value of ['2025-13', '25-10', '2025-1', '1999-12', '2999-01']) {
      await assert.rejects(
        () => updateSavingsSettings({ year: TEST_YEAR, savingsStartPeriod: value }, admin, null),
        (error) => error.code === 'INVALID_START_PERIOD',
        `expected ${value} to be rejected`,
      );
    }
  });

  test('audits the start month before and after', async () => {
    await updateSavingsSettings(
      { year: TEST_YEAR, ...RATE_FIELDS, savingsStartPeriod: '2025-10' },
      admin,
      null,
    );
    const audit = await AuditLog.findOne({ action: 'savings_settings.updated' })
      .sort({ at: -1 })
      .lean();
    assert.equal(audit.before.savingsStartPeriod, null);
    assert.equal(audit.after.savingsStartPeriod, '2025-10');
    assert.ok(audit.after.savingsStartConfiguredAt);
  });

  test('a manual-entry-only actor may set the month but not a rate', async () => {
    const manualActor = {
      _id: admin._id,
      role: 'custom_manual',
      permissions: ['savings.view', 'savings.manual_entry_all'],
    };
    const settings = await updateSavingsSettings(
      { year: TEST_YEAR, savingsStartPeriod: '2025-10' },
      manualActor,
      null,
    );
    assert.equal(settings.savingsStartPeriod, '2025-10');

    await assert.rejects(
      () => updateSavingsSettings(
        { year: TEST_YEAR, ...RATE_FIELDS, savingsStartPeriod: '2025-10' },
        manualActor,
        null,
      ),
      (error) => error.code === 'RATE_CONFIG_PERMISSION_REQUIRED',
    );
  });
});