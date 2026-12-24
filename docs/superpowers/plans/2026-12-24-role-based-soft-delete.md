# Role-Based Soft Delete with Batched Restore Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give every in-scope record exactly one role-appropriate delete control: Super Admin permanent delete + restore, custom `Admin`/Treasurer reversible batched soft delete, all other roles nothing, with deleted roots kept muted in the same Super Admin tables.

**Architecture:** A Mongoose soft-delete plugin adds four fields and a server-only default active scope to six core and five cascade-linked models. `DeletionBatch` records each soft-delete action; soft delete and restore run transactional cascades/recalculation, while permanent delete extends the existing hard-delete service with physical batch closure. Express routes `/api/records/:entity/:id` and `/api/records/:entity/:id/restore` serve soft delete and restore; `DELETE /api/admin/permanent/:entity/:id` keeps active delete and adds batch purge. Frontend pages use one shared `RecordDeleteActions` component, muted deleted-root rows, and EN/BN copy.

**Tech Stack:** Backend Express 5, Mongoose 9, MongoDB transactions, `node:test`, `mongodb-memory-server`, supertest. Frontend Next.js 14 App Router, React, Tailwind/global CSS, zustand auth store, lucide icons, react-toastify. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-24-role-based-soft-delete-design.md` (approved; source of truth — read it with this plan).

## Global Constraints

- Role predicates are exact: soft-delete actor is `actor.role === 'treasurer'` or `String(actor.role).trim().toLowerCase() === 'admin'`; Super Admin is `actor.role === 'super_admin'` and **never** gets soft delete. Every other role gets no delete control.
- Entity slugs are exactly: `members`, `savings-accounts`, `member-savings-accounts`, `payments`, `savings-transactions`, `savings-dues`. Linked models `ApprovalRequest`, `Notification`, `SavingsReminder`, `SchemeEnrollment`, `Document` are cascade-marked only. `User` has no soft-delete fields.
- Soft-delete fields on all 11 models: `deletedAt` Date default `null` indexed, `deletedBy` ObjectId ref `User` default `null`, `deletionBatch` ObjectId ref `DeletionBatch` default `null` indexed, `deletedAsRoot` Boolean default `false` indexed.
- Default scope `{ deletedAt: null }` applies to reads/counts/distinct/updates/deletes/aggregates. Only server-built options `includeDeleted: true` (active + deleted) and `includeDeletedRoots: true` (active + `deletedAsRoot: true`, never cascaded children) bypass it; request query parameters never unlock deleted rows.
- `DeletionBatch` status is `deleted` → `restored` or `purged`; batch docs are never soft-deleted. Only roots (`deletedAsRoot: true`) can be restored or batch-purged; cascaded children reject with `409 NOT_A_DELETION_ROOT`.
- Error contract: `400 INVALID_DELETE_ENTITY` / `INVALID_IDENTIFIER`, `403 ROLE_NOT_ALLOWED` / `STAFF_ONLY`, `404` per-entity not-found codes, `409 RECORD_NOT_DELETED`, `NOT_A_DELETION_ROOT`, `DELETION_BATCH_UNAVAILABLE`, `RESTORE_PARENT_DELETED`, `RESTORE_DUE_CONFLICT`, `RESTORE_BATCH_INCOMPLETE`, `KYC_MEMBER_DELETED`. Member guards keep `400 SELF_DELETION_FORBIDDEN` / `SUPER_ADMIN_DELETE_FORBIDDEN`. Concurrent claim/flag mismatch uses `409 CONCURRENT_MODIFICATION`.
- Soft/restore/purge run inside one MongoDB transaction with conditional filters on active/batch/status and rollback on any failure. Batch-tagged dues are never rewritten by soft-delete reconciliation; orphan dues are cascade-marked without altering any field. Only surviving active dues changed by reconciliation go in `meta.reconciledDueIds`; surviving active recalculated accounts go in `meta.touchedAccountIds`.
- Files remain while soft-deleted; cleanup only after permanent delete commit, checking all surviving refs including other soft-deleted batches. Business identifiers stay reserved (`SavingsDue` composite uniqueness is the only active-partial exception); MSA allocation computes max over all rows including deleted.
- Frontend role helper mirrors server (`treasurer` or trimmed lower-case `admin`); shared component owns control rendering; Roles page keeps direct `PermanentDeleteButton`; all new copy exists in both EN and BN `frontend/lib/i18n.js` with no raw keys.
- Verification commands: backend `npm test` in `backend` (`node --test --test-concurrency=1 tests/*.test.js`), frontend `npm run build` in `frontend`.

## Review Focus

- **Actor is the linked member being soft-deleted:** must refuse `SELF_DELETION_FORBIDDEN` before any batch/doc mutation (Task 5 tests actor linked to target member gets 400 and no batch exists).
- **Member linked user already inactive:** soft delete must leave `isActive: false` and `tokenVersion` untouched, restore must not re-enable them (Task 5/6 tests store `wasActive: false` and verify after restore).
- **Active replacement due later soft-deleted:** restoring the older due must succeed once the conflicting replacement is no longer active; restoring the replacement then conflicts (Task 6 tests both directions).
- **Overlapping batch whose member user became Super Admin / actor before purge:** permanent delete closure must re-check guards and roll back the whole purge (Task 9 tests promoted linked user blocks active-target closure and root batch purge).
- **Shared file referenced by a purged batch and a surviving soft-deleted batch:** cleanup must keep the file while any surviving reference exists (Task 9 tests file retained and then removed only after the last reference is purged).

## File Structure Map

- New backend utilities/models/services: `backend/src/utils/recordRoles.js`, `recordEntities.js`, `softDeleteScope.js`; `backend/src/models/plugins/softDelete.js`; `backend/src/models/DeletionBatch.js`; `backend/src/services/deletion/deletionHelpers.js`; `backend/src/services/deletion/batchDocs.service.js`; `backend/src/services/softDelete.service.js`; `backend/src/services/restore.service.js`; `backend/src/services/managementList.service.js`; `backend/src/controllers/record.controller.js`; `backend/src/routes/record.routes.js`; `backend/src/scripts/migrate-soft-delete.js`.
- New backend tests: `backend/tests/helpers/record-fixtures.js`, `soft-delete-foundation.test.js`, `soft-delete-migration.test.js`, `soft-delete.test.js`, `soft-delete-restore.test.js`, `soft-delete-visibility.test.js`, `soft-delete-access.test.js`, `soft-delete-financial.test.js`, `soft-delete-permanent.test.js`.
- Modified backend: 11 models, `SavingsDue.js`, `hardDelete.service.js`, `member.service.js`, `member.controller.js`, `savings.service.js`, `savings.controller.js`, `approval.controller.js`, `member-savings-account.service.js`, `member-savings-account.controller.js`, `member-savings-account.routes.js`, `savings.routes.js`, `member.routes.js`, `routes/index.js`, `middleware/authorize.js`, `kyc.service.js`, `backend/package.json`, `hard-delete.test.js`.
- Frontend: `frontend/lib/auth.js`, `navigation.js`, `i18n.js`, `useApi.js`; `frontend/components/ui/common.jsx`, `PermanentDeleteButton.jsx`, new `RecordDeleteActions.jsx`; `frontend/styles/globals.css`; pages `app/members/page.jsx`, `app/members/[id]/page.jsx`, `components/savings/SavingsAccountsSection.jsx`, `app/savings/page.jsx`, `app/savings/dues/page.jsx`, `app/savings/account-requests/page.jsx`, `app/approvals/page.jsx`.

---

### Task 1: Role Predicates, Entity Registry, Soft-Delete Plugin, DeletionBatch, Model Fields

**Files:**
- Create: `backend/src/utils/recordRoles.js`, `backend/src/utils/recordEntities.js`, `backend/src/utils/softDeleteScope.js`, `backend/src/models/plugins/softDelete.js`, `backend/src/models/DeletionBatch.js`
- Modify: `backend/src/models/Member.js`, `SavingsAccount.js`, `MemberSavingsAccount.js`, `Payment.js`, `SavingsTransaction.js`, `SavingsDue.js`, `ApprovalRequest.js`, `Notification.js`, `SavingsReminder.js`, `SchemeEnrollment.js`, `Document.js`
- Test: `backend/tests/soft-delete-foundation.test.js`

**Interfaces:**
- Consumes: existing model schemas and `ApiError` (`backend/src/utils/ApiError.js`).
- Produces:
  - `recordRoles.js`: `isSuperAdmin(actor): boolean`, `isSoftDeleteActor(actor): boolean`, `assertSuperAdmin(actor): void`, `assertSoftDeleteActor(actor): void` (both assert throw `ApiError.forbidden(..., 'ROLE_NOT_ALLOWED')`).
  - `recordEntities.js`: `RECORD_ENTITIES` keyed by six slugs with `{ model: <Model>, modelName: 'Member'|'SavingsAccount'|'MemberSavingsAccount'|'Payment'|'SavingsTransaction'|'SavingsDue', singular: 'member'|'savings_account'|... , notFoundCode }`. Exact `notFoundCode`s: `MEMBER_NOT_FOUND`, `SAVINGS_ACCOUNT_NOT_FOUND`, `MEMBER_SAVINGS_ACCOUNT_NOT_FOUND`, `PAYMENT_NOT_FOUND`, `SAVINGS_TRANSACTION_NOT_FOUND`, `SAVINGS_DUE_NOT_FOUND`; singular audit prefixes: `member`, `savings_account`, `member_savings_account`, `payment`, `savings_transaction`, `savings_due`. Export `getRecordEntity(entity)` (throws `ApiError.badRequest('Unknown delete entity...', 'INVALID_DELETE_ENTITY')`).
  - `softDeleteScope.js`: `withDeleted(options = {}) => ({ ...options, includeDeleted: true })`, `rootScopeFor(actor) => (isSuperAdmin(actor) ? { includeDeletedRoots: true } : {})`.
  - `softDelete.js` default export plugin: adds fields/defaults/indexes and pre hooks. Root-scope match is `{ $or: [{ deletedAt: null }, { deletedAsRoot: true }] }`; active match is `{ deletedAt: null }`. Query ops covered: `find`, `findOne`, `findOneAndUpdate`, `findOneAndUpdate` upsert, `findOneAndDelete`, `findOneAndReplace`, `countDocuments`, `distinct`, `updateOne`, `updateMany`, `replaceOne`, `deleteOne`, `deleteMany`; aggregate pre hook unshifts `$match`. Use `this.and([...])` on query filters so existing `$or`/`$and` filters compose safely; read `this.options?.includeDeleted` / `this.options?.includeDeletedRoots` at execution time.
  - `DeletionBatch` model fields exactly per spec §DeletionBatch (entity enum six slugs, rootModel string, rootId ObjectId, actor ref User, actorRole string, status enum default `deleted`, restoredAt/restoredBy/purgedAt/purgedBy null, affected arrays for all 11 collection keys plus `users: [{ user, wasActive }]` with `_id:false`, meta `{ touchedAccountIds: [], reconciledDueIds: [], counts: {} }`, timestamps; indexes on `entity`, `status`, `rootId`).

- [ ] **Step 1: Write failing tests in `backend/tests/soft-delete-foundation.test.js`**

Use `MongoMemoryServer` (no transactions needed here) and minimal valid `Member` docs (`code`, `fullName`, `nid`, `phone`). Assert:

```js
// recordRoles
assert.strictEqual(isSoftDeleteActor({ role: 'treasurer' }), true);
assert.strictEqual(isSoftDeleteActor({ role: 'Admin' }), true);
assert.strictEqual(isSoftDeleteActor({ role: 'admin' }), true);
assert.strictEqual(isSoftDeleteActor({ role: ' ADMIN ' }), true);
assert.strictEqual(isSoftDeleteActor({ role: 'super_admin' }), false);
assert.strictEqual(isSoftDeleteActor({ role: 'general_secretary' }), false);
assert.strictEqual(isSoftDeleteActor({ role: 'member' }), false);
assert.strictEqual(isSuperAdmin({ role: 'super_admin' }), true);
// assertSoftDeleteActor / assertSuperAdmin reject with ApiError status 403 code ROLE_NOT_ALLOWED
// getRecordEntity('widgets') rejects status 400 code INVALID_DELETE_ENTITY

// plugin defaults
// created.deletedAt === null; deletedBy === null; deletionBatch === null; deletedAsRoot === false
// raw-mark doc A active (unchanged), doc B deletedAsRoot true, doc C deletedAsRoot false via Model.collection.updateOne
// default Member.find/countDocuments/aggregate omit B/C; default updateOne/deleteOne does not affect B
// withDeleted() includes A,B,C; options { includeDeletedRoots: true } includes A+B only, never C
// Member.find({ $or: [{ fullName: /A/ }, { code: 'B' }] }) still composes with default active scope
// Member.aggregate([{ $match: { _id: { $in: [A,B,C] } } }]) returns [A]; with options withDeleted() returns all 3; with { includeDeletedRoots: true } returns A,B
// updateMany({}, { $set: { status: 'inactive' } }) skips B/C; withDeleted() updates them
// deleteMany({ _id: B }) deletes 0; deleteMany({ _id: B }, withDeleted()) deletes 1
// DeletionBatch.create({ entity: 'payments', rootModel: 'Payment', rootId, actor, actorRole: 'treasurer' }) has status 'deleted', arrays [], users []
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/soft-delete-foundation.test.js` in `backend`.
Expected: FAIL because new modules/models do not exist.

- [ ] **Step 3: Implement the five new backend files and apply `schema.plugin(softDeletePlugin)` to all 11 models**

Keep `SavingsDue`'s current unique index untouched until Task 2. Remember plugin middleware must run for `findOneAndUpdate` with `upsert` and for populate queries; avoid `$and` conflicts by using `this.and([...])`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/soft-delete-foundation.test.js` in `backend`.
Expected: PASS. If aggregate options or hook options are not visible at exec time, fix the plugin hooks (do not change test expectations) and rerun until pass.

- [ ] **Step 5: Commit**

```bash
git add backend/src/utils/recordRoles.js backend/src/utils/recordEntities.js backend/src/utils/softDeleteScope.js backend/src/models/plugins/softDelete.js backend/src/models/DeletionBatch.js backend/src/models backend/tests/soft-delete-foundation.test.js
git commit -m "feat(backend): add soft-delete plugin, role predicates, and deletion batch model"
```

---

### Task 2: SavingsDue Partial Active Unique Index and Migration Script

**Files:**
- Modify: `backend/src/models/SavingsDue.js:45` (replace composite unique schema index), `backend/package.json` scripts
- Create: `backend/src/scripts/migrate-soft-delete.js`
- Test: `backend/tests/soft-delete-migration.test.js`

**Interfaces:**
- Consumes: Mongoose connection `db` (`mongoose.connection.db`) and collection names.
- Produces:
  - Named schema index `uniq_active_due_schedule` on `{ member: 1, savingsAccount: 1, savingsType: 1, period: 1 }` with `{ unique: true, partialFilterExpression: { deletedAt: null }, name: 'uniq_active_due_schedule' }`.
  - `migrate-soft-delete.js`: export `SOFT_DELETE_COLLECTIONS = ['members','savingsaccounts','membersavingsaccounts','savingsdues','payments','savingstransactions','approvalrequests','notifications','savingsreminders','schemeenrollments','documents']`; export `async function runSoftDeleteMigration(db)` returning `{ backfilled: Record<string, number>, droppedIndexes: string[], createdIndex: boolean, indexes: string[] }`.
  - npm script `"migrate:soft-delete": "node src/scripts/migrate-soft-delete.js"`; CLI `dotenv.config()`, connect to `process.env.MONGODB_URI || 'mongodb://localhost:27017/shomiti'`, run migration, log summary, disconnect, exit 1 on error.

- [ ] **Step 1: Write failing test in `backend/tests/soft-delete-migration.test.js`**

Use `MongoMemoryServer` and raw `connection.db` (run migration against raw collections; do not rely on Mongoose auto indexes for legacy index setup). Assert:

```js
// Insert raw docs missing soft-delete fields in several collections (e.g. members: { code: 'M1' }, documents: { title: 'D1' })
// First run:
//   result.backfilled.members === 1; result.backfilled.documents === 1; all 11 collection keys present in result.backfilled
//   raw doc has deletedAt: null, deletedBy: null, deletionBatch: null, deletedAsRoot: false
//   existing values (e.g. deletedAt already a Date) are preserved
//   result.createdIndex === true; result.droppedIndexes is [] when no legacy index
//   savingsdues index named uniq_active_due_schedule exists with unique: true, partialFilterExpression: { deletedAt: null }
// Second run:
//   all result.backfilled values === 0; result.droppedIndexes.length === 0; result.createdIndex === false
// Legacy drop:
//   drop uniq_active_due_schedule; create raw index { member:1, savingsAccount:1, savingsType:1, period:1 } name legacy_unique unique true
//   run migration: droppedIndexes includes the legacy index name; uniq_active_due_schedule exists; legacy gone
// Duplicate behavior via raw inserts into savingsdues:
//   two docs with same key and deletedAt: null -> rejects code 11000
//   one doc deletedAt: null and one deletedAt: new Date() with same key -> both insert
//   two docs with same key and deletedAt: new Date() -> both insert
// Model schema declares index named uniq_active_due_schedule with partialFilterExpression { deletedAt: null } and unique true
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/soft-delete-migration.test.js` in `backend`.
Expected: FAIL because migration module and partial index do not exist.

- [ ] **Step 3: Implement migration and schema index**

Backfill idempotently with raw `updateMany`: set `deletedAt: null` only where `{ deletedAt: { $exists: false } }`, `deletedBy: null` where missing, `deletionBatch: null` where missing, `deletedAsRoot: false` where missing; sum `modifiedCount`. Drop only indexes whose key exactly matches the legacy composite keys (excluding `_id_` and the new name), create new partial index if missing, then list indexes and fail if expected index absent/misconfigured.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/soft-delete-migration.test.js` in `backend`.
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/src/models/SavingsDue.js backend/src/scripts/migrate-soft-delete.js backend/package.json backend/tests/soft-delete-migration.test.js
git commit -m "feat(backend): add SavingsDue partial active unique index and soft-delete migration"
```

---

### Task 3: Extract Shared Deletion Helpers from `hardDelete.service.js`

**Files:**
- Create: `backend/src/services/deletion/deletionHelpers.js`
- Modify: `backend/src/services/hardDelete.service.js` (replace local helper definitions with imports; keep handler behavior identical for now)
- Test: existing `backend/tests/hard-delete.test.js` (must pass unchanged)

**Interfaces:**
- Consumes: models, `recalculateAccountBalance` from `savings.service.js`, upload roots, cloudinary, `SAVINGS_DUE_STATUS`.
- Produces (all exported from `deletionHelpers.js`):
  - `createCounts()`, `idsOf(docs)`, `uniqueDocs(...lists)`, `uniqueIds(values)`, `uniqueText(values, ignoreCase = false)`, `escapeRegex(value)`, `idVariants(ids)`, `partitionActive(docs) => { active, deleted }` (uses `deletedAt == null`).
  - `deleteManyById(Model, ids, session)` — physically deletes by ids using `withDeleted()` options so soft-deleted docs are included.
  - `collectPaymentFiles(payment, files)`, `collectMemberFiles(member, files)`, `collectDocumentFiles(doc, files)`, `resolveLocalUploadPath(url)`, `cleanupFiles(files)` — moved verbatim.
  - `collectEntryDocs({ memberId = null, seedPaymentIds = [], seedTxnIds = [], session, includeDeleted = true, claimableOnly = false }) => Promise<{ payments, txns }>` — all queries use `includeDeleted ? withDeleted() : {}`; when `claimableOnly` is true, docs with `deletedAt != null` are ignored for both result and expansion (used by soft delete to use `withDeleted` lookups while treating old deleted docs as absent). Expansion/receipt matching logic preserved.
  - `collectMemberSavingsAccountChain({ memberAccount, memberId, dues, session, includeDeleted = true, claimableOnly = false }) => Promise<{ payments, txns }>` — extracted loop from `hardDeleteMemberSavingsAccount`.
  - `collectDueLinkedEntries({ due, session, includeDeleted = true, claimableOnly = false }) => Promise<{ linkedPayments, linkedTxns, paymentsToTake, txnsToTake }>` — active/withDeleted query per options, same ownership rule (`<=1` each, at least one, expanded counts equal linked counts). `includeDeleted: false` or `claimableOnly: true` excludes old deleted docs.
  - `planDueReconciliation({ dueIds, removedPaymentIds = [], removedTxnIds = [], session }) => Promise<{ orphans, repoints }>` — queries active dues (`SavingsDue.find({ _id: { $in: ids } })` default scope), remaining active payments excluding removed ids sorted `{ createdAt: 1, _id: 1 }`, remaining active txn count excluding removed ids; orphan when both zero; repoint has `{ due, nextPaymentId, nextStatus, nextPaidAt, changed }` where `changed` is changed payment/status (same condition as current code), `nextStatus` paid iff latest payment exists, `nextPaidAt` latest payment's `paidAt || due.paidAt || new Date()` when paid.
  - `reconcileDues({ dueIds, removedPaymentIds = [], removedTxnIds = [], session })` — uses `planDueReconciliation`: delete approval requests for orphans (`ApprovalRequest.deleteMany`), `due.deleteOne`, save repoints when changed, return `{ deletedDueIds, deletedApprovalCount }`.
  - `buildLinkedNotificationFilter(params) => object | null` and `findLinkedNotifications(params, session, { includeDeleted = false } = {})` (default active scope; `withDeleted()` when true) and `deleteLinkedNotifications(params, session)` (physical delete using `withDeleted()` and session).
  - `filterUnusedFiles(files, session)`, `recalcAccounts(accountIds, session)` — moved; `recalcAccounts` loops `recalculateAccountBalance(id, session)`.

- [ ] **Step 1: Run existing hard-delete tests before refactor as baseline**

Run: `node --test tests/hard-delete.test.js` in `backend`.
Expected: PASS (all current tests green).

- [ ] **Step 2: Move helpers to `deletionHelpers.js` and update `hardDelete.service.js` imports/call sites**

Behavior must remain parity-equivalent: same receipt expansion, same ownership checks, same due reconciliation, same notification matching, same file collection/cleanup. Only change: new helpers accept options used by later tasks; `hardDelete.service.js` keeps handler bodies calling them.

- [ ] **Step 3: Run existing hard-delete tests to verify no regression**

Run: `node --test tests/hard-delete.test.js` in `backend`.
Expected: PASS with the same test count as baseline.

- [ ] **Step 4: Commit**

```bash
git add backend/src/services/deletion/deletionHelpers.js backend/src/services/hardDelete.service.js
git commit -m "refactor(backend): extract shared deletion cascade and reconciliation helpers"
```

---

### Task 4: Soft-Delete API and Entry-Root Cascades (Transactions, Payments, Dues)

**Files:**
- Create: `backend/src/services/softDelete.service.js`, `backend/src/controllers/record.controller.js`, `backend/src/routes/record.routes.js`, `backend/tests/helpers/record-fixtures.js`, `backend/tests/soft-delete.test.js`
- Modify: `backend/src/routes/index.js` (mount `/records` before other routers)
- Test: `backend/tests/soft-delete.test.js`

**Interfaces:**
- Consumes: `assertSoftDeleteActor`, `RECORD_ENTITIES`/`getRecordEntity`, `withDeleted`, `deletionHelpers` exports, `DeletionBatch`, `writeAudit`.
- Produces:
  - `softDeleteEntity(entity, id, actor, req) => Promise<{ deleted: countsObject, batchId: string, root: { _id, entity, deletedAt, deletedAsRoot: true } }>`.
  - `record.controller.softDelete`: calls service and responds `res.json({ success: true, data: result })`.
  - Route: `DELETE /api/records/:entity/:id` mounted through `authenticate, requireStaff`; role check enforced in service (`assertSoftDeleteActor`) so Super Admin gets `403 ROLE_NOT_ALLOWED`; member gets `403 STAFF_ONLY` from `requireStaff`.
  - `backend/tests/helpers/record-fixtures.js`: `setupRecordTestEnv()` returns `{ app, mongoose, mongoServer, admin, users: { admin, treasurer, generalSecretary, president, member, customAdmin, customStaff }, tokens: { admin, treasurer, generalSecretary, president, member, customAdmin, customStaff }, auth, softDelete(entity,id,token), restore(entity,id,token), permanentDelete(entity,id,token), createUser, makeMember, makeLinkedMember, makeAccount, makeMemberAccount, makeDue, seedPaidEntry, seedSharedDue, makeScheme, makeEnrollment, seedApproval, seedDocument, seedReminder, seedNotification, makeLocalTempFile, pathExists, cloudinaryDestroyed, cleanup }`.
    - `customAdmin` user has role `'Admin'` backed by a `Role` document named `'Admin'` with permissions `['members.view','savings.view','savings.manual_entry_all','savings.configure','payments.view','payments.verify_slips']`; `customStaff` role `'custom_staff'` with `['members.view']`; both tokens signed with `signAccessToken`. Cloudinary destroy stubbed to push to `cloudinaryDestroyed`; temp local files tracked and unlinked in `cleanup`.
    - Fixture builders mirror `hard-delete.test.js` helpers (same schema values, `seq` unique codes/numbers, `seedSharedDue`, `seedPaidEntry` increments account balance and sets paid due/payment links).
  - `softDeleteEntity` core pipeline for every entity (implemented now; handlers added in Tasks 4/5):
    1. `assertSoftDeleteActor(actor)`; `getRecordEntity(entity)`; validate ObjectId else `400 INVALID_IDENTIFIER`.
    2. Transaction (`mongoose.startSession()` + `withTransaction`): load active root via default scope `Model.findById(id).session(session)`; missing → `404 entity.notFoundCode`.
    3. Discover claim set + side effects (handler-specific) using `withDeleted` lookups and only `deletedAt == null` docs for claims. Compute due reconciliation with `planDueReconciliation` using removed claimed payment/txn ids: orphan dues join claim set (do not alter fields); repoints with `changed === true` form `meta.reconciledDueIds` and will be saved after marking. Claim active approval requests for cascade due ids via `ApprovalRequest.find({ entityType: 'savings_due', entityId: { $in: cascadeDueIds } }).session(session)`. Claim active notifications matching `buildLinkedNotificationFilter(params)` via `findLinkedNotifications(params, session)`.
    4. Create `DeletionBatch` with pre-generated `_id` (`new mongoose.Types.ObjectId()`), `entity`, `rootModel: entityConfig.modelName`, `rootId: root._id`, `actor: actor._id`, `actorRole: actor.role`, `status: 'deleted'`, `deletedAt: now`, `affected` id arrays for every collection key (empty arrays when none; `users: [{ user, wasActive }]` entries), `meta: { touchedAccountIds, reconciledDueIds, counts }`. Counts are the `createCounts()` shape used by the response/audit (`deleted.users` for member batch = number of linked users in `affected.users`).
    5. Conditional mark: for each non-empty collection, `Model.updateMany({ _id: { $in: ids }, deletedAt: null }, { $set: { deletedAt: now, deletedBy: actor._id, deletionBatch: batch._id, deletedAsRoot: false } }, { session })`; verify `modifiedCount === ids.length` else throw `ApiError.conflict('Record changed during delete; please retry.', 'CONCURRENT_MODIFICATION')`. Root is marked separately with `deletedAsRoot: true` and active filter; verify its modifiedCount.
    6. Apply `changed` repoints to still-active dues conditional `{ _id, deletedAt: null }` and verify matched (do not touch batch-tagged dues). Recalculate surviving active accounts in `recalcAccountIds` after marking (record them in `meta.touchedAccountIds`; recalculate modifies balances/running balances) and persist `meta.reconciledDueIds`/`meta.touchedAccountIds` on batch if computed after create (or compute before create from active account set).
    7. Write audit `action: `${singular}.soft_deleted``, `entityType: modelName`, `entityId: root._id`, `before` root snapshot, summary with counts, `req`, `session`.
    8. Commit; return response shape (convert `batchId` to string).
  - Entry-root handler rules (exact mirror of hard delete except batch-marking/repointing):
    - **savings-transactions root**: `collectEntryDocs({ memberId: root.member, seedTxnIds: [root._id], seedPaymentIds: root.payment ? [root.payment] : [], session, includeDeleted: true, claimableOnly: true })`; claim active root + active collected payments/txns; `dueIds` from root/collected docs; reconcile via planner; `recalcAccountIds` = accounts of claimed txns; notification params `{ paymentIds, receiptNos, dueIds: orphanDueIds }`; approvals only for orphan dues.
    - **payments root**: `collectEntryDocs({ memberId: root.member, seedPaymentIds: [root._id], seedTxnIds: root.transaction ? [root.transaction] : [], ... claimableOnly: true })`; same due reconciliation, recalc, notifications `{ paymentIds, receiptNos, dueIds: orphanDueIds }`.
    - **savings-dues root**: `collectDueLinkedEntries({ due: root, session, includeDeleted: true, claimableOnly: true })`; claim root + `paymentsToTake`/`txnsToTake`; approvals for root due; notifications `{ paymentIds, receiptNos, dueIds: [root._id] }`; `recalcAccountIds` = accounts of claimed txns; response `deleted.savingsDues` includes root + any? root always 1 (linked dues not reconciled for due root).

- [ ] **Step 1: Write failing tests in `backend/tests/soft-delete.test.js`**

Use `setupRecordTestEnv` in `before`/`after`. Tests:

```js
// authorization
// no token -> 401 AUTH_REQUIRED
// member token -> 403 STAFF_ONLY
// general_secretary/president -> 403 ROLE_NOT_ALLOWED
// super_admin -> 403 ROLE_NOT_ALLOWED
// invalid entity -> 400 INVALID_DELETE_ENTITY
// invalid id -> 400 INVALID_IDENTIFIER
// missing id -> 404 with exact entity notFoundCode for 'payments','savings-dues','savings-transactions'
// treasurer token -> 200; customAdmin token -> 200 (role 'Admin' case-insensitive path)
// second DELETE same id -> 404 and DeletionBatch.countDocuments() === 1

// savings-transactions root
// seed paid entry + approval for due + notification metadata.dueId = due._id + local playment slip file
// treasurer soft deletes txn
// res.status 200; res.body.data.batchId; res.body.data.root.deletedAsRoot === true
// withDeleted: txn deletedAt set/deletedBy treasurer/deletionBatch batchId/deletedAsRoot true
// payment + orphan due + approval + notification tagged same batch, deletedAsRoot false
// orphan due snapshot status/payment/paidAt/lateFeePaisa unchanged after delete
// default queries hide txn/payment/due/approval/notification; account balance recalculated to 0
// pathExists(file.absolutePath) === true; cloudinaryDestroyed.length === 0
// DeletionBatch fields: entity 'savings-transactions', actor treasurer._id, actorRole 'treasurer', status 'deleted', affected ids include txn/payment/due/approval/notification, meta.counts matches deleted
// shared due scenario (seedSharedDue): delete latest payment only -> due survives active repointed to earlier payment with status 'paid', batch.meta.reconciledDueIds includes due id; other payment/txn active untouched; account balance recalculated excluding deleted txn

// payment root: seedPaidEntry with slip file; delete payment -> payment+txn+orphan due batch; notifications/approval; balance; file retained
// shared due scenario via payment delete -> due repointed and in meta.reconciledDueIds

// savings-due root
// due with single linked receipt: delete due -> due root + payment/txn batch; approval/notification batch; balance 0; file retained
// due with two linked receipts (seedSharedDue): delete due -> only due tagged deletedAsRoot true; both payments/txns remain active untouched; due count 1
// due + payment shared receipt with sibling entry: ownership rule -> only due claimed, linked payment/txn remain active
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/soft-delete.test.js` in `backend`.
Expected: FAIL (`/api/records` routes/service missing).

- [ ] **Step 3: Implement helper, deletion helpers wiring, service with entry handlers, controller, routes, mount**

Ensure every read bypass uses `withDeleted()` explicitly; default active filters still apply elsewhere. `record.routes.js` mounts `router.use(authenticate, requireStaff)` then `router.delete('/:entity/:id', recordController.softDelete)`.

- [ ] **Step 4: Run tests to verify pass**

Run: `node --test tests/soft-delete.test.js` and `node --test tests/hard-delete.test.js` in `backend`.
Expected: both PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/src/services/softDelete.service.js backend/src/controllers/record.controller.js backend/src/routes/record.routes.js backend/src/routes/index.js backend/tests/helpers/record-fixtures.js backend/tests/soft-delete.test.js
git commit -m "feat(backend): add soft-delete API and entry-root cascades"
```

---

### Task 5: Soft-Delete Handlers for Savings Accounts, Member Savings Accounts, and Members

**Files:**
- Modify: `backend/src/services/softDelete.service.js` (add three handlers to registry)
- Test: extend `backend/tests/soft-delete.test.js`

**Interfaces:**
- Consumes: Task 4 pipeline and helper export `collectMemberSavingsAccountChain`.
- Produces handler behaviors:
  - **savings-accounts root**: active root + active txns `{ member: root.member, account: root._id }`; active payments linked by those txn ids/payment refs (`transaction in txnIds` or `_id in txn.payment`); active dues referenced by claimed txns/payments (`_id in due refs` or `payment in claimed paymentIds`); reconcile planner over dueIds with removed claimed payment/txn ids → orphan dues join claim set unchanged, changed repoints saved/meta; claim active approvals for orphan due ids; notifications `{ paymentIds, receiptNos, dueIds: orphanDueIds, accountIds: [root._id] }`; `recalcAccountIds` = accounts of claimed txns excluding root account (`meta.touchedAccountIds` only surviving active recalculated accounts); counts `savingsAccounts=1`, txns/payments/orphan dues/approvals/notifications.
  - **member-savings-accounts root**: active root + active dues `{ member: root.member, savingsAccount: root._id }`; `collectMemberSavingsAccountChain` with claimed dues (active, `includeDeleted: true, claimableOnly: true`) for active payments/txns; claim root + dues + payments + txns (no due reconciliation; batch-tagged dues keep fields untouched); approvals for all claimed due ids; notifications `{ paymentIds, receiptNos, dueIds, accountIds: [root._id] }`; `recalcAccountIds` = accounts of claimed txns (surviving active ledger accounts → meta.touchedAccountIds).
  - **members root**: active root; linked users = `User.find({ $or: [{ _id: root.userId }, { memberId: root._id }] }).session(session)` deduped (load even inactive). Guards before creating batch: if any linked user id === actor._id throw `ApiError.badRequest('You cannot soft delete your own member record.', 'SELF_DELETION_FORBIDDEN')`; if any linked user role === `super_admin` throw `ApiError.badRequest('Cannot soft delete a member linked to a Super Admin user.', 'SUPER_ADMIN_DELETE_FORBIDDEN')`. Claim active root + active docs with member root: SavingsAccount, MemberSavingsAccount, SavingsDue, Payment, SavingsTransaction, SavingsReminder, SchemeEnrollment, Document (`$or: [{ member: root._id }, { mentionedMember: root._id }]`); approvals for all claimed due ids; notifications params `{ paymentIds, receiptNos, dueIds, userIds: linkedUserIds, documentIds, memberIds: [root._id], memberCodes: [String(root._id), root.code], accountIds: [...ledger account ids, ...MSA ids] }`; `affected.users = linkedUsers.map(u => ({ user: u._id, wasActive: Boolean(u.isActive) }))`; `deleted.users = linkedUsers.length`; no due reconciliation and `meta.touchedAccountIds = []` (all member accounts claimed); after marking, for each linked user with `wasActive === true` do conditional `User.updateOne({ _id, isActive: true }, { $set: { isActive: false }, $inc: { tokenVersion: 1 } }, { session })`; already-inactive users untouched (no tokenVersion change); counts also include reminders/enrollments/documents/approvals/notifications; audit `member.soft_deleted`.
    - Older batch rule: already-deleted child docs (from an earlier batch) are not re-tagged/included in `affected`, keep their original `deletionBatch`/`deletedAsRoot`; member batch claims only active docs.

- [ ] **Step 1: Write failing tests appended to `backend/tests/soft-delete.test.js`**

```js
// savings-accounts root
// seed account with 2 posted txns via seedPaidEntry (balance 100000), plus surviving second ledger account with own txn (balance 50000)
// soft delete first account via treasurer:
//   account deletedAt/deletedAsRoot true, batch shared with its txns/payments/orphan dues/approvals/notifications
//   surviving second account remains active, balance unchanged/recalculated, batch.meta.touchedAccountIds includes it
//   orphan due fields unchanged; file retained; response deleted.savingsAccounts === 1
// member-savings-accounts root
// makeMembersAccount + seedPaidEntry linked to it (due.savingsAccount = msa._id, txn on ledger account) + second cancelled due on same MSA with fields snapshot
// soft delete MSA:
//   MSA root + both dues + payments/txns batch-tagged deletedAsRoot false (dues fields identical snapshots including cancelled status)
//   ledger account active, balance recalculated to 0, batch.meta.touchedAccountIds includes ledger account
//   approvals/notifications tagged; file retained; response deleted.memberSavingsAccounts === 1

// members root
// member linked to active user u1 (role member, user.memberId = member._id) and inactive user u2 (role treasurer, member.userId = u2._id, isActive false); actor is separate customAdmin/treasurer not linked
// seed accounts/MSAs/dues/payments/txns + reminder + enrollment + document (member + another with mentionedMember) + approval + notifications (metadata.memberId/memberCode/userId) + member photo/nominee/doc/payment files
// soft delete member:
//   member root + all active linked docs share batch false flags, response counts include all + deleted.users === 2
//   u1 isActive false and tokenVersion incremented by 1; u2 isActive false tokenVersion unchanged
//   batch.affected.users has [{ user: u1, wasActive: true }, { user: u2, wasActive: false }]
//   all files still exist; audit action 'member.soft_deleted'
// guard self: make member linked to a treasurer user and soft delete with that user's token -> 400 SELF_DELETION_FORBIDDEN; docs active; no new DeletionBatch
// guard linked super admin: member.userId -> super admin user; treasurer token delete -> 400 SUPER_ADMIN_DELETE_FORBIDDEN; no batch/docs changed
// older batch isolation: soft delete MSA root (batch A); then soft delete member (batch B)
//   MSA root + its cascade keep deletionBatch A and deletedAsRoot true; member batch.affected.memberSavingsAccounts excludes them; Duplicates not re-tagged
```

- [ ] **Step 2: Run tests to verify new tests fail**

Run: `node --test tests/soft-delete.test.js` in `backend`.
Expected: FAIL with unknown entity/handler errors for the three new handlers.

- [ ] **Step 3: Implement the three handlers in `softDelete.service.js`**

Share small internal helpers for claim assembly/marking so all handlers follow the same conditional count checks. Never mutate batch-tagged due fields. Ensure `findLinkedNotifications` uses active default scope so only claimable notifications are batch-tagged; use `coalesce` of unique ids before update.

- [ ] **Step 4: Run tests to verify pass**

Run: `node --test tests/soft-delete.test.js` in `backend`.
Expected: PASS (all Task 4 + Task 5 tests).

- [ ] **Step 5: Commit**

```bash
git add backend/src/services/softDelete.service.js backend/tests/soft-delete.test.js
git commit -m "feat(backend): add soft-delete cascades for accounts, MSAs, and members"
```

---

### Task 6: Restore Service and Route

**Files:**
- Create: `backend/src/services/deletion/batchDocs.service.js`, `backend/src/services/restore.service.js`, `backend/tests/soft-delete-restore.test.js`
- Modify: `backend/src/controllers/record.controller.js` (add `restore`), `backend/src/routes/record.routes.js` (add `POST /:entity/:id/restore`)
- Test: `backend/tests/soft-delete-restore.test.js`

**Interfaces:**
- Consumes: soft-deleted batches/docs from Tasks 4–5, `assertSuperAdmin`, `withDeleted`, `DeletionBatch`, `planDueReconciliation`-equivalent recompute logic, `recalculateAccountBalance`, `writeAudit`.
- Produces:
  - `batchDocs.service.js`:
    - `BATCH_DOC_COLLECTIONS` ordered array: `{ key: 'members', affectedKey: 'members', model: Member, core: true }`, `savingsAccounts` (`SavingsAccount`, core), `memberSavingsAccounts` (`MemberSavingsAccount`, core), `savingsTransactions` (`SavingsTransaction`, core), `payments` (`Payment`, core), `savingsDues` (`SavingsDue`, core), `savingsReminders` (`SavingsReminder`), `schemeEnrollments` (`SchemeEnrollment`), `documents` (`Document`), `approvalRequests` (`ApprovalRequest`), `notifications` (`Notification`).
    - `loadBatchDocuments(batch, session)` returns `{ docs: Record<key, Document[]>, users: Array<{ doc: User, wasActive: boolean }>, missingCoreIds: string[], missingUserIds: string[] }`. For each model fetch tagged docs `Model.find({ deletionBatch: batch._id }, null, withDeleted()).session(session)`; also check every id in `batch.affected[affectedKey]` appears among tagged docs; for `core: true` missing/tagged-mismatch ids go to `missingCoreIds` (non-core missing ignored). Users: for each `{ user, wasActive }` in `batch.affected.users`, find by id (User not soft-deleted); missing ids go to `missingUserIds`; include found `{ doc, wasActive: wasActive === true }`.
  - `restoreEntity(entity, id, actor, req) => Promise<{ restored: countsObject, root: { _id, entity, deletedAt: null, deletedAsRoot: false } }>`; `restored.users` = number of linked users with `wasActive: true` re-enabled.
  - `POST /api/records/:entity/:id/restore` through `authenticate, requireStaff`, controller returns `{ success: true, data: result }`.
  - Restore algorithm (inside one transaction):
    1. `assertSuperAdmin(actor)`; `getRecordEntity(entity)`; validate ObjectId.
    2. Load root with `withDeleted()` (`Model.findById(id, null, { ...withDeleted(), session })`): missing → `404 entity.notFoundCode`; `deletedAt == null` → `409 RECORD_NOT_DELETED`; `deletedAsRoot !== true` → `409 NOT_A_DELETION_ROOT`.
    3. Load batch by root.deletionBatch (withDeleted? batch never soft-deleted; regular find). Require exists, `status === 'deleted'`, `batch.entity === entity`, `batch.rootModel === entityConfig.modelName`, `String(batch.rootId) === String(root._id)`, `String(root.deletionBatch) === String(batch._id)`; else `409 DELETION_BATCH_UNAVAILABLE`.
    4. `loadBatchDocuments(batch, session)`: if `missingCoreIds.length || missingUserIds.length` → `409 RESTORE_BATCH_INCOMPLETE`. Also ensure root is in loaded `members`/its collection docs with this batch (already enforced root check).
    5. Parent validation using active-now-or-in-this-batch sets: for every loaded core doc requiring a parent:
       - Member root: no parent validation.
       - Other entities: every restored core doc's `member` must be active now or in batch member docs; `SavingsDue.savingsAccount` (if set) must be active MSA or in batch MSAs; `SavingsTransaction.account` must be active SavingsAccount or in batch accounts; `Payment.savingsDue` (if set) must be active due or in batch dues; `Payment.member`/optional references validated when present. A parent referenced but currently deleted in another batch (or missing) → `409 RESTORE_PARENT_DELETED`.
    6. Due conflict check: build normalized key `(String(member), String(savingsAccount || ''), savingsType, period)` for every due in batch docs. If duplicate keys among batch dues → `409 RESTORE_DUE_CONFLICT`. Query active dues outside batch for each key (`SavingsDue.find({ $or: keys.map(k => ({ member: k.memberId, savingsAccount: k.savingsAccountId || null, savingsType, period })) })` default active scope); any match → `409 RESTORE_DUE_CONFLICT`.
    7. Clear flags on all loaded docs per collection with `updateMany({ _id: { $in: ids }, deletionBatch: batch._id }, { $set: { deletedAt: null, deletedBy: null, deletionBatch: null, deletedAsRoot: false } }, { ...withDeleted(), session })`; verify `matchedCount === ids.length` for each non-empty collection else throw `RESTORE_BATCH_INCOMPLETE` (rolls back). Wrap due collection update/whole step in try/catch for `error.code === 11000` → `ApiError.conflict(..., 'RESTORE_DUE_CONFLICT')`.
    8. Users: for loaded `users` with `wasActive === true`, `User.updateOne({ _id }, { $set: { isActive: true } }, { session })`; do not change status/password/tokenVersion. Previously inactive users remain inactive.
    9. Recompute reconciled surviving active dues from `batch.meta.reconciledDueIds` (skip any id that is in batch dues ids): load due default active scope; if missing skip; latest active payment `Payment.find({ savingsDue: due._id }).sort({ createdAt: 1, _id: 1 }).session(session)`; last payment or null; set `payment = latest?._id || null`, `status = latest ? 'paid' : 'due'`, `paidAt = latest ? (latest.paidAt || new Date()) : null`; save if changed. Batch-tagged dues are never recomputed (restored with original fields).
    10. Recalculate active accounts: unique ids from restored `savingsAccounts` docs + `account` refs of restored `savingsTransactions` + `batch.meta.touchedAccountIds`; filter to currently active accounts (`SavingsAccount.find({ _id: { $in: ids } }).select('_id').session(session)` default active scope) and call `recalculateAccountBalance(accountId, session)` for each.
    11. Conditional batch update `{ _id: batch._id, status: 'deleted' }` → `{ $set: { status: 'restored', restoredAt: now, restoredBy: actor._id } }`; if `modifiedCount !== 1` throw `409 DELETION_BATCH_UNAVAILABLE`.
    12. Write audit `action: `${singular}.restored`` entityType modelName entityId root._id before root snapshot summary counts req session.
    13. Build `restored` counts (per collection keys from loaded docs; linked counts included; `users` = re-enabled count) and return `{ restored, root }`, root now flags cleared.

- [ ] **Step 1: Write failing tests in `backend/tests/soft-delete-restore.test.js`**

```js
// authorization: treasurer -> 403 ROLE_NOT_ALLOWED; customAdmin -> 403 ROLE_NOT_ALLOWED; super_admin -> 200
// restore savings transaction root batch:
//   soft delete paid entry (file retained) then POST restore as admin
//   res.status 200; batch status 'restored', restoredAt set, restoredBy admin._id
//   root + payment/txn/due/approval/notification: deletedAt/deletedBy/deletionBatch null, deletedAsRoot false
//   default find sees them again; account balance recalculated to original amount; GET /api/savings/payments/:paymentId/slip returns non-404 (file works)
// restore member batch:
//   u1 wasActive true -> isActive true, tokenVersion unchanged from post-delete value; u2 wasActive false stays inactive false; tokenVersion unchanged
//   all cascade docs restored; audit member.restored exists
// older batch untouched:
//   delete MSA root batch A; delete member batch B; restore member B -> MSA batch A docs still deleted with batch A
//   then restore MSA A -> succeeds (member active now)
// batch dues untouched + meta recompute:
//   cancelled/paid batch-tagged due restored with identical status/payment/paidAt/lateFee fields
//   seedSharedDue with p1 older, p2 newer; delete p2 (due repointed to p1, meta includes due); restore p2 batch
//   -> due active and recomputed to paid with payment p2._id and paidAt p2.paidAt (latest wins)
//   defensive no-active-payment branch: seed an active due (no Payment rows) with two posted txns linked to it; soft delete one txn (due remains active, repointed with no payment and meta.reconciledDueIds includes it); set due status 'paid'/payment/paidAt via raw collection update; restore txn batch -> due recomputed to status 'due', payment null, paidAt null
// errors & rollback:
//   restore active record -> 409 RECORD_NOT_DELETED
//   restore cascaded child doc (e.g. payment from txn batch) -> 409 NOT_A_DELETION_ROOT
//   restore with batch missing or status != 'deleted' -> 409 DELETION_BATCH_UNAVAILABLE
//   delete a required batch doc raw (e.g. cascade payment collection.deleteOne) then restore -> 409 RESTORE_BATCH_INCOMPLETE; root still deleted and batch status 'deleted'
//   delete MSA A then member B; restore MSA A while member B deleted -> 409 RESTORE_PARENT_DELETED; MSA stays deleted
// due conflict:
//   delete due root A; create replacement active due same (member, savingsAccount, savingsType, period) -> succeeds due partial index
//   restore A -> 409 RESTORE_DUE_CONFLICT; A still deleted (deletedAt non-null, batch status 'deleted')
//   soft delete replacement due root B; restore A -> 200 succeeds (replacement no longer active)
//   restore B -> 409 RESTORE_DUE_CONFLICT (A now active); B stays deleted
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/soft-delete-restore.test.js` in `backend`.
Expected: FAIL (restore service/route missing).

- [ ] **Step 3: Implement `batchDocs.service.js`, `restore.service.js`, controller and route**

Route addition: `router.post('/:entity/:id/restore', recordController.restore)` beside delete route. Combine `session` with query options using `{ ...withDeleted(), session }` everywhere plugin bypass is needed; never bypass update writes except flag clear on batch docs. Ensure conditional batch/root updates and transaction rollback on any thrown error.

- [ ] **Step 4: Run tests to verify pass**

Run: `node --test tests/soft-delete-restore.test.js` and `node --test tests/soft-delete.test.js` in `backend`.
Expected: both PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/src/services/deletion/batchDocs.service.js backend/src/services/restore.service.js backend/src/controllers/record.controller.js backend/src/routes/record.routes.js backend/tests/soft-delete-restore.test.js
git commit -m "feat(backend): add transactional batched restore endpoint"
```

---

### Task 7: Super Admin Root-Inclusive Management Lists and Visibility

**Files:**
- Create: `backend/src/services/managementList.service.js`
- Modify: `backend/src/services/member.service.js`, `backend/src/controllers/member.controller.js`, `backend/src/services/savings.service.js`, `backend/src/controllers/savings.controller.js`, `backend/src/controllers/approval.controller.js`, `backend/src/services/member-savings-account.service.js`, `backend/src/controllers/member-savings-account.controller.js`
- Test: `backend/tests/soft-delete-visibility.test.js`

**Interfaces:**
- Consumes: `rootScopeFor(actor)`, `isSuperAdmin(actor)`, `withDeleted()`, Task 4–5 delete/restore APIs, pagination helpers already used in services.
- Produces:
  - `managementList.service.js`:
    - `listWithDeletedRoots({ model, match = {}, sort = {}, query = {}, actor = null, populate = [] }) => Promise<{ items, meta }>`: stands in for find+count paginated lists. Aggregate pipeline: `$match: match`, `$addFields: { __deletedRank: { $cond: [{ $eq: ['$deletedAt', null] }, 0, 1] } }`, `$sort: { __deletedRank: 1, ...sort }`, `$facet: { rows: [{ $skip }, { $limit }, { $project: { __deletedRank: 0 } }], total: [{ $count: 'count' }] }`; pass `rootScopeFor(actor)` as aggregate options so plugin pre-match applies active scope or active+root scope. After facet, populate rows via `model.populate(rows, populate.map(spec => ({ ...(typeof spec === 'string' ? { path: spec } : spec), options: { ...(typeof spec === 'object' ? spec.options : {}), ...rootScopeFor(actor) } })))`. Use existing `getPagination`/`paginationMeta` helpers. Non-Super Admin gets `{}` scope → active only; Super Admin gets `{ includeDeletedRoots: true }`. Populate custom options use root scope only for Super Admin, so labels for root-deleted parents show while cascaded children populate null.
    - `findSortedWithDeletedRoots({ model, match = {}, sort = {}, actor = null, populate = [], limit = null }) => Promise<Document[]>`: same rank/sort/populate without pagination, optional `$limit` before project.
  - `member.service.js`:
    - `listMembers(query, actor = null)`: use `Member.aggregate([...], rootScopeFor(actor))`; prepend `__deletedRank` sort before existing `sort`; change `savingsaccounts` lookup to pipeline with `let: { memberId: '$_id' }` and `$match: { $expr: { $eq: ['$member', '$$memberId'] }, deletedAt: null }` so financial balance/count always active-only; keep `users` lookup; after facet populate rows with `{ path: 'deletedBy', select: 'name role' }` (rows keep soft-delete fields). `meta` total includes both groups; search/status/hasUser filters apply both. Controller `listMembers` passes `req.user`.
    - `getMemberById(id, actor = null)`: load active member via default scope (deleted member → 404 `MEMBER_NOT_FOUND`); accounts = `findSortedWithDeletedRoots({ model: SavingsAccount, match: { member: member._id }, sort: { createdAt: 1 }, actor, populate: ['deletedBy'] })`; transactions = `findSortedWithDeletedRoots({ model: SavingsTransaction, match: { member: member._id }, sort: { createdAt: -1 }, actor, limit: 20, populate: [{ path: 'account', select: 'accountNo type' }, { path: 'savingsDue', select: 'dueNo period' }, { path: 'postedBy', select: 'name' }, { path: 'deletedBy', select: 'name role' }] })`; `savingsBalancePaisa`/`savingsBalance` sum only accounts with `deletedAt == null` (active); return accounts/transactions including root-deleted for Super Admin. Controller `getMember` passes `req.user`.
    - `getMemberTransactions(id, query = {}, actor = null)`: first verify active parent exists `await Member.findById(id).select('_id')` → 404 `MEMBER_NOT_FOUND` if missing/deleted; return `listWithDeletedRoots({ model: SavingsTransaction, match: filter, sort: { createdAt: -1 }, query, actor, populate: [{ path: 'account', select: 'accountNo type' }, { path: 'savingsDue', select: 'dueNo period' }, { path: 'postedBy', select: 'name' }, { path: 'deletedBy', select: 'name role' }] })`. Controller passes `req.user`.
  - `savings.service.js`:
    - `listPaymentSlips(query = {}, actor = null)` → `listWithDeletedRoots` with existing filter/sort `{ status: 1, createdAt: -1 }` and populations `member`, `savingsDue`, `transaction`, `createdBy`, `confirmedBy`, plus `{ path: 'deletedBy', select: 'name role' }` (root-scope populate options applied by helper). Controller `listPaymentSlips` passes `req.user`; `approval.controller.listSlips` passes `req.user`.
    - `listMemberPayments(memberId, query = {}, actor = null)`: validate id; if `actor` is provided (staff member-detail route) require active parent `Member.findById(memberId)` → 404 `MEMBER_NOT_FOUND`; use `listWithDeletedRoots` with existing filter/sort `{ createdAt: -1 }` and populations `savingsDue`, `transaction`, `createdBy`, `confirmedBy`, `deletedBy`. Controller `getMemberPayments` passes `req.user`; `myPayments` passes `null` (active-only).
    - `listDues(query = {}, actor = null)`: existing filters including `memberId` optionally; use `listWithDeletedRoots` with `SavingsDue`, sort `{ dueDate: 1, createdAt: -1 }`, populations `member`, `payment`, `createdBy`, `deletedBy`. Controller `listDues` passes `req.user`; `myDues` passes `listDues({...}, null)` (active-only).
    - `listTransactions(query = {}, actor = null)`: use `listWithDeletedRoots` with `SavingsTransaction`, sort `{ createdAt: -1 }`, populations `member`, `account`, `savingsDue`, `createdBy`, `postedBy`, `deletedBy`. Controller `listTransactions` passes `req.user`; `myTransactions` passes `null` (active-only); `getMemberTransactions` controller in member routes passes `req.user`.
    - Ensure `GET /api/savings/transactions?memberId=...` (staff) root-inclusive for Super Admin; query params like `includeDeleted` remain ignored (service only uses server actor).
  - Active-only endpoints unchanged: `getDueById`, `getPaymentSlipById`, `getPaymentForActor`, `getPaymentByReceiptNo`, `getTransactionById`, `listAccounts`, `getMemberSavingsDashboard`, `getMemberStatement`, dashboards/reports/options remain default active scope. `getMemberOptions` stays active-only.
  - MSA service/controller:
    - `getPendingApplications({ page = 1, limit = 20, search = '', actor = null } = {})`: pipeline `$match { status: 'pending' }`, member lookup with pipeline active-or-root match only for Super Admin (`$or: [{ deletedAt: null }, ...(isSuperAdmin(actor) ? [{ deletedAsRoot: true }] : [])]`, `let: { memberId: '$member' }`), unwind memberDoc, search filter, `$addFields __deletedRank`, sort `{ __deletedRank: 1, createdAt: -1 }`, `$facet` rows + total count (total after search/unwind; include both groups), project keys plus `deletedAt`, `deletedBy`, `deletionBatch`, `deletedAsRoot`, `createdBy`; populate rows `deletedBy` (`MemberSavingsAccount.populate(rows, { path: 'deletedBy', select: 'name role' })`); aggregate options `rootScopeFor(actor)`.
    - `getApplicationById(accountId, actor = null)`: match `_id`; member lookup same root-inclusive match; unwind; project soft fields + deletedBy; populate deletedBy; aggregate options `rootScopeFor(actor)`; return null/404 when not found.
    - `getMemberAccounts(memberId, actor, req, { includeDeletedRoots = false } = {})`: if `includeDeletedRoots` and `!isSuperAdmin(actor)` throw `ApiError.forbidden('Role not allowed.', 'ROLE_NOT_ALLOWED')`; call `ensureDefaultAccount(memberId, actor, req)` always; if includeDeletedRoots return `findSortedWithDeletedRoots({ model: MemberSavingsAccount, match: { member: memberId }, sort: { accountNumber: 1 }, actor, populate: [{ path: 'deletedBy', select: 'name role' }] })`; otherwise return existing active find sorted `{ accountNumber: 1 }`. Default option false keeps other callers active-only. `getActiveAccounts` remains active-only.
    - Controller `getMyAccounts`: for current linked member resolve via active `Member.findOne({ userId: req.user._id })` or `req.user.memberId`; call `getMemberAccounts(memberId, req.user, req, { includeDeletedRoots: isSuperAdmin(req.user) })`; `activeAccounts = await getActiveAccounts(memberId)` (active only); response `{ items: accounts, activeAccounts, activeSettings }`. `listApplications`/`getApplication` controllers pass `req.user` as `actor` into service.
  - Raw lookup audit: search all services for `$lookup`/`$unionWith`; known raw targets are `member.service.listMembers` (`savingsaccounts`, updated above), `member-savings-account.service.getPendingApplications`/`getApplicationById` (`members`, updated above). Add explicit active/root matches to any new aggregate lookups created here. Top-level aggregates in dashboard/report/savings statements/monthly inherit plugin pre-match.

- [ ] **Step 1: Write failing tests in `backend/tests/soft-delete-visibility.test.js`**

```js
// setup via setupRecordTestEnv; formal query-param attempts: ?includeDeleted=true&includeDeletedRoots=true stay active-only for non-super-admin
// member list:
//   create active member Am, member Dm root soft-deleted, member Cm with cascaded child (e.g. delete transaction batch not member) — assert only roots visible to super admin
//   GET /api/members as admin: items ids include Am + Dm; active first then deleted root; search/filter/status/pagination preserve sort within groups and total counts both
//   each row has deletedAt/deletedBy (populated object with _id/name, null for active)/deletionBatch/deletedAsRoot; deleted member row flagged deletedAsRoot true
//   GET /api/members as treasurer: only Am; not Dm even with includeDeleted params
//   member list balance: member with active SavingsAccount balance 10000 and root-deleted SavingsAccount balance 5000 -> savingsBalancePaisa === 10000 (active-only lookup)
// member detail:
//   active member with active account + root-deleted account (soft delete account root batch) + active payment/txn + root-deleted payment/txn
//   GET /api/members/:id as admin: member active; accounts contains active + deleted root; transactions contains active + deleted root; savingsBalancePaisa excludes deleted account; active-first order
//   same endpoints as treasurer: deleted rows absent; GET /api/members/:deletedMemberId as admin -> 404 MEMBER_NOT_FOUND
//   GET /api/members/:deletedMemberId/payments and /transactions as admin -> 404 MEMBER_NOT_FOUND
//   GET /api/members/:activeId/payments and /transactions as admin include root-deleted rows with flags, treasurer active-only
// savings lists:
//   soft delete payment root, due root, txn root; GET /api/savings/transactions /dues /payments and GET /api/approvals/slips as admin include active + roots, active first, each has flags + populated deletedBy; as treasurer only active; cascaded children never appear
//   root-deleted due whose member is also root-deleted (delete due root first, then member root) still shows populated member label for admin; cascaded child populated fields never leak visible rows
// active-only details, receipts, files, and other /savings/my/*:
//   after deleting payment/txn/due roots, for both admin and treasurer GET /api/savings/payments/:id, /payments/:id/slip, /payments/:id/receipt, /transactions/:id, /dues/:id, and public GET /api/savings/receipts/:receiptNo return 404 (never leak deleted records or files)
//   GET /api/savings/my, /my/dues, /my/transactions, /my/payments as admin or member exclude deleted roots; only /savings/my/accounts differs below
// account requests:
//   create pending MSA root, soft delete it via member-savings-accounts batch, create active pending MSA; GET /api/savings/account-requests as admin: items include both (active first), total 2, soft fields + deletedBy populated, member label present; as treasurer only active (total 1)
//   GET /api/savings/account-requests/:deletedMsaId as admin 200; as treasurer 404 APPLICATION_NOT_FOUND
// /savings/my/accounts exception:
//   super_admin linked active member with active approved MSA + root-deleted approved MSA (soft-deleted by treasurer): GET /api/savings/my/accounts includes both (active first), activeAccounts only active, deleted root has deletedAsRoot true and populated deletedBy
//   non-super-admin linked user (member/treasurer) /savings/my/accounts: only active items, activeAccounts active only
//   pending root MSA is never in activeAccounts; pending application remains tested via account-requests
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/soft-delete-visibility.test.js` in `backend`.
Expected: FAIL (lists lack deleted roots / new signatures missing).

- [ ] **Step 3: Implement helper and service/controller changes**

Update all existing call sites for changed signatures (grep for `listMembers(`, `getMemberById(`, `getMemberTransactions(`, `listMemberPayments(`, `listDues(`, `listTransactions(`, `listPaymentSlips(`, `getPendingApplications(`, `getApplicationById(`, `getMemberAccounts(`). Keep member self-service routes active-only except `/savings/my/accounts` Super Admin exception.

- [ ] **Step 4: Run tests to verify pass**

Run: `node --test tests/soft-delete-visibility.test.js` and `node --test tests/soft-delete.test.js` and `node --test tests/soft-delete-restore.test.js` in `backend`.
Expected: all PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/src/services/managementList.service.js backend/src/services/member.service.js backend/src/controllers/member.controller.js backend/src/services/savings.service.js backend/src/controllers/savings.controller.js backend/src/controllers/approval.controller.js backend/src/services/member-savings-account.service.js backend/src/controllers/member-savings-account.controller.js backend/tests/soft-delete-visibility.test.js
git commit -m "feat(backend): add root-inclusive Super Admin management lists"
```

---

### Task 8: Account-Request Access, MSA Allocation, KYC Guards, Active-Only Financial Checks

**Files:**
- Modify: `backend/src/middleware/authorize.js`, `backend/src/routes/member-savings-account.routes.js`, `backend/src/services/member-savings-account.service.js`, `backend/src/services/kyc.service.js`
- Test: `backend/tests/soft-delete-access.test.js`, `backend/tests/soft-delete-financial.test.js`

**Interfaces:**
- Consumes: existing `requireRoles`, `requireStaff`, `requirePermission`; MSA `ensureDefaultAccount`/`applyForAdditionalAccount`/`getPendingApplications`; KYC `listPendingKyc`/`decideKyc`; dashboard/report/monthly/savings services.
- Produces:
  - `authorize.js`: `requireRolesOrPermission(roles = [], permissions = [])` returning middleware: unauthenticated 401; if user role in flat roles allowed; else if user `req.user.permissions` includes any flat permission allowed; else 403 `ROLE_NOT_ALLOWED`. Add to default export.
  - `member-savings-account.routes.js`: staff block `router.use(requireStaff)`; GET `/account-requests` and GET `/account-requests/:id` use `requireRolesOrPermission([ROLES.SUPER_ADMIN, ROLES.TREASURER, ROLES.GENERAL_SECRETARY], ['savings.view', 'savings.manual_entry_all', 'savings.configure'])`; PATCH approve/reject keep `requireRoles(ROLES.SUPER_ADMIN, ROLES.TREASURER, ROLES.GENERAL_SECRETARY)` exactly. Member endpoints stay before staff block.
  - `ensureDefaultAccount(memberId, actor, req)`: active lookup `MemberSavingsAccount.findOne({ member: memberId })` default scope; if active exists return sorted active `{ accountNumber: 1 }`; else max = `await MemberSavingsAccount.findOne({ member: memberId }, null, withDeleted()).sort({ accountNumber: -1 }).select('accountNumber').lean()`; next = `(max?.accountNumber || 0) + 1`; create approved default with `accountNumber: next` (not hardcoded 1).
  - `applyForAdditionalAccount`: pending check stays default active-only (deleted pending ignored); next account number computed with `withDeleted()` max + 1 (replace existing `findOne({member}).sort(-1)` query).
  - `kyc.service.js`:
    - `listPendingKyc`: load soft-deleted linked members `Member.find({ deletedAt: { $ne: null } }, null, withDeleted()).select('_id userId').lean()`; build exclusion conditions for users with `memberId in deletedMemberIds` or `_id in deletedUserIds` (`userId` refs); add `$nor` to shared filter conditions only when arrays non-empty; use same filter for `find` and `countDocuments`. Unlinked pending users unaffected.
    - `decideKyc`: inside transaction after loading user, query for a linked soft-deleted member withDeleted: `Member.findOne({ deletedAt: { $ne: null }, $or: [{ userId: user._id }, ...(user.memberId ? [{ _id: user.memberId }] : [])] }, null, { ...withDeleted(), session })`; if found throw `ApiError.conflict('This member record is deleted. Restore it before deciding KYC.', 'KYC_MEMBER_DELETED')` before any mutation. Restore re-enables visibility/decision.

- [ ] **Step 1: Write failing tests**

`backend/tests/soft-delete-access.test.js`:

```js
// requireRolesOrPermission integration via account requests:
// customAdmin (role 'Admin', permissions include savings.view) GET /api/savings/account-requests -> 200; GET /:id -> 200
// customAdmin PATCH /api/savings/account-requests/:id/approve -> 403 ROLE_NOT_ALLOWED; reject -> 403 ROLE_NOT_ALLOWED
// customStaff (role 'custom_staff', permissions ['members.view']) GET account-requests -> 403 ROLE_NOT_ALLOWED
// treasurer GET -> 200; general_secretary GET -> 200; super_admin GET -> 200; PATCH allowed built-in roles still works (treasurer approve pending -> 200)
// member GET account-requests -> 403 STAFF_ONLY
// test permissions fallback: custom role with only savings.manual_entry_all or savings.configure also GET 200

// MSA allocation:
// create member with MSA #1 approved; soft delete MSA #1 as treasurer (root batch)
// ensureDefaultAccount(member._id, admin, {}) -> creates active approved accountNumber 2 (no E11000); calling again returns #2
// soft delete #2; applyForAdditionalAccount(member, { startPeriod: '2026-01' }, memberUser/actor, req) -> creates pending accountNumber 3 (max over all incl deleted = 2 -> 3)
// create pending app, soft delete it, apply again -> succeeds with next number (deleted pending does not block), deleted pending not in active pending list
// getPendingApplications({ actor: admin }) excludes soft-deleted pending; getActiveAccounts excludes deleted roots

// KYC:
// create member with linked user status USER_STATUS.PENDING_KYC, isActive true, role member, user.memberId = member._id
// create unlinked pending user status USER_STATUS.PENDING_KYC, isActive true, role member (no memberId)
// soft delete member via treasurer -> linked user isActive false
// listPendingKyc({}) as admin: item ids exclude linked user, include unlinked user; meta.total excludes linked
// decideKyc(linkedUser._id, { decision: 'approved', reason: '' }, admin, {}) rejects status 409 code KYC_MEMBER_DELETED; linked user still PENDING_KYC
// unlinked user decide approved succeeds (status ACTIVE)
// restore member batch as super admin -> linked user isActive true again (wasActive true); listPendingKyc includes linked user; decideKyc(linkedUser._id...) succeeds
```

`backend/tests/soft-delete-financial.test.js`:

```js
// setup env + seed active transactions/payments/accounts/dues/member; capture baseline dashboard/report/monthly/statement values
// soft delete a transaction/payment/account/member via API
// active-only surfaces exclude deleted:
//   GET /api/dashboard as admin/treasurer? call dashboard service or request API: metrics totals (collection/members) exclude deleted financial rows/members
//   generateReport('collection', from, to) or GET /api/reports?type=collection...: totals exclude deleted financial rows
//   getMemberStatement(memberId, query) / getMemberSavingsDashboard(memberId) exclude deleted rows
//   getMonthlySavingsState(memberId) paid state drops after deleting relevant paid txn/payment/due and returns after restore
// active-only payment flows: after soft delete, paying/verifying a deleted due/payment returns 404, reminders/options exclude deleted records
// restore batch -> totals/monthly state return to baseline
// getDashboardMetrics(admin, {}) and report generateReport call with valid dates
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test tests/soft-delete-access.test.js` and `node --test tests/soft-delete-financial.test.js` in `backend`.
Expected: FAIL (custom admin 403, duplicate allocation error, KYC leaks, or assertions).

- [ ] **Step 3: Implement authorize helper, route restructure, allocation withDeleted max, KYC guards**

Inspect report/dashboard/monthly service signatures and existing route query params when wiring financial test calls; do not change calculation rules beyond scoping. If any raw aggregate lookup in dashboard/report/statement/monthly targets soft-deletable collection (grep `$lookup`/`$unionWith`), add explicit active match.

- [ ] **Step 4: Run tests to verify pass**

Run: `node --test tests/soft-delete-access.test.js` and `node --test tests/soft-delete-financial.test.js` in `backend`.
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/src/middleware/authorize.js backend/src/routes/member-savings-account.routes.js backend/src/services/member-savings-account.service.js backend/src/services/kyc.service.js backend/tests/soft-delete-access.test.js backend/tests/soft-delete-financial.test.js
git commit -m "feat(backend): add record permission checks, MSA max allocation, and KYC delete guards"
```

---

### Task 9: Permanent Delete Rewrite — WithDeleted Discovery, Batch Closure, Batch Purge, File Cleanup

**Files:**
- Modify: `backend/src/services/hardDelete.service.js`
- Test: `backend/tests/soft-delete-permanent.test.js` (and adapt `hard-delete.test.js` where behavior intentionally changes in Task 10/this task)

**Interfaces:**
- Consumes: `loadBatchDocuments`/`BATCH_DOC_COLLECTIONS`, `withDeleted`, `deleteManyById`, file helpers, `planDueReconciliation`/`reconcileDues`, existing hard-delete handlers, `DeletionBatch`, `writeAudit`, `ApiError`.
- Produces:
  - `hardDeleteEntity(entity, id, actor, req)` unchanged signature/response `{ ...counts }` (controller returns `{ success: true, data: { deleted } }`).
  - Load target root with `withDeleted()`:
    - Missing → `404 entity.notFoundCode`.
    - `deletedAt != null`:
      - `deletedAsRoot !== true` → `409 NOT_A_DELETION_ROOT`.
      - `deletedAsRoot === true` → purge root batch: load batch by root.deletionBatch; require batch exists, `status === 'deleted'`, entity/root match (`rootModel === modelName`, rootId matches), else `409 DELETION_BATCH_UNAVAILABLE`. `loadBatchDocuments(batch, session)`; if `missingCoreIds.length || missingUserIds.length` → `409 DELETION_BATCH_UNAVAILABLE` (whole purge abort). For member batch purge: re-check guards against loaded `users` docs: any user id === actor._id → `400 SELF_DELETION_FORBIDDEN`; any user.role === `super_admin` → `400 SUPER_ADMIN_DELETE_FORBIDDEN`. Physically delete all docs in loaded `docs` collections by ids (`deleteManyById(model, ids, session)`), plus all caught `users` (both wasActive true and false) via `User.deleteMany({ _id: { $in: userIds } }, { session })`; mark batch `{ status: 'purged', purgedAt: now, purgedBy: actor._id }` conditional `{ _id: batch._id, status: 'deleted' }`, verify modifiedCount 1 else `409 DELETION_BATCH_UNAVAILABLE`. Collect files before deletion from loaded docs: payment slips for loaded payments, member files for loaded members (photo/nidDocument/nominees), document files for loaded documents. Delete docs in transaction; after deleting, filter unused files within session (`filterUnusedFiles(files, session)`) then commit, cleanup files after commit. Write audit `${singular}.hard_deleted` (entity root model/id, summary includes "purged soft-deleted batch") and `deletion_batch.purged` audit (entityType `DeletionBatch`, entityId batch._id, summary includes entity/rootId/counts) inside transaction. Counts include deleted docs counts + users count.
    - Active root (`deletedAt == null`) → existing per-entity hard-delete handlers adapted:
      - Discovery queries use `withDeleted()` (pass `includeDeleted: true` everywhere: `collectEntryDocs`, `collectDueLinkedEntries`, `collectMemberSavingsAccountChain`, direct member/account/dues/payment/txn/reminder/enrollment/document/approval/notification discovery for member/account etc.). Physical deletes `deleteManyById` already use `withDeleted()`. Ownership tests use discovered docs (existing parity).
      - Cascade closure before removal: determine initial physical removal sets per collection from handler discovery (including docs already soft-deleted that match links). Then transitively close over deleted batches:
        - Collect distinct `deletionBatch` ids from all docs in removal sets (and any batch-tagged docs to be removed) where doc.deletionBatch is non-null. For each batch id: load `DeletionBatch` (`_id`, status); if missing or status !== 'deleted'? If missing → `409 DELETION_BATCH_UNAVAILABLE`. If status `'restored'` docs shouldn't carry it; treat as normal docs (no closure). If status `'deleted'`: `loadBatchDocuments(batch, session)`; require complete (`missingCoreIds.length === 0 && missingUserIds.length === 0` and root check: batch root exists/tagged/deletedAsRoot true; helper load includes root in docs and missingCore detects absent; explicitly verify root exists with batch) else `409 DELETION_BATCH_UNAVAILABLE`; add every loaded doc to removal sets; add loaded users to member-batch user deletion set and re-run member guards against actor/super_admin (`SELF_DELETION_FORBIDDEN` / `SUPER_ADMIN_DELETE_FORBIDDEN` per batch with users); mark batch for purge. Adding docs may introduce references to further deleted batches (e.g., overlapping member batch holding older child batches) so repeat until no new batch ids appear.
        - Overlapping closure rule: an active-target handler may physically remove a doc linked to a deleted batch (e.g., active ledger account permanent delete removes its transactions/payments and linked soft-deleted MSA batch's docs); closure ensures whole batch including root and every batch-tagged doc joins removal set and is marked purged as unit. Do not remove active docs from other batches; only docs in current active cascade + fully closed batches. If a batch-tagged doc is discovered as part of active cascade, its batch closure adds all its batch docs.
        - Member active-target deletion closure: if active member removal set touches deleted child batches, those batches purge as units including their users (already linked); member root active handler itself removes linked users (`affected.users` concept only for old batches; active member handler deletes all linked users as current behavior) after existing guards. If closure adds user ids from purged member batches, include them in User deletion set and re-check guards.
      - Files: collect files from all removed payment docs, member docs, document docs across active cascade + closed batches. After physical deletes inside transaction, `filterUnusedFiles(files, session)` extended:
        - `filterUnusedFiles(files, session)` must check surviving refs across Payment, Member, Document using `withDeleted()` queries so references in other soft-deleted batches (not being purged) remain protected. Match payment files by `slipPublicId`/`slipUrl` as before; member files by `photo`/`nidDocument`/`nominees.photo`/`nominees.nidDocument` URL/publicId (use collected `url`/`publicId` match; for cloudinary member/doc files query by URL containing publicId? Simpler: match surviving Members/Documents whose file URL/publicId fields equal file.url or include publicId; collect `urls` and `publicIds`; queries `$or` across relevant fields with `$in` for URLs and regex/publicId? Since member photos/docs store URLs (not publicIds except Document.file.publicId exists), match by URL in Member `photo`, `nidDocument`, `nominees.photo`, `nominees.nidDocument`; Document `file.url` and `file.publicId`. Keep any file whose source ref query finds a surviving doc. Return only unused files.)
        - Note cleanup happens after commit; in-transaction filtering sees pending deletes within session.
      - Apply due reconciliation with active scope for surviving docs; because removed docs are batch-tagged/deleted or physically deleted within session, `planDueReconciliation` queries must exclude removed ids and active scope; physical deletes happen then reconcile (existing order preserved) or mark removed ids. Keep existing handler output keys. Existing hard-delete behavior parity must hold for all current tests.
      - Mark every closed batch `status: 'purged', purgedAt, purgedBy` conditional status deleted; audit `deletion_batch.purged` per closed batch + root `${singular}.hard_deleted` audit with combined counts. Counts include closure docs/users; existing keys in `createCounts`.
      - All operations transaction rollback on any error (guard/conflict/incomplete).

- [ ] **Step 1: Write failing tests in `backend/tests/soft-delete-permanent.test.js`**

```js
// active hard delete still works and cleans files: seed paid entry with local file; permanent delete payments root -> 200; txn/payment/due deleted; file removed from disk; audit payment.hard_deleted
// soft-deleted root purge:
//   soft delete transaction root batch (file retained); permanent delete same entity/id as super admin -> 200; batch status 'purged' with purgedAt/purgedBy; docs physically gone (withDeleted null); file removed; audit transaction.hard_deleted + deletion_batch.purged
//   second purge same id -> 404 SAVINGS_TRANSACTION_NOT_FOUND (or per entity)
//   cascaded child permanent delete -> 409 NOT_A_DELETION_ROOT
// root purged batch incomplete:
//   soft delete payment root; raw collection delete cascade txn doc; permanent delete root -> 409 DELETION_BATCH_UNAVAILABLE; nothing else deleted; batch still 'deleted'; rollback verified
// overlapping active hard delete closes deleted batch:
//   active ledger SavingsAccount with txn/payment/due; MSA batch? Create active savings account A and active MSA? Scenario from spec: active ledger account whose soft-deleted MSA batch holds dues/payments/transactions:
//   seed member, account A active; create MSA #1 + due/payment/txn linked (txn on account A? MSA due payment txn -> yes); soft delete MSA #1 (batch A) -> txn/payment/due tagged batch A, ledger account A still active and balance recalculated
//   permanent delete active account A as admin -> closure touches deleted batch A docs -> purges whole batch A (MSA root included) + active account A; batch A status 'purged'; no MSA/dues/payments/txns remain; file removed; audit deletion_batch.purged
// transitive overlap:
//   member with old deleted due batch B (soft delete due root) and newer deleted MSA? active hard delete member closure touches both deleted batches -> both complete batches purged as units; batch statuses purged; no docs remain
// file shared with surviving soft-deleted batch:
//   two soft-deleted batches reference same slipPublicId/slipUrl (e.g. duplicate slip file refs on two payments in different batches); hard delete active root that closes one batch -> file survives because other soft-deleted batch still references it; purge second batch -> file removed
// member batch purge users:
//   soft delete member with linked active u1 + inactive u2 (batch affected.users both); permanent delete member root -> guards pass, Users u1/u2 physically deleted; counts include users 2; batch purged; member/docs gone; unique email/phone/nid freed
// member batch purge guard re-check:
//   soft delete member (treasurer); promote linked user u1 role to 'super_admin' directly in DB; permanent delete as admin -> 400 SUPER_ADMIN_DELETE_FORBIDDEN; nothing deleted; batch still 'deleted'; user remains
//   active-target closure guard re-check: active member root whose removal touches an older member batch with linked user promoted to 'super_admin' -> 400 SUPER_ADMIN_DELETE_FORBIDDEN and full rollback
//   self guard re-check: soft delete a member linked to an inactive user u3 (allowed); raw-update u3 to role 'super_admin', isActive true; sign token as u3 and permanent-delete the member root -> 400 SELF_DELETION_FORBIDDEN (self check runs before linked-Super-Admin check); nothing deleted
// active-target closure with incomplete touched batch:
//   soft delete MSA batch; raw delete one required batch doc (e.g. due); permanent delete active account touching batch -> 409 DELETION_BATCH_UNAVAILABLE; active account still exists; batch still deleted; no partial deletion
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/soft-delete-permanent.test.js` in `backend`.
Expected: FAIL (soft-deleted root currently 404; closure/file checks missing).

- [ ] **Step 3: Implement closure, purge, file filtering, audit updates in `hardDelete.service.js`**

Keep helper functions in `deletionHelpers.js`/`batchDocs.service.js` focused; do not duplicate cascade discovery rules. Ensure every physical query/delete bypasses active scope with `withDeleted()`. Guard errors use existing `ApiError.badRequest` codes; conflicts `ApiError.conflict`.

- [ ] **Step 4: Run tests to verify pass**

Run: `node --test tests/soft-delete-permanent.test.js` and `node --test tests/hard-delete.test.js` in `backend`.
Expected: new tests PASS; existing hard-delete tests PASS except the old member-deactivation-route test (line ~464) which Task 10 intentionally replaces — if that test still fails only because route still exists? It passes until Task 10; keep it passing here by not removing old route yet. If any existing hard-delete test fails due to closure/file behavior, update expectations only where spec changes require (e.g., hard delete now cleans member/document files? Existing tests may expect cleaned files; verify) and document in commit.

- [ ] **Step 5: Commit**

```bash
git add backend/src/services/hardDelete.service.js backend/src/services/deletion/deletionHelpers.js backend/tests/soft-delete-permanent.test.js backend/tests/hard-delete.test.js
git commit -m "feat(backend): purge deleted batches and close overlapping batches on permanent delete"
```

---

### Task 10: Retire Old Member Delete and Transaction Reverse Routes/Services

**Files:**
- Modify: `backend/src/routes/member.routes.js`, `backend/src/controllers/member.controller.js`, `backend/src/services/member.service.js`, `backend/src/routes/savings.routes.js`, `backend/src/controllers/savings.controller.js`, `backend/src/services/savings.service.js`
- Test: `backend/tests/hard-delete.test.js` (replace old deactivation test), `backend/tests/soft-delete.test.js` (add absence assertions)

**Interfaces:**
- Consumes: unified delete endpoints from Tasks 4–5; `PATCH /api/members/:id/account-status` remains for portal access.
- Produces:
  - Remove `DELETE /:id` route from member routes; remove `memberController.deleteMember` export/handler; remove `deactivateMember` export from `member.service.js` (keep `MEMBERS_STATUS.RESIGNED` used elsewhere if any; remove now-unused imports only if safe).
  - Remove `DELETE /transactions/:id` route from `savings.routes.js`; remove `savingsController.reverseTransaction` export/handler; remove `reverseSavingsTransaction` export/function from `savings.service.js`.
  - Grep backend/frontend for remaining references (frontend reverse UI removed Task 13; backend no references).

- [ ] **Step 1: Write failing tests**

In `backend/tests/hard-delete.test.js` replace test `'keeps soft deactivation available for members'` with:
```js
test('retires legacy member delete route', async () => {
  const { member, linkedUser } = await makeLinkedMember();
  const res = await auth(request(app).delete(`/api/members/${member._id}`), adminToken);
  assert.strictEqual(res.status, 404);
  const refreshedMember = await Member.findById(member._id);
  const refreshedUser = await User.findById(linkedUser._id);
  assert.ok(refreshedMember);
  assert.strictEqual(refreshedMember.status, 'active');
  assert.strictEqual(refreshedUser.isActive, true);
});
```
And add to `backend/tests/soft-delete.test.js`:
```js
test('retires legacy savings transaction reverse route', async () => {
  const member = await env.makeMember();
  const account = await env.makeAccount(member);
  const entry = await env.seedPaidEntry({ member, account });
  const res = await env.auth(
    request(env.app).delete(`/api/savings/transactions/${entry.txn._id}`),
    env.tokens.treasurer,
  );
  assert.strictEqual(res.status, 404);
  assert.ok(await env.mongoose.model('SavingsTransaction').findById(entry.txn._id));
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test tests/hard-delete.test.js` and `node --test tests/soft-delete.test.js` in `backend`.
Expected: legacy routes return 200/other, new tests FAIL.

- [ ] **Step 3: Remove retired route/controller/service code**

Ensure no unused imports break ESM (`ROLES` still used elsewhere; `MEMBERS_STATUS` etc.). Run `grep -R "reverseSavingsTransaction\|reverseTransaction\|deactivateMember\|deleteMember" backend/src frontend --exclude-dir=node_modules --exclude-dir=.next` and confirm only intentional none/removed.

- [ ] **Step 4: Run tests to verify pass**

Run: `node --test tests/hard-delete.test.js` and `node --test tests/soft-delete.test.js` in `backend`.
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/src/routes/member.routes.js backend/src/controllers/member.controller.js backend/src/services/member.service.js backend/src/routes/savings.routes.js backend/src/controllers/savings.controller.js backend/src/services/savings.service.js backend/tests/hard-delete.test.js backend/tests/soft-delete.test.js
git commit -m "refactor(backend): retire legacy member delete and transaction reverse endpoints"
```

---

### Task 11: Frontend Foundation — Role Helpers, Navigation, i18n, Shared RecordDeleteActions, Muted Rows, PermanentDeleteButton i18n

**Files:**
- Modify: `frontend/lib/auth.js`, `frontend/lib/navigation.js`, `frontend/lib/i18n.js`, `frontend/lib/useApi.js`, `frontend/components/ui/common.jsx`, `frontend/components/ui/PermanentDeleteButton.jsx`, `frontend/styles/globals.css`
- Create: `frontend/components/ui/RecordDeleteActions.jsx`

**Interfaces:**
- Consumes: `useAuthStore`, `useLang`, `apiDelete`, `apiPost`, `describeApiError`, `Modal`, `Button`, `Icon`, `Input`, lucide icons, toast.
- Produces:
  - `frontend/lib/auth.js`: export pure `isSoftDeleteRole(role)` (`role === 'treasurer' || String(role || '').trim().toLowerCase() === 'admin'`); add store method `canSoftDelete: () => Boolean(get().user && isSoftDeleteRole(get().user.role))`; include `canSoftDelete` in `useAuth()` return.
  - `frontend/lib/navigation.js`: `matchesItem(item, builtInRole, permissions)` returns true if `item.always`, OR `item.roles?.includes(builtInRole)`, OR (`item.anyPermission?.length` and any permission included) — permissions work for both built-in and unknown/custom roles. Remove `resolveRole` fallback mapping custom → `'member'` (use `builtInRole = ALL_ROLES.includes(role) ? role : null` consistently; no custom role resolves to member). Add `anyPermission` entries: `/members`: `['members.view','members.create','members.edit']`; `/savings/account-requests`: `['savings.view','savings.manual_entry_all','savings.configure']`; `/approvals`: `['payments.view','payments.verify_slips']`; keep existing `/savings` and `/settings` anyPermission. Search-only `/savings/dues`: keep built-in role shortcuts and also include when permissions include any of `['savings.view','savings.manual_entry_all','savings.configure']` (update `searchHrefsForRole` to check permission shortcut for custom roles; built-in behavior unchanged).
  - `frontend/lib/i18n.js`: add matching EN + BN keys under `delete.*`:
    - `delete.softDelete`, `delete.softDeleteTitle`, `delete.softDeleteConfirm`, `delete.softDeleteConfirmBody`, `delete.softDeleteButton`, `delete.softDeleting`, `delete.softDeleteSuccess`, `delete.softDeleteFailed`
    - `delete.restore`, `delete.restoreAria`, `delete.restoring`, `delete.restoreSuccess`, `delete.restoreFailed`
    - `delete.deleted`, `delete.deletedRowLabel`
    - `delete.permanentDelete`, `delete.permanentDeleteTitle`, `delete.permanentDeleteButton`, `delete.permanentDeleting`, `delete.permanentWarning`, `delete.permanentTypePrompt`, `delete.permanentSuccess`, `delete.permanentFailed`, `delete.cancel`, `delete.confirm`
    - `delete.error.RECORD_NOT_DELETED`, `delete.error.NOT_A_DELETION_ROOT`, `delete.error.DELETION_BATCH_UNAVAILABLE`, `delete.error.RESTORE_PARENT_DELETED`, `delete.error.RESTORE_DUE_CONFLICT`, `delete.error.RESTORE_BATCH_INCOMPLETE`, `delete.error.KYC_MEMBER_DELETED`, `delete.error.SELF_DELETION_FORBIDDEN`, `delete.error.SUPER_ADMIN_DELETE_FORBIDDEN`, `delete.error.CONCURRENT_MODIFICATION`, `delete.error.ROLE_NOT_ALLOWED`, `delete.error.default`.
  - `frontend/lib/useApi.js`: in `describeApiError`, before generic 409/403/400 fallback map known record error codes to `t(`delete.error.${error.code}`)` when a key exists (explicit switch for listed codes returning `t(...)`; for 403 return forbidden unless `ROLE_NOT_ALLOWED`? Map `ROLE_NOT_ALLOWED` to `delete.error.ROLE_NOT_ALLOWED`; keep existing status behavior otherwise).
  - `frontend/components/ui/common.jsx`: import `RotateCcw` (or `Undo2`) from lucide-react and add `restore: RotateCcw` to `ICONS` map; keep existing icons.
  - `frontend/components/ui/PermanentDeleteButton.jsx`: use `useLang()` `tr` and `delete.*` keys for title, warning, typing prompt (keep expected label = `label` trimmed; typing requirement stays `entity === 'members'`), buttons Cancel/Permanent Delete/Deleting, success/error toasts; preserve props/API (`entity,id,label,endpoint,onDeleted,variant,className,buttonLabel,title,recordType,successMessage,disabled`), super-admin gate, `PERMANENT_DELETE_WARNING` export (keep for compatibility), and direct Roles page usage. Use `describeApiError` fallback; custom `successMessage` override still supported.
  - `frontend/components/ui/RecordDeleteActions.jsx`:
    - Named `SoftDeleteButton({ entity, id, label, recordType, variant = 'icon', className = '', disabled = false, onDeleted })`: renders button (icon `trash`, accessible label/title from i18n) opening confirm `Modal` with title/body/confirm/Cancel; confirm calls `apiDelete(`/records/${entity}/${id}`)` with busy state; on success `toast.success(tr('delete.softDeleteSuccess'))`, call `onDeleted?.(data)`, close; on error `toast.error(recordDeleteErrorMessage(error, tr))` using code mapping/`describeApiError`; no raw keys.
    - Named `RestoreButton({ entity, id, label, variant = 'icon', className = '', disabled = false, onRestored })`: compact inline icon button `Icon name="restore"`, `aria-label`/`title` translated (`delete.restoreAria` with label interpolated via replacing `{label}` or plain label), disabled/busy during `apiPost(`/records/${entity}/${id}/restore`)`, success toast, `onRestored?.(data)`, error toast; never navigates.
    - Default `RecordDeleteActions({ entity, record, label, onChanged, className = '' })`: read `user` from `useAuthStore`; compute `isDeletedRoot = Boolean(record?.deletedAt) && record?.deletedAsRoot === true`, `isActive = !record?.deletedAt`; render:
      - active + Super Admin (`user?.role === 'super_admin'`) → `<PermanentDeleteButton entity={entity} id={record._id} label={label} onDeleted={onChanged} ... />` only;
      - active + `isSoftDeleteRole(user?.role)` → `<SoftDeleteButton ... onDeleted={onChanged} />` only;
      - deleted root + Super Admin → fragment `<RestoreButton ... onRestored={onChanged} /><PermanentDeleteButton ... onDeleted={onChanged} />`;
      - otherwise `null` (including cascaded children/other roles).
      Component accepts `className` applied to inline action group; no duplicate controls.
  - `frontend/styles/globals.css`: add `.record-row-deleted` styling: muted gray text/icons/badges in cells (`color`, `opacity` / filter grayscale on non-action cells), muted hover (no bright hover; override existing row hover), links rendered plain by pages; `.record-row-deleted .record-actions-cell` stays full opacity/usable; optional `.deleted-text` muted class. Ensure tables using utility hover classes keep muted look.

- [ ] **Step 1: Implement foundation changes and verify static expectations**

Steps are verification-driven (no frontend test runner):
- Add keys in both `en` and `bn`; run node check that every new `delete.*` key exists in both dictionaries (e.g., `node -e` requiring/parsing `frontend/lib/i18n.js` or grep pairs; adjust command to parse source) — expected no missing key.
- Verify navigation with a node import/eval check or code inspection: `matchesItem` permits anyPermission for custom role; `/members`, `/savings/account-requests`, `/approvals`, `/savings/dues` search href appear for permissions; built-in role menus unchanged.
- Verify roles page still imports/uses `PermanentDeleteButton`; no in-scope page changed yet (Task 12/13).

- [ ] **Step 2: Run frontend build**

Run: `npm run build` in `frontend`.
Expected: build succeeds (new component not yet imported by pages; foundation compiles).

- [ ] **Step 3: Commit**

```bash
git add frontend/lib/auth.js frontend/lib/navigation.js frontend/lib/i18n.js frontend/lib/useApi.js frontend/components/ui/common.jsx frontend/components/ui/PermanentDeleteButton.jsx frontend/components/ui/RecordDeleteActions.jsx frontend/styles/globals.css
git commit -m "feat(frontend): add shared record delete actions, role helpers, nav permissions, and i18n"
```

---

### Task 12: Update Members List and Member Detail Surfaces

**Files:**
- Modify: `frontend/app/members/page.jsx`, `frontend/app/members/[id]/page.jsx`
- Test: frontend build + grep verification (no React test suite in repo)

**Interfaces:**
- Consumes: `RecordDeleteActions` (Task 11), `useAuthStore`, `useLang`, existing reload hooks/functions in each page.
- Produces:
  - `/members` page: remove old duplicate trash button, old `handleDelete` deactivation handler and unused imports/state; render `<RecordDeleteActions entity="members" record={member} label={member.code || member.fullName} onChanged={reloadMembers} />` in the actions cell for every row (not gated by `canManageMembers`); row gets `record-row-deleted` class and `record-actions-cell` on action cell when `member.deletedAt`; deleted member name rendered as plain muted text (no `<Link>`/navigation); hide/lock Manage Access and other non-delete controls on deleted rows; for active rows preserve existing navigation/actions; after delete/restore/permanent delete reload list and dependent stats (reuse existing reload function / reset page as needed).
  - `/members/[id]` page: replace direct `PermanentDeleteButton` usages at ledger accounts list, payment slips table, and transactions table with `<RecordDeleteActions entity="savings-accounts"|"payments"|"savings-transactions" record={row} label={...} onChanged={reloadAll} />`; remove direct `PermanentDeleteButton` import if unused; rows with `deletedAt` get muted `record-row-deleted` class and action cell class; hide/disable non-delete controls on deleted rows (receipt/slip view, verify/review, reverse, navigation, approve/reject etc. in these tables); profile stats/summary numbers derived client-side from accounts/transactions must filter active rows (`!row.deletedAt`) while tables show rows returned; after any delete/restore/permanent action reload member detail, accounts, payments, transactions, monthly state (reuse existing loaders, e.g., `reload`/fetch functions in page). Deleted member detail itself remains unreachable (no navigation change).
  - Ensure no direct `PermanentDeleteButton` remains in these two files; exactly one delete control per active/deleted-root row via shared component.

- [ ] **Step 1: Implement members page and member detail changes**

Read current page code around delete buttons/links/reloads to wire callbacks; keep existing design/table structure per non-goals.

- [ ] **Step 2: Verify via build and grep**

Run: `npm run build` in `frontend` → expected success.
Run grep: direct `PermanentDeleteButton` usages outside roles page only inside `RecordDeleteActions.jsx`; check `app/members/page.jsx` has no `handleDelete`/old duplicate trash; `app/members/[id]/page.jsx` imports `RecordDeleteActions`.
Expected: only matches allowed.

- [ ] **Step 3: Commit**

```bash
git add frontend/app/members/page.jsx frontend/app/members/[id]/page.jsx
git commit -m "feat(frontend): use shared record delete actions on member list and detail"
```

---

### Task 13: Update Savings, Account Requests, Settings My Savings, and Approvals Surfaces

**Files:**
- Modify: `frontend/components/savings/SavingsAccountsSection.jsx`, `frontend/app/savings/page.jsx`, `frontend/app/savings/dues/page.jsx`, `frontend/app/savings/account-requests/page.jsx`, `frontend/app/approvals/page.jsx`
- Test: frontend build + grep verification

**Interfaces:**
- Consumes: `RecordDeleteActions`, `isSoftDeleteRole`, auth store `hasPermission`/`user`, `useLang`, existing reload/fetch functions, `apiPatch`/`apiPost` for existing approve/reject.
- Produces:
  - `SavingsAccountsSection.jsx`:
    - Read `items` from `/savings/my/accounts` as `accounts` (may include `deletedAt`/`deletedAsRoot` roots for Super Admin); `activeAccounts = activeAccounts || accounts.filter(a => a.status === 'approved' && !a.deletedAt)`; `applicationHistory = accounts.filter(a => a.status !== 'approved')`; `pendingApp = accounts.find(a => a.status === 'pending' && !a.deletedAt)` (active only for applying state).
    - Accounts list (active tab) and application history list render shared `<RecordDeleteActions entity="member-savings-accounts" record={row} label={...} onChanged={reloadAccountsAndPending} />`; deleted rows muted with `record-row-deleted`, links/controls hidden (no approve/reject on deleted, no apply action on deleted); only action cell usable; history/accounts approve/reject controls hidden for roles not in `['super_admin','treasurer','general_secretary']` (custom Admin read-only + soft delete); after delete/restore/permanent delete reload accounts + pending applications + active accounts (`reloadAll`).
    - Pending applications fetch enabled for built-in allowed roles or users with any of `['savings.view','savings.manual_entry_all','savings.configure']` via `hasPermission`; not only `user?.role !== 'member'`. Page component access logic (if component used on page with `canAccess`) mirrors backend read rule: built-in allowed roles (`super_admin`,`treasurer`,`general_secretary`) OR staff with those permissions; keep approve/reject hidden for custom roles.
    - If component has direct `PermanentDeleteButton` usages (lines ~279, ~384), replace with shared component.
  - `savings/page.jsx`:
    - Remove Reverse button/handler/state/import (`handleReverseTransaction`, `reverseTransaction` API calls, confirm text); transactions table uses `<RecordDeleteActions entity="savings-transactions" record={txn} label={txn.txnNo} onChanged={reloadTransactionsAndMonthly} />`; muted deleted rows + action cell; deleted rows hide non-delete controls (links, receipt/slip, etc.); after action reload transactions and monthly data (existing reload functions); replace direct `PermanentDeleteButton` usage (~line 528). Ensure one control per row.
  - `savings/dues/page.jsx`:
    - Replace direct `PermanentDeleteButton` (~line 347) with shared actions `entity="savings-dues"`, label `due.dueNo`; muted row class/action cell; deleted rows hide Pay/verify/member navigation/links; refresh dues + summary stats after action (existing reload function).
  - `savings/account-requests/page.jsx`:
    - Replace direct `PermanentDeleteButton` (~line 212) with shared actions `entity="member-savings-accounts"`; muted deleted rows; hide approve/reject on deleted and for roles not in built-in decide roles (`super_admin`,`treasurer`,`general_secretary`); update `canAccess`/route guard to mirror backend read rule: allowed built-in roles OR staff user with any permission `['savings.view','savings.manual_entry_all','savings.configure']` (use `hasPermission`); reload list after action; custom Admin read-only sees list + soft delete control.
  - `approvals/page.jsx`:
    - Payment slips tab replace direct `PermanentDeleteButton` (~line 520) with shared actions `entity="payments"`; muted deleted rows/action cell; hide Review/slip view/navigation controls on deleted rows; reload slips after action (existing reload loader); pending counts/approvals remain active-only.
- No direct `PermanentDeleteButton` imports remain in these five files; `PermanentDeleteButton` stays only in `Roles` page and shared `RecordDeleteActions`.

- [ ] **Step 1: Implement each surface changes**

Verify all table rows receive `record-row-deleted` class and action cell class when deleted; ensure reload callbacks refresh dependent fetches/state; keep EN/BN strings via `useLang`/`tr` and no hardcoded new English-only UI copy. (Existing hardcoded strings may remain where already present; new delete copy must use i18n.)

- [ ] **Step 2: Verify build and grep checks**

Run: `npm run build` in `frontend` → expected success.
Grep direct `PermanentDeleteButton`:
`Get-ChildItem frontend/app,frontend/components -Recurse -Include *.jsx,*.js | Select-String 'PermanentDeleteButton'`
Expected only `app/roles/page.jsx` and `components/ui/RecordDeleteActions.jsx` + `components/ui/PermanentDeleteButton.jsx`.
Grep `reverseTransaction|Reverse` in frontend pages → expected none remaining in savings page/UI.
Grep `forbidden`/raw keys not needed; verify new keys used exist in both `en`/`bn`.

- [ ] **Step 3: Commit**

```bash
git add frontend/components/savings/SavingsAccountsSection.jsx frontend/app/savings/page.jsx frontend/app/savings/dues/page.jsx frontend/app/savings/account-requests/page.jsx frontend/app/approvals/page.jsx
git commit -m "feat(frontend): wire shared delete actions into savings, dues, requests, and approvals"
```

---

### Task 14: Full Verification, Cleanup, and Final Commit

**Files:**
- Verify all changed files; fix any issues found (update tests/code as needed).
- Optionally update design doc `docs/superpowers/specs/2026-12-24-role-based-soft-delete-design.md` status line from `Proposed — awaiting approval` to `Implemented` (if changing docs; include in commit).

- [ ] **Step 1: Run full backend test suite**

Run: `npm test` in `backend` (concurrency 1 as script defines).
Expected: all tests pass, including new soft-delete suites and existing suites.

- [ ] **Step 2: Run frontend production build**

Run: `npm run build` in `frontend`.
Expected: build succeeds with no errors.

- [ ] **Step 3: Run spec verification greps/checks**

- Direct `PermanentDeleteButton` only in roles page and shared component; Roles page unchanged behavior.
- No `reverseSavingsTransaction`, `reverseTransaction`, `deactivateMember`, old `DELETE /api/members/:id` references in backend/frontend source.
- Every new `delete.*` i18n key exists in both EN and BN dictionaries; no raw keys in `RecordDeleteActions`/`PermanentDeleteButton`.
- Grep `includeDeletedRoots` / `includeDeleted` usage: all server-built via helpers; no request query flag passed through to service options.
- Grep `$lookup`/`$unionWith` in `backend/src/services`: each target that is soft-deletable has explicit active/root match.
- Migration script idempotency test included and passing; `npm run migrate:soft-delete` script wired.

- [ ] **Step 4: Manual smoke checklist (from spec)**

Confirm one control per row per role (Super Admin active = Permanent Delete; custom Admin/Treasurer active = Soft Delete; others none; deleted root Super Admin = Restore + Permanent Delete inline, others hidden); deleted rows muted gray with no navigation/other controls; restore/permanent actions reload table + summaries; `/members`, `/members/:id`, Settings My Savings, `/savings`, `/savings/dues`, `/savings/account-requests`, `/approvals` all updated; Roles page still direct permanent delete.

- [ ] **Step 5: Commit any final fixes/doc status**

```bash
git add -A
git commit -m "docs: mark role-based soft delete implementation complete"  # only if files changed; otherwise skip
```
