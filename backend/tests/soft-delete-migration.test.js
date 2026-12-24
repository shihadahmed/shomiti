import './helpers/test-env.js';
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import {
  SOFT_DELETE_COLLECTIONS,
  runSoftDeleteMigration,
} from '../src/scripts/migrate-soft-delete.js';
import SavingsDue from '../src/models/SavingsDue.js';

let mongoServer;
let db;

before(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  db = mongoose.connection.db;
  // Neutralize Mongoose auto-index creation on connect so each test controls
  // the savingsdues index state explicitly. The collection may not exist yet.
  try {
    const indexes = await db.collection('savingsdues').indexes();
    await Promise.all(
      indexes
        .filter((i) => i.name !== '_id_')
        .map((i) => db.collection('savingsdues').dropIndex(i.name)),
    );
  } catch (error) {
    if (error.code !== 26) throw error; // NamespaceNotFound is fine
  }
});

after(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

beforeEach(async () => {
  await Promise.all(
    SOFT_DELETE_COLLECTIONS.map((name) => db.collection(name).deleteMany({})),
  );
});

function legacyDueKey() {
  return { member: 1, savingsAccount: 1, savingsType: 1, period: 1 };
}

function findIndexByName(indexes, name) {
  return indexes.find((i) => i.name === name);
}

test('SOFT_DELETE_COLLECTIONS lists all 11 collections', () => {
  assert.strictEqual(SOFT_DELETE_COLLECTIONS.length, 11);
  assert.ok(SOFT_DELETE_COLLECTIONS.includes('members'));
  assert.ok(SOFT_DELETE_COLLECTIONS.includes('documents'));
  assert.ok(SOFT_DELETE_COLLECTIONS.includes('savingsdues'));
});

test('first run backfills soft-delete fields and creates partial due index', async () => {
  await db.collection('members').insertOne({ code: 'M1', fullName: 'One' });
  await db.collection('documents').insertOne({ title: 'D1' });
  // savingsDue with an existing deletedAt date must be preserved
  const dueId = new mongoose.Types.ObjectId();
  const existingDeletedAt = new Date('2026-01-01T00:00:00Z');
  const actorId = new mongoose.Types.ObjectId();
  const batchId = new mongoose.Types.ObjectId();
  // All four soft-delete fields already present: nothing to backfill, value preserved.
  await db.collection('savingsdues').insertOne({
    _id: dueId,
    member: new mongoose.Types.ObjectId(),
    savingsAccount: new mongoose.Types.ObjectId(),
    savingsType: 'monthly',
    period: '2026-01',
    deletedAt: existingDeletedAt,
    deletedBy: actorId,
    deletionBatch: batchId,
    deletedAsRoot: false,
  });

  const result = await runSoftDeleteMigration(db);

  assert.ok(result.backfilled);
  for (const name of SOFT_DELETE_COLLECTIONS) {
    assert.ok(Object.prototype.hasOwnProperty.call(result.backfilled, name), `missing backfilled key: ${name}`);
  }
  assert.strictEqual(result.backfilled.members, 1);
  assert.strictEqual(result.backfilled.documents, 1);
  assert.strictEqual(result.backfilled.savingsdues, 0);
  assert.deepStrictEqual(result.droppedIndexes, []);
  assert.strictEqual(result.createdIndex, true);

  const memberDoc = await db.collection('members').findOne({ code: 'M1' });
  assert.strictEqual(memberDoc.deletedAt, null);
  assert.strictEqual(memberDoc.deletedBy, null);
  assert.strictEqual(memberDoc.deletionBatch, null);
  assert.strictEqual(memberDoc.deletedAsRoot, false);

  const docDoc = await db.collection('documents').findOne({ title: 'D1' });
  assert.strictEqual(docDoc.deletedAt, null);
  assert.strictEqual(docDoc.deletedBy, null);
  assert.strictEqual(docDoc.deletionBatch, null);
  assert.strictEqual(docDoc.deletedAsRoot, false);

  const dueDoc = await db.collection('savingsdues').findOne({ _id: dueId });
  assert.strictEqual(dueDoc.deletedAt.getTime(), existingDeletedAt.getTime());
  assert.strictEqual(String(dueDoc.deletedBy), String(actorId));
  assert.strictEqual(String(dueDoc.deletionBatch), String(batchId));
  assert.strictEqual(dueDoc.deletedAsRoot, false);

  const indexes = await db.collection('savingsdues').indexes();
  const partial = findIndexByName(indexes, 'uniq_active_due_schedule');
  assert.ok(partial, 'uniq_active_due_schedule index missing');
  assert.strictEqual(partial.unique, true);
  assert.deepStrictEqual(partial.partialFilterExpression, { deletedAt: null });
  assert.deepStrictEqual(partial.key, legacyDueKey());
});

test('second run is idempotent', async () => {
  await db.collection('members').insertOne({ code: 'M2' });
  await runSoftDeleteMigration(db);

  const result = await runSoftDeleteMigration(db);
  for (const name of SOFT_DELETE_COLLECTIONS) {
    assert.strictEqual(result.backfilled[name], 0, `expected 0 backfilled for ${name}`);
  }
  assert.deepStrictEqual(result.droppedIndexes, []);
  assert.strictEqual(result.createdIndex, false);
});

test('legacy composite index is dropped and replaced by partial index', async () => {
  await db.collection('savingsdues').insertOne({
    member: new mongoose.Types.ObjectId(),
    savingsAccount: new mongoose.Types.ObjectId(),
    savingsType: 'monthly',
    period: '2026-01',
  });
  await db.collection('savingsdues').createIndex(legacyDueKey(), {
    unique: true,
    name: 'legacy_unique',
  });

  const result = await runSoftDeleteMigration(db);
  assert.ok(result.droppedIndexes.includes('legacy_unique'));

  const indexes = await db.collection('savingsdues').indexes();
  assert.strictEqual(findIndexByName(indexes, 'legacy_unique'), undefined);
  const partial = findIndexByName(indexes, 'uniq_active_due_schedule');
  assert.ok(partial);
  assert.strictEqual(partial.unique, true);
  assert.deepStrictEqual(partial.partialFilterExpression, { deletedAt: null });
});

test('partial index allows duplicates only among deleted rows', async () => {
  const member = new mongoose.Types.ObjectId();
  const account = new mongoose.Types.ObjectId();
  const key = {
    member,
    savingsAccount: account,
    savingsType: 'monthly',
    period: '2026-02',
  };

  // two active docs with same schedule key -> partial unique rejects (11000)
  await db.collection('savingsdues').insertOne({ ...key, dueNo: 'DUE-1', deletedAt: null });
  let threw = false;
  try {
    await db.collection('savingsdues').insertOne({ ...key, dueNo: 'DUE-2', deletedAt: null });
  } catch (error) {
    threw = true;
    assert.strictEqual(error.code, 11000);
  }
  assert.ok(threw, 'expected duplicate key error for two active rows');

  // one active + one deleted -> both insert (deleted row not in partial index)
  await db.collection('savingsdues').insertOne({ ...key, dueNo: 'DUE-3', deletedAt: new Date() });
  const count = await db.collection('savingsdues').countDocuments(key);
  assert.strictEqual(count, 2);

  // two deleted -> both insert
  await db.collection('savingsdues').insertOne({ ...key, dueNo: 'DUE-4', deletedAt: new Date() });
  const count2 = await db.collection('savingsdues').countDocuments(key);
  assert.strictEqual(count2, 3);
});

test('SavingsDue schema declares the partial active unique index', () => {
  const indexes = SavingsDue.schema.indexes();
  const partial = indexes.find(
    (i) => i[1] && i[1].name === 'uniq_active_due_schedule',
  );
  assert.ok(partial, 'uniq_active_due_schedule schema index missing');
  assert.deepStrictEqual(partial[0], legacyDueKey());
  assert.strictEqual(partial[1].unique, true);
  assert.deepStrictEqual(partial[1].partialFilterExpression, { deletedAt: null });
  assert.strictEqual(partial[1].name, 'uniq_active_due_schedule');
});
