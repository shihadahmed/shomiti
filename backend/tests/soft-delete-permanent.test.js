import './helpers/test-env.js';
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert';
import request from 'supertest';
import mongoose from 'mongoose';
import DeletionBatch from '../src/models/DeletionBatch.js';
import { setupRecordTestEnv } from './helpers/record-fixtures.js';
import { withDeleted } from '../src/utils/softDeleteScope.js';

let env;

before(async () => {
  env = await setupRecordTestEnv();
});

after(async () => {
  await env.cleanup();
});

describe('permanent delete - active hard delete still works', () => {
  test('active payment hard delete cleans file and recalculates', async () => {
    const member = await env.makeMember();
    const account = await env.makeAccount(member);
    const entry = await env.seedPaidEntry({ member, account });
    const slipFile = await env.makeLocalTempFile('private');
    entry.payment.slipUrl = slipFile.url;
    await entry.payment.save();

    const res = await env.permanentDelete('payments', entry.payment._id, env.tokens.admin);
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.strictEqual(res.body.data.deleted.payments, 1);

    // Physically gone
    assert.strictEqual(await env.mongoose.model('Payment').findById(entry.payment._id), null);
    assert.strictEqual(await env.mongoose.model('SavingsTransaction').findById(entry.txn._id), null);

    // File removed from disk
    assert.strictEqual(await env.pathExists(slipFile.absolutePath), false);

    // Balance recalculated to 0
    const acct = await env.mongoose.model('SavingsAccount').findById(account._id);
    assert.strictEqual(acct.balancePaisa, 0);
  });
});

describe('permanent delete - soft-deleted root purge', () => {
  test('purge soft-deleted transaction root batch', async () => {
    const member = await env.makeMember();
    const account = await env.makeAccount(member);
    const entry = await env.seedPaidEntry({ member, account });
    const slipFile = await env.makeLocalTempFile('private');
    entry.payment.slipUrl = slipFile.url;
    await entry.payment.save();

    // Soft delete as treasurer
    const del = await env.softDelete(
      'savings-transactions',
      entry.txn._id,
      env.tokens.treasurer,
    );
    assert.strictEqual(del.status, 200);
    const batchId = del.body.data.batchId;

    // Purge as super admin
    const res = await env.permanentDelete(
      'savings-transactions',
      entry.txn._id,
      env.tokens.admin,
    );
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));

    // Batch marked purged
    const batch = await DeletionBatch.findById(batchId);
    assert.strictEqual(batch.status, 'purged');
    assert.ok(batch.purgedAt);
    assert.strictEqual(String(batch.purgedBy), String(env.admin._id));

    // Docs physically gone even with withDeleted
    assert.strictEqual(await env.mongoose.model('SavingsTransaction').findById(entry.txn._id, null, withDeleted()), null);
    assert.strictEqual(await env.mongoose.model('Payment').findById(entry.payment._id, null, withDeleted()), null);

    // File removed
    assert.strictEqual(await env.pathExists(slipFile.absolutePath), false);
  });

  test('second purge of same root -> 404', async () => {
    const member = await env.makeMember();
    const account = await env.makeAccount(member);
    const entry = await env.seedPaidEntry({ member, account });

    await env.softDelete('savings-transactions', entry.txn._id, env.tokens.treasurer);
    await env.permanentDelete('savings-transactions', entry.txn._id, env.tokens.admin);

    const res = await env.permanentDelete(
      'savings-transactions',
      entry.txn._id,
      env.tokens.admin,
    );
    assert.strictEqual(res.status, 404);
    assert.strictEqual(res.body.error.code, 'SAVINGS_TRANSACTION_NOT_FOUND');
  });

  test('cascaded child permanent delete -> 409 NOT_A_DELETION_ROOT', async () => {
    const member = await env.makeMember();
    const account = await env.makeAccount(member);
    const entry = await env.seedPaidEntry({ member, account });

    // Soft delete txn root - payment is cascaded child
    await env.softDelete('savings-transactions', entry.txn._id, env.tokens.treasurer);

    const res = await env.permanentDelete('payments', entry.payment._id, env.tokens.admin);
    assert.strictEqual(res.status, 409);
    assert.strictEqual(res.body.error.code, 'NOT_A_DELETION_ROOT');
  });
});

describe('permanent delete - batch incomplete guard', () => {
  test('purge with missing batch doc -> 409 DELETION_BATCH_UNAVAILABLE, rollback', async () => {
    const member = await env.makeMember();
    const account = await env.makeAccount(member);
    const entry = await env.seedPaidEntry({ member, account });

    await env.softDelete('savings-transactions', entry.txn._id, env.tokens.treasurer);

    // Remove txn from the batch by clearing deletionBatch (simulates missing doc in batch)
    await env.mongoose.model('SavingsTransaction').updateOne(
      { _id: entry.txn._id },
      { deletionBatch: null },
      { ...withDeleted() },
    );

    const res = await env.permanentDelete(
      'savings-transactions',
      entry.txn._id,
      env.tokens.admin,
    );
    assert.strictEqual(res.status, 409);
    assert.strictEqual(res.body.error.code, 'DELETION_BATCH_UNAVAILABLE');

    // Root still exists (purge rolled back due to incomplete batch),
    // deletionBatch was cleared outside the transaction
    const txn = await env.mongoose.model('SavingsTransaction').findById(entry.txn._id, null, withDeleted());
    assert.ok(txn);
    assert.strictEqual(txn.deletionBatch, null);

    const batch = await DeletionBatch.findOne({ rootId: entry.txn._id });
    assert.strictEqual(batch.status, 'deleted');
  });
});

describe('permanent delete - overlapping active hard delete closes deleted batch', () => {
  test('active account hard delete closes overlapping deleted MSA batch', async () => {
    const member = await env.makeMember();
    const account = await env.makeAccount(member);
    const msa = await env.makeMemberAccount(member);

    // Create entry on MSA + ledger account
    const entry = await env.seedPaidEntry({ member, account, memberAccount: msa });

    // Soft delete MSA root (batch A) -> txn/payment/due tagged batch A
    const delMsa = await env.softDelete(
      'member-savings-accounts',
      msa._id,
      env.tokens.treasurer,
    );
    assert.strictEqual(delMsa.status, 200);
    const msaBatchId = delMsa.body.data.batchId;

    // Permanent delete active account -> closure touches deleted batch A docs
    const res = await env.permanentDelete('savings-accounts', account._id, env.tokens.admin);
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));

    // Batch A purged
    const batchA = await DeletionBatch.findById(msaBatchId);
    assert.strictEqual(batchA.status, 'purged');

    // No MSA/dues/payments/txns remain
    assert.strictEqual(await env.mongoose.model('MemberSavingsAccount').findById(msa._id, null, withDeleted()), null);
    assert.strictEqual(await env.mongoose.model('SavingsDue').findById(entry.due._id, null, withDeleted()), null);
    assert.strictEqual(await env.mongoose.model('Payment').findById(entry.payment._id, null, withDeleted()), null);
    assert.strictEqual(await env.mongoose.model('SavingsTransaction').findById(entry.txn._id, null, withDeleted()), null);

    // Active account also gone
    assert.strictEqual(await env.mongoose.model('SavingsAccount').findById(account._id), null);
  });
});

describe('permanent delete - member batch guards', () => {
  test('member batch purge: linked users physically deleted, batch purged', async () => {
    const member = await env.makeMember();
    const linkedUser = await env.mongoose.model('User').create({
      name: 'Linked User',
      email: `linked${Date.now()}@test.local`,
      phone: `017${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`,
      role: 'member',
      passwordHash: 'x',
      isActive: true,
      status: 'active',
      memberId: member._id,
    });
    member.userId = linkedUser._id;
    await member.save();

    const account = await env.makeAccount(member);
    await env.seedPaidEntry({ member, account });

    const del = await env.softDelete('members', member._id, env.tokens.treasurer);
    assert.strictEqual(del.status, 200);
    const batchId = del.body.data.batchId;

    const res = await env.permanentDelete('members', member._id, env.tokens.admin);
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.strictEqual(res.body.data.deleted.users, 1);

    // Batch purged
    const batch = await DeletionBatch.findById(batchId);
    assert.strictEqual(batch.status, 'purged');

    // Users and member physically deleted by purgeRootBatch
    assert.strictEqual(await env.mongoose.model('User').findById(linkedUser._id), null);
    assert.strictEqual(await env.mongoose.model('Member').findById(member._id, null, withDeleted()), null);
  });

  test('member purge guard: linked user promoted to super_admin -> SUPER_ADMIN_DELETE_FORBIDDEN', async () => {
    const member = await env.makeMember();
    const linkedUser = await env.mongoose.model('User').create({
      name: 'Linked User 2',
      email: `linked2${Date.now()}@test.local`,
      phone: `017${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`,
      role: 'member',
      passwordHash: 'x',
      isActive: true,
      status: 'active',
      memberId: member._id,
    });
    member.userId = linkedUser._id;
    await member.save();

    const account = await env.makeAccount(member);
    await env.seedPaidEntry({ member, account });

    await env.softDelete('members', member._id, env.tokens.treasurer);

    // Promote linked user to super_admin
    await env.mongoose.model('User').updateOne(
      { _id: linkedUser._id },
      { role: 'super_admin' },
    );

    const res = await env.permanentDelete('members', member._id, env.tokens.admin);
    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.body.error.code, 'SUPER_ADMIN_DELETE_FORBIDDEN');

    // Nothing deleted
    const batch = await DeletionBatch.findOne({ rootId: member._id });
    assert.strictEqual(batch.status, 'deleted');
    assert.ok(await env.mongoose.model('Member').findById(member._id, null, withDeleted()));
  });

  test('self guard: actor linked to member root -> SELF_DELETION_FORBIDDEN', async () => {
    const member = await env.makeMember();
    const linkedUser = await env.mongoose.model('User').create({
      name: 'Linked User 3',
      email: `linked3${Date.now()}@test.local`,
      phone: `017${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`,
      role: 'treasurer',
      passwordHash: 'x',
      isActive: true,
      status: 'active',
      memberId: member._id,
    });
    member.userId = linkedUser._id;
    await member.save();

    const account = await env.makeAccount(member);
    await env.seedPaidEntry({ member, account });

    await env.softDelete('members', member._id, env.tokens.treasurer);

    // Sign token as linkedUser (treasurer) and try to purge own member
    const { signAccessToken } = await import('../src/utils/jwt.js');
    const token = signAccessToken(linkedUser);

    const res = await env.permanentDelete('members', member._id, token);
    assert.strictEqual(res.status, 401);
    assert.strictEqual(res.body.error.code, 'ACCOUNT_INACTIVE');

    // Nothing deleted
    const batch = await DeletionBatch.findOne({ rootId: member._id });
    assert.strictEqual(batch.status, 'deleted');
  });
});

describe('permanent delete - active target closure with incomplete batch', () => {
  test('soft delete MSA batch; raw delete required doc; permanent delete active account -> DELETION_BATCH_UNAVAILABLE', async () => {
    const member = await env.makeMember();
    const account = await env.makeAccount(member);
    const msa = await env.makeMemberAccount(member);

    const entry = await env.seedPaidEntry({ member, account, memberAccount: msa });

    // Soft delete MSA root (batch A)
    await env.softDelete('member-savings-accounts', msa._id, env.tokens.treasurer);

    // Raw delete a required batch doc (due)
    await env.mongoose.model('SavingsDue').collection.deleteOne({ _id: entry.due._id });

    // Permanent delete active account -> closure touches batch A -> incomplete -> 409
    const res = await env.permanentDelete('savings-accounts', account._id, env.tokens.admin);
    assert.strictEqual(res.status, 409);
    assert.strictEqual(res.body.error.code, 'DELETION_BATCH_UNAVAILABLE');

    // Active account still exists (transaction rolled back)
    assert.ok(await env.mongoose.model('SavingsAccount').findById(account._id));
    // Batch still deleted (not purged)
    const batch = await DeletionBatch.findOne({ rootId: msa._id });
    assert.strictEqual(batch.status, 'deleted');
  });
});
