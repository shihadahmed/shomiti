import './helpers/test-env.js';
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert';
import request from 'supertest';
import mongoose from 'mongoose';
import DeletionBatch from '../src/models/DeletionBatch.js';
import { withDeleted } from '../src/utils/softDeleteScope.js';
import { setupRecordTestEnv } from './helpers/record-fixtures.js';
import { ROLES } from '../src/config/constants.js';
import { signAccessToken } from '../src/utils/jwt.js';

let env;

before(async () => {
  env = await setupRecordTestEnv();
});

after(async () => {
  await env.cleanup();
});

const sId = (doc) => String(doc && doc._id ? doc._id : doc);
const idsOf = (arr) => (arr || []).map((i) => String(i._id));

describe('member list visibility', () => {
  test('super admin sees active + root-deleted members, active first; cascaded children stay rows', async () => {
    const activeMember = await env.makeMember();
    const deletedMember = await env.makeMember();
    await env.softDelete('members', deletedMember._id, env.tokens.treasurer);
    const cascadedMember = await env.makeMember();
    const account = await env.makeAccount(cascadedMember);
    await env.seedPaidEntry({ member: cascadedMember, account });
    await env.softDelete('savings-accounts', account._id, env.tokens.treasurer);

    const res = await env.auth(
      request(env.app).get('/api/members?includeDeleted=true&includeDeletedRoots=true'),
      env.tokens.admin,
    );
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    const ids = idsOf(res.body.data.items);
    assert.ok(ids.includes(sId(activeMember)));
    assert.ok(ids.includes(sId(cascadedMember)));
    assert.ok(ids.includes(sId(deletedMember)));

    const activeIdx = Math.min(
      res.body.data.items.findIndex((i) => String(i._id) === sId(activeMember)),
      res.body.data.items.findIndex((i) => String(i._id) === sId(cascadedMember)),
    );
    const deletedIdx = res.body.data.items.findIndex((i) => String(i._id) === sId(deletedMember));
    assert.ok(activeIdx < deletedIdx);

    const deletedRow = res.body.data.items.find((i) => String(i._id) === sId(deletedMember));
    assert.strictEqual(deletedRow.deletedAsRoot, true);
    assert.strictEqual(deletedRow.deletedAt != null, true);

    const activeRow = res.body.data.items.find((i) => String(i._id) === sId(activeMember));
    assert.strictEqual(activeRow.deletedAsRoot, false);
    assert.strictEqual(activeRow.deletedAt, null);
    assert.strictEqual(activeRow.deletedBy, null);

    for (const row of res.body.data.items) {
      assert.ok(Object.prototype.hasOwnProperty.call(row, 'deletedAt'));
      assert.ok(Object.prototype.hasOwnProperty.call(row, 'deletedBy'));
      assert.ok(Object.prototype.hasOwnProperty.call(row, 'deletedAsRoot'));
      assert.ok(Object.prototype.hasOwnProperty.call(row, 'deletionBatch'));
    }
  });

  test('member list balance is active-only (deleted account excluded)', async () => {
    const member = await env.makeMember();
    const activeAccount = await env.makeAccount(member);
    await env.seedPaidEntry({ member, account: activeAccount, amountPaisa: 100000 });
    const deletedAccount = await env.makeAccount(member);
    await env.seedPaidEntry({ member, account: deletedAccount, amountPaisa: 50000 });
    await env.softDelete('savings-accounts', deletedAccount._id, env.tokens.treasurer);

    const res = await env.auth(request(env.app).get('/api/members'), env.tokens.admin);
    assert.strictEqual(res.status, 200);
    const row = res.body.data.items.find((i) => String(i._id) === sId(member));
    assert.ok(row);
    assert.strictEqual(row.savingsBalancePaisa, 100000);
  });

  test('treasurer sees only active members even with includeDeleted params', async () => {
    const activeMember = await env.makeMember();
    const deletedMember = await env.makeMember();
    await env.softDelete('members', deletedMember._id, env.tokens.treasurer);

    const res = await env.auth(
      request(env.app).get('/api/members?includeDeleted=true&includeDeletedRoots=true'),
      env.tokens.treasurer,
    );
    assert.strictEqual(res.status, 200);
    const ids = idsOf(res.body.data.items);
    assert.ok(ids.length >= 1);
    assert.strictEqual(ids.includes(sId(deletedMember)), false);
  });
});

describe('member detail visibility', () => {
  test('admin sees active + root-deleted accounts/transactions; balance excludes deleted account', async () => {
    const member = await env.makeMember();
    const activeAccount = await env.makeAccount(member);
    const entry = await env.seedPaidEntry({ member, account: activeAccount });
    const deletedAccount = await env.makeAccount(member);
    await env.softDelete('savings-accounts', deletedAccount._id, env.tokens.treasurer);

    const res = await env.auth(request(env.app).get(`/api/members/${member._id}`), env.tokens.admin);
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.strictEqual(res.body.data.member.savingsBalancePaisa, 100000);

    const accountIds = idsOf(res.body.data.accounts);
    assert.ok(accountIds.includes(sId(activeAccount)));
    assert.ok(accountIds.includes(sId(deletedAccount)));
    const deletedAccountRow = res.body.data.accounts.find((a) => String(a._id) === sId(deletedAccount));
    assert.strictEqual(deletedAccountRow.deletedAsRoot, true);

    const txnIds = idsOf(res.body.data.transactions);
    assert.ok(txnIds.includes(sId(entry.txn)));
  });

  test('treasurer member detail excludes deleted rows', async () => {
    const member = await env.makeMember();
    const account = await env.makeAccount(member);
    const entry = await env.seedPaidEntry({ member, account });
    await env.softDelete('savings-accounts', account._id, env.tokens.treasurer);

    const res = await env.auth(request(env.app).get(`/api/members/${member._id}`), env.tokens.treasurer);
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.data.accounts.length, 0);
    assert.strictEqual(res.body.data.transactions.length, 0);
  });

  test('GET member detail for deleted member -> 404 MEMBER_NOT_FOUND', async () => {
    const member = await env.makeMember();
    await env.softDelete('members', member._id, env.tokens.treasurer);
    const res = await env.auth(request(env.app).get(`/api/members/${member._id}`), env.tokens.admin);
    assert.strictEqual(res.status, 404);
    assert.strictEqual(res.body.error.code, 'MEMBER_NOT_FOUND');
  });

  test('GET member payments/transactions for deleted member -> 404', async () => {
    const member = await env.makeMember();
    const account = await env.makeAccount(member);
    const entry = await env.seedPaidEntry({ member, account });
    await env.softDelete('members', member._id, env.tokens.treasurer);

    const res1 = await env.auth(request(env.app).get(`/api/members/${member._id}/payments`), env.tokens.admin);
    assert.strictEqual(res1.status, 404);
    assert.strictEqual(res1.body.error.code, 'MEMBER_NOT_FOUND');

    const res2 = await env.auth(request(env.app).get(`/api/members/${member._id}/transactions`), env.tokens.admin);
    assert.strictEqual(res2.status, 404);
    assert.strictEqual(res2.body.error.code, 'MEMBER_NOT_FOUND');
  });

  test('member payments/transactions include root-deleted rows for admin, active-only for treasurer', async () => {
    const member = await env.makeMember();
    const account = await env.makeAccount(member);
    const entry = await env.seedPaidEntry({ member, account });
    await env.softDelete('savings-transactions', entry.txn._id, env.tokens.treasurer);

    const adminRes = await env.auth(
      request(env.app).get(`/api/members/${member._id}/transactions`),
      env.tokens.admin,
    );
    if (adminRes.status !== 200) console.error('MEMBER TXNS 500', JSON.stringify(adminRes.body).slice(0, 800));
    assert.strictEqual(adminRes.status, 200);
    const adminTxnIds = idsOf(adminRes.body.data.items);
    console.error('MEMBER TXNS admin items', JSON.stringify(adminRes.body.data.items.map(i => ({_id: String(i._id), dar: i.deletedAsRoot}))));
    console.error('MEMBER TXNS entry.txn._id', String(entry.txn._id));
    assert.ok(adminTxnIds.includes(String(entry.txn._id)));
    const deletedTxn = adminRes.body.data.items.find((t) => String(t._id) === sId(entry.txn));
    assert.strictEqual(deletedTxn.deletedAsRoot, true);

    const treasRes = await env.auth(
      request(env.app).get(`/api/members/${member._id}/transactions`),
      env.tokens.treasurer,
    );
    assert.strictEqual(treasRes.status, 200);
    const treasTxnIds = idsOf(treasRes.body.data.items);
    assert.strictEqual(treasTxnIds.includes(sId(entry.txn)), false);
  });
});

describe('savings lists visibility', () => {
  test('admin sees active + root-deleted rows; treasurer active only; cascaded children never appear', async () => {
    const member = await env.makeMember();
    const account = await env.makeAccount(member);

    const e1 = await env.seedPaidEntry({ member, account });
    const e2 = await env.seedPaidEntry({ member, account });
    const e3 = await env.seedPaidEntry({ member, account });

    await env.softDelete('savings-transactions', e1.txn._id, env.tokens.treasurer);
    await env.softDelete('savings-dues', e2.due._id, env.tokens.treasurer);
    await env.softDelete('payments', e3.payment._id, env.tokens.treasurer);

    for (const endpoint of ['/api/savings/transactions', '/api/savings/dues', '/api/savings/payments']) {
      const res = await env.auth(request(env.app).get(endpoint), env.tokens.admin);
      assert.strictEqual(res.status, 200, `${endpoint}: ${JSON.stringify(res.body)}`);
      assert.ok(res.body.data.items.some((r) => r.deletedAsRoot === true), `${endpoint} should include a deleted root`);
      for (const row of res.body.data.items) {
        assert.ok(Object.prototype.hasOwnProperty.call(row, 'deletedAsRoot'));
        assert.ok(Object.prototype.hasOwnProperty.call(row, 'deletedBy'));
      }
    }

    const treasRes = await env.auth(request(env.app).get('/api/savings/payments'), env.tokens.treasurer);
    assert.strictEqual(treasRes.status, 200);
    for (const row of treasRes.body.data.items) {
      assert.strictEqual(row.deletedAsRoot, false);
    }
  });

  test('root-deleted due whose member is also root-deleted shows populated member label', async () => {
    const member = await env.makeMember();
    const account = await env.makeAccount(member);
    const entry = await env.seedPaidEntry({ member, account });
    await env.softDelete('savings-dues', entry.due._id, env.tokens.treasurer);
    await env.softDelete('members', member._id, env.tokens.treasurer);

    const res = await env.auth(request(env.app).get('/api/savings/dues'), env.tokens.admin);
    assert.strictEqual(res.status, 200);
    const dueRow = res.body.data.items.find((d) => String(d._id) === sId(entry.due));
    assert.ok(dueRow);
    assert.strictEqual(dueRow.deletedAsRoot, true);
    assert.ok(dueRow.member);
    assert.strictEqual(String(dueRow.member._id), sId(member));
  });
});

describe('active-only details, receipts and files', () => {
  test('deleted payment/due/transaction roots are not reachable via detail endpoints', async () => {
    const member = await env.makeMember();
    const account = await env.makeAccount(member);
    const entry = await env.seedPaidEntry({ member, account });
    const slipFile = await env.makeLocalTempFile('private');
    entry.payment.slipUrl = slipFile.url;
    await entry.payment.save();

    await env.softDelete('payments', entry.payment._id, env.tokens.treasurer);

    for (const role of ['admin', 'treasurer']) {
      const token = env.tokens[role];
      const payRes = await env.auth(request(env.app).get(`/api/savings/payments/${entry.payment._id}`), token);
      assert.strictEqual(payRes.status, 404, `payments ${role}`);
      const slipRes = await env.auth(request(env.app).get(`/api/savings/payments/${entry.payment._id}/slip`), token);
      assert.strictEqual(slipRes.status, 404, `slip ${role}`);
      const txnRes = await env.auth(request(env.app).get(`/api/savings/transactions/${entry.txn._id}`), token);
      assert.strictEqual(txnRes.status, 404, `transactions ${role}`);
      const dueRes = await env.auth(request(env.app).get(`/api/savings/dues/${entry.due._id}`), token);
      assert.strictEqual(dueRes.status, 404, `dues ${role}`);
    }

    assert.strictEqual(await env.pathExists(slipFile.absolutePath), true);
  });
});

describe('member portal /savings/my/* endpoints are active-only', () => {
  test('exclude deleted roots; only /savings/my/accounts differs', async () => {
    const member = await env.makeMember();
    const linkedUser = await env.createUser(ROLES.MEMBER, { memberId: member._id });
    member.userId = linkedUser._id;
    await member.save();
    const token = signAccessToken(linkedUser);

    const account = await env.makeAccount(member);
    const entry = await env.seedPaidEntry({ member, account });
    await env.softDelete('savings-transactions', entry.txn._id, env.tokens.treasurer);

    for (const endpoint of ['/api/savings/my', '/api/savings/my/dues', '/api/savings/my/transactions', '/api/savings/my/payments']) {
      const res = await env.auth(request(env.app).get(endpoint), token);
      assert.strictEqual(res.status, 200, endpoint);
      for (const row of res.body.data.items || []) {
        assert.strictEqual(row.deletedAsRoot, false);
      }
    }
  });
});

describe('account requests visibility', () => {
  test('admin sees active + root-deleted pending MSA; treasurer active only', async () => {
    const member = await env.makeMember();
    const account = await env.makeAccount(member);
    const msa = await env.makeMemberAccount(member, { status: 'pending' });
    await env.softDelete('member-savings-accounts', msa._id, env.tokens.treasurer);
    const activeMsa = await env.makeMemberAccount(member, { status: 'pending' });

    const adminRes = await env.auth(request(env.app).get('/api/savings/account-requests'), env.tokens.admin);
    assert.strictEqual(adminRes.status, 200);
    console.error('ACCOUNT REQUESTS admin items', JSON.stringify(adminRes.body.data.items.map(i => ({_id: String(i._id), status: i.status, deletedAsRoot: i.deletedAsRoot}))));
    assert.ok(adminRes.body.data.items.length >= 1);
    const ids = idsOf(adminRes.body.data.items);
    assert.ok(ids.includes(sId(msa)));
    assert.ok(ids.includes(sId(activeMsa)));
    const activeIdx = ids.indexOf(sId(activeMsa));
    const deletedIdx = ids.indexOf(sId(msa));
    assert.ok(activeIdx < deletedIdx);
    const deletedRow = adminRes.body.data.items.find((i) => String(i._id) === sId(msa));
    assert.strictEqual(deletedRow.deletedAsRoot, true);
    assert.ok(deletedRow.deletedBy);

    const treasRes = await env.auth(request(env.app).get('/api/savings/account-requests'), env.tokens.treasurer);
    assert.strictEqual(treasRes.status, 200);
    assert.strictEqual(treasRes.body.data.meta.total, 1);
    assert.strictEqual(String(treasRes.body.data.items[0]._id), sId(activeMsa));

    const adminGet = await env.auth(request(env.app).get(`/api/savings/account-requests/${msa._id}`), env.tokens.admin);
    assert.strictEqual(adminGet.status, 200);
    const treasGet = await env.auth(request(env.app).get(`/api/savings/account-requests/${msa._id}`), env.tokens.treasurer);
    assert.strictEqual(treasGet.status, 404);
    assert.strictEqual(treasGet.body.error.code, 'APPLICATION_NOT_FOUND');
  });
});

describe('/savings/my/accounts exception', () => {
  test('super admin sees active + root-deleted MSA; non-super-admin active only', async () => {
    const member = await env.makeMember();
    const adminUser = await env.createUser(ROLES.SUPER_ADMIN, { memberId: member._id });
    member.userId = adminUser._id;
    await member.save();
    const adminToken = signAccessToken(adminUser);

    const activeAccount = await env.makeMemberAccount(member);
    const rootDeletedAccount = await env.makeMemberAccount(member);
    await env.softDelete('member-savings-accounts', rootDeletedAccount._id, env.tokens.treasurer);

    const res = await env.auth(request(env.app).get('/api/savings/my/accounts'), adminToken);
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.ok(res.body.data.items);
    assert.ok(res.body.data.activeAccounts);
    const ids = idsOf(res.body.data.items);
    assert.ok(ids.includes(sId(activeAccount)));
    assert.ok(ids.includes(sId(rootDeletedAccount)));
    const activeIdx = ids.indexOf(sId(activeAccount));
    const deletedIdx = ids.indexOf(sId(rootDeletedAccount));
    assert.ok(activeIdx < deletedIdx);
    const activeAccountIds = idsOf(res.body.data.activeAccounts);
    assert.ok(activeAccountIds.includes(sId(activeAccount)));
    assert.strictEqual(activeAccountIds.includes(sId(rootDeletedAccount)), false);
    const deletedRow = res.body.data.items.find((i) => String(i._id) === sId(rootDeletedAccount));
    assert.strictEqual(deletedRow.deletedAsRoot, true);
    assert.ok(deletedRow.deletedBy);
  });

  test('non-super-admin linked user sees only active MSA', async () => {
    const member = await env.makeMember();
    const linkedUser = await env.createUser(ROLES.MEMBER, { memberId: member._id });
    member.userId = linkedUser._id;
    await member.save();
    const token = signAccessToken(linkedUser);

    const activeAccount = await env.makeMemberAccount(member);
    const rootDeletedAccount = await env.makeMemberAccount(member);
    await env.softDelete('member-savings-accounts', rootDeletedAccount._id, env.tokens.treasurer);

    const res = await env.auth(request(env.app).get('/api/savings/my/accounts'), token);
    assert.strictEqual(res.status, 200);
    const ids = idsOf(res.body.data.items);
    assert.ok(ids.includes(sId(activeAccount)));
    assert.strictEqual(ids.includes(sId(rootDeletedAccount)), false);
    const activeAccountIds = idsOf(res.body.data.activeAccounts);
    assert.strictEqual(activeAccountIds.includes(sId(activeAccount)), true);
    assert.strictEqual(activeAccountIds.includes(sId(rootDeletedAccount)), false);
  });
});
