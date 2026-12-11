import './helpers/test-env.js';
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import app from '../src/app.js';
import User from '../src/models/User.js';
import Member from '../src/models/Member.js';
import SavingsAccount from '../src/models/SavingsAccount.js';
import SavingsDue from '../src/models/SavingsDue.js';
import Payment from '../src/models/Payment.js';
import SavingsTransaction from '../src/models/SavingsTransaction.js';
import JournalEntry from '../src/models/JournalEntry.js';
import SavingsSettings from '../src/models/SavingsSettings.js';
import { ensureChartOfAccounts } from '../src/services/ledger.service.js';
import { signAccessToken } from '../src/utils/jwt.js';
import { hashPassword } from '../src/utils/password.js';
import { currentMonthlyPeriod } from '../src/services/savings.service.js';
import { paySavingsDue, verifyPayment } from '../src/services/savings.service.js';

let mongoServer;
let admin;
let adminToken;
let member;
let memberToken;
let otherMember;
let otherToken;

const withAuth = (req, token) =>
  req.set('Authorization', `Bearer ${token}`).set('X-Requested-With', 'XMLHttpRequest');

const PAST_DATE = new Date('2025-11-18T06:00:00.000Z');
const PERIOD = '2025-11';

before(async () => {
  mongoServer = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });
  await mongoose.connect(mongoServer.getUri());
  await ensureChartOfAccounts();

  admin = await User.create({
    name: 'Date Test Admin',
    email: 'date.admin@test.local',
    phone: '01700000111',
    role: 'super_admin',
    passwordHash: await hashPassword('Admin@12345'),
    isActive: true,
    status: 'active',
  });
  adminToken = signAccessToken(admin);

  // Member whose joinDate is the first day of the current Dhaka month
  const now = new Date('2026-12-10T06:00:00.000Z');
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const get = (type) => Number(parts.find((p) => p.type === type)?.value);
  const joinDate = new Date(Date.UTC(get('year'), get('month') - 1, 1, 0, 0, 0, 0));

  member = await Member.create({
    code: 'SNN-MEM001',
    fullName: 'Date Test Member',
    nid: String(Date.now()) + Math.floor(Math.random() * 1000),
    phone: `017${String(Math.floor(Math.random() * 100000000)).padStart(8, '0')}`,
    status: 'active',
    joinDate,
  });
  const memberUser = await User.create({
    name: 'Date Test Member User',
    email: 'date.member@test.local',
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

  otherMember = await Member.create({
    code: 'SNN-OTHER',
    fullName: 'Other Member',
    nid: String(Date.now()) + Math.floor(Math.random() * 1000),
    phone: `017${String(Math.floor(Math.random() * 100000000)).padStart(8, '0')}`,
    status: 'active',
  });
  const otherUser = await User.create({
    name: 'Other Member User',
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
  ]);
});

describe('historical payment dates', () => {
  test('a historical paidAt lands on payment, due, transaction and journal', async () => {
    const due = await SavingsDue.create({
      dueNo: `DUE-DATE-${Date.now()}`,
      member: member._id,
      savingsType: 'monthly',
      period: PERIOD,
      principalPaisa: 1000000,
      lateFeePaisa: 0,
      lateFeePercent: 5,
      totalDuePaisa: 1000000,
      dueDate: new Date('2025-11-20T23:59:59.999+06:00'),
      status: 'overdue',
      createdBy: admin._id,
    });

    const result = await paySavingsDue(
      due._id,
      { amount: 10000, method: 'bkash' },
      admin,
      null,
      { paidAt: PAST_DATE },
    );

    assert.equal(result.payment.paidAt.toISOString(), PAST_DATE.toISOString());
    const storedDue = await SavingsDue.findById(due._id);
    assert.equal(storedDue.paidAt.toISOString(), PAST_DATE.toISOString());
    const txn = await SavingsTransaction.findById(result.transaction._id);
    assert.equal(txn.postedAt.toISOString(), PAST_DATE.toISOString());
    const entry = await JournalEntry.findOne({ sourceId: txn._id });
    assert.equal(entry.date.toISOString(), PAST_DATE.toISOString());
    assert.ok(entry.entryNo.startsWith(`JV-${new Date().getFullYear()}-`));
  });

  test('a pending cash entry keeps the historical date through approval', async () => {
    const due = await SavingsDue.create({
      dueNo: `DUE-DATE-${Date.now()}`,
      member: member._id,
      savingsType: 'monthly',
      period: PERIOD,
      principalPaisa: 1000000,
      lateFeePaisa: 0,
      lateFeePercent: 5,
      totalDuePaisa: 1000000,
      dueDate: new Date('2025-11-20T23:59:59.999+06:00'),
      status: 'overdue',
      createdBy: admin._id,
    });

    const result = await paySavingsDue(
      due._id,
      { amount: 10000, method: 'cash' },
      admin,
      null,
      { paidAt: PAST_DATE },
    );
    assert.equal(result.payment.paidAt.toISOString(), PAST_DATE.toISOString());

    await verifyPayment(result.payment._id, { approved: true }, admin, null);
    const storedDue = await SavingsDue.findById(due._id);
    assert.equal(storedDue.paidAt.toISOString(), PAST_DATE.toISOString());
    const txn = await SavingsTransaction.findOne({ payment: result.payment._id });
    assert.equal(txn.postedAt.toISOString(), PAST_DATE.toISOString());
    const entry = await JournalEntry.findOne({ sourceId: txn._id });
    assert.equal(entry.date.toISOString(), PAST_DATE.toISOString());
  });
});