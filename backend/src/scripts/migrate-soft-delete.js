#!/usr/bin/env node
/**
 * Soft-delete migration: backfill soft-delete fields on all affected collections
 * and replace the legacy SavingsDue composite unique index with a partial
 * active-only unique index (`deletedAt: null`).
 */

import mongoose from 'mongoose';
import dotenv from 'dotenv';
dotenv.config();

export const SOFT_DELETE_COLLECTIONS = Object.freeze([
  'members',
  'savingsaccounts',
  'membersavingsaccounts',
  'savingsdues',
  'payments',
  'savingstransactions',
  'approvalrequests',
  'notifications',
  'savingsreminders',
  'schemeenrollments',
  'documents',
]);

const LEGACY_DUE_KEY = Object.freeze({
  member: 1,
  savingsAccount: 1,
  savingsType: 1,
  period: 1,
});

const PARTIAL_DUE_INDEX_NAME = 'uniq_active_due_schedule';
const PARTIAL_DUE_INDEX_KEY = { ...LEGACY_DUE_KEY };
const PARTIAL_DUE_INDEX_OPTIONS = {
  unique: true,
  partialFilterExpression: { deletedAt: null },
  name: PARTIAL_DUE_INDEX_NAME,
};

function keysMatch(a, b) {
  const ak = Object.keys(a).sort();
  const bk = Object.keys(b).sort();
  if (ak.length !== bk.length) return false;
  return ak.every((k) => a[k] === b[k]);
}

async function backfillCollection(db, name) {
  const collection = db.collection(name);
  // Set every soft-delete field to its default only where it is missing, in one
  // pass so existing values (e.g. a previously set deletedAt date) are preserved.
  // modifiedCount is the number of distinct documents backfilled.
  const result = await collection.updateMany(
    {},
    [
      {
        $set: {
          deletedAt: { $ifNull: ['$deletedAt', null] },
          deletedBy: { $ifNull: ['$deletedBy', null] },
          deletionBatch: { $ifNull: ['$deletionBatch', null] },
          deletedAsRoot: { $ifNull: ['$deletedAsRoot', false] },
        },
      },
    ],
  );
  return result.modifiedCount;
}

function indexKeyMatchesLegacy(index) {
  return (
    index.name !== '_id_' &&
    index.name !== PARTIAL_DUE_INDEX_NAME &&
    keysMatch(index.key, LEGACY_DUE_KEY)
  );
}

async function dropLegacyIndexes(db) {
  const dropped = [];
  for (const name of SOFT_DELETE_COLLECTIONS) {
    let indexes;
    try {
      indexes = await db.collection(name).indexes();
    } catch (error) {
      if (error.code === 26) continue; // NamespaceNotFound: nothing to drop
      throw error;
    }
    for (const index of indexes) {
      if (indexKeyMatchesLegacy(index)) {
        await db.collection(name).dropIndex(index.name);
        dropped.push(index.name);
      }
    }
  }
  return dropped;
}

async function ensurePartialDueIndex(db) {
  const collection = db.collection('savingsdues');
  let indexes;
  try {
    indexes = await collection.indexes();
  } catch (error) {
    if (error.code === 26) indexes = []; // NamespaceNotFound: nothing to compare
    else throw error;
  }
  const existing = indexes.find((i) => i.name === PARTIAL_DUE_INDEX_NAME);
  if (existing) {
    const matches =
      existing.unique === true &&
      JSON.stringify(existing.partialFilterExpression) ===
        JSON.stringify({ deletedAt: null }) &&
      keysMatch(existing.key, PARTIAL_DUE_INDEX_KEY);
    if (matches) return false;
    await collection.dropIndex(PARTIAL_DUE_INDEX_NAME);
  }
  await collection.createIndex(PARTIAL_DUE_INDEX_KEY, PARTIAL_DUE_INDEX_OPTIONS);
  return true;
}

/**
 * Run the soft-delete migration against a raw MongoDB `db`.
 * Returns { backfilled, droppedIndexes, createdIndex, indexes }.
 */
export async function runSoftDeleteMigration(db) {
  const backfilled = {};
  for (const name of SOFT_DELETE_COLLECTIONS) {
    backfilled[name] = await backfillCollection(db, name);
  }
  const droppedIndexes = await dropLegacyIndexes(db);
  const createdIndex = await ensurePartialDueIndex(db);
  const indexes = (await db.collection('savingsdues').indexes()).map((i) => i.name);
  return { backfilled, droppedIndexes, createdIndex, indexes };
}

async function main() {
  const mongoUri = process.env.MONGODB_URI || 'mongodb://localhost:27017/shomiti';
  console.log('Connecting to MongoDB...');
  await mongoose.connect(mongoUri);
  console.log('Connected!');
  try {
    const result = await runSoftDeleteMigration(mongoose.connection.db);
    console.log('Soft-delete migration complete:');
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error('Soft-delete migration failed:', error);
    process.exit(1);
  } finally {
    await mongoose.disconnect();
    console.log('Disconnected from MongoDB');
  }
}

if (process.argv[1] && process.argv[1].endsWith('migrate-soft-delete.js')) {
  main();
}
