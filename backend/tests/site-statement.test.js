import './helpers/test-env.js';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import app from '../src/app.js';
import User from '../src/models/User.js';
import Role from '../src/models/Role.js';
import Member from '../src/models/Member.js';
import SavingsAccount from '../src/models/SavingsAccount.js';
import SavingsTransaction from '../src/models/SavingsTransaction.js';
import SavingsDue from '../src/models/SavingsDue.js';
import Expense from '../src/models/Expense.js';
import Payment from '../src/models/Payment.js';
import { DEFAULT_SYSTEM_ROLES } from '../src/config/constants.js';
import { signAccessToken } from '../src/utils/jwt.js';
import { hashPassword } from '../src/utils/password.js';

let mongoServer;
const tokens = {};

async function memberByCode(code) {
  const member = await Member.findOne({ code }).lean();
  assert.ok(member, `expected test fixture member ${code} to exist`);
  return member;
}

const withAuth = (req, token) => req
  .set('Authorization', `Bearer ${token}`)
  .set('X-Requested-With', 'XMLHttpRequest');

const dhaka = (value) => new Date(`${value}+06:00`);

function binaryParser(res, callback) {
  const chunks = [];
  res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
  res.on('end', () => callback(null, Buffer.concat(chunks)));
}

function getExport(token, query) {
  return withAuth(
    request(app).get(`/api/reports/site-statement/export?${query}`),
    token,
  )
    .buffer(true)
    .parse(binaryParser);
}

function extractPdfText(buffer) {
  const raw = buffer.toString('latin1');
  const lines = [];
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match;
  while ((match = streamRegex.exec(raw)) !== null) {
    let content;
    try {
      content = zlib.inflateSync(Buffer.from(match[1], 'latin1')).toString('latin1');
    } catch {
      content = match[1];
    }
    const opRegex = /(\[[^\]]*\]|<[0-9A-Fa-f\s]+>|\((?:\\.|[^\\()])*\))\s*(?:TJ|Tj)/g;
    let op;
    while ((op = opRegex.exec(content)) !== null) {
      let text = '';
      const tokenRegex = /<([0-9A-Fa-f\s]+)>|\(((?:\\.|[^\\()])*)\)/g;
      let token;
      while ((token = tokenRegex.exec(op[1])) !== null) {
        if (token[1] !== undefined) {
          text += Buffer.from(token[1].replace(/\s+/g, ''), 'hex').toString('latin1');
        } else {
          text += token[2].replace(/\\([()\\])/g, '$1');
        }
      }
      if (text) lines.push(text);
    }
  }
  return lines.join('\n');
}

let userSeq = 0;
async function createUser(role, name) {
  userSeq += 1;
  const user = await User.create({
    name,
    email: `site.statement.${userSeq}.${Date.now()}@test.local`,
    phone: `018${String(10000000 + userSeq).padStart(8, '0')}`,
    role,
    passwordHash: await hashPassword('Test@12345'),
    isActive: true,
    status: 'active',
  });
  return signAccessToken(user);
}

before(async () => {
  mongoServer = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });
  await mongoose.connect(mongoServer.getUri());

  await Role.create(DEFAULT_SYSTEM_ROLES);
  for (const roleName of ['Admin', 'admin', 'aDmIn', 'custom_staff']) {
    await Role.create({
      name: roleName,
      description: `Custom ${roleName} role`,
      isSystemLocked: false,
      permissions: [],
    });
  }

  tokens.superAdmin = await createUser('super_admin', 'Super Admin');
  tokens.adminTitleCase = await createUser('Admin', 'Custom Admin Title');
  tokens.adminLowerCase = await createUser('admin', 'Custom Admin Lower');
  tokens.adminMixedCase = await createUser('aDmIn', 'Custom Admin Mixed');
  tokens.treasurer = await createUser('treasurer', 'Treasurer');
  tokens.president = await createUser('president', 'President');
  tokens.generalSecretary = await createUser('general_secretary', 'General Secretary');
  tokens.member = await createUser('member', 'Member');
  tokens.customStaff = await createUser('custom_staff', 'Custom Staff');

  const admin = await User.findOne({ role: 'super_admin' }).lean();

  const memberA = await Member.create({
    code: 'SNN-SA01',
    fullName: 'Statement Member One',
    nid: '90000000000000001',
    phone: '01911111111',
    status: 'active',
  });
  const memberB = await Member.create({
    code: 'SNN-SA02',
    fullName: 'Statement Member Two',
    nid: '90000000000000002',
    phone: '01911111112',
    status: 'active',
  });
  const accountA = await SavingsAccount.create({
    accountNo: 'ACC-SA01',
    member: memberA._id,
    type: 'general',
    status: 'active',
  });

  const [
    txnStart,
    txnWithdraw,
    txnEnd,
    txnPending,
    txnOut,
    txnDeleted,
    txnCreated,
  ] = await SavingsTransaction.create([
    {
      txnNo: 'TXN-SA-START',
      member: memberA._id,
      account: accountA._id,
      type: 'deposit',
      amountPaisa: 100000,
      method: 'cash',
      status: 'posted',
      postedAt: dhaka('2026-01-01T00:00:00'),
      receiptNo: 'RCP-SA-START',
      note: 'Opening deposit',
      createdBy: admin._id,
    },
    {
      txnNo: 'TXN-SA-WITHDRAW',
      member: memberB._id,
      account: accountA._id,
      type: 'withdrawal',
      amountPaisa: 25000,
      method: 'bank_transfer',
      status: 'posted',
      postedAt: dhaka('2026-06-15T12:00:00'),
      receiptNo: 'RCP-SA-WD',
      note: 'Cash withdrawal',
      createdBy: admin._id,
    },
    {
      txnNo: 'TXN-SA-END',
      member: memberA._id,
      account: accountA._id,
      type: 'deposit',
      amountPaisa: 50000,
      method: 'bkash',
      status: 'posted',
      postedAt: dhaka('2026-12-31T23:59:59.999'),
      receiptNo: 'RCP-SA-END',
      note: 'Year end deposit',
      createdBy: admin._id,
    },
    {
      txnNo: 'TXN-SA-PENDING',
      member: memberA._id,
      account: accountA._id,
      type: 'deposit',
      amountPaisa: 7000,
      method: 'bkash',
      status: 'pending_approval',
      postedAt: dhaka('2026-03-01T12:00:00'),
      note: 'Pending deposit',
      createdBy: admin._id,
    },
    {
      txnNo: 'TXN-SA-OUT',
      member: memberA._id,
      account: accountA._id,
      type: 'deposit',
      amountPaisa: 99900,
      method: 'cash',
      status: 'posted',
      postedAt: dhaka('2025-12-31T23:59:59'),
      note: 'Previous year',
      createdBy: admin._id,
    },
    {
      txnNo: 'TXN-SA-DEL',
      member: memberA._id,
      account: accountA._id,
      type: 'deposit',
      amountPaisa: 44400,
      method: 'cash',
      status: 'posted',
      postedAt: dhaka('2026-04-01T12:00:00'),
      note: 'Soft deleted',
      createdBy: admin._id,
    },
    {
      txnNo: 'TXN-SA-CREATED',
      member: memberB._id,
      account: accountA._id,
      type: 'deposit',
      amountPaisa: 20000,
      method: 'cash',
      status: 'posted',
      postedAt: null,
      note: 'Uses createdAt',
      createdBy: admin._id,
    },
  ]);

  await SavingsTransaction.collection.updateOne(
    { _id: txnStart._id },
    { $set: { createdAt: dhaka('2025-12-31T10:00:00') } },
  );
  await SavingsTransaction.collection.updateOne(
    { _id: txnOut._id },
    { $set: { createdAt: dhaka('2026-06-01T10:00:00') } },
  );
  await SavingsTransaction.collection.updateOne(
    { _id: txnCreated._id },
    { $set: { createdAt: dhaka('2026-07-01T10:00:00') } },
  );
  await SavingsTransaction.collection.updateOne(
    { _id: txnDeleted._id },
    { $set: { deletedAt: dhaka('2026-06-01T10:00:00') } },
  );

  const [duePaid, dueDue, dueOverdue, dueCancelled, dueOut, dueDeleted] = await SavingsDue.create([
    {
      dueNo: 'DUE-SA-PAID',
      member: memberA._id,
      savingsType: 'monthly',
      period: '2026-01',
      principalPaisa: 95000,
      lateFeePaisa: 5000,
      totalDuePaisa: 100000,
      dueDate: dhaka('2026-02-01T12:00:00'),
      status: 'paid',
      paidAt: dhaka('2026-02-05T12:00:00'),
      createdBy: admin._id,
    },
    {
      dueNo: 'DUE-SA-DUE',
      member: memberA._id,
      savingsType: 'monthly',
      period: '2026-02',
      principalPaisa: 60000,
      totalDuePaisa: 60000,
      dueDate: dhaka('2026-03-01T12:00:00'),
      status: 'due',
      createdBy: admin._id,
    },
    {
      dueNo: 'DUE-SA-OVERDUE',
      member: memberB._id,
      savingsType: 'half_yearly',
      period: '2026-H1',
      principalPaisa: 35000,
      lateFeePaisa: 5000,
      totalDuePaisa: 40000,
      dueDate: dhaka('2026-04-01T12:00:00'),
      status: 'overdue',
      createdBy: admin._id,
    },
    {
      dueNo: 'DUE-SA-CANCELLED',
      member: memberA._id,
      savingsType: 'monthly',
      period: '2026-04',
      principalPaisa: 30000,
      totalDuePaisa: 30000,
      dueDate: dhaka('2026-05-01T12:00:00'),
      status: 'cancelled',
      createdBy: admin._id,
    },
    {
      dueNo: 'DUE-SA-OUT',
      member: memberA._id,
      savingsType: 'monthly',
      period: '2025-12',
      principalPaisa: 99000,
      totalDuePaisa: 99000,
      dueDate: dhaka('2025-12-31T23:59:59'),
      status: 'due',
      createdBy: admin._id,
    },
    {
      dueNo: 'DUE-SA-DEL',
      member: memberA._id,
      savingsType: 'monthly',
      period: '2026-06',
      principalPaisa: 77000,
      totalDuePaisa: 77000,
      dueDate: dhaka('2026-06-01T12:00:00'),
      status: 'due',
      createdBy: admin._id,
    },
  ]);

  await SavingsDue.collection.updateOne(
    { _id: dueDeleted._id },
    { $set: { deletedAt: dhaka('2026-06-02T10:00:00') } },
  );

  const [expenseApproved, expensePending, expenseRejected, expenseCreated, expenseOut, expenseDeleted] = await Expense.create([
    {
      expenseNo: 'EXP-SA-APPROVED',
      title: 'Electricity Bill',
      category: 'Utilities',
      amountPaisa: 45000,
      payee: 'DESCO',
      paymentMethod: 'bank_transfer',
      status: 'approved',
      expenseDate: dhaka('2026-02-10T12:00:00'),
      createdBy: admin._id,
    },
    {
      expenseNo: 'EXP-SA-PENDING',
      title: 'Office Supplies',
      category: 'Admin',
      amountPaisa: 15000,
      status: 'pending_treasurer',
      expenseDate: dhaka('2026-03-10T12:00:00'),
      createdBy: admin._id,
    },
    {
      expenseNo: 'EXP-SA-REJECTED',
      title: 'Rejected Claim',
      category: 'Admin',
      amountPaisa: 9000,
      status: 'rejected',
      expenseDate: dhaka('2026-04-10T12:00:00'),
      createdBy: admin._id,
    },
    {
      expenseNo: 'EXP-SA-CREATED',
      title: 'Refreshments',
      category: 'Food',
      amountPaisa: 5000,
      status: 'approved',
      expenseDate: null,
      createdBy: admin._id,
    },
    {
      expenseNo: 'EXP-SA-OUT',
      title: 'Previous Year Expense',
      category: 'Admin',
      amountPaisa: 66000,
      status: 'approved',
      expenseDate: dhaka('2025-12-31T23:59:59'),
      createdBy: admin._id,
    },
    {
      expenseNo: 'EXP-SA-DEL',
      title: 'Deleted Expense',
      category: 'Admin',
      amountPaisa: 88000,
      status: 'approved',
      expenseDate: dhaka('2026-06-15T12:00:00'),
      createdBy: admin._id,
    },
  ]);

  await Expense.collection.updateOne(
    { _id: expenseCreated._id },
    { $set: { createdAt: dhaka('2026-05-05T10:00:00') } },
  );
  await Expense.collection.updateOne(
    { _id: expenseOut._id },
    { $set: { createdAt: dhaka('2026-06-01T10:00:00') } },
  );
  await Expense.collection.updateOne(
    { _id: expenseDeleted._id },
    { $set: { deletedAt: dhaka('2026-06-20T10:00:00') } },
  );

  const [paymentConfirmed, paymentPending, paymentFailed, paymentCreated, paymentOut, paymentDeleted] = await Payment.create([
    {
      paymentNo: 'PAY-SA-CONFIRMED',
      receiptNo: 'RCP-SA-PAY1',
      member: memberA._id,
      method: 'bkash',
      amountPaisa: 100000,
      status: 'confirmed',
      paidAt: dhaka('2026-02-10T12:00:00'),
      providerRef: 'BK-SA-1',
      createdBy: admin._id,
    },
    {
      paymentNo: 'PAY-SA-PENDING',
      member: memberA._id,
      method: 'cash',
      amountPaisa: 20000,
      status: 'pending',
      paidAt: dhaka('2026-03-10T12:00:00'),
      createdBy: admin._id,
    },
    {
      paymentNo: 'PAY-SA-FAILED',
      member: memberA._id,
      method: 'nagad',
      amountPaisa: 30000,
      status: 'failed',
      paidAt: dhaka('2026-04-10T12:00:00'),
      createdBy: admin._id,
    },
    {
      paymentNo: 'PAY-SA-CREATED',
      member: memberB._id,
      method: 'bank_transfer',
      amountPaisa: 5000,
      status: 'confirmed',
      paidAt: null,
      createdBy: admin._id,
    },
    {
      paymentNo: 'PAY-SA-OUT',
      member: memberA._id,
      method: 'cash',
      amountPaisa: 70000,
      status: 'confirmed',
      paidAt: dhaka('2025-12-31T23:59:59'),
      createdBy: admin._id,
    },
    {
      paymentNo: 'PAY-SA-DEL',
      member: memberA._id,
      method: 'cash',
      amountPaisa: 80000,
      status: 'confirmed',
      paidAt: dhaka('2026-06-20T12:00:00'),
      createdBy: admin._id,
    },
  ]);

  await Payment.collection.updateOne(
    { _id: paymentCreated._id },
    { $set: { createdAt: dhaka('2026-05-05T10:00:00') } },
  );
  await Payment.collection.updateOne(
    { _id: paymentOut._id },
    { $set: { createdAt: dhaka('2026-06-01T10:00:00') } },
  );
  await Payment.collection.updateOne(
    { _id: paymentDeleted._id },
    { $set: { deletedAt: dhaka('2026-06-25T10:00:00') } },
  );

  // Keep references used by future assertions discoverable without lint noise.
  assert.ok(dueDue && dueOverdue && dueCancelled && dueOut && duePaid);
  assert.ok(expenseApproved && expensePending && expenseRejected);
  assert.ok(paymentConfirmed && paymentPending && paymentFailed);
  assert.ok(txnWithdraw && txnEnd && txnPending);
});

after(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

describe('site statement access control', () => {
  test('allows super_admin and custom Admin role regardless of case or permission count', async () => {
    for (const key of ['superAdmin', 'adminTitleCase', 'adminLowerCase', 'adminMixedCase']) {
      const res = await getExport(tokens[key], 'year=2026&format=csv');
      assert.equal(res.status, 200, `${key}: ${res.text || ''}`);
      assert.match(res.headers['content-type'], /text\/csv/);
    }
  });

  test('rejects treasurer, president, general secretary, member and other custom roles with ROLE_NOT_ALLOWED', async () => {
    for (const key of ['treasurer', 'president', 'generalSecretary', 'member', 'customStaff']) {
      const res = await withAuth(
        request(app).get('/api/reports/site-statement/export?year=2026&format=csv'),
        tokens[key],
      );
      assert.equal(res.status, 403, `${key}: ${JSON.stringify(res.body)}`);
      assert.equal(res.body.error.code, 'ROLE_NOT_ALLOWED', key);
    }
  });

  test('requires authentication', async () => {
    const res = await request(app).get('/api/reports/site-statement/export?year=2026&format=csv');
    assert.equal(res.status, 401);
  });
});

describe('site statement validation', () => {
  const cases = [
    ['format=csv', 'MISSING_PERIOD'],
    ['from=2026-01-01&format=csv', 'INCOMPLETE_DATE_RANGE'],
    ['to=2026-01-31&format=csv', 'INCOMPLETE_DATE_RANGE'],
    ['year=abcd&format=csv', 'INVALID_YEAR'],
    ['year=99&format=csv', 'INVALID_YEAR'],
    ['from=2026-02-30&to=2026-03-01&format=csv', 'INVALID_DATE_RANGE'],
    ['from=2026-03-01&to=2026-02-01&format=csv', 'INVALID_DATE_RANGE'],
    ['year=2026&format=xlsx', 'UNSUPPORTED_FORMAT'],
    ['year=2026&format=csv&subject=budget', 'INVALID_SUBJECT'],
    ['year=2026&format=csv&memberId=not-an-id', 'INVALID_MEMBER_ID'],
  ];

  for (const [query, expectedCode] of cases) {
    test(`rejects "${query}" with ${expectedCode}`, async () => {
      const res = await withAuth(
        request(app).get(`/api/reports/site-statement/export?${query}`),
        tokens.superAdmin,
      );
      assert.equal(res.status, 400, JSON.stringify(res.body));
      assert.equal(res.body.error.code, expectedCode);
    });
  }

  test('returns MEMBER_NOT_FOUND for a missing member id', async () => {
    const res = await withAuth(
      request(app).get('/api/reports/site-statement/export?year=2026&format=csv&memberId=000000000000000000000000'),
      tokens.superAdmin,
    );
    assert.equal(res.status, 404, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'MEMBER_NOT_FOUND');
  });

  test('returns MEMBER_NOT_FOUND for a soft-deleted member id', async () => {
    const deletedMember = await Member.create({
      code: 'SNN-SA-DELETED',
      fullName: 'Deleted Statement Member',
      nid: '90000000000000099',
      phone: '01911111199',
      status: 'active',
    });
    const deleted = await withAuth(
      request(app).delete(`/api/records/members/${deletedMember._id}`),
      tokens.adminTitleCase,
    );
    assert.equal(deleted.status, 200, JSON.stringify(deleted.body));

    const res = await withAuth(
      request(app).get(`/api/reports/site-statement/export?year=2026&format=csv&memberId=${deletedMember._id}`),
      tokens.superAdmin,
    );
    assert.equal(res.status, 404, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'MEMBER_NOT_FOUND');
  });
});

describe('site statement export content', () => {
  test('year CSV includes Dhaka date boundaries, summary totals, detail sections and excludes out-of-range/soft-deleted rows', async () => {
    const res = await getExport(tokens.superAdmin, 'year=2026&format=csv');
    assert.equal(res.status, 200);
    assert.match(res.headers['content-type'], /text\/csv/);
    assert.match(
      res.headers['content-disposition'],
      /attachment; filename="site-statement-2026-01-01-to-2026-12-31\.csv"/,
    );

    const buffer = res.body;
    assert.ok(Buffer.isBuffer(buffer));
    assert.equal(buffer.subarray(0, 3).toString('hex'), 'efbbbf');

    const csv = buffer.toString('utf8');
    for (const expected of [
      'Period From,2026-01-01',
      'Period To,2026-12-31',
      'Savings Credit (BDT),1700.00',
      'Savings Debit (BDT),250.00',
      'Savings Net (BDT),1450.00',
      'Savings Posted Count,4',
      'Dues Billed (BDT),2000.00',
      'Dues Paid (BDT),1000.00',
      'Dues Outstanding (BDT),1000.00',
      'Approved Expenses (BDT),500.00',
      'Pending Expenses (BDT),150.00',
      'Confirmed Payments (BDT),1050.00',
      'Net Period Position (BDT),950.00',
      'Savings Transactions',
      'Savings Dues',
      'Expenses',
      'Payments',
      '2026-01-01,TXN-SA-START,SNN-SA01,Statement Member One,deposit,cash,1000.00,posted,RCP-SA-START,Opening deposit',
      '2026-12-31,TXN-SA-END,SNN-SA01,Statement Member One,deposit,bkash,500.00,posted,RCP-SA-END,Year end deposit',
      '2026-03-01,TXN-SA-PENDING,SNN-SA01,Statement Member One,deposit,bkash,70.00,pending_approval,,Pending deposit',
      '2026-07-01,TXN-SA-CREATED,SNN-SA02,Statement Member Two,deposit,cash,200.00,posted,,Uses createdAt',
      'DUE-SA-PAID',
      'DUE-SA-DUE',
      'DUE-SA-OVERDUE',
      'DUE-SA-CANCELLED',
      'EXP-SA-APPROVED',
      'EXP-SA-PENDING',
      'EXP-SA-CREATED',
      'PAY-SA-CONFIRMED',
      'PAY-SA-PENDING',
      'PAY-SA-FAILED',
      'PAY-SA-CREATED',
    ]) {
      assert.ok(csv.includes(expected), `expected CSV to include "${expected}"`);
    }

    for (const excluded of [
      'TXN-SA-OUT',
      'TXN-SA-DEL',
      'DUE-SA-OUT',
      'DUE-SA-DEL',
      'EXP-SA-OUT',
      'EXP-SA-DEL',
      'PAY-SA-OUT',
      'PAY-SA-DEL',
    ]) {
      assert.ok(!csv.includes(excluded), `expected CSV to exclude "${excluded}"`);
    }
  });

  test('date range CSV filters records and totals to the selected period', async () => {
    const res = await getExport(tokens.adminTitleCase, 'from=2026-02-01&to=2026-03-31&format=csv');
    assert.equal(res.status, 200);
    assert.match(
      res.headers['content-disposition'],
      /attachment; filename="site-statement-2026-02-01-to-2026-03-31\.csv"/,
    );

    const csv = res.body.toString('utf8');
    for (const expected of [
      'Period From,2026-02-01',
      'Period To,2026-03-31',
      'Savings Credit (BDT),0.00',
      'Savings Debit (BDT),0.00',
      'Savings Net (BDT),0.00',
      'Savings Posted Count,0',
      'Dues Billed (BDT),1600.00',
      'Dues Paid (BDT),1000.00',
      'Dues Outstanding (BDT),600.00',
      'Approved Expenses (BDT),450.00',
      'Pending Expenses (BDT),150.00',
      'Confirmed Payments (BDT),1000.00',
      'Net Period Position (BDT),-450.00',
      'TXN-SA-PENDING',
      'DUE-SA-PAID',
      'DUE-SA-DUE',
      'EXP-SA-APPROVED',
      'EXP-SA-PENDING',
      'PAY-SA-CONFIRMED',
      'PAY-SA-PENDING',
    ]) {
      assert.ok(csv.includes(expected), `expected range CSV to include "${expected}"`);
    }

    for (const excluded of [
      'TXN-SA-START',
      'TXN-SA-END',
      'TXN-SA-CREATED',
      'DUE-SA-OVERDUE',
      'DUE-SA-CANCELLED',
      'EXP-SA-REJECTED',
      'EXP-SA-CREATED',
      'PAY-SA-FAILED',
      'PAY-SA-CREATED',
    ]) {
      assert.ok(!csv.includes(excluded), `expected range CSV to exclude "${excluded}"`);
    }
  });

  test('single-day Dhaka range includes start boundary and excludes previous Dhaka day', async () => {
    const res = await getExport(tokens.superAdmin, 'from=2026-01-01&to=2026-01-01&format=csv');
    assert.equal(res.status, 200);
    const csv = res.body.toString('utf8');

    assert.ok(csv.includes('Savings Credit (BDT),1000.00'));
    assert.ok(csv.includes('Savings Posted Count,1'));
    assert.ok(csv.includes('TXN-SA-START'));
    assert.ok(!csv.includes('TXN-SA-OUT'));
  });

  test('PDF export returns a branded multi-section PDF with page footer', async () => {
    const res = await getExport(tokens.superAdmin, 'year=2026&format=pdf');
    assert.equal(res.status, 200);
    assert.match(res.headers['content-type'], /application\/pdf/);
    assert.match(
      res.headers['content-disposition'],
      /attachment; filename="site-statement-2026-01-01-to-2026-12-31\.pdf"/,
    );
    assert.equal(res.body.subarray(0, 4).toString(), '%PDF');

    const text = extractPdfText(res.body);
    for (const expected of [
      'Full-Site Financial Statement',
      'SUMMARY',
      'SAVINGS CREDIT',
      'SAVINGS DEBIT',
      'SAVINGS NET',
      'DUES BILLED',
      'DUES PAID',
      'DUES OUTSTANDING',
      'APPROVED EXPENSES',
      'PENDING EXPENSES',
      'CONFIRMED PAYMENTS',
      'NET PERIOD POSITION',
      'SAVINGS TRANSACTIONS',
      'SAVINGS DUES',
      'EXPENSES',
      'PAYMENTS',
      'TXN-SA-START',
      'TXN-SA-END',
      'DUE-SA-PAID',
      'EXP-SA-APPROVED',
      'PAY-SA-CONFIRMED',
      'Statement Member One',
      'Page 1 of',
    ]) {
      assert.ok(text.includes(expected), `expected PDF to include "${expected}"`);
    }

    for (const excluded of ['TXN-SA-OUT', 'TXN-SA-DEL', 'DUE-SA-DEL', 'EXP-SA-DEL', 'PAY-SA-DEL']) {
      assert.ok(!text.includes(excluded), `expected PDF to exclude "${excluded}"`);
    }
  });

  test('PDF is the default format when format is omitted', async () => {
    const res = await getExport(tokens.superAdmin, 'year=2026');
    assert.equal(res.status, 200);
    assert.match(res.headers['content-type'], /application\/pdf/);
    assert.equal(res.body.subarray(0, 4).toString(), '%PDF');
  });

  test('savings-only CSV exports only savings totals and transactions', async () => {
    const res = await getExport(tokens.superAdmin, 'year=2026&format=csv&subject=savings');
    assert.equal(res.status, 200, res.text || '');
    assert.match(
      res.headers['content-disposition'],
      /attachment; filename="site-statement-savings-2026-01-01-to-2026-12-31\.csv"/,
    );

    const csv = res.body.toString('utf8');
    for (const expected of [
      'Savings Statement',
      'Subject,Savings',
      'Member,All Members',
      'Savings Credit (BDT),1700.00',
      'Savings Debit (BDT),250.00',
      'Savings Net (BDT),1450.00',
      'Savings Posted Count,4',
      'Savings Transactions',
      'TXN-SA-START',
    ]) {
      assert.ok(csv.includes(expected), `expected savings CSV to include "${expected}"`);
    }
    for (const excluded of [
      'Dues Billed (BDT)',
      'Dues Paid (BDT)',
      'Dues Outstanding (BDT)',
      'Approved Expenses (BDT)',
      'Pending Expenses (BDT)',
      'Confirmed Payments (BDT)',
      'Net Period Position (BDT)',
      'Savings Dues',
      'Expenses',
      'Payments',
      'DUE-SA-PAID',
      'EXP-SA-APPROVED',
      'PAY-SA-CONFIRMED',
    ]) {
      assert.ok(!csv.includes(excluded), `expected savings CSV to exclude "${excluded}"`);
    }
  });

  test('dues, expenses and payments subjects each export only their own section and totals', async () => {
    const expectations = [
      {
        subject: 'dues',
        title: 'Dues Statement',
        included: [
          'Dues Billed (BDT),2000.00',
          'Dues Paid (BDT),1000.00',
          'Dues Outstanding (BDT),1000.00',
          'Savings Dues',
          'DUE-SA-PAID',
        ],
        excluded: [
          'Savings Credit (BDT)',
          'Approved Expenses (BDT)',
          'Confirmed Payments (BDT)',
          'Net Period Position (BDT)',
          'Savings Transactions',
          'TXN-SA-START',
          'EXP-SA-APPROVED',
          'PAY-SA-CONFIRMED',
        ],
      },
      {
        subject: 'expenses',
        title: 'Expenses Statement',
        included: [
          'Approved Expenses (BDT),500.00',
          'Pending Expenses (BDT),150.00',
          'Expenses',
          'EXP-SA-APPROVED',
        ],
        excluded: [
          'Savings Credit (BDT)',
          'Dues Billed (BDT)',
          'Confirmed Payments (BDT)',
          'Net Period Position (BDT)',
          'Savings Transactions',
          'Savings Dues',
          'Payments',
          'TXN-SA-START',
          'DUE-SA-PAID',
          'PAY-SA-CONFIRMED',
        ],
      },
      {
        subject: 'payments',
        title: 'Payments Statement',
        included: [
          'Confirmed Payments (BDT),1050.00',
          'Payments',
          'PAY-SA-CONFIRMED',
        ],
        excluded: [
          'Savings Credit (BDT)',
          'Dues Billed (BDT)',
          'Approved Expenses (BDT)',
          'Net Period Position (BDT)',
          'Savings Transactions',
          'Savings Dues',
          'Expenses',
          'TXN-SA-START',
          'DUE-SA-PAID',
          'EXP-SA-APPROVED',
        ],
      },
    ];

    for (const item of expectations) {
      const res = await getExport(tokens.superAdmin, `year=2026&format=csv&subject=${item.subject}`);
      assert.equal(res.status, 200, `${item.subject}: ${res.text || ''}`);
      const csv = res.body.toString('utf8');
      assert.ok(csv.includes(item.title), `${item.subject}: missing title "${item.title}"`);
      assert.ok(csv.includes(`Subject,${item.subject[0].toUpperCase()}${item.subject.slice(1)}`), `${item.subject}: missing subject line`);
      for (const expected of item.included) {
        assert.ok(csv.includes(expected), `${item.subject}: expected "${expected}"`);
      }
      for (const excluded of item.excluded) {
        assert.ok(!csv.includes(excluded), `${item.subject}: expected to exclude "${excluded}"`);
      }
    }
  });

  test('subject-specific PDF exposes only the selected summary and detail section', async () => {
    const res = await getExport(tokens.superAdmin, 'year=2026&format=pdf&subject=payments');
    assert.equal(res.status, 200);
    assert.match(
      res.headers['content-disposition'],
      /attachment; filename="site-statement-payments-2026-01-01-to-2026-12-31\.pdf"/,
    );

    const text = extractPdfText(res.body);
    for (const expected of [
      'Payments Statement',
      'Subject: Payments',
      'Member: All Members',
      'CONFIRMED PAYMENTS',
      'PAYMENTS',
      'PAY-SA-CONFIRMED',
      'Statement Member One',
      'Statement Member Two',
    ]) {
      assert.ok(text.includes(expected), `expected payments PDF to include "${expected}"`);
    }
    for (const excluded of [
      'SAVINGS CREDIT',
      'SAVINGS DEBIT',
      'DUES BILLED',
      'APPROVED EXPENSES',
      'PENDING EXPENSES',
      'NET PERIOD POSITION',
      'SAVINGS TRANSACTIONS',
      'SAVINGS DUES',
      'TXN-SA-START',
      'DUE-SA-PAID',
      'EXP-SA-APPROVED',
    ]) {
      assert.ok(!text.includes(excluded), `expected payments PDF to exclude "${excluded}"`);
    }
  });

  test('member filter limits rows and totals and excludes site-wide expenses', async () => {
    const memberA = await memberByCode('SNN-SA01');
    const res = await getExport(tokens.adminTitleCase, `year=2026&format=csv&memberId=${memberA._id}`);
    assert.equal(res.status, 200, res.text || '');
    assert.match(
      res.headers['content-disposition'],
      /attachment; filename="site-statement-SNN-SA01-2026-01-01-to-2026-12-31\.csv"/,
    );

    const csv = res.body.toString('utf8');
    for (const expected of [
      'Member,SNN-SA01 Statement Member One',
      'Subject,All',
      'Savings Credit (BDT),1500.00',
      'Savings Debit (BDT),0.00',
      'Savings Net (BDT),1500.00',
      'Savings Posted Count,2',
      'Dues Billed (BDT),1600.00',
      'Dues Paid (BDT),1000.00',
      'Dues Outstanding (BDT),600.00',
      'Approved Expenses (BDT),0.00',
      'Pending Expenses (BDT),0.00',
      'Confirmed Payments (BDT),1000.00',
      'TXN-SA-START',
      'TXN-SA-END',
      'DUE-SA-PAID',
      'DUE-SA-DUE',
      'PAY-SA-CONFIRMED',
    ]) {
      assert.ok(csv.includes(expected), `expected member CSV to include "${expected}"`);
    }
    for (const excluded of [
      'TXN-SA-WITHDRAW',
      'TXN-SA-CREATED',
      'DUE-SA-OVERDUE',
      'EXP-SA-APPROVED',
      'EXP-SA-PENDING',
      'EXP-SA-CREATED',
      'PAY-SA-CREATED',
      'Statement Member Two',
      'Net Period Position (BDT)',
    ]) {
      assert.ok(!csv.includes(excluded), `expected member CSV to exclude "${excluded}"`);
    }
  });

  test('member and subject filters combine in PDF and filename', async () => {
    const memberB = await memberByCode('SNN-SA02');
    const res = await getExport(tokens.superAdmin, `year=2026&subject=dues&format=pdf&memberId=${memberB._id}`);
    assert.equal(res.status, 200);
    assert.match(
      res.headers['content-disposition'],
      /attachment; filename="site-statement-dues-SNN-SA02-2026-01-01-to-2026-12-31\.pdf"/,
    );

    const text = extractPdfText(res.body);
    for (const expected of [
      'Member Dues Statement',
      'Member: SNN-SA02 Statement Member Two',
      'Subject: Dues',
      'Site-wide expenses are not attributed to individual members and are excluded from member-filtered statements.',
      'DUES BILLED',
      'DUES PAID',
      'DUES OUTSTANDING',
      'SAVINGS DUES',
      'DUE-SA-OVERDUE',
      'Statement Member Two',
    ]) {
      assert.ok(text.includes(expected), `expected member dues PDF to include "${expected}"`);
    }
    for (const excluded of [
      'SAVINGS CREDIT',
      'SAVINGS TRANSACTIONS',
      'APPROVED EXPENSES',
      'EXPENSES',
      'PAYMENTS',
      'NET PERIOD POSITION',
      'DUE-SA-PAID',
      'DUE-SA-DUE',
      'TXN-SA-START',
      'EXP-SA-APPROVED',
      'PAY-SA-CONFIRMED',
      'Statement Member One',
    ]) {
      assert.ok(!text.includes(excluded), `expected member dues PDF to exclude "${excluded}"`);
    }
  });

  test('all-members payments CSV lists each member name beside their rows', async () => {
    const res = await getExport(tokens.superAdmin, 'year=2026&format=csv&subject=payments');
    assert.equal(res.status, 200, res.text || '');
    const csv = res.body.toString('utf8');

    assert.ok(csv.includes('PAY-SA-CONFIRMED,RCP-SA-PAY1,SNN-SA01,Statement Member One,bkash,BK-SA-1,1000.00,confirmed'));
    assert.ok(csv.includes('PAY-SA-CREATED,,SNN-SA02,Statement Member Two,bank_transfer,,50.00,confirmed'));
  });

  test('member-filtered expenses export contains no site-wide expense rows and explains why', async () => {
    const memberA = await memberByCode('SNN-SA01');
    const res = await getExport(tokens.superAdmin, `year=2026&format=csv&subject=expenses&memberId=${memberA._id}`);
    assert.equal(res.status, 200, res.text || '');
    const csv = res.body.toString('utf8');

    assert.ok(csv.includes('Subject,Expenses'));
    assert.ok(csv.includes('Member,SNN-SA01 Statement Member One'));
    assert.ok(csv.includes('Expenses are site-wide and excluded from member-filtered statements.'));
    assert.ok(csv.includes('Approved Expenses (BDT),0.00'));
    for (const excluded of ['EXP-SA-APPROVED', 'EXP-SA-PENDING', 'EXP-SA-CREATED']) {
      assert.ok(!csv.includes(excluded), `expected member expenses CSV to exclude "${excluded}"`);
    }
  });
});
