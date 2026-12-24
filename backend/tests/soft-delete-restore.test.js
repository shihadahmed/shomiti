import './helpers/test-env.js';
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert';
import request from 'supertest';
import mongoose from 'mongoose';
import DeletionBatch from '../src/models/DeletionBatch.js';
import { withDeleted } from '../src/utils/softDeleteScope.js';
import { setupRecordTestEnv } from './helpers/record-fixtures.js';
import { ROLES } from '../src/config/constants.js';

let env;

before(async () => {
  env = await setupRecordTestEnv();
});

after(async () => {
  await env.cleanup();
});

beforeEach(async () => {
  await DeletionBatch.deleteMany({});
});

describe('restore authorization', () => {
  test('requires super admin', async () => {
    const id = new mongoose.Types.ObjectId();
    const cases = [
      ['treasurer', env.tokens.treasurer],
      ['customAdmin', env.tokens.customAdmin],
    ];
    for (const [role, token] of cases) {
      const res = await env.restore('payments', id, token);
      assert.strictEqual(res.status, 403, `${role}: ${JSON.stringify(res.body)}`);
      assert.strictEqual(res.body.error.code, 'ROLE_NOT_ALLOWED');
    }
  });

  test('super admin can restore a deleted root', async () => {
    const member = await env.makeMember();
    const account = await env.makeAccount(member);
    const entry = await env.seedPaidEntry({ member, account });
    const del = await env.softDelete(
      'savings-transactions',
      entry.txn._id,
      env.tokens.treasurer,
    );
    assert.strictEqual(del.status, 200);

    const res = await env.restore(
      'savings-transactions',
      entry.txn._id,
      env.tokens.admin,
    );
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.strictEqual(res.body.data.root.deletedAsRoot, false);
    assert.strictEqual(res.body.data.root.deletedAt, null);
    assert.strictEqual(res.body.data.restored.savingsTransactions, 1);
    assert.strictEqual(res.body.data.restored.payments, 1);
    assert.strictEqual(res.body.data.restored.savingsDues, 1);

    const batch = await DeletionBatch.findById(res.body.data.batchId ?? del.body.data.batchId);
    assert.ok(batch);
    assert.strictEqual(batch.status, 'restored');
    assert.ok(batch.restoredAt);
    assert.strictEqual(String(batch.restoredBy), String(env.admin._id));

    const txn = await env.mongoose.model('SavingsTransaction').findById(entry.txn._id);
    assert.ok(txn);
    assert.strictEqual(txn.deletedAt, null);
    assert.strictEqual(txn.deletedAsRoot, false);

    const payment = await env.mongoose.model('Payment').findById(entry.payment._id);
    assert.ok(payment);
    assert.strictEqual(payment.deletedAt, null);

    const due = await env.mongoose.model('SavingsDue').findById(entry.due._id);
    assert.ok(due);
    assert.strictEqual(due.deletedAt, null);

    const refreshedAccount = await env.mongoose.model('SavingsAccount').findById(account._id);
    assert.strictEqual(refreshedAccount.balancePaisa, 100000);
  });
});

describe('restore errors & rollback', () => {
  test('restoring an active record -> 409 RECORD_NOT_DELETED', async () => {
    const member = await env.makeMember();
    const account = await env.makeAccount(member);
    const entry = await env.seedPaidEntry({ member, account });
    const res = await env.restore(
      'savings-transactions',
      entry.txn._id,
      env.tokens.admin,
    );
    assert.strictEqual(res.status, 409);
    assert.strictEqual(res.body.error.code, 'RECORD_NOT_DELETED');
  });

  test('restoring a cascaded child -> 409 NOT_A_DELETION_ROOT', async () => {
    const member = await env.makeMember();
    const account = await env.makeAccount(member);
    const entry = await env.seedPaidEntry({ member, account });
    await env.softDelete(
      'savings-transactions',
      entry.txn._id,
      env.tokens.treasurer,
    );
    const res = await env.restore(
      'payments',
      entry.payment._id,
      env.tokens.admin,
    );
    assert.strictEqual(res.status, 409);
    assert.strictEqual(res.body.error.code, 'NOT_A_DELETION_ROOT');
  });

  test('restoring a member batch deactivates/reactivates linked users correctly', async () => {
    const member = await env.makeMember();
    const activeUser = await env.createUser(ROLES.MEMBER);
    member.userId = activeUser._id;
    await member.save();
    const inactiveUser = await env.createUser(ROLES.TREASURER, {
      memberId: member._id,
      isActive: false,
    });

    const account = await env.makeAccount(member);
    await env.seedPaidEntry({ member, account });
    const del = await env.softDelete('members', member._id, env.tokens.treasurer);
    assert.strictEqual(del.status, 200);

    const u1Before = await env.mongoose.model('User').findById(activeUser._id).select('+tokenVersion');
    assert.strictEqual(u1Before.isActive, false);

    const res = await env.restore('members', member._id, env.tokens.admin);
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.strictEqual(res.body.data.restored.users, 1);

    const u1After = await env.mongoose.model('User').findById(activeUser._id).select('+tokenVersion');
    assert.strictEqual(u1After.isActive, true);
    assert.strictEqual(u1After.tokenVersion, u1Before.tokenVersion);

    const u2After = await env.mongoose.model('User').findById(inactiveUser._id).select('+tokenVersion');
    assert.strictEqual(u2After.isActive, false);
    assert.strictEqual(u2After.tokenVersion, 0);

    assert.ok(await env.mongoose.model('Member').findById(member._id));
    assert.ok(await env.mongoose.model('SavingsAccount').findById(account._id));
  });

  test('older batch untouched: restore member batch leaves earlier MSA batch deleted', async () => {
    const member = await env.makeMember();
    const account = await env.makeAccount(member);
    const msa = await env.makeMemberAccount(member);
    await env.seedPaidEntry({ member, account, memberAccount: msa });

    const batchA = await env.softDelete(
      'member-savings-accounts',
      msa._id,
      env.tokens.treasurer,
    );
    assert.strictEqual(batchA.status, 200);

    const batchB = await env.softDelete('members', member._id, env.tokens.treasurer);
    assert.strictEqual(batchB.status, 200);

    const res = await env.restore('members', member._id, env.tokens.admin);
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));

    const msaAfter = await env.mongoose.model('MemberSavingsAccount').findById(msa._id, null, withDeleted());
    assert.strictEqual(msaAfter.deletedAt != null, true);
    assert.strictEqual(String(msaAfter.deletionBatch), String(batchA.body.data.batchId));

    // Then restoring MSA A succeeds because the member is active now.
    const resA = await env.restore(
      'member-savings-accounts',
      msa._id,
      env.tokens.admin,
    );
    assert.strictEqual(resA.status, 200, JSON.stringify(resA.body));
    const msaRestored = await env.mongoose.model('MemberSavingsAccount').findById(msa._id);
    assert.strictEqual(msaRestored.deletedAt, null);
  });

  test('restore MSA while member still deleted -> 409 RESTORE_PARENT_DELETED', async () => {
    const member = await env.makeMember();
    const account = await env.makeAccount(member);
    const msa = await env.makeMemberAccount(member);
    await env.seedPaidEntry({ member, account, memberAccount: msa });

    // MSA is its own deletion root (batch A).
    await env.softDelete('member-savings-accounts', msa._id, env.tokens.treasurer);
    // Member is a separate deletion root (batch B).
    await env.softDelete('members', member._id, env.tokens.treasurer);

    const res = await env.restore(
      'member-savings-accounts',
      msa._id,
      env.tokens.admin,
    );
    assert.strictEqual(res.status, 409);
    assert.strictEqual(res.body.error.code, 'RESTORE_PARENT_DELETED');
    const msaStill = await env.mongoose.model('MemberSavingsAccount').findById(msa._id, null, withDeleted());
    assert.strictEqual(msaStill.deletedAt != null, true);
  });
});

describe('restore due conflict', () => {
  test('restore due blocked by active replacement due, then unblocked', async () => {
    const member = await env.makeMember();
    const account = await env.makeAccount(member);
    const entry = await env.seedPaidEntry({ member, account });

    // Delete due A -> batch A.
    const delA = await env.softDelete('savings-dues', entry.due._id, env.tokens.treasurer);
    assert.strictEqual(delA.status, 200);

    // Create a replacement active due with the same key (member, account, type, period).
    const replacement = await env.makeDue(member, {
      savingsAccount: entry.due.savingsAccount,
      savingsType: entry.due.savingsType,
      period: entry.due.period,
      status: 'paid',
      paidAt: new Date(),
    });

    // Restore A -> conflict because replacement is active.
    const resA = await env.restore('savings-dues', entry.due._id, env.tokens.admin);
    assert.strictEqual(resA.status, 409);
    assert.strictEqual(resA.body.error.code, 'RESTORE_DUE_CONFLICT');
    const stillDeleted = await env.mongoose.model('SavingsDue').findById(entry.due._id, null, withDeleted());
    assert.ok(stillDeleted);
    assert.strictEqual(stillDeleted.deletedAt != null, true);

    // Soft delete the replacement due -> no longer active.
    await env.softDelete('savings-dues', replacement._id, env.tokens.treasurer);

    // Restore A -> succeeds.
    const resA2 = await env.restore('savings-dues', entry.due._id, env.tokens.admin);
    assert.strictEqual(resA2.status, 200, JSON.stringify(resA2.body));
    const restoredA = await env.mongoose.model('SavingsDue').findById(entry.due._id);
    assert.ok(restoredA);
    assert.strictEqual(restoredA.deletedAt, null);

    // Restore B -> conflict because A is now active.
    const resB = await env.restore('savings-dues', replacement._id, env.tokens.admin);
    assert.strictEqual(resB.status, 409);
    assert.strictEqual(resB.body.error.code, 'RESTORE_DUE_CONFLICT');
  });
});
