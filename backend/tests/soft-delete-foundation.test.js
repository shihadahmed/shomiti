import './helpers/test-env.js';
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Member from '../src/models/Member.js';
import SavingsAccount from '../src/models/SavingsAccount.js';
import MemberSavingsAccount from '../src/models/MemberSavingsAccount.js';
import Payment from '../src/models/Payment.js';
import SavingsTransaction from '../src/models/SavingsTransaction.js';
import SavingsDue from '../src/models/SavingsDue.js';
import ApprovalRequest from '../src/models/ApprovalRequest.js';
import Notification from '../src/models/Notification.js';
import SavingsReminder from '../src/models/SavingsReminder.js';
import SchemeEnrollment from '../src/models/SchemeEnrollment.js';
import Document from '../src/models/Document.js';
import DeletionBatch from '../src/models/DeletionBatch.js';
import ApiError from '../src/utils/ApiError.js';
import {
  isSuperAdmin,
  isSoftDeleteActor,
  assertSuperAdmin,
  assertSoftDeleteActor,
} from '../src/utils/recordRoles.js';
import { getRecordEntity } from '../src/utils/recordEntities.js';
import { withDeleted, rootScopeFor } from '../src/utils/softDeleteScope.js';

let mongoServer;
let seq = 0;

function assertApiError(error, status, code) {
  assert.ok(error instanceof ApiError, `expected ApiError, got ${error}`);
  assert.strictEqual(error.status, status);
  assert.strictEqual(error.code, code);
}

function makeMemberPayload(overrides = {}) {
  const n = ++seq;
  return {
    code: `FND${n}`,
    fullName: `Foundation Member ${n}`,
    nid: `FNID${Date.now()}${n}`,
    phone: `015${String(30000000 + n).padStart(8, '0')}`,
    status: 'active',
    ...overrides,
  };
}

async function createThreeMembers() {
  const a = await Member.create(makeMemberPayload({ fullName: 'Alpha Active' }));
  const b = await Member.create(makeMemberPayload({ fullName: 'Beta Root', code: 'B' }));
  const c = await Member.create(makeMemberPayload({ fullName: 'Gamma Child' }));
  const deletedAt = new Date();
  const actor = new mongoose.Types.ObjectId();
  await Member.collection.updateOne(
    { _id: b._id },
    { $set: { deletedAt, deletedBy: actor, deletedAsRoot: true } },
  );
  await Member.collection.updateOne(
    { _id: c._id },
    { $set: { deletedAt, deletedBy: actor, deletedAsRoot: false } },
  );
  return { a, b, c };
}

before(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
});

after(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

beforeEach(async () => {
  await Promise.all([
    Member.collection.deleteMany({}),
    SavingsAccount.collection.deleteMany({}),
    DeletionBatch.collection.deleteMany({}),
  ]);
});

test('role predicates are exact for soft delete and super admin', () => {
  assert.strictEqual(isSoftDeleteActor({ role: 'treasurer' }), true);
  assert.strictEqual(isSoftDeleteActor({ role: 'Admin' }), true);
  assert.strictEqual(isSoftDeleteActor({ role: 'admin' }), true);
  assert.strictEqual(isSoftDeleteActor({ role: ' ADMIN ' }), true);
  assert.strictEqual(isSoftDeleteActor({ role: 'super_admin' }), false);
  assert.strictEqual(isSoftDeleteActor({ role: 'general_secretary' }), false);
  assert.strictEqual(isSoftDeleteActor({ role: 'member' }), false);
  assert.strictEqual(isSoftDeleteActor(null), false);
  assert.strictEqual(isSuperAdmin({ role: 'super_admin' }), true);
  assert.strictEqual(isSuperAdmin({ role: 'treasurer' }), false);
  assert.strictEqual(isSuperAdmin(null), false);

  assert.throws(
    () => assertSoftDeleteActor({ role: 'super_admin' }),
    (error) => {
      assertApiError(error, 403, 'ROLE_NOT_ALLOWED');
      return true;
    },
  );
  assert.throws(
    () => assertSuperAdmin({ role: 'treasurer' }),
    (error) => {
      assertApiError(error, 403, 'ROLE_NOT_ALLOWED');
      return true;
    },
  );
  assert.doesNotThrow(() => assertSoftDeleteActor({ role: ' ADMIN ' }));
  assert.doesNotThrow(() => assertSuperAdmin({ role: 'super_admin' }));
});

test('record entity registry resolves all six entities and rejects unknown slugs', () => {
  const expected = {
    members: ['Member', 'member', 'MEMBER_NOT_FOUND'],
    'savings-accounts': ['SavingsAccount', 'savings_account', 'SAVINGS_ACCOUNT_NOT_FOUND'],
    'member-savings-accounts': [
      'MemberSavingsAccount',
      'member_savings_account',
      'MEMBER_SAVINGS_ACCOUNT_NOT_FOUND',
    ],
    payments: ['Payment', 'payment', 'PAYMENT_NOT_FOUND'],
    'savings-transactions': [
      'SavingsTransaction',
      'savings_transaction',
      'SAVINGS_TRANSACTION_NOT_FOUND',
    ],
    'savings-dues': ['SavingsDue', 'savings_due', 'SAVINGS_DUE_NOT_FOUND'],
  };

  for (const [slug, [modelName, singular, notFoundCode]] of Object.entries(expected)) {
    const config = getRecordEntity(slug);
    assert.strictEqual(config.modelName, modelName);
    assert.strictEqual(config.singular, singular);
    assert.strictEqual(config.notFoundCode, notFoundCode);
    assert.ok(config.model);
  }

  assert.throws(
    () => getRecordEntity('widgets'),
    (error) => {
      assertApiError(error, 400, 'INVALID_DELETE_ENTITY');
      return true;
    },
  );
});

test('soft-delete scope helpers preserve options and only unlock roots for super admin', () => {
  const session = { id: 'session' };
  assert.deepStrictEqual(withDeleted({ session }), { session, includeDeleted: true });
  assert.deepStrictEqual(withDeleted(), { includeDeleted: true });
  assert.deepStrictEqual(rootScopeFor({ role: 'super_admin' }), {
    includeDeletedRoots: true,
  });
  assert.deepStrictEqual(rootScopeFor({ role: 'treasurer' }), {});
  assert.deepStrictEqual(rootScopeFor({ role: 'Admin' }), {});
  assert.deepStrictEqual(rootScopeFor(null), {});
});

test('all eleven models declare soft-delete fields and defaults, and DeletionBatch stores the spec shape', async () => {
  const models = [
    Member,
    SavingsAccount,
    MemberSavingsAccount,
    Payment,
    SavingsTransaction,
    SavingsDue,
    ApprovalRequest,
    Notification,
    SavingsReminder,
    SchemeEnrollment,
    Document,
  ];
  for (const Model of models) {
    assert.ok(Model.schema.path('deletedAt'), `${Model.modelName} missing deletedAt`);
    assert.ok(Model.schema.path('deletedBy'), `${Model.modelName} missing deletedBy`);
    assert.ok(Model.schema.path('deletionBatch'), `${Model.modelName} missing deletionBatch`);
    assert.ok(Model.schema.path('deletedAsRoot'), `${Model.modelName} missing deletedAsRoot`);
    assert.strictEqual(Model.schema.path('deletedAt').options.default, null);
    assert.strictEqual(Model.schema.path('deletedBy').options.default, null);
    assert.strictEqual(Model.schema.path('deletionBatch').options.default, null);
    assert.strictEqual(Model.schema.path('deletedAsRoot').options.default, false);
  }

  const created = await Member.create(makeMemberPayload());
  assert.strictEqual(created.deletedAt, null);
  assert.strictEqual(created.deletedBy, null);
  assert.strictEqual(created.deletionBatch, null);
  assert.strictEqual(created.deletedAsRoot, false);

  const actor = new mongoose.Types.ObjectId();
  const rootId = new mongoose.Types.ObjectId();
  const batch = await DeletionBatch.create({
    entity: 'payments',
    rootModel: 'Payment',
    rootId,
    actor,
    actorRole: 'treasurer',
  });
  assert.strictEqual(batch.status, 'deleted');
  assert.strictEqual(String(batch.actor), String(actor));
  assert.strictEqual(String(batch.rootId), String(rootId));
  assert.strictEqual(batch.restoredAt, null);
  assert.strictEqual(batch.restoredBy, null);
  assert.strictEqual(batch.purgedAt, null);
  assert.strictEqual(batch.purgedBy, null);
  assert.deepStrictEqual(batch.affected.members, []);
  assert.deepStrictEqual(batch.affected.savingsAccounts, []);
  assert.deepStrictEqual(batch.affected.memberSavingsAccounts, []);
  assert.deepStrictEqual(batch.affected.savingsTransactions, []);
  assert.deepStrictEqual(batch.affected.payments, []);
  assert.deepStrictEqual(batch.affected.savingsDues, []);
  assert.deepStrictEqual(batch.affected.savingsReminders, []);
  assert.deepStrictEqual(batch.affected.schemeEnrollments, []);
  assert.deepStrictEqual(batch.affected.documents, []);
  assert.deepStrictEqual(batch.affected.approvalRequests, []);
  assert.deepStrictEqual(batch.affected.notifications, []);
  assert.deepStrictEqual(batch.affected.users, []);
  assert.deepStrictEqual(batch.meta.touchedAccountIds, []);
  assert.deepStrictEqual(batch.meta.reconciledDueIds, []);
  assert.deepStrictEqual(batch.meta.counts, {});
});

test('default queries hide cascaded and root-deleted docs and compose with existing OR filters', async () => {
  const { a, b, c } = await createThreeMembers();
  const ids = [a._id, b._id, c._id];

  const activeFind = await Member.find({ _id: { $in: ids } });
  assert.deepStrictEqual(activeFind.map((doc) => String(doc._id)), [String(a._id)]);
  assert.strictEqual(await Member.countDocuments({ _id: { $in: ids } }), 1);

  const composed = await Member.find({
    $or: [{ fullName: /Alpha Active/ }, { code: 'B' }],
  });
  assert.deepStrictEqual(composed.map((doc) => String(doc._id)), [String(a._id)]);

  const distinctCodes = await Member.distinct('code', { _id: { $in: ids } });
  assert.deepStrictEqual(distinctCodes, [a.code]);

  const withAll = await Member.find({ _id: { $in: ids } }, null, withDeleted());
  assert.strictEqual(withAll.length, 3);
  const withRoots = await Member.find({ _id: { $in: ids } }, null, {
    includeDeletedRoots: true,
  });
  assert.deepStrictEqual(
    withRoots.map((doc) => String(doc._id)).sort(),
    [String(a._id), String(b._id)].sort(),
  );

  const defaultAggregate = await Member.aggregate([{ $match: { _id: { $in: ids } } }]);
  assert.deepStrictEqual(defaultAggregate.map((doc) => String(doc._id)), [String(a._id)]);
  const allAggregate = await Member.aggregate(
    [{ $match: { _id: { $in: ids } } }],
    withDeleted(),
  );
  assert.strictEqual(allAggregate.length, 3);
  const rootAggregate = await Member.aggregate(
    [{ $match: { _id: { $in: ids } } }],
    { includeDeletedRoots: true },
  );
  assert.deepStrictEqual(
    rootAggregate.map((doc) => String(doc._id)).sort(),
    [String(a._id), String(b._id)].sort(),
  );
});

test('default updates, deletes, findOneAnd*, replaceOne and populate stay active-only', async () => {
  const { a, b, c } = await createThreeMembers();
  const ids = [a._id, b._id, c._id];

  const updateDeleted = await Member.updateOne({ _id: b._id }, { $set: { notes: 'hidden' } });
  assert.strictEqual(updateDeleted.matchedCount, 0);
  const updateManyResult = await Member.updateMany({ _id: { $in: ids } }, { $set: { notes: 'active' } });
  assert.strictEqual(updateManyResult.matchedCount, 1);
  const rawB = await Member.collection.findOne({ _id: b._id });
  assert.strictEqual(rawB.notes, undefined);
  const updateWithDeleted = await Member.updateMany(
    { _id: { $in: ids } },
    { $set: { notes: 'all' } },
    withDeleted(),
  );
  assert.strictEqual(updateWithDeleted.matchedCount, 3);

  assert.strictEqual(await Member.findOne({ _id: b._id }), null);
  assert.ok(await Member.findOne({ _id: b._id }, null, withDeleted()));
  assert.strictEqual(await Member.findOne({ _id: b._id }, null, { includeDeletedRoots: true }).then(Boolean), true);
  assert.strictEqual(await Member.findOne({ _id: c._id }, null, { includeDeletedRoots: true }), null);

  const findOneAndUpdateDeleted = await Member.findOneAndUpdate(
    { _id: b._id },
    { $set: { notes: 'nope' } },
    { new: true },
  );
  assert.strictEqual(findOneAndUpdateDeleted, null);
  const findOneAndUpdateWithDeleted = await Member.findOneAndUpdate(
    { _id: b._id },
    { $set: { notes: 'updated' } },
    { new: true, ...withDeleted() },
  );
  assert.strictEqual(findOneAndUpdateWithDeleted.notes, 'updated');

  const upserted = await Member.findOneAndUpdate(
    { code: 'UPSERT1' },
    {
      $setOnInsert: {
        fullName: 'Upserted Member',
        nid: `UPNID${Date.now()}`,
        phone: '01599999999',
      },
    },
    { upsert: true, new: true },
  );
  assert.ok(upserted);
  assert.strictEqual(upserted.deletedAt, null);
  assert.strictEqual(upserted.deletedAsRoot, false);

  const replaced = await Member.replaceOne(
    { _id: b._id },
    makeMemberPayload({ code: 'REPLACED', fullName: 'Should Not Replace' }),
  );
  assert.strictEqual(replaced.matchedCount, 0);

  assert.strictEqual((await Member.deleteOne({ _id: b._id })).deletedCount, 0);
  assert.strictEqual((await Member.deleteMany({ _id: c._id })).deletedCount, 0);

  const accountForA = await SavingsAccount.create({
    accountNo: `FNDACC${++seq}`,
    member: a._id,
    status: 'active',
  });
  const accountForB = await SavingsAccount.create({
    accountNo: `FNDACC${++seq}`,
    member: b._id,
    status: 'active',
  });
  const accountForC = await SavingsAccount.create({
    accountNo: `FNDACC${++seq}`,
    member: c._id,
    status: 'active',
  });

  const populateDefault = await SavingsAccount.findById(accountForA._id).populate('member');
  assert.strictEqual(String(populateDefault.member._id), String(a._id));
  const populateDefaultDeleted = await SavingsAccount.findById(accountForB._id).populate('member');
  assert.strictEqual(populateDefaultDeleted.member, null);

  const populateRoots = await SavingsAccount.find({ _id: { $in: [accountForB._id, accountForC._id] } })
    .populate({ path: 'member', options: { includeDeletedRoots: true } })
    .sort({ accountNo: 1 });
  const byMemberId = Object.fromEntries(
    populateRoots.map((doc) => [String(doc._id), doc.member ? String(doc.member._id) : null]),
  );
  assert.strictEqual(byMemberId[String(accountForB._id)], String(b._id));
  assert.strictEqual(byMemberId[String(accountForC._id)], null);

  // Explicit withDeleted() also unlocks hard deletes.
  assert.strictEqual((await Member.deleteMany({ _id: b._id }, withDeleted())).deletedCount, 1);
  assert.strictEqual((await Member.deleteOne({ _id: c._id })).deletedCount, 0);
  assert.strictEqual((await Member.deleteOne({ _id: c._id }, withDeleted())).deletedCount, 1);
});
