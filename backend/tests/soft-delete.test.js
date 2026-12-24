import './helpers/test-env.js';
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert';
import request from 'supertest';
import mongoose from 'mongoose';
import DeletionBatch from '../src/models/DeletionBatch.js';
import { withDeleted } from '../src/utils/softDeleteScope.js';
import { setupRecordTestEnv } from './helpers/record-fixtures.js';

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

describe('soft delete authorization', () => {
  test('requires authentication', async () => {
    const res = await request(env.app)
      .delete('/api/records/payments/' + new mongoose.Types.ObjectId())
      .set('X-Requested-With', 'XMLHttpRequest');
    assert.strictEqual(res.status, 401);
    assert.strictEqual(res.body.error.code, 'AUTH_REQUIRED');
  });

  test('member gets STAFF_ONLY', async () => {
    const res = await env.softDelete(
      'payments',
      new mongoose.Types.ObjectId(),
      env.tokens.member,
    );
    assert.strictEqual(res.status, 403);
    assert.strictEqual(res.body.error.code, 'STAFF_ONLY');
  });

  test('non soft-delete actors get ROLE_NOT_ALLOWED', async () => {
    const id = new mongoose.Types.ObjectId();
    for (const role of ['generalSecretary', 'president', 'admin', 'customStaff']) {
      const res = await env.softDelete('payments', id, env.tokens[role]);
      assert.strictEqual(res.status, 403, `${role}: ${JSON.stringify(res.body)}`);
      assert.strictEqual(res.body.error.code, 'ROLE_NOT_ALLOWED');
    }
    // Super admin keeps permanent delete only; never soft delete.
    const res = await env.softDelete('payments', id, env.tokens.admin);
    assert.strictEqual(res.status, 403);
    assert.strictEqual(res.body.error.code, 'ROLE_NOT_ALLOWED');
  });

  test('rejects unknown entity', async () => {
    const res = await env.softDelete('widgets', new mongoose.Types.ObjectId(), env.tokens.treasurer);
    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.body.error.code, 'INVALID_DELETE_ENTITY');
  });

  test('rejects invalid id', async () => {
    const res = await env.softDelete('payments', 'not-an-id', env.tokens.treasurer);
    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.body.error.code, 'INVALID_IDENTIFIER');
  });

  test('missing record returns exact entity notFoundCode', async () => {
    const missing = new mongoose.Types.ObjectId();
    const expected = [
      ['payments', 'PAYMENT_NOT_FOUND'],
      ['savings-dues', 'SAVINGS_DUE_NOT_FOUND'],
      ['savings-transactions', 'SAVINGS_TRANSACTION_NOT_FOUND'],
    ];
    for (const [entity, code] of expected) {
      const res = await env.softDelete(entity, missing, env.tokens.treasurer);
      assert.strictEqual(res.status, 404, `${entity}: ${JSON.stringify(res.body)}`);
      assert.strictEqual(res.body.error.code, code);
    }
  });

  test('treasurer and customAdmin (case-insensitive Admin) may soft delete', async () => {
    for (const role of ['treasurer', 'customAdmin']) {
      const member = await env.makeMember();
      const account = await env.makeAccount(member);
      const entry = await env.seedPaidEntry({ member, account });
      const res = await env.softDelete(
        'savings-transactions',
        entry.txn._id,
        env.tokens[role],
      );
      assert.strictEqual(res.status, 200, `${role}: ${JSON.stringify(res.body)}`);
      assert.strictEqual(res.body.data.root.deletedAsRoot, true);
      assert.ok(res.body.data.batchId);
    }
  });

  test('second DELETE of the same root returns 404 and keeps one batch', async () => {
    const member = await env.makeMember();
    const account = await env.makeAccount(member);
    const entry = await env.seedPaidEntry({ member, account });
    const first = await env.softDelete(
      'savings-transactions',
      entry.txn._id,
      env.tokens.treasurer,
    );
    assert.strictEqual(first.status, 200);
    const second = await env.softDelete(
      'savings-transactions',
      entry.txn._id,
      env.tokens.treasurer,
    );
    assert.strictEqual(second.status, 404);
    assert.strictEqual(second.body.error.code, 'SAVINGS_TRANSACTION_NOT_FOUND');
    assert.strictEqual(await DeletionBatch.countDocuments({}), 1);
  });
});

describe('soft delete savings-transactions root', () => {
  test('tags txn, payment, orphan due, approval and notification with one batch; recalculates balance; retains file', async () => {
    const member = await env.makeMember();
    const account = await env.makeAccount(member);
    const entry = await env.seedPaidEntry({ member, account });
    const slipFile = await env.makeLocalTempFile('private');
    entry.payment.slipUrl = slipFile.url;
    await entry.payment.save();
    const approval = await env.seedApproval('savings_due', entry.due._id);
    const dueNotice = await env.seedNotification(env.admin._id, {
      metadata: { dueId: String(entry.due._id) },
    });
    const unrelatedNotice = await env.seedNotification(env.admin._id);

    const res = await env.softDelete(
      'savings-transactions',
      entry.txn._id,
      env.tokens.treasurer,
    );
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.strictEqual(res.body.data.root.deletedAsRoot, true);
    assert.ok(res.body.data.batchId);
    assert.strictEqual(res.body.data.deleted.savingsTransactions, 1);
    assert.strictEqual(res.body.data.deleted.payments, 1);
    assert.strictEqual(res.body.data.deleted.savingsDues, 1);
    assert.strictEqual(res.body.data.deleted.approvalRequests, 1);
    assert.strictEqual(res.body.data.deleted.notifications, 1);

    const batchId = res.body.data.batchId;
    const batch = await DeletionBatch.findById(batchId);
    assert.ok(batch);
    assert.strictEqual(batch.entity, 'savings-transactions');
    assert.strictEqual(String(batch.actor), String(env.users.treasurer._id));
    assert.strictEqual(batch.actorRole, 'treasurer');
    assert.strictEqual(batch.status, 'deleted');
    assert.ok(batch.affected.savingsTransactions.includes(entry.txn._id));
    assert.ok(batch.affected.payments.includes(entry.payment._id));
    assert.ok(batch.affected.savingsDues.includes(entry.due._id));
    assert.ok(batch.affected.approvalRequests.includes(approval._id));
    assert.ok(batch.affected.notifications.includes(dueNotice._id));
    assert.deepStrictEqual(batch.meta.counts, res.body.data.deleted);

    // Root tagged deletedAsRoot true; cascaded deletedAsRoot false.
    const txn = await env.mongoose.model('SavingsTransaction').findById(entry.txn._id);
    assert.strictEqual(txn, null);
    const txnWithDeleted = await env.mongoose.model('SavingsTransaction').findById(entry.txn._id, null, withDeleted());
    assert.strictEqual(txnWithDeleted.deletedAsRoot, true);
    assert.strictEqual(String(txnWithDeleted.deletedBy), String(env.users.treasurer._id));
    assert.strictEqual(String(txnWithDeleted.deletionBatch), batchId);

    const payment = await env.mongoose.model('Payment').findById(entry.payment._id, null, withDeleted());
    assert.strictEqual(payment.deletedAsRoot, false);
    assert.strictEqual(String(payment.deletionBatch), batchId);

    const due = await env.mongoose.model('SavingsDue').findById(entry.due._id, null, withDeleted());
    assert.strictEqual(due.deletedAsRoot, false);
    assert.strictEqual(String(due.deletionBatch), batchId);
    // Orphan due snapshot fields unchanged.
    assert.strictEqual(due.status, 'paid');
    assert.strictEqual(String(due.payment), String(entry.payment._id));
    assert.ok(due.paidAt);
    assert.strictEqual(due.lateFeePaisa, 0);

    const keptApproval = await env.mongoose.model('ApprovalRequest').findById(approval._id, null, withDeleted());
    assert.strictEqual(keptApproval.deletedAsRoot, false);

    // Default queries hide everything; unrelated notification survives.
    assert.strictEqual(await env.mongoose.model('SavingsTransaction').findById(entry.txn._id), null);
    assert.strictEqual(await env.mongoose.model('Payment').findById(entry.payment._id), null);
    assert.strictEqual(await env.mongoose.model('SavingsDue').findById(entry.due._id), null);
    assert.strictEqual(await env.mongoose.model('ApprovalRequest').findById(approval._id), null);
    assert.strictEqual(await env.mongoose.model('Notification').findById(dueNotice._id), null);
    assert.ok(await env.mongoose.model('Notification').findById(unrelatedNotice._id));

    // Account balance recalculated to 0 (all txns deleted).
    const refreshedAccount = await env.mongoose.model('SavingsAccount').findById(account._id);
    assert.strictEqual(refreshedAccount.balancePaisa, 0);

    // File retained on soft delete.
    assert.strictEqual(await env.pathExists(slipFile.absolutePath), true);
    assert.strictEqual(env.cloudinaryDestroyed.length, 0);
  });

  test('shared due survives and is repointed when latest payment/txn is soft deleted', async () => {
    const member = await env.makeMember();
    const account = await env.makeAccount(member);
    const { due, p1, t1, p2, t2 } = await env.seedSharedDue({ member, account });

    const res = await env.softDelete(
      'savings-transactions',
      t1._id,
      env.tokens.treasurer,
    );
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.strictEqual(res.body.data.deleted.savingsTransactions, 1);
    assert.strictEqual(res.body.data.deleted.payments, 1);
    assert.strictEqual(res.body.data.deleted.savingsDues, 0);
    assert.ok(
      res.body.data.meta.reconciledDueIds.map(String).includes(String(due._id)),
    );

    const keptDue = await env.mongoose.model('SavingsDue').findById(due._id);
    assert.ok(keptDue);
    assert.strictEqual(keptDue.status, 'paid');
    assert.strictEqual(String(keptDue.payment), String(p2._id));
    assert.ok(await env.mongoose.model('Payment').findById(p2._id));
    assert.ok(await env.mongoose.model('SavingsTransaction').findById(t2._id));

    const refreshedAccount = await env.mongoose.model('SavingsAccount').findById(account._id);
    assert.strictEqual(refreshedAccount.balancePaisa, 100000);
  });
});

describe('soft delete payments root', () => {
  test('tags payment, txn, orphan due, approval and notifications; recalculates balance; retains file', async () => {
    const member = await env.makeMember();
    const account = await env.makeAccount(member);
    const entry = await env.seedPaidEntry({ member, account });
    const slipFile = await env.makeLocalTempFile('private');
    entry.payment.slipUrl = slipFile.url;
    await entry.payment.save();
    const approval = await env.seedApproval('savings_due', entry.due._id);
    const paymentNotice = await env.seedNotification(env.admin._id, {
      metadata: { paymentId: String(entry.payment._id) },
    });
    const dueNotice = await env.seedNotification(env.admin._id, {
      metadata: { dueId: String(entry.due._id) },
    });
    const unrelatedNotice = await env.seedNotification(env.admin._id);

    const res = await env.softDelete('payments', entry.payment._id, env.tokens.treasurer);
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.strictEqual(res.body.data.deleted.payments, 1);
    assert.strictEqual(res.body.data.deleted.savingsTransactions, 1);
    assert.strictEqual(res.body.data.deleted.savingsDues, 1);
    assert.strictEqual(res.body.data.deleted.approvalRequests, 1);
    assert.strictEqual(res.body.data.deleted.notifications, 2);

    assert.strictEqual(await env.mongoose.model('Payment').findById(entry.payment._id), null);
    assert.strictEqual(await env.mongoose.model('SavingsTransaction').findById(entry.txn._id), null);
    assert.strictEqual(await env.mongoose.model('SavingsDue').findById(entry.due._id), null);
    assert.strictEqual(await env.mongoose.model('ApprovalRequest').findById(approval._id), null);
    assert.strictEqual(await env.mongoose.model('Notification').findById(paymentNotice._id), null);
    assert.strictEqual(await env.mongoose.model('Notification').findById(dueNotice._id), null);
    assert.ok(await env.mongoose.model('Notification').findById(unrelatedNotice._id));

    const refreshedAccount = await env.mongoose.model('SavingsAccount').findById(account._id);
    assert.strictEqual(refreshedAccount.balancePaisa, 0);
    assert.strictEqual(await env.pathExists(slipFile.absolutePath), true);
  });

  test('shared due survives and is repointed when one payment is soft deleted', async () => {
    const member = await env.makeMember();
    const account = await env.makeAccount(member);
    const { due, p1, p2 } = await env.seedSharedDue({ member, account });

    const res = await env.softDelete('payments', p1._id, env.tokens.treasurer);
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.strictEqual(res.body.data.deleted.payments, 1);
    assert.strictEqual(res.body.data.deleted.savingsTransactions, 1);
    assert.strictEqual(res.body.data.deleted.savingsDues, 0);
    assert.ok(
      res.body.data.meta.reconciledDueIds.map(String).includes(String(due._id)),
    );

    const keptDue = await env.mongoose.model('SavingsDue').findById(due._id);
    assert.ok(keptDue);
    assert.strictEqual(String(keptDue.payment), String(p2._id));
    assert.ok(await env.mongoose.model('Payment').findById(p2._id));
  });
});

describe('soft delete savings-dues root', () => {
  test('due with a single linked receipt: due root + payment/txn batch; balance 0; file retained', async () => {
    const member = await env.makeMember();
    const account = await env.makeAccount(member);
    const entry = await env.seedPaidEntry({ member, account });
    const slipFile = await env.makeLocalTempFile('private');
    entry.payment.slipUrl = slipFile.url;
    await entry.payment.save();
    const approval = await env.seedApproval('savings_due', entry.due._id);
    const dueNotice = await env.seedNotification(env.admin._id, {
      metadata: { dueId: String(entry.due._id) },
    });

    const res = await env.softDelete('savings-dues', entry.due._id, env.tokens.treasurer);
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.strictEqual(res.body.data.root.deletedAsRoot, true);
    assert.strictEqual(res.body.data.deleted.savingsDues, 1);
    assert.strictEqual(res.body.data.deleted.payments, 1);
    assert.strictEqual(res.body.data.deleted.savingsTransactions, 1);
    assert.strictEqual(res.body.data.deleted.approvalRequests, 1);
    assert.strictEqual(res.body.data.deleted.notifications, 1);

    assert.strictEqual(await env.mongoose.model('SavingsDue').findById(entry.due._id), null);
    const dueWithDeleted = await env.mongoose.model('SavingsDue').findById(entry.due._id, null, withDeleted());
    assert.strictEqual(dueWithDeleted.deletedAsRoot, true);

    assert.strictEqual(await env.mongoose.model('Payment').findById(entry.payment._id), null);
    assert.strictEqual(await env.mongoose.model('SavingsTransaction').findById(entry.txn._id), null);
    assert.strictEqual(await env.mongoose.model('ApprovalRequest').findById(approval._id), null);
    assert.strictEqual(await env.mongoose.model('Notification').findById(dueNotice._id), null);

    const refreshedAccount = await env.mongoose.model('SavingsAccount').findById(account._id);
    assert.strictEqual(refreshedAccount.balancePaisa, 0);
    assert.strictEqual(await env.pathExists(slipFile.absolutePath), true);
  });

  test('due with two linked receipts: only the due root is tagged; payments/txns stay active', async () => {
    const member = await env.makeMember();
    const account = await env.makeAccount(member);
    const { due, p1, t1 } = await env.seedSharedDue({ member, account });

    const res = await env.softDelete('savings-dues', due._id, env.tokens.treasurer);
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.strictEqual(res.body.data.deleted.savingsDues, 1);
    assert.strictEqual(res.body.data.deleted.payments, 0);
    assert.strictEqual(res.body.data.deleted.savingsTransactions, 0);

    const keptDue = await env.mongoose.model('SavingsDue').findById(due._id, null, withDeleted());
    assert.strictEqual(keptDue.deletedAsRoot, true);
    assert.ok(await env.mongoose.model('Payment').findById(p1._id));
    assert.ok(await env.mongoose.model('SavingsTransaction').findById(t1._id));
  });

  test('ownership rule: due with two linked receipts keeps sibling payment/txn active', async () => {
    const member = await env.makeMember();
    const account = await env.makeAccount(member);
    const { due, p2, t2 } = await env.seedSharedDue({ member, account });

    await env.softDelete('savings-dues', due._id, env.tokens.treasurer);
    assert.ok(await env.mongoose.model('Payment').findById(p2._id));
    assert.ok(await env.mongoose.model('SavingsTransaction').findById(t2._id));
    assert.strictEqual(await env.mongoose.model('SavingsDue').findById(due._id), null);
  });
});
