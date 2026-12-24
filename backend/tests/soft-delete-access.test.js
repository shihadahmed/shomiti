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

describe('requireRolesOrPermission via account requests', () => {
  test('customAdmin (role Admin, savings.view) GET account-requests -> 200; GET /:id -> 200', async () => {
    const member = await env.makeMember();
    const msa = await env.makeMemberAccount(member, { status: 'pending' });

    const res = await env.auth(
      request(env.app).get('/api/savings/account-requests'),
      env.tokens.customAdmin,
    );
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));

    const getRes = await env.auth(
      request(env.app).get(`/api/savings/account-requests/${msa._id}`),
      env.tokens.customAdmin,
    );
    assert.strictEqual(getRes.status, 200, JSON.stringify(getRes.body));
  });

  test('customAdmin PATCH approve/reject -> 403 ROLE_NOT_ALLOWED', async () => {
    const member = await env.makeMember();
    const msa = await env.makeMemberAccount(member, { status: 'pending' });

    const approveRes = await env.auth(
      request(env.app).patch(`/api/savings/account-requests/${msa._id}/approve`),
      env.tokens.customAdmin,
    );
    assert.strictEqual(approveRes.status, 403, JSON.stringify(approveRes.body));
    assert.strictEqual(approveRes.body.error.code, 'ROLE_NOT_ALLOWED');

    const rejectRes = await env.auth(
      request(env.app)
        .patch(`/api/savings/account-requests/${msa._id}/reject`)
        .send({ rejectionReason: 'test reject' }),
      env.tokens.customAdmin,
    );
    assert.strictEqual(rejectRes.status, 403, JSON.stringify(rejectRes.body));
    assert.strictEqual(rejectRes.body.error.code, 'ROLE_NOT_ALLOWED');
  });

  test('customStaff (role custom_staff, members.view only) GET account-requests -> 403 ROLE_NOT_ALLOWED', async () => {
    const res = await env.auth(
      request(env.app).get('/api/savings/account-requests'),
      env.tokens.customStaff,
    );
    assert.strictEqual(res.status, 403, JSON.stringify(res.body));
    assert.strictEqual(res.body.error.code, 'ROLE_NOT_ALLOWED');
  });

  test('treasurer/general_secretary/super_admin GET account-requests -> 200; PATCH approve works', async () => {
    const member = await env.makeMember();
    const msa = await env.makeMemberAccount(member, { status: 'pending' });

    for (const role of ['treasurer', 'generalSecretary', 'admin']) {
      const res = await env.auth(
        request(env.app).get('/api/savings/account-requests'),
        env.tokens[role],
      );
      assert.strictEqual(res.status, 200, `${role}: ${JSON.stringify(res.body)}`);
    }

    const approveRes = await env.auth(
      request(env.app).patch(`/api/savings/account-requests/${msa._id}/approve`),
      env.tokens.treasurer,
    );
    assert.strictEqual(approveRes.status, 200, JSON.stringify(approveRes.body));
  });

  test('member GET account-requests -> 403 STAFF_ONLY', async () => {
    const res = await env.auth(
      request(env.app).get('/api/savings/account-requests'),
      env.tokens.member,
    );
    assert.strictEqual(res.status, 403, JSON.stringify(res.body));
    assert.strictEqual(res.body.error.code, 'STAFF_ONLY');
  });

  test('custom role with only savings.manual_entry_all -> GET 200', async () => {
    // customAdmin already has savings.manual_entry_all; verify via a fresh
    // custom role with only that permission
    const member = await env.makeMember();
    const msa = await env.makeMemberAccount(member, { status: 'pending' });

    const roleOnlyManualEntry = await env.mongoose.model('Role').create({
      name: 'manual_entry_only',
      description: 'Only manual entry permission',
      isSystemLocked: false,
      permissions: ['savings.manual_entry_all'],
    });
    const userOnlyManualEntry = await env.mongoose.model('User').create({
      name: 'Manual Entry User',
      email: `manual${Date.now()}@test.local`,
      phone: `017${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`,
      role: 'manual_entry_only',
      passwordHash: await (await import('../src/utils/password.js')).hashPassword('Test@12345'),
      isActive: true,
      status: 'active',
    });
    const token = (await import('../src/utils/jwt.js')).signAccessToken(userOnlyManualEntry);

    const res = await env.auth(
      request(env.app).get('/api/savings/account-requests'),
      token,
    );
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));

    const getRes = await env.auth(
      request(env.app).get(`/api/savings/account-requests/${msa._id}`),
      token,
    );
    assert.strictEqual(getRes.status, 200, JSON.stringify(getRes.body));
  });

  test('custom role with only savings.configure -> GET 200', async () => {
    const member = await env.makeMember();
    const msa = await env.makeMemberAccount(member, { status: 'pending' });

    const roleOnlyConfigure = await env.mongoose.model('Role').create({
      name: 'configure_only',
      description: 'Only configure permission',
      isSystemLocked: false,
      permissions: ['savings.configure'],
    });
    const userOnlyConfigure = await env.mongoose.model('User').create({
      name: 'Configure User',
      email: `cfg${Date.now()}@test.local`,
      phone: `017${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`,
      role: 'configure_only',
      passwordHash: await (await import('../src/utils/password.js')).hashPassword('Test@12345'),
      isActive: true,
      status: 'active',
    });
    const token = (await import('../src/utils/jwt.js')).signAccessToken(userOnlyConfigure);

    const res = await env.auth(
      request(env.app).get('/api/savings/account-requests'),
      token,
    );
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
  });
});
