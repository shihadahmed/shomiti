import fs from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import app from '../../src/app.js';
import cloudinary from '../../src/config/cloudinary.js';
import { PRIVATE_UPLOAD_ROOT, PUBLIC_UPLOAD_ROOT } from '../../src/middleware/upload.js';
import User from '../../src/models/User.js';
import Role from '../../src/models/Role.js';
import Member from '../../src/models/Member.js';
import SavingsAccount from '../../src/models/SavingsAccount.js';
import MemberSavingsAccount from '../../src/models/MemberSavingsAccount.js';
import SavingsDue from '../../src/models/SavingsDue.js';
import Payment from '../../src/models/Payment.js';
import SavingsTransaction from '../../src/models/SavingsTransaction.js';
import SavingsReminder from '../../src/models/SavingsReminder.js';
import SavingsScheme from '../../src/models/SavingsScheme.js';
import SchemeEnrollment from '../../src/models/SchemeEnrollment.js';
import Document from '../../src/models/Document.js';
import ApprovalRequest from '../../src/models/ApprovalRequest.js';
import Notification from '../../src/models/Notification.js';
import { DEFAULT_SYSTEM_ROLES, MEMBER_STATUS, ROLES } from '../../src/config/constants.js';
import { signAccessToken } from '../../src/utils/jwt.js';
import { hashPassword } from '../../src/utils/password.js';

const CUSTOM_ADMIN_ROLE_NAME = 'Admin';
const CUSTOM_STAFF_ROLE_NAME = 'custom_staff';
const CUSTOM_ADMIN_PERMISSIONS = [
  'members.view',
  'savings.view',
  'savings.manual_entry_all',
  'savings.configure',
  'payments.view',
  'payments.verify_slips',
];

/**
 * Build a fully wired test environment for record soft-delete/restore tests.
 * Mirrors the fixture helpers and setup of `tests/hard-delete.test.js`.
 *
 * Returns `{ app, mongoose, mongoServer, admin, users, tokens, auth,
 *   softDelete, restore, permanentDelete, createUser, makeMember,
 *   makeLinkedMember, makeAccount, makeMemberAccount, makeDue, seedPaidEntry,
 *   seedSharedDue, makeScheme, makeEnrollment, seedApproval, seedDocument,
 *   seedReminder, seedNotification, makeLocalTempFile, pathExists,
 *   cloudinaryDestroyed, cleanup }`.
 */
export async function setupRecordTestEnv() {
  let mongoServer;
  const cloudinaryDestroyed = [];
  const originalCloudinaryDestroy = cloudinary.uploader.destroy;
  const tempFiles = [];

  cloudinary.uploader.destroy = async (publicId, options = {}) => {
    cloudinaryDestroyed.push({ publicId, resourceType: options.resource_type });
    return { result: 'ok' };
  };

  mongoServer = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });
  await mongoose.connect(mongoServer.getUri());
  await Role.create(DEFAULT_SYSTEM_ROLES);
  await Role.create({
    name: CUSTOM_ADMIN_ROLE_NAME,
    description: 'Custom Admin role for soft-delete tests',
    isSystemLocked: false,
    permissions: CUSTOM_ADMIN_PERMISSIONS,
  });
  await Role.create({
    name: CUSTOM_STAFF_ROLE_NAME,
    description: 'Custom staff role for soft-delete tests',
    isSystemLocked: false,
    permissions: ['members.view'],
  });

  const seq = { n: 0 };
  const next = () => {
    seq.n += 1;
    return seq.n;
  };

  const admin = await createUser(ROLES.SUPER_ADMIN);
  const adminToken = signAccessToken(admin);
  const treasurer = await createUser(ROLES.TREASURER);
  const treasurerToken = signAccessToken(treasurer);
  const generalSecretary = await createUser(ROLES.GENERAL_SECRETARY);
  const generalSecretaryToken = signAccessToken(generalSecretary);
  const president = await createUser(ROLES.PRESIDENT);
  const presidentToken = signAccessToken(president);
  const member = await createUser(ROLES.MEMBER);
  const memberToken = signAccessToken(member);
  const customAdmin = await createUser(CUSTOM_ADMIN_ROLE_NAME);
  const customAdminToken = signAccessToken(customAdmin);
  const customStaff = await createUser(CUSTOM_STAFF_ROLE_NAME);
  const customStaffToken = signAccessToken(customStaff);

  const users = {
    admin,
    treasurer,
    generalSecretary,
    president,
    member,
    customAdmin,
    customStaff,
  };
  const tokens = {
    admin: adminToken,
    treasurer: treasurerToken,
    generalSecretary: generalSecretaryToken,
    president: presidentToken,
    member: memberToken,
    customAdmin: customAdminToken,
    customStaff: customStaffToken,
  };

  const auth = (req, token) =>
    req
      .set('Authorization', `Bearer ${token}`)
      .set('X-Requested-With', 'XMLHttpRequest');

  const softDelete = (entity, id, token) =>
    auth(request(app).delete(`/api/records/${entity}/${id}`), token);

  const restore = (entity, id, token) =>
    auth(request(app).post(`/api/records/${entity}/${id}/restore`), token);

  const permanentDelete = (entity, id, token) =>
    auth(request(app).delete(`/api/admin/permanent/${entity}/${id}`), token);

  async function createUser(role, extra = {}) {
    const n = next();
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
    const n = next();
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
    const n = next();
    return SavingsAccount.create({
      accountNo: `ACC${n}`,
      member: member._id,
      balancePaisa: 0,
      status: 'active',
      ...overrides,
    });
  }

  async function makeMemberAccount(member, overrides = {}) {
    const n = next();
    return MemberSavingsAccount.create({
      member: member._id,
      accountNumber: n,
      startPeriod: '2026-01',
      status: 'approved',
      ...overrides,
    });
  }

  async function makeDue(member, overrides = {}) {
    const n = next();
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
    const n = next();
    const due = await SavingsDue.create({
      dueNo: `DUE${n}`,
      member: member._id,
      savingsAccount: memberAccount ? memberAccount._id : undefined,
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
    const n = next();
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

  async function makeScheme(savingsType) {
    const n = next();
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
    const n = next();
    return SchemeEnrollment.create({
      enrollmentNo: `ENR${n}`,
      member: member._id,
      scheme: scheme._id,
      startDate: new Date(),
      nextDueDate: new Date(Date.now() + 30 * 86400000),
    });
  }

  async function seedApproval(entityType, entityId, requestedBy = admin._id) {
    return ApprovalRequest.create({
      requestNo: `REQ${next()}`,
      entityType,
      entityId,
      action: 'test',
      requestedBy,
    });
  }

  async function seedDocument(overrides = {}) {
    const n = next();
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

  async function makeLocalTempFile(kind = 'private') {
    const isPrivate = kind === 'private';
    const root = isPrivate ? PRIVATE_UPLOAD_ROOT : PUBLIC_UPLOAD_ROOT;
    await fs.mkdir(root, { recursive: true });
    const fileName = `record-test-${Date.now()}-${next()}.bin`;
    const absolutePath = path.join(root, fileName);
    await fs.writeFile(absolutePath, 'record-test-content');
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

  async function cleanup() {
    cloudinary.uploader.destroy = originalCloudinaryDestroy;
    for (const file of tempFiles) {
      await fs.unlink(file).catch(() => {});
    }
    await mongoose.disconnect();
    await mongoServer.stop();
  }

  return {
    app,
    mongoose,
    mongoServer,
    admin,
    users,
    tokens,
    auth,
    softDelete,
    restore,
    permanentDelete,
    createUser,
    makeMember,
    makeLinkedMember,
    makeAccount,
    makeMemberAccount,
    makeDue,
    seedPaidEntry,
    seedSharedDue,
    makeScheme,
    makeEnrollment,
    seedApproval,
    seedDocument,
    seedReminder,
    seedNotification,
    makeLocalTempFile,
    pathExists,
    cloudinaryDestroyed,
    cleanup,
  };
}
