import './helpers/test-env.js';
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert';
import request from 'supertest';
import mongoose from 'mongoose';
import { setupRecordTestEnv } from './helpers/record-fixtures.js';

let env;

before(async () => {
  env = await setupRecordTestEnv();
});

after(async () => {
  await env.cleanup();
});

describe('MSA allocation withDeleted max', () => {
  test('soft delete MSA #1; ensureDefaultAccount creates #2 (no E11000); calling again returns #2', async () => {
    const member = await env.makeMember();
    const msa1 = await env.makeMemberAccount(member, { accountNumber: 1, status: 'approved' });

    // Soft delete MSA #1 as treasurer (root batch)
    const del = await env.softDelete(
      'member-savings-accounts',
      msa1._id,
      env.tokens.treasurer,
    );
    assert.strictEqual(del.status, 200, JSON.stringify(del.body));

    // ensureDefaultAccount should create #2 (next number from all rows incl deleted)
    const MemberSavingsAccount = env.mongoose.model('MemberSavingsAccount');
    const existing = await MemberSavingsAccount.findOne(
      { member: member._id },
      null,
      { includeDeleted: true },
    );
    assert.ok(existing, 'expected an existing account');
    assert.strictEqual(existing.accountNumber, 1);
    assert.strictEqual(existing.deletedAt != null, true);

    // Calling ensureDefaultAccount again should return #2 since #1 is deleted
    const accountService = await import('../src/services/member-savings-account.service.js');
    const created = await accountService.ensureDefaultAccount(member._id, env.admin, {});
    assert.strictEqual(created.accountNumber, 2);
    assert.strictEqual(created.status, 'approved');
    assert.strictEqual(created.deletedAt, null);

    // Calling again returns #2
    const again = await accountService.ensureDefaultAccount(member._id, env.admin, {});
    assert.strictEqual(again.accountNumber, 2);
    assert.strictEqual(String(again._id), String(created._id));
  });

  test('soft delete #2; applyForAdditionalAccount creates #3 (max over all incl deleted)', async () => {
    const member = await env.makeMember();
    const msa1 = await env.makeMemberAccount(member, { accountNumber: 1, status: 'approved' });
    const msa2 = await env.makeMemberAccount(member, { accountNumber: 2, status: 'approved' });

    // Soft delete #2 as treasurer
    await env.softDelete('member-savings-accounts', msa2._id, env.tokens.treasurer);

    // applyForAdditionalAccount should create #3 (max over all incl deleted = 2 -> 3)
    const accountService = await import('../src/services/member-savings-account.service.js');
    const linkedUser = await env.mongoose.model('User').findOne({ memberId: member._id });
    const actor = linkedUser || env.admin;

    const app = await accountService.applyForAdditionalAccount(
      member._id,
      { startPeriod: '2026-01', note: 'test' },
      env.admin,
      {},
    );
    assert.strictEqual(app.accountNumber, 3);
    assert.strictEqual(app.status, 'pending');
  });

  test('create pending app, soft delete it, apply again -> succeeds with next number', async () => {
    const member = await env.makeMember();
    const msa1 = await env.makeMemberAccount(member, { accountNumber: 1, status: 'approved' });

    // Create a pending application (#2)
    const accountService = await import('../src/services/member-savings-account.service.js');
    const pendingApp = await accountService.applyForAdditionalAccount(
      member._id,
      { startPeriod: '2026-01', note: 'pending' },
      env.admin,
      {},
    );
    assert.strictEqual(pendingApp.accountNumber, 2);
    assert.strictEqual(pendingApp.status, 'pending');

    // Soft delete the pending app as treasurer
    await env.softDelete('member-savings-accounts', pendingApp._id, env.tokens.treasurer);

    // getPendingApplications with super admin includes root-deleted pending
    const pending = await accountService.getPendingApplications({
      page: 1,
      limit: 20,
      search: '',
      actor: env.admin,
    });
    const pendingIds = pending.items.map((i) => String(i._id));
    assert.ok(pendingIds.includes(String(pendingApp._id)), 'soft-deleted pending should be in list for super admin');
    assert.ok(pending.items.length >= 1);
    assert.strictEqual(pending.meta.total, 1);
    assert.strictEqual(pending.items[0].deletedAsRoot, true);

    // applyForAdditionalAccount again -> should create #3 (deleted pending doesn't block)
    const app2 = await accountService.applyForAdditionalAccount(
      member._id,
      { startPeriod: '2026-02', note: 'pending2' },
      env.admin,
      {},
    );
    assert.strictEqual(app2.accountNumber, 3);
    assert.strictEqual(app2.status, 'pending');

    // getActiveAccounts should exclude deleted roots
    const active = await accountService.getActiveAccounts(member._id);
    assert.strictEqual(active.length, 1);
    assert.strictEqual(active[0].accountNumber, 1);
  });
});

describe('Kyc guards', () => {
  test('listPendingKyc excludes users linked to soft-deleted members', async () => {
    const { USER_STATUS } = await import('../src/config/constants.js');
    const kycService = await import('../src/services/kyc.service.js');

    // Member with linked user (PENDING_KYC)
    const member = await env.makeMember();
    const linkedUser = await env.mongoose.model('User').create({
      name: 'Linked KYC User',
      email: `linkedkyc${Date.now()}@test.local`,
      phone: `017${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`,
      role: 'member',
      passwordHash: await (await import('../src/utils/password.js')).hashPassword('Test@12345'),
      isActive: true,
      status: USER_STATUS.PENDING_KYC,
      memberId: member._id,
    });
    member.userId = linkedUser._id;
    await member.save();

    // Unlinked pending KYC user (no memberId)
    const unlinkedUser = await env.mongoose.model('User').create({
      name: 'Unlinked KYC User',
      email: `unlinkedkyc${Date.now()}@test.local`,
      phone: `017${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`,
      role: 'member',
      passwordHash: await (await import('../src/utils/password.js')).hashPassword('Test@12345'),
      isActive: true,
      status: USER_STATUS.PENDING_KYC,
    });

    // Soft delete the member via treasurer -> linked user isActive false
    const del = await env.softDelete('members', member._id, env.tokens.treasurer);
    assert.strictEqual(del.status, 200);

    // listPendingKyc as admin: excludes linked user, includes unlinked user
    const result = await kycService.listPendingKyc({});
    const ids = result.items.map((u) => String(u._id));
    assert.ok(ids.includes(String(unlinkedUser._id)), 'unlinked user should be in pending KYC');
    assert.strictEqual(ids.includes(String(linkedUser._id)), false, 'linked user should be excluded');
    assert.strictEqual(result.meta.total, 1);
  });

  test('decideKyc rejects with KYC_MEMBER_DELETED for user linked to soft-deleted member', async () => {
    const { USER_STATUS } = await import('../src/config/constants.js');
    const kycService = await import('../src/services/kyc.service.js');

    const member = await env.makeMember();
    const linkedUser = await env.mongoose.model('User').create({
      name: 'Linked KYC User 2',
      email: `linkedkyc2${Date.now()}@test.local`,
      phone: `017${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`,
      role: 'member',
      passwordHash: await (await import('../src/utils/password.js')).hashPassword('Test@12345'),
      isActive: true,
      status: USER_STATUS.PENDING_KYC,
      memberId: member._id,
    });
    member.userId = linkedUser._id;
    await member.save();

    // Soft delete member
    await env.softDelete('members', member._id, env.tokens.treasurer);

    // decideKyc should reject with KYC_MEMBER_DELETED
    const res = await kycService.decideKyc(
      linkedUser._id,
      { decision: 'approved', reason: '' },
      env.admin,
      {},
    ).then(
      () => { throw new Error('should have thrown'); },
      (err) => err,
    );
    assert.strictEqual(res.status, 409);
    assert.strictEqual(res.code, 'KYC_MEMBER_DELETED');

    // linked user still PENDING_KYC
    const userAfter = await env.mongoose.model('User').findById(linkedUser._id);
    assert.strictEqual(userAfter.status, USER_STATUS.PENDING_KYC);
  });

  test('unlinked user decide approved succeeds (status ACTIVE)', async () => {
    const { USER_STATUS } = await import('../src/config/constants.js');
    const kycService = await import('../src/services/kyc.service.js');

    const unlinkedUser = await env.mongoose.model('User').create({
      name: 'Unlinked KYC User 2',
      email: `unlinkedkyc2${Date.now()}@test.local`,
      phone: `017${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`,
      role: 'member',
      passwordHash: await (await import('../src/utils/password.js')).hashPassword('Test@12345'),
      isActive: true,
      status: USER_STATUS.PENDING_KYC,
    });

    const result = await kycService.decideKyc(
      unlinkedUser._id,
      { decision: 'approved', reason: '' },
      env.admin,
      {},
    );
    assert.strictEqual(result.requestType, 'initial');
    assert.strictEqual(result.user.status, USER_STATUS.ACTIVE);
  });

  test('restore member batch -> linked user isActive true again; listPendingKyc includes linked user; decideKyc succeeds', async () => {
    const { USER_STATUS } = await import('../src/config/constants.js');
    const kycService = await import('../src/services/kyc.service.js');

    const member = await env.makeMember();
    const linkedUser = await env.mongoose.model('User').create({
      name: 'Linked KYC User 3',
      email: `linkedkyc3${Date.now()}@test.local`,
      phone: `017${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`,
      role: 'member',
      passwordHash: await (await import('../src/utils/password.js')).hashPassword('Test@12345'),
      isActive: true,
      status: USER_STATUS.PENDING_KYC,
      memberId: member._id,
    });
    member.userId = linkedUser._id;
    await member.save();

    // Soft delete member
    const del = await env.softDelete('members', member._id, env.tokens.treasurer);
    assert.strictEqual(del.status, 200);

    // linked user isActive false after soft delete
    const uAfterDelete = await env.mongoose.model('User').findById(linkedUser._id);
    assert.strictEqual(uAfterDelete.isActive, false);

    // Restore member batch as super admin
    const restoreRes = await env.restore('members', member._id, env.tokens.admin);
    assert.strictEqual(restoreRes.status, 200, JSON.stringify(restoreRes.body));

    // linked user isActive true again (wasActive true)
    const uAfterRestore = await env.mongoose.model('User').findById(linkedUser._id);
    assert.strictEqual(uAfterRestore.isActive, true);

    // listPendingKyc includes linked user
    const result = await kycService.listPendingKyc({});
    const ids = result.items.map((u) => String(u._id));
    assert.ok(ids.includes(String(linkedUser._id)));

    // decideKyc succeeds
    const decision = await kycService.decideKyc(
      linkedUser._id,
      { decision: 'approved', reason: '' },
      env.admin,
      {},
    );
    assert.strictEqual(decision.requestType, 'initial');
    assert.strictEqual(decision.user.status, USER_STATUS.ACTIVE);
  });
});
