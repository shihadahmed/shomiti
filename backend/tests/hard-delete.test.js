import './helpers/test-env.js';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import app from '../src/app.js';
import cloudinary from '../src/config/cloudinary.js';
import { PRIVATE_UPLOAD_ROOT, PUBLIC_UPLOAD_ROOT } from '../src/middleware/upload.js';
import { withDeleted } from '../src/utils/softDeleteScope.js';
import User from '../src/models/User.js';
import Role from '../src/models/Role.js';
import Member from '../src/models/Member.js';
import SavingsAccount from '../src/models/SavingsAccount.js';
import MemberSavingsAccount from '../src/models/MemberSavingsAccount.js';
import SavingsDue from '../src/models/SavingsDue.js';
import Payment from '../src/models/Payment.js';
import SavingsTransaction from '../src/models/SavingsTransaction.js';
import SavingsReminder from '../src/models/SavingsReminder.js';
import SavingsScheme from '../src/models/SavingsScheme.js';
import SchemeEnrollment from '../src/models/SchemeEnrollment.js';
import Document from '../src/models/Document.js';
import Expense from '../src/models/Expense.js';
import ApprovalRequest from '../src/models/ApprovalRequest.js';
import Notification from '../src/models/Notification.js';
import AuditLog from '../src/models/AuditLog.js';
import { DEFAULT_SYSTEM_ROLES, MEMBER_STATUS, ROLES } from '../src/config/constants.js';
import { signAccessToken } from '../src/utils/jwt.js';
import { hashPassword } from '../src/utils/password.js';

let mongoServer;
let admin;
let adminToken;
let treasurerToken;
let generalSecretaryToken;
let presidentToken;
let memberToken;
let customRoleAdminToken;
let customRoleAdminRole;
let seq = 0;
let cloudinaryDestroyed = [];
const originalCloudinaryDestroy = cloudinary.uploader.destroy;
const tempFiles = [];

async function makeLocalTempFile(kind = 'private') {
  const isPrivate = kind === 'private';
  const root = isPrivate ? PRIVATE_UPLOAD_ROOT : PUBLIC_UPLOAD_ROOT;
  await fs.mkdir(root, { recursive: true });
  const fileName = `hard-delete-test-${Date.now()}-${++seq}.bin`;
  const absolutePath = path.join(root, fileName);
  await fs.writeFile(absolutePath, 'hard-delete-test-content');
  tempFiles.push(absolutePath);
  return {
    absolutePath,
    url: isPrivate ? `/private-uploads/${fileName}` : `/api/uploads/${fileName}`,
  };
}

async function pathExists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

const auth = (req, token) => req
  .set('Authorization', `Bearer ${token}`)
  .set('X-Requested-With', 'XMLHttpRequest');

const permanentDelete = (entity, id, token) => auth(
  request(app).delete(`/api/admin/permanent/${entity}/${id}`),
  token,
);

async function createUser(role, extra = {}) {
  const n = ++seq;
  return User.create({
    name: `User ${n}`,
    email: `user${n}.${Date.now()}.${Math.floor(Math.random() * 100000)}@test.local`,
    phone: `017${String(20000000 + n).padStart(8, '0')}`,
    role,
    passwordHash: await hashPassword('Test@12345'),
    isActive: true,
    status: 'active',
    ...extra,
  });
}

async function makeMember(overrides = {}) {
  const n = ++seq;
  return Member.create({
    code: `TST${n}`,
    fullName: `Member ${n}`,
    nid: `NID${100000 + n}${Date.now() % 1000}`,
    phone: `019${String(20000000 + n).padStart(8, '0')}`,
    status: 'active',
    ...overrides,
  });
}

async function makeLinkedMember() {
  const member = await makeMember();
  const linkedUser = await createUser(ROLES.MEMBER, { memberId: member._id });
  member.userId = linkedUser._id;
  await member.save();
  return { member, linkedUser };
}

async function makeAccount(member, overrides = {}) {
  const n = ++seq;
  return SavingsAccount.create({
    accountNo: `ACC${n}`,
    member: member._id,
    balancePaisa: 0,
    status: 'active',
    ...overrides,
  });
}

async function makeScheme(savingsType) {
  const n = ++seq;
  return SavingsScheme.findOneAndUpdate(
    { savingsType },
    {
      $setOnInsert: {
        savingsType,
        name: `Scheme ${savingsType} ${n}`,
        principalPaisa: 100000,
      },
    },
    { upsert: true, new: true },
  );
}

async function makeEnrollment(member, scheme) {
  const n = ++seq;
  return SchemeEnrollment.create({
    enrollmentNo: `ENR${n}`,
    member: member._id,
    scheme: scheme._id,
    startDate: new Date(),
    nextDueDate: new Date(Date.now() + 30 * 86400000),
  });
}

async function makeDue(member, overrides = {}) {
  const n = ++seq;
  return SavingsDue.create({
    dueNo: `DUE${n}`,
    member: member._id,
    savingsType: 'monthly',
    period: `P${n}`,
    principalPaisa: 100000,
    totalDuePaisa: 100000,
    dueDate: new Date(Date.now() - 86400000),
    status: 'due',
    createdBy: admin._id,
    ...overrides,
  });
}

async function seedPaidEntry({ member, account, memberAccount = null, amountPaisa = 100000 }) {
  const n = ++seq;
  const due = await SavingsDue.create({
    dueNo: `DUE${n}`,
    member: member._id,
    savingsAccount: memberAccount?._id,
    savingsType: 'monthly',
    period: `P${n}`,
    principalPaisa: amountPaisa,
    totalDuePaisa: amountPaisa,
    dueDate: new Date(Date.now() - 86400000),
    status: 'paid',
    paidAt: new Date(),
    createdBy: admin._id,
  });
  const payment = await Payment.create({
    paymentNo: `PAY${n}`,
    member: member._id,
    savingsDue: due._id,
    method: 'cash',
    amountPaisa,
    status: 'confirmed',
    receiptNo: `RCP${n}`,
    createdBy: admin._id,
    paidAt: new Date(),
    confirmedBy: admin._id,
    confirmedAt: new Date(),
  });
  const txn = await SavingsTransaction.create({
    txnNo: `TXN${n}`,
    member: member._id,
    account: account._id,
    savingsDue: due._id,
    type: 'deposit',
    amountPaisa,
    method: 'cash',
    status: 'posted',
    payment: payment._id,
    receiptNo: `RCP${n}`,
    createdBy: admin._id,
    postedBy: admin._id,
    postedAt: new Date(),
  });
  payment.transaction = txn._id;
  await payment.save();
  due.payment = payment._id;
  await due.save();
  await SavingsAccount.updateOne(
    { _id: account._id },
    { $inc: { balancePaisa: amountPaisa } },
  );
  return { due, payment, txn };
}

async function seedSharedDue({ member, account }) {
  const n = ++seq;
  const due = await makeDue(member, {
    dueNo: `SHARED${n}`,
    period: `SH${n}`,
    status: 'paid',
    paidAt: new Date(),
  });
  const payments = [];
  const txns = [];
  for (const suffix of ['A', 'B']) {
    const receiptNo = `RSH${n}${suffix}`;
    const payment = await Payment.create({
      paymentNo: `SHPAY${n}${suffix}`,
      member: member._id,
      savingsDue: due._id,
      method: 'cash',
      amountPaisa: 100000,
      status: 'confirmed',
      receiptNo,
      createdBy: admin._id,
      paidAt: new Date(),
      confirmedBy: admin._id,
      confirmedAt: new Date(),
    });
    const txn = await SavingsTransaction.create({
      txnNo: `SHTXN${n}${suffix}`,
      member: member._id,
      account: account._id,
      savingsDue: due._id,
      type: 'deposit',
      amountPaisa: 100000,
      method: 'cash',
      status: 'posted',
      payment: payment._id,
      receiptNo,
      createdBy: admin._id,
      postedBy: admin._id,
      postedAt: new Date(),
    });
    payment.transaction = txn._id;
    await payment.save();
    payments.push(payment);
    txns.push(txn);
  }
  due.payment = payments[0]._id;
  await due.save();
  await SavingsAccount.updateOne({ _id: account._id }, { $set: { balancePaisa: 200000 } });
  return { due, p1: payments[0], t1: txns[0], p2: payments[1], t2: txns[1] };
}

async function makeStrayPayment({ member, receiptNo, amountPaisa = 5000 }) {
  const n = ++seq;
  return Payment.create({
    paymentNo: `STRAYPAY${n}`,
    member: member._id,
    method: 'cash',
    amountPaisa,
    status: 'confirmed',
    receiptNo,
    createdBy: admin._id,
    paidAt: new Date(),
    confirmedBy: admin._id,
    confirmedAt: new Date(),
  });
}

async function makeStrayTxn({ member, account, receiptNo, amountPaisa = 5000 }) {
  const n = ++seq;
  return SavingsTransaction.create({
    txnNo: `STRAYTXN${n}`,
    member: member._id,
    account: account._id,
    type: 'deposit',
    amountPaisa,
    method: 'cash',
    status: 'posted',
    receiptNo,
    createdBy: admin._id,
    postedBy: admin._id,
    postedAt: new Date(),
  });
}

async function seedApproval(entityType, entityId, requestedBy = admin._id) {
  return ApprovalRequest.create({
    requestNo: `REQ${++seq}`,
    entityType,
    entityId,
    action: 'test',
    requestedBy,
  });
}

async function seedExpense(createdBy = admin._id) {
  return Expense.create({
    expenseNo: `EXP${++seq}`,
    title: `Expense ${seq}`,
    category: 'Office',
    amountPaisa: 5000,
    createdBy,
  });
}

async function seedDocument(overrides = {}) {
  const n = ++seq;
  return Document.create({
    title: `Document ${n}`,
    category: 'other',
    file: {
      url: `https://example.test/${n}.pdf`,
      publicId: `test/docs/${n}`,
      originalName: `doc-${n}.pdf`,
      mimeType: 'application/pdf',
      size: 1000,
      resourceType: 'raw',
    },
    uploadedBy: admin._id,
    ...overrides,
  });
}

async function seedReminder(member) {
  return SavingsReminder.create({
    member: member._id,
    reminderDate: '2026-01-01',
    unpaidCount: 1,
    totalPaisa: 100000,
  });
}

async function seedNotification(userId, extra = {}) {
  return Notification.create({
    user: userId,
    type: 'system',
    title: 'Test notification',
    message: 'Test notification message',
    ...extra,
  });
}

before(async () => {
  cloudinary.uploader.destroy = async (publicId, options = {}) => {
    cloudinaryDestroyed.push({ publicId, resourceType: options.resource_type });
    return { result: 'ok' };
  };
  mongoServer = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });
  await mongoose.connect(mongoServer.getUri());
  await Role.create(DEFAULT_SYSTEM_ROLES);

  admin = await createUser(ROLES.SUPER_ADMIN);
  adminToken = signAccessToken(admin);
  treasurerToken = signAccessToken(await createUser(ROLES.TREASURER));
  generalSecretaryToken = signAccessToken(await createUser(ROLES.GENERAL_SECRETARY));
  presidentToken = signAccessToken(await createUser(ROLES.PRESIDENT));
  memberToken = signAccessToken(await createUser(ROLES.MEMBER));

  customRoleAdminRole = await Role.create({
    name: 'custom_role_admin',
    description: 'Custom role with role delete permission',
    isSystemLocked: false,
    permissions: ['roles.view', 'roles.delete'],
  });
  customRoleAdminToken = signAccessToken(await createUser('custom_role_admin'));
});

after(async () => {
  cloudinary.uploader.destroy = originalCloudinaryDestroy;
  for (const file of tempFiles) {
    await fs.unlink(file).catch(() => {});
  }
  await mongoose.disconnect();
  await mongoServer.stop();
});

describe('permanent delete authorization', () => {
  test('requires authentication', async () => {
    const res = await request(app)
      .delete(`/api/admin/permanent/payments/${new mongoose.Types.ObjectId()}`)
      .set('X-Requested-With', 'XMLHttpRequest');
    assert.strictEqual(res.status, 401);
  });

  test('forbids all non-super-admin roles with 403', async () => {
    const tokens = [treasurerToken, generalSecretaryToken, presidentToken, memberToken];
    const entities = [
      'members',
      'savings-accounts',
      'member-savings-accounts',
      'payments',
      'savings-transactions',
      'savings-dues',
    ];
    for (const token of tokens) {
      for (const entity of entities) {
        const res = await permanentDelete(entity, new mongoose.Types.ObjectId(), token);
        assert.strictEqual(res.status, 403, `${entity}: ${JSON.stringify(res.body)}`);
        assert.strictEqual(res.body.error.code, 'ROLE_NOT_ALLOWED');
      }
    }
  });

  test('rejects unknown entities and unsupported handlers', async () => {
    const entities = [
      'widgets',
      'expenses',
      'documents',
      'schemes',
      'scheme-enrollments',
      'approvals',
      'notifications',
      'savings-reminders',
    ];
    for (const entity of entities) {
      const res = await permanentDelete(entity, new mongoose.Types.ObjectId(), adminToken);
      assert.strictEqual(res.status, 400, `${entity}: ${JSON.stringify(res.body)}`);
      assert.strictEqual(res.body.error.code, 'INVALID_DELETE_ENTITY');
    }
  });

  test('rejects invalid ids and missing records for every supported entity', async () => {
    let res = await permanentDelete('payments', 'not-an-id', adminToken);
    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.body.error.code, 'INVALID_IDENTIFIER');

    const missing = new mongoose.Types.ObjectId();
    const expected = [
      ['members', 'MEMBER_NOT_FOUND'],
      ['savings-accounts', 'SAVINGS_ACCOUNT_NOT_FOUND'],
      ['member-savings-accounts', 'MEMBER_SAVINGS_ACCOUNT_NOT_FOUND'],
      ['payments', 'PAYMENT_NOT_FOUND'],
      ['savings-transactions', 'SAVINGS_TRANSACTION_NOT_FOUND'],
      ['savings-dues', 'SAVINGS_DUE_NOT_FOUND'],
    ];
    for (const [entity, code] of expected) {
      res = await permanentDelete(entity, missing, adminToken);
      assert.strictEqual(res.status, 404, `${entity}: ${JSON.stringify(res.body)}`);
      assert.strictEqual(res.body.error.code, code);
    }
  });
});

describe('permanent delete account-level and unsupported records', () => {
  test('soft-delete member via records route (replaces retired DELETE /api/members/:id)', async () => {
    const { member, linkedUser } = await makeLinkedMember();

    const res = await auth(
      request(app).delete(`/api/records/members/${member._id}`),
      treasurerToken,
    );
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));

    // Member is soft-deleted as root (not RESIGNED status)
    const refreshedMember = await Member.findById(member._id, null, withDeleted());
    assert.ok(refreshedMember);
    assert.strictEqual(refreshedMember.deletedAt != null, true);
    assert.strictEqual(refreshedMember.deletedAsRoot, true);

    // Linked user is deactivated
    const refreshedUser = await User.findById(linkedUser._id);
    assert.ok(refreshedUser);
    assert.strictEqual(refreshedUser.isActive, false);

    const audit = await AuditLog.findOne({
      action: 'member.soft_deleted',
      entityId: member._id,
    });
    assert.ok(audit);
  });

  test('rejects unsupported handlers without deleting their records', async () => {
    const member = await makeMember();
    const account = await makeAccount(member);
    const entry = await seedPaidEntry({ member, account });
    const memberAccount = await MemberSavingsAccount.create({
      member: member._id,
      accountNumber: 1,
      startPeriod: '2026-01',
      status: 'approved',
    });
    const expense = await seedExpense(admin._id);
    const document = await seedDocument({ member: member._id });
    const scheme = await makeScheme('monthly');
    const enrollment = await makeEnrollment(member, scheme);
    const approval = await seedApproval('expense', expense._id);
    const notification = await seedNotification(admin._id);
    const reminder = await seedReminder(member);

    const attempts = [
      ['expenses', expense._id],
      ['documents', document._id],
      ['schemes', scheme._id],
      ['scheme-enrollments', enrollment._id],
      ['approvals', approval._id],
      ['notifications', notification._id],
      ['savings-reminders', reminder._id],
    ];
    for (const [entity, id] of attempts) {
      const res = await permanentDelete(entity, id, adminToken);
      assert.strictEqual(res.status, 400, `${entity}: ${JSON.stringify(res.body)}`);
      assert.strictEqual(res.body.error.code, 'INVALID_DELETE_ENTITY');
    }

    assert.ok(await Member.findById(member._id));
    assert.ok(await SavingsAccount.findById(account._id));
    assert.ok(await MemberSavingsAccount.findById(memberAccount._id));
    assert.ok(await Payment.findById(entry.payment._id));
    assert.ok(await SavingsTransaction.findById(entry.txn._id));
    assert.ok(await SavingsDue.findById(entry.due._id));
    assert.ok(await Expense.findById(expense._id));
    assert.ok(await Document.findById(document._id));
    assert.ok(await SavingsScheme.findById(scheme._id));
    assert.ok(await SchemeEnrollment.findById(enrollment._id));
    assert.ok(await ApprovalRequest.findById(approval._id));
    assert.ok(await Notification.findById(notification._id));
    assert.ok(await SavingsReminder.findById(reminder._id));
  });
});

describe('permanent delete savings transaction', () => {
  test('deletes transaction, linked payment, entry-only due, approval and notifications; recalculates balance', async () => {
    const member = await makeMember();
    const account = await makeAccount(member);
    const entry = await seedPaidEntry({ member, account });
    const approval = await seedApproval('savings_due', entry.due._id);
    const paymentNotice = await seedNotification(admin._id, {
      metadata: { paymentId: String(entry.payment._id) },
    });
    const receiptNotice = await seedNotification(admin._id, {
      metadata: { receiptNo: entry.payment.receiptNo.toLowerCase() },
    });
    const dueNotice = await seedNotification(admin._id, {
      metadata: { dueId: String(entry.due._id) },
    });
    const unrelatedNotice = await seedNotification(admin._id);

    const res = await permanentDelete('savings-transactions', entry.txn._id, adminToken);
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.strictEqual(res.body.data.deleted.savingsTransactions, 1);
    assert.strictEqual(res.body.data.deleted.payments, 1);
    assert.strictEqual(res.body.data.deleted.savingsDues, 1);
    assert.strictEqual(res.body.data.deleted.approvalRequests, 1);
    assert.strictEqual(res.body.data.deleted.notifications, 3);

    assert.strictEqual(await SavingsTransaction.findById(entry.txn._id), null);
    assert.strictEqual(await Payment.findById(entry.payment._id), null);
    assert.strictEqual(await SavingsDue.findById(entry.due._id), null);
    assert.strictEqual(await ApprovalRequest.findById(approval._id), null);
    assert.strictEqual(await Notification.findById(paymentNotice._id), null);
    assert.strictEqual(await Notification.findById(receiptNotice._id), null);
    assert.strictEqual(await Notification.findById(dueNotice._id), null);
    assert.ok(await Notification.findById(unrelatedNotice._id));

    const refreshedAccount = await SavingsAccount.findById(account._id);
    assert.strictEqual(refreshedAccount.balancePaisa, 0);

    const audit = await AuditLog.findOne({
      action: 'savings_transaction.hard_deleted',
      entityType: 'SavingsTransaction',
      entityId: entry.txn._id,
    });
    assert.ok(audit);
  });

  test('keeps a shared due and sibling receipt when deleting one transaction', async () => {
    const member = await makeMember();
    const account = await makeAccount(member);
    const { due, p1, t1, p2, t2 } = await seedSharedDue({ member, account });
    const removedPaymentNotice = await seedNotification(admin._id, {
      metadata: { paymentId: String(p1._id) },
    });
    const removedReceiptNotice = await seedNotification(admin._id, {
      metadata: { receiptNo: p1.receiptNo.toLowerCase() },
    });
    const dueNotice = await seedNotification(admin._id, {
      metadata: { dueId: String(due._id) },
    });
    const siblingNotice = await seedNotification(admin._id, {
      metadata: { paymentId: String(p2._id) },
    });

    const res = await permanentDelete('savings-transactions', t1._id, adminToken);
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.strictEqual(res.body.data.deleted.savingsTransactions, 1);
    assert.strictEqual(res.body.data.deleted.payments, 1);
    assert.strictEqual(res.body.data.deleted.savingsDues, 0);
    assert.strictEqual(res.body.data.deleted.notifications, 2);

    assert.strictEqual(await SavingsTransaction.findById(t1._id), null);
    assert.strictEqual(await Payment.findById(p1._id), null);
    const keptDue = await SavingsDue.findById(due._id);
    assert.ok(keptDue);
    assert.strictEqual(String(keptDue.payment), String(p2._id));
    assert.ok(await Payment.findById(p2._id));
    const keptTxn = await SavingsTransaction.findById(t2._id);
    assert.ok(keptTxn);

    assert.strictEqual(await Notification.findById(removedPaymentNotice._id), null);
    assert.strictEqual(await Notification.findById(removedReceiptNotice._id), null);
    assert.ok(await Notification.findById(dueNotice._id));
    assert.ok(await Notification.findById(siblingNotice._id));

    const refreshedAccount = await SavingsAccount.findById(account._id);
    assert.strictEqual(refreshedAccount.balancePaisa, 100000);
    assert.strictEqual(keptTxn.balanceAfterPaisa, 100000);
  });

  test('expands case-insensitive receiptNo within the same member only', async () => {
    const memberA = await makeMember();
    const accountA = await makeAccount(memberA);
    const root = await seedPaidEntry({ member: memberA, account: accountA });
    root.payment.receiptNo = 'RTXN-DP3';
    await root.payment.save();
    root.txn.receiptNo = 'RTXN-DP3';
    await root.txn.save();
    const strayTxn = await makeStrayTxn({
      member: memberA,
      account: accountA,
      receiptNo: 'rtxn-dp3',
    });
    const strayPayment = await makeStrayPayment({
      member: memberA,
      receiptNo: 'rtxn-dp3',
    });

    const memberB = await makeMember();
    const accountB = await makeAccount(memberB);
    const other = await seedPaidEntry({ member: memberB, account: accountB });
    other.payment.receiptNo = 'RTXN-DP3';
    await other.payment.save();
    other.txn.receiptNo = 'RTXN-DP3';
    await other.txn.save();

    const res = await permanentDelete('savings-transactions', root.txn._id, adminToken);
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.strictEqual(res.body.data.deleted.savingsTransactions, 2);
    assert.strictEqual(res.body.data.deleted.payments, 2);
    assert.strictEqual(res.body.data.deleted.savingsDues, 1);

    assert.strictEqual(await SavingsTransaction.findById(root.txn._id), null);
    assert.strictEqual(await Payment.findById(root.payment._id), null);
    assert.strictEqual(await SavingsTransaction.findById(strayTxn._id), null);
    assert.strictEqual(await Payment.findById(strayPayment._id), null);

    assert.ok(await Payment.findById(other.payment._id));
    assert.ok(await SavingsTransaction.findById(other.txn._id));
    assert.ok(await SavingsDue.findById(other.due._id));
    assert.ok(await SavingsAccount.findById(accountB._id));
    const refreshedAccountA = await SavingsAccount.findById(accountA._id);
    assert.strictEqual(refreshedAccountA.balancePaisa, 0);
    const refreshedAccountB = await SavingsAccount.findById(accountB._id);
    assert.strictEqual(refreshedAccountB.balancePaisa, 100000);
  });

  test('falls back to txnNo and linked ids when receiptNo is missing', async () => {
    const member = await makeMember();
    const account = await makeAccount(member);
    const entry = await seedPaidEntry({ member, account });
    await Payment.updateOne({ _id: entry.payment._id }, { $unset: { receiptNo: 1 } });
    await SavingsTransaction.updateOne({ _id: entry.txn._id }, { $unset: { receiptNo: 1 } });

    const res = await permanentDelete('savings-transactions', entry.txn._id, adminToken);
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));

    assert.strictEqual(await SavingsTransaction.findById(entry.txn._id), null);
    assert.strictEqual(await Payment.findById(entry.payment._id), null);
    assert.strictEqual(await SavingsDue.findById(entry.due._id), null);
    const refreshedAccount = await SavingsAccount.findById(account._id);
    assert.strictEqual(refreshedAccount.balancePaisa, 0);
  });
});

describe('permanent delete payment', () => {
  test('deletes payment, linked transaction, entry-only due, approval and notifications; recalculates balance', async () => {
    const member = await makeMember();
    const account = await makeAccount(member);
    const entry = await seedPaidEntry({ member, account });
    const approval = await seedApproval('savings_due', entry.due._id);
    const slipFile = await makeLocalTempFile('private');
    entry.payment.slipUrl = slipFile.url;
    await entry.payment.save();
    const paymentNotice = await seedNotification(admin._id, {
      metadata: { paymentId: String(entry.payment._id) },
    });
    const receiptNotice = await seedNotification(admin._id, {
      metadata: { receiptNo: entry.payment.receiptNo.toLowerCase() },
    });
    const dueNotice = await seedNotification(admin._id, {
      metadata: { dueId: String(entry.due._id) },
    });
    const unrelatedNotice = await seedNotification(admin._id);

    const res = await permanentDelete('payments', entry.payment._id, adminToken);
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.strictEqual(res.body.data.deleted.payments, 1);
    assert.strictEqual(res.body.data.deleted.savingsTransactions, 1);
    assert.strictEqual(res.body.data.deleted.savingsDues, 1);
    assert.strictEqual(res.body.data.deleted.approvalRequests, 1);
    assert.strictEqual(res.body.data.deleted.notifications, 3);

    assert.strictEqual(await Payment.findById(entry.payment._id), null);
    assert.strictEqual(await SavingsTransaction.findById(entry.txn._id), null);
    assert.strictEqual(await SavingsDue.findById(entry.due._id), null);
    assert.strictEqual(await ApprovalRequest.findById(approval._id), null);
    assert.strictEqual(await Notification.findById(paymentNotice._id), null);
    assert.strictEqual(await Notification.findById(receiptNotice._id), null);
    assert.strictEqual(await Notification.findById(dueNotice._id), null);
    assert.ok(await Notification.findById(unrelatedNotice._id));
    assert.strictEqual(await pathExists(slipFile.absolutePath), false);

    const refreshedAccount = await SavingsAccount.findById(account._id);
    assert.strictEqual(refreshedAccount.balancePaisa, 0);

    const audit = await AuditLog.findOne({
      action: 'payment.hard_deleted',
      entityType: 'Payment',
      entityId: entry.payment._id,
    });
    assert.ok(audit);
  });

  test('keeps a shared due and sibling receipt when deleting one payment', async () => {
    const member = await makeMember();
    const account = await makeAccount(member);
    const { due, p1, t1, p2, t2 } = await seedSharedDue({ member, account });
    const removedPaymentNotice = await seedNotification(admin._id, {
      metadata: { paymentId: String(p1._id) },
    });
    const removedReceiptNotice = await seedNotification(admin._id, {
      metadata: { receiptNo: p1.receiptNo.toLowerCase() },
    });
    const dueNotice = await seedNotification(admin._id, {
      metadata: { dueId: String(due._id) },
    });
    const siblingNotice = await seedNotification(admin._id, {
      metadata: { paymentId: String(p2._id) },
    });

    const res = await permanentDelete('payments', p1._id, adminToken);
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.strictEqual(res.body.data.deleted.payments, 1);
    assert.strictEqual(res.body.data.deleted.savingsTransactions, 1);
    assert.strictEqual(res.body.data.deleted.savingsDues, 0);
    assert.strictEqual(res.body.data.deleted.notifications, 2);

    assert.strictEqual(await Payment.findById(p1._id), null);
    assert.strictEqual(await SavingsTransaction.findById(t1._id), null);
    const keptDue = await SavingsDue.findById(due._id);
    assert.ok(keptDue);
    assert.strictEqual(String(keptDue.payment), String(p2._id));
    assert.ok(await Payment.findById(p2._id));
    const keptTxn = await SavingsTransaction.findById(t2._id);
    assert.ok(keptTxn);

    assert.strictEqual(await Notification.findById(removedPaymentNotice._id), null);
    assert.strictEqual(await Notification.findById(removedReceiptNotice._id), null);
    assert.ok(await Notification.findById(dueNotice._id));
    assert.ok(await Notification.findById(siblingNotice._id));

    const refreshedAccount = await SavingsAccount.findById(account._id);
    assert.strictEqual(refreshedAccount.balancePaisa, 100000);
    assert.strictEqual(keptTxn.balanceAfterPaisa, 100000);
  });

  test('expands case-insensitive receiptNo within the same member only', async () => {
    const memberA = await makeMember();
    const accountA = await makeAccount(memberA);
    const root = await seedPaidEntry({ member: memberA, account: accountA });
    root.payment.receiptNo = 'RPAY-DP5';
    await root.payment.save();
    root.txn.receiptNo = 'RPAY-DP5';
    await root.txn.save();
    const strayTxn = await makeStrayTxn({
      member: memberA,
      account: accountA,
      receiptNo: 'rpay-dp5',
    });
    const strayPayment = await makeStrayPayment({
      member: memberA,
      receiptNo: 'rpay-dp5',
    });

    const memberB = await makeMember();
    const accountB = await makeAccount(memberB);
    const other = await seedPaidEntry({ member: memberB, account: accountB });
    other.payment.receiptNo = 'RPAY-DP5';
    await other.payment.save();
    other.txn.receiptNo = 'RPAY-DP5';
    await other.txn.save();

    const res = await permanentDelete('payments', root.payment._id, adminToken);
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.strictEqual(res.body.data.deleted.payments, 2);
    assert.strictEqual(res.body.data.deleted.savingsTransactions, 2);
    assert.strictEqual(res.body.data.deleted.savingsDues, 1);

    assert.strictEqual(await Payment.findById(root.payment._id), null);
    assert.strictEqual(await SavingsTransaction.findById(root.txn._id), null);
    assert.strictEqual(await Payment.findById(strayPayment._id), null);
    assert.strictEqual(await SavingsTransaction.findById(strayTxn._id), null);

    assert.ok(await Payment.findById(other.payment._id));
    assert.ok(await SavingsTransaction.findById(other.txn._id));
    assert.ok(await SavingsDue.findById(other.due._id));
    const refreshedAccountA = await SavingsAccount.findById(accountA._id);
    assert.strictEqual(refreshedAccountA.balancePaisa, 0);
    const refreshedAccountB = await SavingsAccount.findById(accountB._id);
    assert.strictEqual(refreshedAccountB.balancePaisa, 100000);
  });

  test('falls back to paymentNo and linked ids when receiptNo is missing', async () => {
    const member = await makeMember();
    const account = await makeAccount(member);
    const entry = await seedPaidEntry({ member, account });
    await Payment.updateOne({ _id: entry.payment._id }, { $unset: { receiptNo: 1 } });
    await SavingsTransaction.updateOne({ _id: entry.txn._id }, { $unset: { receiptNo: 1 } });

    const res = await permanentDelete('payments', entry.payment._id, adminToken);
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));

    assert.strictEqual(await Payment.findById(entry.payment._id), null);
    assert.strictEqual(await SavingsTransaction.findById(entry.txn._id), null);
    assert.strictEqual(await SavingsDue.findById(entry.due._id), null);
    const refreshedAccount = await SavingsAccount.findById(account._id);
    assert.strictEqual(refreshedAccount.balancePaisa, 0);
  });

  test('never follows linked ids into another member', async () => {
    const memberA = await makeMember();
    const accountA = await makeAccount(memberA);
    const entryA = await seedPaidEntry({ member: memberA, account: accountA });

    const memberB = await makeMember();
    const accountB = await makeAccount(memberB);
    const entryB = await seedPaidEntry({ member: memberB, account: accountB });

    await Payment.updateOne(
      { _id: entryA.payment._id },
      { $set: { transaction: entryB.txn._id } },
    );
    await SavingsTransaction.updateOne(
      { _id: entryB.txn._id },
      { $set: { payment: entryA.payment._id } },
    );

    const res = await permanentDelete('payments', entryA.payment._id, adminToken);
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.strictEqual(res.body.data.deleted.payments, 1);
    assert.strictEqual(res.body.data.deleted.savingsTransactions, 1);
    assert.strictEqual(res.body.data.deleted.savingsDues, 1);

    assert.strictEqual(await Payment.findById(entryA.payment._id), null);
    assert.strictEqual(await SavingsTransaction.findById(entryA.txn._id), null);
    assert.strictEqual(await SavingsDue.findById(entryA.due._id), null);

    assert.ok(await Payment.findById(entryB.payment._id));
    assert.ok(await SavingsTransaction.findById(entryB.txn._id));
    assert.ok(await SavingsDue.findById(entryB.due._id));
    const refreshedAccountB = await SavingsAccount.findById(accountB._id);
    assert.strictEqual(refreshedAccountB.balancePaisa, 100000);
  });
});

describe('permanent delete savings due', () => {
  test('deletes an unreferenced due with its approvals and notifications', async () => {
    const member = await makeMember();
    const due = await makeDue(member);
    const approval = await seedApproval('savings_due', due._id);
    const dueNotice = await seedNotification(admin._id, {
      metadata: { dueId: String(due._id) },
    });
    const unrelatedNotice = await seedNotification(admin._id);

    const res = await permanentDelete('savings-dues', due._id, adminToken);
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.strictEqual(res.body.data.deleted.savingsDues, 1);
    assert.strictEqual(res.body.data.deleted.approvalRequests, 1);
    assert.strictEqual(res.body.data.deleted.notifications, 1);

    assert.strictEqual(await SavingsDue.findById(due._id), null);
    assert.strictEqual(await ApprovalRequest.findById(approval._id), null);
    assert.strictEqual(await Notification.findById(dueNotice._id), null);
    assert.ok(await Notification.findById(unrelatedNotice._id));

    const audit = await AuditLog.findOne({
      action: 'savings_due.hard_deleted',
      entityType: 'SavingsDue',
      entityId: due._id,
    });
    assert.ok(audit);
  });

  test('deletes a due with its single entry-only linked receipt, approvals, notifications and files', async () => {
    const { member, linkedUser } = await makeLinkedMember();
    const account = await makeAccount(member);
    const entry = await seedPaidEntry({ member, account });
    const approval = await seedApproval('savings_due', entry.due._id);
    const dueNotice = await seedNotification(admin._id, {
      metadata: { dueId: String(entry.due._id) },
    });
    const paymentNotice = await seedNotification(admin._id, {
      metadata: { paymentId: String(entry.payment._id) },
    });
    const receiptNotice = await seedNotification(admin._id, {
      metadata: { receiptNo: entry.payment.receiptNo.toLowerCase() },
    });
    const unrelatedNotice = await seedNotification(admin._id);
    const slipFile = await makeLocalTempFile('private');
    entry.payment.slipUrl = slipFile.url;
    await entry.payment.save();

    const res = await permanentDelete('savings-dues', entry.due._id, adminToken);
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.strictEqual(res.body.data.deleted.savingsDues, 1);
    assert.strictEqual(res.body.data.deleted.payments, 1);
    assert.strictEqual(res.body.data.deleted.savingsTransactions, 1);
    assert.strictEqual(res.body.data.deleted.approvalRequests, 1);
    assert.strictEqual(res.body.data.deleted.notifications, 3);

    assert.strictEqual(await SavingsDue.findById(entry.due._id), null);
    assert.strictEqual(await Payment.findById(entry.payment._id), null);
    assert.strictEqual(await SavingsTransaction.findById(entry.txn._id), null);
    assert.strictEqual(await ApprovalRequest.findById(approval._id), null);
    assert.strictEqual(await Notification.findById(dueNotice._id), null);
    assert.strictEqual(await Notification.findById(paymentNotice._id), null);
    assert.strictEqual(await Notification.findById(receiptNotice._id), null);
    assert.ok(await Notification.findById(unrelatedNotice._id));
    assert.strictEqual(await pathExists(slipFile.absolutePath), false);

    const refreshedAccount = await SavingsAccount.findById(account._id);
    assert.strictEqual(refreshedAccount.balancePaisa, 0);
    assert.ok(await Member.findById(member._id));
    assert.ok(await User.findById(linkedUser._id));

    const audit = await AuditLog.findOne({
      action: 'savings_due.hard_deleted',
      entityType: 'SavingsDue',
      entityId: entry.due._id,
    });
    assert.ok(audit);
  });

  test('deletes only the due when it has multiple linked receipts', async () => {
    const member = await makeMember();
    const account = await makeAccount(member);
    const { due, p1, t1, p2, t2 } = await seedSharedDue({ member, account });
    const approval = await seedApproval('savings_due', due._id);
    const dueNotice = await seedNotification(admin._id, {
      metadata: { dueId: String(due._id) },
    });
    const paymentNotice = await seedNotification(admin._id, {
      metadata: { paymentId: String(p1._id) },
    });
    const receiptNotice = await seedNotification(admin._id, {
      metadata: { receiptNo: p1.receiptNo.toLowerCase() },
    });
    const siblingNotice = await seedNotification(admin._id, {
      metadata: { paymentId: String(p2._id) },
    });

    const res = await permanentDelete('savings-dues', due._id, adminToken);
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.strictEqual(res.body.data.deleted.savingsDues, 1);
    assert.strictEqual(res.body.data.deleted.payments, 0);
    assert.strictEqual(res.body.data.deleted.savingsTransactions, 0);
    assert.strictEqual(res.body.data.deleted.approvalRequests, 1);
    assert.strictEqual(res.body.data.deleted.notifications, 1);

    assert.strictEqual(await SavingsDue.findById(due._id), null);
    assert.strictEqual(await ApprovalRequest.findById(approval._id), null);
    assert.strictEqual(await Notification.findById(dueNotice._id), null);
    assert.ok(await Payment.findById(p1._id));
    assert.ok(await SavingsTransaction.findById(t1._id));
    assert.ok(await Payment.findById(p2._id));
    assert.ok(await SavingsTransaction.findById(t2._id));
    assert.ok(await Notification.findById(paymentNotice._id));
    assert.ok(await Notification.findById(receiptNotice._id));
    assert.ok(await Notification.findById(siblingNotice._id));

    const refreshedAccount = await SavingsAccount.findById(account._id);
    assert.strictEqual(refreshedAccount.balancePaisa, 200000);
  });

  test('deletes only the due when a single linked receipt is shared with another entry', async () => {
    const member = await makeMember();
    const account = await makeAccount(member);
    const entry = await seedPaidEntry({ member, account });
    const stray = await makeStrayPayment({
      member,
      receiptNo: entry.payment.receiptNo.toLowerCase(),
    });
    const approval = await seedApproval('savings_due', entry.due._id);
    const paymentNotice = await seedNotification(admin._id, {
      metadata: { paymentId: String(entry.payment._id) },
    });

    const res = await permanentDelete('savings-dues', entry.due._id, adminToken);
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.strictEqual(res.body.data.deleted.savingsDues, 1);
    assert.strictEqual(res.body.data.deleted.payments, 0);
    assert.strictEqual(res.body.data.deleted.savingsTransactions, 0);

    assert.strictEqual(await SavingsDue.findById(entry.due._id), null);
    assert.strictEqual(await ApprovalRequest.findById(approval._id), null);
    assert.ok(await Payment.findById(entry.payment._id));
    assert.ok(await SavingsTransaction.findById(entry.txn._id));
    assert.ok(await Payment.findById(stray._id));
    assert.ok(await Notification.findById(paymentNotice._id));

    const refreshedAccount = await SavingsAccount.findById(account._id);
    assert.strictEqual(refreshedAccount.balancePaisa, 100000);
  });
});

describe('permanent delete savings account (ledger account)', () => {
  test('deletes only the account and its linked history while preserving member, user and other accounts', async () => {
    const { member, linkedUser } = await makeLinkedMember();
    const accountA = await makeAccount(member);
    const accountB = await makeAccount(member);
    const memberAccount = await MemberSavingsAccount.create({
      member: member._id,
      accountNumber: 1,
      startPeriod: '2026-01',
      status: 'approved',
    });
    const entryA = await seedPaidEntry({ member, account: accountA, memberAccount });
    const entryB = await seedPaidEntry({ member, account: accountB });

    const approval = await seedApproval('savings_due', entryA.due._id);
    const paymentNotice = await seedNotification(admin._id, {
      metadata: { paymentId: String(entryA.payment._id) },
    });
    const receiptNotice = await seedNotification(admin._id, {
      metadata: { receiptNo: entryA.payment.receiptNo.toLowerCase() },
    });
    const dueNotice = await seedNotification(admin._id, {
      metadata: { dueId: String(entryA.due._id) },
    });
    const paymentBNotice = await seedNotification(admin._id, {
      metadata: { paymentId: String(entryB.payment._id) },
    });
    const unrelatedNotice = await seedNotification(admin._id);
    const slipFile = await makeLocalTempFile('private');
    entryA.payment.slipUrl = slipFile.url;
    await entryA.payment.save();

    const res = await permanentDelete('savings-accounts', accountA._id, adminToken);
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.strictEqual(res.body.data.deleted.savingsAccounts, 1);
    assert.strictEqual(res.body.data.deleted.savingsTransactions, 1);
    assert.strictEqual(res.body.data.deleted.payments, 1);
    assert.strictEqual(res.body.data.deleted.savingsDues, 1);
    assert.strictEqual(res.body.data.deleted.approvalRequests, 1);
    assert.strictEqual(res.body.data.deleted.notifications, 3);
    assert.strictEqual(res.body.data.deleted.members, 0);
    assert.strictEqual(res.body.data.deleted.users, 0);
    assert.strictEqual(res.body.data.deleted.memberSavingsAccounts, 0);

    assert.strictEqual(await SavingsAccount.findById(accountA._id), null);
    assert.strictEqual(await SavingsTransaction.findById(entryA.txn._id), null);
    assert.strictEqual(await Payment.findById(entryA.payment._id), null);
    assert.strictEqual(await SavingsDue.findById(entryA.due._id), null);
    assert.strictEqual(await ApprovalRequest.findById(approval._id), null);
    assert.strictEqual(await Notification.findById(paymentNotice._id), null);
    assert.strictEqual(await Notification.findById(receiptNotice._id), null);
    assert.strictEqual(await Notification.findById(dueNotice._id), null);
    assert.strictEqual(await pathExists(slipFile.absolutePath), false);

    assert.ok(await Member.findById(member._id));
    assert.ok(await User.findById(linkedUser._id));
    assert.ok(await MemberSavingsAccount.findById(memberAccount._id));
    assert.ok(await SavingsAccount.findById(accountB._id));
    assert.ok(await SavingsTransaction.findById(entryB.txn._id));
    assert.ok(await Payment.findById(entryB.payment._id));
    assert.ok(await SavingsDue.findById(entryB.due._id));
    assert.ok(await Notification.findById(paymentBNotice._id));
    assert.ok(await Notification.findById(unrelatedNotice._id));
    const refreshedAccountB = await SavingsAccount.findById(accountB._id);
    assert.strictEqual(refreshedAccountB.balancePaisa, 100000);

    const audit = await AuditLog.findOne({
      action: 'savings_account.hard_deleted',
      entityType: 'SavingsAccount',
      entityId: accountA._id,
    });
    assert.ok(audit);
    assert.strictEqual(audit.before.accountNo, accountA.accountNo);
  });

  test('deletes an empty savings account without touching member or user', async () => {
    const { member, linkedUser } = await makeLinkedMember();
    const account = await makeAccount(member);

    const res = await permanentDelete('savings-accounts', account._id, adminToken);
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.strictEqual(res.body.data.deleted.savingsAccounts, 1);
    assert.strictEqual(res.body.data.deleted.savingsTransactions, 0);
    assert.strictEqual(res.body.data.deleted.payments, 0);
    assert.strictEqual(res.body.data.deleted.savingsDues, 0);

    assert.strictEqual(await SavingsAccount.findById(account._id), null);
    assert.ok(await Member.findById(member._id));
    assert.ok(await User.findById(linkedUser._id));
  });
});

describe('permanent delete member savings account (monthly account)', () => {
  test('deletes only that monthly account and its history, recalculates surviving balance, preserves parent and sibling account', async () => {
    const { member, linkedUser } = await makeLinkedMember();
    const ledgerAccount = await makeAccount(member);
    const msaA = await MemberSavingsAccount.create({
      member: member._id,
      accountNumber: 1,
      startPeriod: '2026-01',
      status: 'approved',
    });
    const msaB = await MemberSavingsAccount.create({
      member: member._id,
      accountNumber: 2,
      startPeriod: '2026-02',
      status: 'approved',
    });
    const entryA = await seedPaidEntry({ member, account: ledgerAccount, memberAccount: msaA });
    const entryB = await seedPaidEntry({ member, account: ledgerAccount, memberAccount: msaB });
    const approval = await seedApproval('savings_due', entryA.due._id);
    const dueNotice = await seedNotification(admin._id, {
      metadata: { dueId: String(entryA.due._id) },
    });
    const paymentNotice = await seedNotification(admin._id, {
      metadata: { paymentId: String(entryA.payment._id) },
    });
    const receiptNotice = await seedNotification(admin._id, {
      metadata: { receiptNo: entryA.payment.receiptNo.toLowerCase() },
    });
    const paymentBNotice = await seedNotification(admin._id, {
      metadata: { paymentId: String(entryB.payment._id) },
    });
    const unrelatedNotice = await seedNotification(admin._id);
    const slipFile = await makeLocalTempFile('private');
    entryA.payment.slipUrl = slipFile.url;
    await entryA.payment.save();

    const res = await permanentDelete('member-savings-accounts', msaA._id, adminToken);
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.strictEqual(res.body.data.deleted.memberSavingsAccounts, 1);
    assert.strictEqual(res.body.data.deleted.savingsDues, 1);
    assert.strictEqual(res.body.data.deleted.payments, 1);
    assert.strictEqual(res.body.data.deleted.savingsTransactions, 1);
    assert.strictEqual(res.body.data.deleted.approvalRequests, 1);
    assert.strictEqual(res.body.data.deleted.notifications, 3);
    assert.strictEqual(res.body.data.deleted.savingsAccounts, 0);
    assert.strictEqual(res.body.data.deleted.members, 0);
    assert.strictEqual(res.body.data.deleted.users, 0);

    assert.strictEqual(await MemberSavingsAccount.findById(msaA._id), null);
    assert.strictEqual(await SavingsDue.findById(entryA.due._id), null);
    assert.strictEqual(await Payment.findById(entryA.payment._id), null);
    assert.strictEqual(await SavingsTransaction.findById(entryA.txn._id), null);
    assert.strictEqual(await ApprovalRequest.findById(approval._id), null);
    assert.strictEqual(await Notification.findById(dueNotice._id), null);
    assert.strictEqual(await Notification.findById(paymentNotice._id), null);
    assert.strictEqual(await Notification.findById(receiptNotice._id), null);
    assert.strictEqual(await pathExists(slipFile.absolutePath), false);

    assert.ok(await Member.findById(member._id));
    assert.ok(await User.findById(linkedUser._id));
    assert.ok(await MemberSavingsAccount.findById(msaB._id));
    assert.ok(await SavingsDue.findById(entryB.due._id));
    assert.ok(await Payment.findById(entryB.payment._id));
    const keptTxn = await SavingsTransaction.findById(entryB.txn._id);
    assert.ok(keptTxn);
    assert.strictEqual(keptTxn.balanceAfterPaisa, 100000);
    assert.ok(await Notification.findById(paymentBNotice._id));
    assert.ok(await Notification.findById(unrelatedNotice._id));
    assert.ok(await SavingsAccount.findById(ledgerAccount._id));
    const refreshedAccount = await SavingsAccount.findById(ledgerAccount._id);
    assert.strictEqual(refreshedAccount.balancePaisa, 100000);

    const audit = await AuditLog.findOne({
      action: 'member_savings_account.hard_deleted',
      entityType: 'MemberSavingsAccount',
      entityId: msaA._id,
    });
    assert.ok(audit);
    assert.strictEqual(audit.before.accountNumber, 1);
  });

  test('deletes a pending monthly account with no dues or entries', async () => {
    const { member, linkedUser } = await makeLinkedMember();
    const msa = await MemberSavingsAccount.create({
      member: member._id,
      accountNumber: 1,
      startPeriod: '2026-04',
      status: 'pending',
    });

    const res = await permanentDelete('member-savings-accounts', msa._id, adminToken);
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.strictEqual(res.body.data.deleted.memberSavingsAccounts, 1);
    assert.strictEqual(res.body.data.deleted.savingsDues, 0);
    assert.strictEqual(res.body.data.deleted.payments, 0);
    assert.strictEqual(res.body.data.deleted.savingsTransactions, 0);

    assert.strictEqual(await MemberSavingsAccount.findById(msa._id), null);
    assert.ok(await Member.findById(member._id));
    assert.ok(await User.findById(linkedUser._id));
  });
});

describe('permanent delete member', () => {
  test('cascades through all member records, files and notifications while preserving audit logs and other members', async () => {
    const { member, linkedUser } = await makeLinkedMember();
    const account = await makeAccount(member);
    const memberAccount = await MemberSavingsAccount.create({
      member: member._id,
      accountNumber: 1,
      startPeriod: '2026-01',
      status: 'approved',
    });
    const entry = await seedPaidEntry({ member, account, memberAccount });
    const extraDue = await makeDue(member, {
      savingsAccount: memberAccount._id,
      period: `EXTRA-${++seq}`,
    });
    const approval = await seedApproval('savings_due', entry.due._id);
    const reminder = await seedReminder(member);
    const scheme = await makeScheme('monthly');
    const enrollment = await makeEnrollment(member, scheme);
    const docPublicId = `test/docs/member-doc-${++seq}`;
    const doc = await seedDocument({
      member: member._id,
      file: {
        url: `https://res.cloudinary.com/demo/raw/upload/v123/${docPublicId}.pdf`,
        publicId: docPublicId,
        originalName: 'member-doc.pdf',
        mimeType: 'application/pdf',
        size: 1000,
        resourceType: 'raw',
      },
    });
    const slipPublicId = `test/payments/member-slip-${++seq}`;
    entry.payment.slipPublicId = slipPublicId;
    entry.payment.slipMimeType = 'image/png';
    await entry.payment.save();

    const localPhoto = await makeLocalTempFile('private');
    const localNomineePhoto = await makeLocalTempFile('public');
    member.photo = localPhoto.url;
    member.nidDocument = `https://res.cloudinary.com/demo/image/upload/v123/shopnonir/members/${member._id}/nid.jpg`;
    member.nominees = [
      {
        name: 'Nominee One',
        relation: 'Wife',
        nid: `NOM${++seq}${Date.now() % 1000}`,
        percentage: 100,
        photo: localNomineePhoto.url,
        nidDocument: `https://res.cloudinary.com/demo/raw/upload/v123/shopnonir/members/${member._id}/nominee-nid.pdf`,
      },
    ];
    await member.save();

    const userNotice = await seedNotification(linkedUser._id);
    const docNotice = await seedNotification(admin._id, {
      metadata: { documentId: String(doc._id) },
    });
    const paymentNotice = await seedNotification(admin._id, {
      metadata: { paymentId: String(entry.payment._id) },
    });
    const receiptNotice = await seedNotification(admin._id, {
      metadata: { receiptNo: entry.payment.receiptNo.toLowerCase() },
    });
    const dueNotice = await seedNotification(admin._id, {
      metadata: { dueId: String(entry.due._id) },
    });
    const kycNotice = await seedNotification(admin._id, {
      metadata: {
        userId: String(linkedUser._id),
        memberCode: String(member._id),
      },
    });
    const mentionNotice = await seedNotification(admin._id, {
      metadata: { mentionedMemberId: String(member._id) },
    });
    const unrelatedNotice = await seedNotification(admin._id);
    const keepAudit = await AuditLog.create({
      action: 'member.keep_audit',
      entityType: 'Member',
      entityId: member._id,
      summary: 'must survive cascade',
    });

    const other = await makeLinkedMember();
    const otherAccount = await makeAccount(other.member);
    const otherMsa = await MemberSavingsAccount.create({
      member: other.member._id,
      accountNumber: 1,
      startPeriod: '2026-01',
      status: 'approved',
    });
    const otherEntry = await seedPaidEntry({
      member: other.member,
      account: otherAccount,
      memberAccount: otherMsa,
    });
    const otherReminder = await seedReminder(other.member);
    const otherEnrollment = await makeEnrollment(other.member, scheme);
    const otherDoc = await seedDocument({ member: other.member._id });
    const otherApproval = await seedApproval('savings_due', otherEntry.due._id);
    const otherNotice = await seedNotification(other.linkedUser._id);

    const res = await permanentDelete('members', member._id, adminToken);
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    const deleted = res.body.data.deleted;
    assert.strictEqual(deleted.members, 1);
    assert.strictEqual(deleted.users, 1);
    assert.strictEqual(deleted.savingsAccounts, 1);
    assert.strictEqual(deleted.memberSavingsAccounts, 1);
    assert.strictEqual(deleted.savingsDues, 2);
    assert.strictEqual(deleted.payments, 1);
    assert.strictEqual(deleted.savingsTransactions, 1);
    assert.strictEqual(deleted.savingsReminders, 1);
    assert.strictEqual(deleted.schemeEnrollments, 1);
    assert.strictEqual(deleted.documents, 1);
    assert.strictEqual(deleted.approvalRequests, 1);
    assert.strictEqual(deleted.notifications, 7);

    assert.strictEqual(await Member.findById(member._id), null);
    assert.strictEqual(await User.findById(linkedUser._id), null);
    assert.strictEqual(await SavingsAccount.findById(account._id), null);
    assert.strictEqual(await MemberSavingsAccount.findById(memberAccount._id), null);
    assert.strictEqual(await SavingsDue.findById(entry.due._id), null);
    assert.strictEqual(await SavingsDue.findById(extraDue._id), null);
    assert.strictEqual(await Payment.findById(entry.payment._id), null);
    assert.strictEqual(await SavingsTransaction.findById(entry.txn._id), null);
    assert.strictEqual(await SavingsReminder.findById(reminder._id), null);
    assert.strictEqual(await SchemeEnrollment.findById(enrollment._id), null);
    assert.strictEqual(await Document.findById(doc._id), null);
    assert.strictEqual(await ApprovalRequest.findById(approval._id), null);
    for (const notice of [
      userNotice,
      docNotice,
      paymentNotice,
      receiptNotice,
      dueNotice,
      kycNotice,
      mentionNotice,
    ]) {
      assert.strictEqual(await Notification.findById(notice._id), null);
    }
    assert.ok(await Notification.findById(unrelatedNotice._id));
    assert.ok(await AuditLog.findById(keepAudit._id));

    assert.ok(await Member.findById(other.member._id));
    assert.ok(await User.findById(other.linkedUser._id));
    assert.ok(await SavingsAccount.findById(otherAccount._id));
    assert.ok(await MemberSavingsAccount.findById(otherMsa._id));
    assert.ok(await SavingsDue.findById(otherEntry.due._id));
    assert.ok(await Payment.findById(otherEntry.payment._id));
    assert.ok(await SavingsTransaction.findById(otherEntry.txn._id));
    assert.ok(await SavingsReminder.findById(otherReminder._id));
    assert.ok(await SchemeEnrollment.findById(otherEnrollment._id));
    assert.ok(await Document.findById(otherDoc._id));
    assert.ok(await ApprovalRequest.findById(otherApproval._id));
    assert.ok(await Notification.findById(otherNotice._id));
    assert.ok(await SavingsScheme.findById(scheme._id));

    assert.strictEqual(await pathExists(localPhoto.absolutePath), false);
    assert.strictEqual(await pathExists(localNomineePhoto.absolutePath), false);
    assert.ok(cloudinaryDestroyed.some(
      (call) => call.publicId === slipPublicId && call.resourceType === 'image',
    ));
    assert.ok(cloudinaryDestroyed.some(
      (call) => call.publicId === docPublicId && call.resourceType === 'raw',
    ));
    assert.ok(cloudinaryDestroyed.some(
      (call) => call.publicId === `shopnonir/members/${member._id}/nid` && call.resourceType === 'image',
    ));
    assert.ok(cloudinaryDestroyed.some(
      (call) => call.publicId === `shopnonir/members/${member._id}/nominee-nid.pdf` && call.resourceType === 'raw',
    ));
    assert.ok(!cloudinaryDestroyed.some((call) => call.publicId === otherDoc.file.publicId));

    const audit = await AuditLog.findOne({
      action: 'member.hard_deleted',
      entityType: 'Member',
      entityId: member._id,
    });
    assert.ok(audit);
    assert.strictEqual(audit.actor.toString(), admin._id.toString());
    assert.strictEqual(audit.before.code, member.code);
  });

  test('blocks permanent member deletion for a linked Super Admin user', async () => {
    const member = await makeMember();
    const superAdmin = await createUser(ROLES.SUPER_ADMIN, { memberId: member._id });
    member.userId = superAdmin._id;
    await member.save();
    const account = await makeAccount(member);

    const res = await permanentDelete('members', member._id, adminToken);
    assert.strictEqual(res.status, 400, JSON.stringify(res.body));
    assert.strictEqual(res.body.error.code, 'SUPER_ADMIN_DELETE_FORBIDDEN');

    assert.ok(await Member.findById(member._id));
    assert.ok(await User.findById(superAdmin._id));
    assert.ok(await SavingsAccount.findById(account._id));
  });

  test('blocks permanent member deletion when the member is linked to the current actor', async () => {
    const member = await makeMember();
    member.userId = admin._id;
    await member.save();
    const account = await makeAccount(member);

    const res = await permanentDelete('members', member._id, adminToken);
    assert.strictEqual(res.status, 400, JSON.stringify(res.body));
    assert.strictEqual(res.body.error.code, 'SELF_DELETION_FORBIDDEN');

    assert.ok(await Member.findById(member._id));
    assert.ok(await User.findById(admin._id));
    assert.ok(await SavingsAccount.findById(account._id));
  });
});

describe('document and role delete restrictions', () => {
  test('restricts document deletion to Super Admin', async () => {
    const doc = await seedDocument();
    const forbidden = await auth(
      request(app).delete(`/api/documents/${doc._id}`),
      generalSecretaryToken,
    );
    assert.strictEqual(forbidden.status, 403);
    assert.ok(await Document.findById(doc._id));

    const allowed = await auth(
      request(app).delete(`/api/documents/${doc._id}`),
      adminToken,
    );
    assert.strictEqual(allowed.status, 200, JSON.stringify(allowed.body));
    assert.strictEqual(await Document.findById(doc._id), null);
  });

  test('forbids non-super-admin users even with roles.delete permission', async () => {
    const targetRole = await Role.create({
      name: `custom_target_${++seq}`,
      description: 'Unused custom role',
      isSystemLocked: false,
      permissions: [],
    });
    const res = await auth(
      request(app).delete(`/api/roles/${targetRole._id}`),
      customRoleAdminToken,
    );
    assert.strictEqual(res.status, 403);
    assert.ok(await Role.findById(targetRole._id));
  });

  test('lets Super Admin delete unused custom roles, guarding system and in-use roles', async () => {
    const unused = await Role.create({
      name: `custom_unused_${++seq}`,
      description: 'Unused custom role',
      isSystemLocked: false,
      permissions: [],
    });
    let res = await auth(request(app).delete(`/api/roles/${unused._id}`), adminToken);
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.strictEqual(await Role.findById(unused._id), null);

    const locked = await Role.create({
      name: `custom_locked_${++seq}`,
      description: 'Locked custom role',
      isSystemLocked: true,
      permissions: [],
    });
    res = await auth(request(app).delete(`/api/roles/${locked._id}`), adminToken);
    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.body.error.code, 'SYSTEM_ROLE_DELETE_FORBIDDEN');

    const superAdminRole = await Role.findOne({ name: 'super_admin' });
    res = await auth(request(app).delete(`/api/roles/${superAdminRole._id}`), adminToken);
    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.body.error.code, 'SUPER_ADMIN_ROLE_DELETE_FORBIDDEN');

    res = await auth(request(app).delete(`/api/roles/${customRoleAdminRole._id}`), adminToken);
    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.body.error.code, 'ROLE_IN_USE');
  });
});

describe('child deletes never remove the parent Member or linked User', () => {
  const childScenarios = [
    {
      name: 'payment',
      async setup() {
        const { member, linkedUser } = await makeLinkedMember();
        const account = await makeAccount(member);
        const entry = await seedPaidEntry({ member, account });
        return { member, linkedUser, entity: 'payments', id: entry.payment._id };
      },
    },
    {
      name: 'savings transaction',
      async setup() {
        const { member, linkedUser } = await makeLinkedMember();
        const account = await makeAccount(member);
        const entry = await seedPaidEntry({ member, account });
        return { member, linkedUser, entity: 'savings-transactions', id: entry.txn._id };
      },
    },
    {
      name: 'unreferenced savings due',
      async setup() {
        const { member, linkedUser } = await makeLinkedMember();
        const due = await makeDue(member);
        return { member, linkedUser, entity: 'savings-dues', id: due._id };
      },
    },
  ];

  for (const scenario of childScenarios) {
    test(`deleting a ${scenario.name} keeps the Member and linked User intact`, async () => {
      const { member, linkedUser, entity, id } = await scenario.setup();
      const memberCountBefore = await Member.countDocuments();
      const userCountBefore = await User.countDocuments();

      const res = await permanentDelete(entity, id, adminToken);
      assert.strictEqual(res.status, 200, JSON.stringify(res.body));
      assert.strictEqual(res.body.data.deleted.members, 0);
      assert.strictEqual(res.body.data.deleted.users, 0);

      assert.ok(await Member.findById(member._id), 'parent Member must survive child delete');
      assert.ok(await User.findById(linkedUser._id), 'linked User must survive child delete');
      assert.strictEqual(await Member.countDocuments(), memberCountBefore);
      assert.strictEqual(await User.countDocuments(), userCountBefore);
    });
  }
});
