import './helpers/test-env.js';
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import User from '../src/models/User.js';
import Member from '../src/models/Member.js';
import SavingsDue from '../src/models/SavingsDue.js';
import SavingsSettings from '../src/models/SavingsSettings.js';
import SavingsAccount from '../src/models/SavingsAccount.js';
import { periodOf } from '../src/services/monthly-savings.service.js';
import { hashPassword } from '../src/utils/password.js';
import { createManualSavingsEntry } from '../src/services/savings.service.js';
import { ensureChartOfAccounts } from '../src/services/ledger.service.js';

const NOW = new Date('2026-12-10T06:00:00.000Z');
const CURRENT = periodOf(NOW);
const PAST = `${Math.floor((NOW.getFullYear() * 12 + (NOW.getMonth()) - 2) / 12)}-${String(((NOW.getMonth()) - 2) % 12 + 1).padStart(2, '0')}`;
const PAST_DATE = `${PAST}-15`;

function shiftPeriod(period, delta) {
  const [year, month] = period.split('-').map(Number);
  const index = year * 12 + (month - 1) + delta;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
}

let mongoServer;
let admin;
let staffActor;

before(async () => {
  mongoServer = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });
  await mongoose.connect(mongoServer.getUri());

  await ensureChartOfAccounts();

  admin = await User.create({
    name: 'Manual Entry Test Admin',
    email: 'manual.entry@test.local',
    phone: '01700000444',
    role: 'super_admin',
    passwordHash: await hashPassword('Admin@12345'),
    isActive: true,
    status: 'active',
  });

  staffActor = {
    ...admin.toObject(),
    permissions: ['savings.manual_entry_all', 'savings.configure'],
  };
});

after(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

beforeEach(async () => {
  await Promise.all([
    SavingsDue.deleteMany({}),
    SavingsSettings.deleteMany({}),
    SavingsAccount.deleteMany({}),
    Member.deleteMany({}),
  ]);
});

test('a monthly manual entry always has zero late fee (no waiver needed)', async () => {
  const member = await Member.create({
    code: 'SNN-TEST',
    fullName: 'Test Member',
    nid: String(Date.now()) + Math.floor(Math.random() * 1000),
    phone: '01700000001',
    status: 'active',
    joinDate: new Date('2024-01-01'),
  });
  await SavingsAccount.create({
    accountNo: 'SA-' + String(Date.now()).slice(-6),
    member: member._id,
    type: 'general',
    balancePaisa: 0,
    status: 'active',
  });

  const result = await createManualSavingsEntry({
    memberId: String(member._id),
    savingsType: 'monthly',
    period: PAST,
    amount: 1,
    isCustomAmount: true,
    method: 'bkash',
    paidAt: PAST_DATE,
    waiveLateFee: true, // ignored for manual entries
  }, staffActor, null);

  // Manual entries always have zero late fee
  assert.equal(result.due.lateFeePaisa, 0);
  assert.equal(result.due.lateFeeWaived, false); // no waiver needed for manual entries
  assert.equal(result.due.lateFeeWaivedPaisa, 0);
  assert.equal(result.payment.amountPaisa, 1000000); // principal only
});

test('a monthly manual entry without waiver flag still has zero late fee', async () => {
  const member = await Member.create({
    code: 'SNN-TEST2',
    fullName: 'Test Member 2',
    nid: String(Date.now()) + Math.floor(Math.random() * 1000),
    phone: '01700000002',
    status: 'active',
    joinDate: new Date('2024-01-01'),
  });
  await SavingsAccount.create({
    accountNo: 'SA-' + String(Date.now()).slice(-6),
    member: member._id,
    type: 'general',
    balancePaisa: 0,
    status: 'active',
  });

  const result = await createManualSavingsEntry({
    memberId: String(member._id),
    savingsType: 'monthly',
    period: PAST,
    method: 'bkash',
    paidAt: PAST_DATE,
  }, admin, null);
  // Manual entries always have zero late fee regardless of waiveLateFee flag
  assert.equal(result.due.lateFeePaisa, 0);
  assert.equal(result.due.lateFeeWaived, false);
  assert.equal(result.payment.amountPaisa, 1000000); // principal only
});

test('a waiver on a non-monthly entry is rejected', async () => {
  const member = await Member.create({
    code: 'SNN-TEST3',
    fullName: 'Test Member 3',
    nid: String(Date.now()) + Math.floor(Math.random() * 1000),
    phone: '01700000003',
    status: 'active',
    joinDate: new Date('2024-01-01'),
  });

  await assert.rejects(
    () => createManualSavingsEntry({
      memberId: String(member._id),
      savingsType: 'half_yearly',
      period: '2026-H1',
      amount: 50000,
      method: 'cash',
      waiveLateFee: true,
    }, admin, null),
    (error) => error.code === 'WAIVER_NOT_ALLOWED',
  );
});

test('a future payment date is rejected', async () => {
  const member = await Member.create({
    code: 'SNN-TEST4',
    fullName: 'Test Member 4',
    nid: String(Date.now()) + Math.floor(Math.random() * 1000),
    phone: '01700000004',
    status: 'active',
    joinDate: new Date('2024-01-01'),
  });

  await assert.rejects(
    () => createManualSavingsEntry({
      memberId: String(member._id),
      savingsType: 'monthly',
      period: PAST,
      method: 'cash',
      paidAt: `${shiftPeriod(CURRENT, 1)}-15`,
    }, admin, null),
    (error) => error.code === 'INVALID_PAYMENT_DATE',
  );
});

test('a payment date before the period is rejected', async () => {
  const member = await Member.create({
    code: 'SNN-TEST5',
    fullName: 'Test Member 5',
    nid: String(Date.now()) + Math.floor(Math.random() * 1000),
    phone: '01700000005',
    status: 'active',
    joinDate: new Date('2024-01-01'),
  });

  await assert.rejects(
    () => createManualSavingsEntry({
      memberId: String(member._id),
      savingsType: 'monthly',
      period: PAST,
      method: 'cash',
      paidAt: `${shiftPeriod(PAST, -1)}-28`,
    }, admin, null),
    (error) => error.code === 'INVALID_PAYMENT_DATE',
  );
});

test('an already-paid month is rejected', async () => {
  const member = await Member.create({
    code: 'SNN-TEST6',
    fullName: 'Test Member 6',
    nid: String(Date.now()) + Math.floor(Math.random() * 1000),
    phone: '01700000006',
    status: 'active',
    joinDate: new Date('2024-01-01'),
  });
  await SavingsAccount.create({
    accountNo: 'SA-' + String(Date.now()).slice(-6),
    member: member._id,
    type: 'general',
    balancePaisa: 0,
    status: 'active',
  });

  await createManualSavingsEntry({
    memberId: String(member._id),
    savingsType: 'monthly',
    period: PAST,
    method: 'bkash',
  }, admin, null);
  await assert.rejects(
    () => createManualSavingsEntry({
      memberId: String(member._id),
      savingsType: 'monthly',
      period: PAST,
      method: 'bkash',
    }, admin, null),
    (error) => error.code === 'DUPLICATE_MONTHLY_ENTRY',
  );
});