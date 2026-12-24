# Role-Based Soft Delete with Batched Restore

Date: 2026-12-24
Status: Proposed — awaiting approval
Approach: A. Unified soft-delete layer with batched restore

## Intent

Make delete behavior consistent and role-appropriate across every entity that
currently has a permanent-delete action. One row gets one delete control, matched
to the signed-in actor's role. Admin (custom role) and Treasurer remove records
with a reversible soft delete that behaves like a real delete — hidden from every
normal screen and report, with linked financial state rolled back. Super Admin
keeps permanent deletion and gets Restore on soft-deleted root rows.

Soft-deleted roots stay in their original table, muted gray, visible only to
Super Admin. There is no separate Trash/Deleted tab.

## Why this shape

The current UI renders duplicate delete controls on Members and Savings
Transactions, and the old member "delete" only changes status to `resigned`
while leaving the row visible. Permanent delete already has careful cascade,
financial reconciliation, audit, and file-cleanup rules. Soft delete must mirror
those rules for rollback, then be able to undo them as one batch.

Per-module filters and status-based archiving were considered and rejected:
there are too many query/aggregate call sites to filter by hand, and existing
status fields cannot distinguish "deleted" from legitimately closed/resigned.

## Goals

- Exactly one role-appropriate delete control per active row:
  - Super Admin: Permanent Delete only.
  - Custom role named `Admin` (case-insensitive) and Treasurer: Soft Delete only.
  - All other roles: no delete control.
- Soft-deleted root row + Super Admin: Restore icon button inline next to
  Permanent Delete.
- Soft delete hides the record and linked cascade everywhere normal reads,
  searches, pickers, KPIs, dashboards, reports, statements, reminders, due
  generation, and payment flows run.
- Soft delete rolls back linked financial state like today's hard delete/reverse:
  due state, account balances, pending approvals/notifications, and member portal
  access. Restore brings the whole batch back and recalculates.
- Permanent delete works on active rows (as today) and purges the whole batch of
  a soft-deleted root. Files are cleaned only on permanent delete.
- No separate Trash/Deleted tab; same table, pagination, and filters.

## Non-goals

- No soft delete for roles, expenses, meetings, schemes, general ledger, or
  documents/meetings as direct user-delete targets. Roles keep their existing
  Super Admin permanent-delete endpoint. Documents, reminders, enrollments,
  approvals, and notifications are only cascade-marked when an in-scope root is
  deleted (or member is deleted); they get no new delete API/UI.
- No change to approval, receipt, ledger, payment verification, or monthly
  savings computation rules beyond excluding deleted rows and recalculating.
- No "restore all", bulk delete, or trash screen.
- No redesign of the Members list or other tables beyond delete controls, muted
  deleted-row presentation, and the access fixes noted below.

## Constraints and assumptions

- "Admin" is a custom role stored in `Role`/`User.role`; compare role names
  case-insensitively (`treasurer`, and `role.trim().toLowerCase() === 'admin'`).
  Built-in `super_admin` does **not** gain soft delete.
- Every other role, including custom staff roles, sees no delete controls.
  A custom Admin needs its normal view permissions configured to reach the
  management pages that contain the controls.
- Author checks happen on the server from `req.user`; a client cannot ask for
  deleted rows with a query parameter.
- All six in-scope entities are:
  `members`, `savings-accounts`, `member-savings-accounts`, `payments`,
  `savings-transactions`, `savings-dues`.
- Backend uses Express 5 + Mongoose + MongoDB transactions; frontend is Next.js.

## Decided behavior

| Row state | Super Admin | Admin (custom) / Treasurer | Other roles |
|---|---|---|---|
| Active | Permanent Delete | Soft Delete | Nothing |
| Deleted root | Restore + Permanent Delete | Hidden | Hidden |
| Deleted cascaded child | Never listed | Hidden | Hidden |

- Deleted roots appear only in Super Admin management lists, muted gray, with
  non-action controls hidden/disabled and no navigation. Only Restore and
  Permanent Delete are usable on them.
- List ordering for Super Admin keeps active rows first, then root-deleted rows,
  preserving the requested sort inside each group and sharing pagination.
- Admin/Treasurer never receive deleted rows from normal APIs, so they cannot
  restore or permanently delete.
- Soft delete of an already-deleted or cascaded record is a not-found/no-op from
  the normal active scope. Root-only operations reject cascaded children.

## Data model

### Soft-delete fields

Add to the six core models and to cascade-linked models (`ApprovalRequest`,
`Notification`, `SavingsReminder`, `SchemeEnrollment`, `Document`):

- `deletedAt`: Date, default `null`, indexed.
- `deletedBy`: ObjectId ref `User`, default `null`.
- `deletionBatch`: ObjectId ref `DeletionBatch`, default `null`, indexed.
- `deletedAsRoot`: Boolean, default `false`, indexed.

Only the six core models can be roots. Linked models are cascade-marked only.
`User` gets no soft-delete fields; member deletion toggles `isActive` and stores
prior state in the deletion batch.

### DeletionBatch

New model `DeletionBatch` records each soft-delete action:

- `entity`: one of the six root slugs.
- `rootModel` / `rootId`: root document reference.
- `actor`: User id; `actorRole`: role string snapshot for audit.
- `status`: `deleted` → `restored` or `purged`.
- `deletedAt`, `restoredAt`, `restoredBy`, `purgedAt`, `purgedBy`.
- `affected`: document-id arrays for batch-tagged records:
  `members`, `savingsAccounts`, `memberSavingsAccounts`,
  `savingsTransactions`, `payments`, `savingsDues`, `savingsReminders`,
  `schemeEnrollments`, `documents`, `approvalRequests`, `notifications`, and
  `users` entries `{ user, wasActive }` for member deletion.
- `meta`: `touchedAccountIds` (active accounts whose balances were recalculated
  during the soft delete), `reconciledDueIds` (active dues repointed by
  reconciliation during the soft delete), and counts used by audit/response.
- Timestamps.

Batch docs are never soft-deleted. Restore/purge load the batch and refuse to act
unless its status is `deleted` and the root still points to it.

## Unified soft-delete scope (Mongoose plugin)

Create one shared plugin/helper (e.g. `backend/src/models/plugins/softDelete.js`)
that adds the fields and registers query middleware. Default scope is active:

- `{ deletedAt: null }` is applied automatically to reads (`find*`,
  `countDocuments`, `distinct`), updates (`update*`), and deletes (`delete*`),
  unless the caller explicitly opts out.
- Aggregates get a leading `$match` for the active scope unless opted out.
- Schema defaults set `deletedAt: null`, `deletedBy: null`, `deletionBatch: null`,
  `deletedAsRoot: false`; existing docs without `deletedAt` still match
  `{ deletedAt: null }`.

Explicit scopes, only constructed server-side:

1. **With deleted** (`includeDeleted: true`): active + deleted. Used by soft
   delete/purge/restore lookups, cascade collection, batch document loading,
   reconciliation, and uniqueness conflict checks.
2. **Roots for Super Admin** (`includeDeletedRoots: true`): active + rows where
   `deletedAsRoot === true`, never cascaded children. Only enabled after the
   server confirms `req.user.role === 'super_admin'`. Used only by management
   list endpoints/aggregates listed below.

Provide helper wrappers so opt-out is explicit and auditable (`withDeleted`,
`rootScopeFor(actor)` / options builders). Existing normal queries need no
per-call edits. Aggregates with `$lookup` / `$unionWith` onto soft-deletable
collections do **not** inherit the plugin filter inside the subpipeline; add an
explicit active match there (or root-inclusive match only where a Super Admin
management list needs parent labels). Audit `dashboard.service`,
`report.service`, `member.service`, `member-savings-account.service`,
`savings.service`, and `monthly-savings.service` for such lookups.

### Financial/computation impact

Because normal reads are active-only, these automatically stop counting deleted
data: list/search/detail, options, dashboard metrics, reports/exports, statements,
receipts/slips, reminders, monthly derived state, due generation/refresh, and
payment/verification flows. `SavingsDue` refresh/generation must not mutate
deleted rows (default scope handles this); `ensureSavingsDue`/`syncMonthlyDue`
may create a new active replacement due while an old one is soft-deleted.
`SavingsTransaction.recalculateAccountBalance` and due reconciliation use the
active scope, and due reconciliation never rewrites a due that is being
cascade-marked in the batch.

KYC pending review is another active-only surface that joins on `User` rather
than a soft-deletable root: `listPendingKyc` must hide users linked (`memberId`
or reverse `Member.userId`) to a soft-deleted member, and `decideKyc` must reject
a decision on such a user with 409 `KYC_MEMBER_DELETED` until the member batch is
restored. `authenticate` already blocks deactivated users from their own KYC
endpoints. Unlinked pending users (initial KYC before a Member exists) are
unaffected.

## Roles and API

### Role helpers

Backend and frontend each get a shared role predicate:

- `isSoftDeleteActor(actor)`: `actor.role === 'treasurer'` or
  `String(actor.role).trim().toLowerCase() === 'admin'`.
- `isSuperAdmin(actor)`: `actor.role === 'super_admin'`.

Frontend has matching helpers (`canSoftDelete`, super-admin check via existing
`hasRole`) so UI and server agree. Service functions also assert the actor role
(defense in depth), not only route middleware.

### New endpoints

Mount a unified `/api/records` router (before other routers is fine; paths are
distinct):

- `DELETE /api/records/:entity/:id` — soft delete.
  - Requires authenticated staff and `isSoftDeleteActor`. Super Admin gets 403
    here (uses permanent delete instead).
  - Validates entity is one of the six and id is an ObjectId.
  - Responds `200 { success: true, data: { deleted: counts, batchId, root } }`.
- `POST /api/records/:entity/:id/restore` — restore a deleted root.
  - Super Admin only; Admin/Treasurer/others get 403.
  - Responds `200 { success: true, data: { restored: counts, root } }`.

### Existing permanent delete endpoint

Keep `DELETE /api/admin/permanent/:entity/:id` Super Admin only. It now handles:

- Active record: existing hard delete (cascade physically, clean files).
- Soft-deleted root: purge that deletion batch physically, clean files, mark
  batch `purged`.
- Soft-deleted cascaded child: 409 root-only error.
- Unknown/not found: 404.

Error codes: 400 invalid entity/id; 403 role not allowed; 404 hidden/not found for
normal delete/detail; 409 `RECORD_NOT_DELETED`, `NOT_A_DELETION_ROOT`,
`DELETION_BATCH_UNAVAILABLE`, `RESTORE_PARENT_DELETED`,
`RESTORE_DUE_CONFLICT`, `RESTORE_BATCH_INCOMPLETE`, `KYC_MEMBER_DELETED` as
applicable.

### Retired routes/UI

- Remove `DELETE /api/members/:id` (old deactivate-as-resigned behavior) and its
  `deactivateMember` service/controller path. Portal access toggling stays on
  `PATCH /api/members/:id/account-status`.
- Remove `DELETE /api/savings/transactions/:id` and `reverseSavingsTransaction`,
  plus the frontend "Reverse" button/handler. Unified soft delete replaces it;
  Super Admin permanent delete handles physical deletion.

## Soft-delete cascade and rollback

Extract the existing `hardDelete.service.js` cascade discovery/ownership rules
(`collectEntryDocs`, receipt linking, entry ownership, due reconciliation,
notification matching, file collection) into shared helpers used by both hard
delete and soft delete. Preserve current hard-delete parity, including the rule
that a due deletion only removes its linked payment/transaction when the existing
ownership test allows it.

General sequence (inside a MongoDB transaction):

1. Load active root through the default scope. If absent/hidden → 404.
2. Collect the cascade set using `withDeleted` lookups, but only **claim active**
   docs (`deletedAt: null`) into the new batch. Docs already deleted by an earlier
   batch keep their original batch and root/cascade flags; they are treated as
   absent for reconciliation, like physically deleted rows.
3. Create `DeletionBatch` (`status: 'deleted'`) with affected refs/meta and actor.
4. Mark claimed docs `{ deletedAt: now, deletedBy: actor, deletionBatch,
   deletedAsRoot: false }`, then set root `deletedAsRoot: true`. Use conditional
   active filters and verify counts so concurrent deletes cannot silently
   double-claim; abort on mismatch.
5. Run batch financial side effects and audit inside the same transaction.
6. After commit, response returns; nothing is physically removed and no files are
   deleted.

### Per-entity cascade set and rollback

Mirror `hardDelete.service.js` handlers:

- **Savings transaction root**: transaction + linked payment/transaction entry
  chain discovered by existing receipt/id rules. Reconcile linked dues against
  remaining active payments/transactions: orphan dues with nothing left are
  cascade-marked deleted in this batch **without changing any of their fields**
  (status, payment link, `paidAt`, etc. stay as-is for restore); only dues that
  remain active are repointed to the latest remaining active payment
  (`paid`/`due`, `paidAt`) and recorded in batch `meta.reconciledDueIds`.
  Recalculate affected ledger account balances and record them in
  `meta.touchedAccountIds`. Cascade-mark linked approval requests (for orphaned
  dues) and notifications. Retain payment slip files.
- **Payment root**: payment + linked entry chain; same due reconciliation, account
  recalculation, approval/notification cascade. Retain slip files.
- **Savings due root**: due root; linked payment/transaction entry only when the
  existing due-ownership rule allows it; cascade-mark approval requests for the
  due; recalculate accounts of removed transactions; cascade-mark linked
  notifications. Retain files.
- **Savings account root**: ledger account + all its transactions + linked
  payments + orphaned dues after reconciliation; recalc surviving ledger
  accounts; cascade approvals/notifications; retain files.
- **Member savings account root**: `MemberSavingsAccount` + its dues (matched by
  `savingsAccount`) + linked payments/transactions; recalc affected ledger
  accounts; cascade approvals for its dues/notifications; retain files.
- **Member root**: member + all linked ledger accounts, member savings accounts,
  dues, payments, transactions, reminders, scheme enrollments, documents
  (`member` or `mentionedMember`), approvals for its dues, and linked
  notifications. Reuse existing self-deletion and linked-Super-Admin guards.
  Disable linked Users: for each linked user that was active, set
  `isActive: false`, increment `tokenVersion`, and store `{ user, wasActive: true }`
  in batch; already-inactive users stay inactive (stored `wasActive: false`,
  tokenVersion untouched). All linked users are listed in `affected.users` for
  purge. Do not delete Users or change their passwords/status while deleted.
  Guard KYC: linked users of a soft-deleted member are hidden from
  `listPendingKyc` and rejected by `decideKyc` (`KYC_MEMBER_DELETED`) until
  restore. Retain member/document/payment files.

All cascade-tagged records in core and linked models get the same `deletionBatch`
and `deletedAsRoot: false`. Record surviving active accounts whose balances were
recalculated in `meta.touchedAccountIds` and surviving active dues repointed by
reconciliation in `meta.reconciledDueIds`. Batch-tagged dues are never rewritten
by reconciliation, regardless of whether the due was the root or was claimed as
a cascade child (member, MSA, account, or entry batch), so restore brings them
back exactly as they were (including `cancelled`).

Deleting a member while an older child batch is already deleted does not re-tag
that child; restoring the member therefore leaves the older child root deleted
until its own batch is restored.

## Restore

Restore is root-only, Super Admin only, and atomic in a transaction:

1. Load root with `withDeleted`. Missing → 404. Active (not deleted) →
   `RECORD_NOT_DELETED`. Deleted but `deletedAsRoot !== true` →
   `NOT_A_DELETION_ROOT`. Batch missing/wrong/malformed/purged →
   `DELETION_BATCH_UNAVAILABLE`.
2. Load all batch docs via `affected` / `deletionBatch` with `withDeleted`.
   Required core docs and linked users must exist and still carry this batch;
   otherwise abort `RESTORE_BATCH_INCOMPLETE`. Ephemeral side-effect docs
   (notifications/approvals/reminders/enrollments/documents) are restored when
   present; a missing side-effect doc does not block the core restore.
3. Validate parent references, treating docs in this batch as restored:
   - Member root has no parent.
   - All other records require their `Member` active now or in this batch.
   - Savings accounts / member savings accounts / due `savingsAccount` require
     their parent member / MSA active now or in this batch.
   - Transaction requires its ledger account active now or in this batch; payment
     requires its due (if referenced) active now or in this batch. If a parent is
     still deleted in another batch → `RESTORE_PARENT_DELETED`.
4. Check `SavingsDue` unique conflicts against all dues that would be active after
   restore: for each due in the batch, no active due outside this batch may share
   `(member, savingsAccount, savingsType, period)`. Conflict → `RESTORE_DUE_CONFLICT`
   (409) and roll back; old row stays deleted. Catch duplicate-key 11000 and map
   to the same conflict.
5. Clear soft-delete fields (`deletedAt: null`, `deletedBy: null`,
   `deletionBatch: null`, `deletedAsRoot: false`) on all batch docs, conditional on
   their still matching this batch. Do not restore members of older batches.
6. Member batch: re-enable linked users whose recorded `wasActive` was true
   (`isActive: true`); leave previously inactive users inactive. Keep the bumped
   `tokenVersion` (fresh login is still required after re-enable).
7. Recalculate derived state from active docs:
   - Batch-tagged dues are restored untouched: only their soft-delete fields are
     cleared, so a due that was `paid`, `cancelled`, etc. keeps those fields and
     relationships. Do not recompute batch dues.
   - Recompute only surviving active dues that reconciliation repointed during
     soft delete (`meta.reconciledDueIds`), using all active payments now
     including restored ones: latest active payment wins → `payment`,
     `status: paid`, `paidAt`; with none → unpaid `due` and cleared payment.
   - Ledger account balances/running `balanceAfterPaisa` for all restored accounts,
     accounts with restored transactions, and `meta.touchedAccountIds` using
     active posted transactions.
   - Monthly savings state is derived from active paid dues/payments, so it comes
     back without a separate rewrite.
8. Set batch `status: 'restored'`, `restoredAt`, `restoredBy`; write audit.
   A second restore finds the doc active or batch not `deleted` and returns 409.

Use conditional batch/root updates (only from `deleted`/active) so a concurrent
restore or purge cannot both succeed. Errors abort the transaction and leave all
docs soft-deleted.

## Permanent delete

Active-target permanent delete keeps existing behavior (physically delete the
cascade, audit `*.hard_deleted`, clean files after commit), with these plugin
adaptations:

- Hard-delete cascade discovery and physical deletes use `withDeleted`; the
  plugin's default active filter would otherwise skip previously soft-deleted
  rows.
- The cascade is closed over deleted batches before anything is removed. If the
  physical delete would touch any doc tagged with a `deleted` batch (for example
  an active ledger account whose soft-deleted MSA batch holds dues, payments, and
  transactions), the complete batch (its root and every batch-tagged doc) joins
  the purge set, transitively including any further overlapping deleted batches.
  A `deleted` batch is always purged **as a unit** and then marked `purged`; no
  batch is ever left partially purged. Each batch in the closure follows the
  same purge rules as root purge below (including member-user deletion and its
  guards). If the closure cannot load a touched batch's full document set, abort
  with `DELETION_BATCH_UNAVAILABLE` (409) and roll back.
- Active-target deletion therefore also physically removes linked soft-deleted
  child roots/batches (`deleted` batch records are marked `purged` with
  `purgedAt`/`purgedBy`), avoiding orphaned soft-deleted roots.
- File cleanup checks all surviving payments/records **including soft-deleted
  ones** in batches that are not being purged, so a slip still needed by a
  restorable batch is not deleted.

Permanent delete of a soft-deleted root:

- Load root with `withDeleted`; require `deletedAsRoot === true` and batch
  `status: 'deleted'`; cascaded child → 409 `NOT_A_DELETION_ROOT`.
- In a transaction, collect files for batch payment slips, member/nominee files,
  and document files; physically remove only docs tagged with this batch across
  all affected collections; mark batch `purged` with `purgedAt`/`purgedBy`.
- For a member batch, re-check the existing self-deletion and linked-Super-Admin
  guards against `affected.users` before removing users (refuse with the same
  `SELF_DELETION_FORBIDDEN` / `SUPER_ADMIN_DELETE_FORBIDDEN` errors if a linked
  user is the actor or has become a Super Admin). Then physically delete every
  `User` listed in `affected.users` (both `wasActive: true` and `wasActive: false`
  linked users, matching existing hard-delete member behavior), counting them in
  the purge result/audit and freeing their unique email/phone/nid identifiers.
- Do not delete active docs from other batches. Reconcile any surviving active
  dues/accounts only if the batch removal leaves them inconsistent (normal soft
  delete already repointed/recalculated surviving records; batch-tagged dues are
  removed with the batch).
- After commit, remove files no longer referenced by any surviving payment/member/
  document, including references held by other soft-deleted batches. Log audit
  `*.hard_deleted`/purge with counts. Second purge returns 404/409 as not deleted.

## Read visibility and management lists

### Super Admin management tables (root rows included)

These endpoints include active rows plus **root-deleted** rows only when the
authenticated actor is Super Admin; all other roles get active-only. Rows include
`deletedAt`, `deletedBy` (id/name), `deletionBatch`, `deletedAsRoot` in their JSON
projection so the UI can mute and choose actions.

- `GET /api/members` (member list, including search/filters; deleted roots are
  not navigable in UI).
- Member detail data used by the three tables (only for an active parent member):
  `GET /api/members/:id` (accounts, recent transactions), `GET /api/members/:id/payments`,
  `GET /api/members/:id/transactions`, and `GET /api/savings/transactions?memberId=...`.
- `GET /api/savings/transactions`.
- `GET /api/savings/dues`.
- `GET /api/savings/payments` and `GET /api/approvals/slips` (same payment slip
  service).
- `GET /api/savings/account-requests` / `GET /api/savings/account-requests/:id`
  for pending requests (root-deleted pending MSAs visible to Super Admin).
- `GET /api/savings/my/accounts` only for this Settings → My Savings table:
  when the actor is Super Admin and has a linked member profile, return that
  member's active + root-deleted `MemberSavingsAccount` rows (not cascaded
  children). For every other actor, this remains active-only. This is the one
  intentional exception to "member self-service excludes deleted", needed so a
  deleted MSA root can be restored in its original table.

List behavior details:

- Combine active + deleted roots in the same query/table and pagination; never a
  separate tab or endpoint.
- Active rows first, then deleted roots; preserve existing requested sort inside
  each group (use an aggregation computed deleted-order field or equivalent).
  Existing filters/search/status apply to both groups; total/meta counts both.
- Include soft-delete flags in projections and aggregate `$project` stages.
- When populating parent/reference labels for these lists, use root-inclusive
  populate for Super Admin where needed so a deleted root whose parent is also a
  deleted root can still show its label; never populate cascaded children into
  visible rows.
- Financial summaries/KPIs/balances use active rows only, even on the same
  screen (e.g. member savings balance excludes root-deleted accounts).

### Always active-only (all roles, including Super Admin)

Everything else: list options/pickers/dropdowns, single-record detail endpoints
for non-management views, notify/approval decisions, dashboard and `/dashboard/my`,
reports/exports, statements, receipts and payment slip/receipt files, public
receipt verification, reminders, monthly state/dues computation, payment/due
pay/pay-verify flows, notification lists/counts, scheme/document member views,
and all other `/savings/my/*` (except the `/savings/my/accounts` table exception
above) and `/members/:id` single-detail for a deleted member (404/no navigation).
Deleted records are treated as gone: attempts to pay, verify, download, or view
them return not found/conflict from the active scope.

## Unique keys and migration

### SavingsDue

Replace the current unique index on
`(member, savingsAccount, savingsType, period)` with a unique **partial index
scoped to active docs** (`partialFilterExpression: { deletedAt: null }`, explicit
schema index name). This allows a replacement due to be generated after a due is
soft-deleted while still blocking two active duplicates.

Migration script (`backend/src/scripts/migrate-soft-delete.js`, add an npm script
such as `migrate:soft-delete`):

1. Connect to the app DB; use raw collections/`withDeleted` so reruns see every
   document.
2. Backfill `deletedAt: null`, `deletedBy: null`, `deletionBatch: null`,
   `deletedAsRoot: false` where missing across the six core + five linked
   collections. Idempotent.
3. Drop the legacy SavingsDue composite unique index by name/keys if it exists
   and create the partial unique index. Verify indexes afterward.
4. Report counts; safe to rerun. Run during deployment before enabling the new
   delete flow (otherwise creating a replacement due after soft delete would hit
   the old index). Model schema also declares the partial index so fresh/test DBs
   get it automatically.

Restore conflict handling covers an existing active replacement due (409).

### MemberSavingsAccount and other keys

- Keep the existing all-docs unique index on `(member, accountNumber)`, and keep
  other business identifiers reserved while soft-deleted (member code/NID/phone,
  account numbers, payment/receipt/txn numbers, idempotency keys). Restoring then
  cannot collide with a newly created record.
- Update `ensureDefaultAccount`: look for an **active** account only; if none,
  allocate the next account number after the maximum across all rows including
  soft-deleted ones, then create the approved default account. This avoids E11000
  when the old #1 is soft-deleted.
- Update `applyForAdditionalAccount`: pending-application check stays active-only
  (deleted pending requests do not block a new application); next `accountNumber`
  calculation queries with deleted rows included (max + 1).
- Other MSA queries (`getMemberAccounts`, `getActiveAccounts`, listings) use the
  default active scope, so hidden accounts do not appear or get auto-created over.
- SavingsReminder's `(member, reminderDate)` unique index stays all-docs; a
  deleted member is excluded from reminder recipient queries, and restore occurs
  as a batch.

## Access and navigation for custom staff roles

- `GET /api/savings/account-requests` and `GET /api/savings/account-requests/:id`:
  allow existing built-in authorized roles plus staff with relevant savings view
  permission (e.g. `savings.view`, `savings.manual_entry_all`, or
  `savings.configure`). Approve/reject PATCH routes stay restricted to existing
  built-in roles (`super_admin`, `treasurer`, `general_secretary`); custom Admin
  gets read/view so the page can list its soft-deletable rows, with no
  approve/reject buttons.
- Update `frontend/lib/navigation.js` `anyPermission` so custom staff roles with
  relevant permissions see the affected pages: `/members` (e.g. `members.view`),
  `/savings` (already has savings permissions), `/savings/account-requests`
  (savings view permissions), `/approvals` (e.g. `payments.view` /
  `payments.verify_slips`), `/settings` (already savings configure/manual entry
  permissions). Keep built-in role visibility intact. Ensure custom roles are not
  resolved to `member` for menu matching. If `/savings/dues` is search-reachable,
  expose it for custom staff with the same savings permission.
- Update the account-requests page `canAccess` check to mirror the backend read
  rule (built-in allowed roles or relevant staff permission), not only hardcoded
  roles. Keep approve/reject controls hidden for roles not allowed to decide.

## Frontend behavior and surfaces

### Shared action component

Create a shared row action component (e.g.
`frontend/components/ui/RecordDeleteActions.jsx`) that owns the delete-control
decision from `row.deletedAt` / `row.deletedAsRoot` and the auth store:

- Active + Super Admin → `PermanentDeleteButton` only.
- Active + soft-delete role (Admin custom case-insensitive, Treasurer) →
  `SoftDeleteButton` only.
- Deleted root + Super Admin → inline Restore icon button + `PermanentDeleteButton`.
- Anything else → render nothing.

`SoftDeleteButton`:
- Confirm modal explaining the record will be deleted and linked records rolled
  back; a Super Admin can restore it. Calls `DELETE /records/:entity/:id`.
- Loading/toast/refresh via callback; no raw i18n keys.

`RestoreButton`:
- Compact icon button (add a restore/undo icon to the common Icon set if one is
  missing), accessible `aria-label`/tooltip, disabled/busy while calling
  `POST /records/:entity/:id/restore`, toast, then reload.
- Inline immediately before Permanent Delete; no navigation.

`PermanentDeleteButton` stays Super Admin-gated and backward compatible for the
Roles page; in-scope pages replace direct usage with the shared component. On
deleted rows, pass through so it purges the batch; warning copy remains accurate.

Add EN + BN strings to `frontend/lib/i18n.js` for soft delete, restore, deleted
state, confirmations, progress, success/errors, and accessible labels. Use
existing keys where possible; no untranslated keys.

### Deleted row presentation

- Muted gray row styling (shared helper/class), including text/icons/badges;
  override hover to stay muted.
- No navigation on deleted roots: replace member/name/row links with plain muted
  text, disable row click handlers, hide or disable non-delete controls (Manage
  Access, approve/reject, Pay, review, receipt/slip view, etc.).
- Only the action cell's Restore + Permanent Delete (Super Admin) remains usable.
- After delete/restore/permanent delete, refresh the table plus dependent
  summaries/tabs (member profile, payments, transactions, monthly state, etc.).

### Surfaces to update (all in-scope delete controls replaced)

1. `/members` list: remove duplicate old trash button and `handleDelete`; remove
   nesting under `canManageMembers`; use shared actions; deleted member name is
   plain muted text (no detail link), hide access button; reload list.
2. `/members/[id]`: ledger accounts list, payment slips table, transactions
   table; shared actions + muted rows; hide receipt/slip/other actions on deleted
   rows; active-only profile stats; deleted member detail itself remains
   inaccessible (no navigation from deleted list row).
3. `/settings` `SavingsAccountsSection`: active accounts and application history
   lists; shared actions + muted rows; `/savings/my/accounts` root scope as noted;
   reload accounts/pending applications after action.
4. `/savings`: transactions table; remove "Reverse" button/handler/import; shared
   actions; muted rows; refresh transactions + monthly data.
5. `/savings/dues`: shared actions; muted rows; hide Pay/member navigation on
   deleted rows; reload.
6. `/savings/account-requests`: shared actions; muted rows; hide approve/reject
   on deleted rows; custom Admin read access; reload.
7. `/approvals` payment slips tab: replace Permanent Delete on slips with shared
   actions; muted rows; hide review/slip links on deleted rows; reload slips.

Roles page stays unchanged (still uses its `/roles/:id` permanent endpoint).

## Concurrency and invariants

- Soft delete, restore, and purge each run in a single Mongoose transaction with
  conditional filters on active/batch/status and rollback on failure.
- Only root docs (`deletedAsRoot: true`) can be restored or batch-purged.
- A doc has at most one active deletion batch; older batches are not re-tagged.
- Deleted docs are never claimable by new payment/due/verification flows; default
  scope filters them.
- Unique/business identifiers remain reserved except active SavingsDue composite
  uniqueness. Restore checks active parent and due conflicts before clearing
  flags.
- Files remain on disk/cloud while soft-deleted; only permanent delete removes
  them, after checking all surviving references (including other soft-deleted
  batches).

## Test plan

Backend (extend `backend/tests/hard-delete.test.js` or add
`soft-delete.test.js`; use existing node:test + mongodb-memory-server helpers):

1. **Role enforcement**: custom role `Admin` (and lowercase/case variant) and
   Treasurer can soft delete; General Secretary/President/member cannot; Super
   Admin cannot call soft delete; only Super Admin can restore/permanent-delete;
   query params cannot unlock deleted rows; custom Admin account-requests GET
   allowed with permission while approve/reject remains forbidden.
2. **Per-entity soft delete and rollback**: for each of six entities, root gets
   `deletedAsRoot`, cascade docs share batch and false flag; linked due status,
   account balances, payments/transactions, approvals/notifications, reminders,
   enrollments/documents, and member user deactivation behave like real delete;
   files are not removed; other-role lists/KPIs/reports/statements/reminders/
   monthly/due/payment flows exclude deleted rows.
3. **Visibility**: Super Admin management lists include root-deleted rows only,
   active first with pagination/filters/sort preserved; cascaded children absent;
   non-Super Admin lists never include them; deleted member detail and deleted
   record detail/file/receipt access are not found; `/savings/my/accounts`
   exception behaves as specified.
4. **Restore**: flags cleared for whole batch, older batches untouched, user
   active states restored according to `wasActive`, tokenVersion not decremented,
   files work again, due states/account balances/monthly state recalculated;
   batch-tagged `cancelled` and `paid` dues come back with fields unchanged;
   active `meta.reconciledDueIds` dues recompute from all active payments;
   second restore 409; cascaded child restore 409; deleted parent conflict 409;
   incomplete batch conflict 409.
5. **Due conflict**: soft-delete a due, create a replacement active due with the
   same key (partial index allows), restore old → 409 and old stays deleted;
   remove/re-delete replacement, restore succeeds.
6. **Permanent delete**: active hard delete still works and cleans files; active
   hard delete overlapping any deleted batch purges that whole batch as a unit
   (no partial/orphaned batch state), cleans unused files, and preserves files
   still referenced by other surviving soft-deleted/active rows; soft-deleted root
   purge removes entire batch, marks batch purged, cleans unused files; member
   batch purge deletes `affected.users` after self/Super-Admin guard checks;
   child purge rejected; second purge not found.
7. **KYC visibility**: pending KYC list hides users linked to a soft-deleted
   member; deciding their KYC returns 409 `KYC_MEMBER_DELETED`; restore makes
   the pending entry visible/decidable again; unlinked pending users unaffected.
8. **MSA allocation**: soft-deleted account #1 causes `ensureDefaultAccount` to
   allocate next number without duplicate key; additional application allocation
   sees deleted max; deleted pending application does not block a new one.
9. **Migration/index**: backfill fills defaults idempotently; old SavingsDue
   index dropped, partial active unique index created; two active duplicates
   rejected; deleted + active same key accepted.
10. **Aggregates/lookups**: member list balance excludes deleted ledger accounts;
    dashboard/report totals exclude deleted financial rows; monthly paid state
    drops on delete and returns on restore.
11. **Retired routes**: old member delete and transaction reverse endpoints are
    absent; existing hard-delete tests updated for batch/withDeleted behavior.

Frontend verification: `npm run build` succeeds; grep confirms direct
`PermanentDeleteButton` use remains only in roles page (plus inside shared
component); EN/BN keys exist; manual smoke of one control per row per role,
muted root rows, restore/permanent actions, disabled controls, and refresh.

Run full backend `npm test` (concurrency 1) plus new tests.

## Risks and mitigations

- **Missed query/aggregate/lookup**: plugin covers normal top-level operations;
  audit every raw aggregate `$lookup` and use explicit active match. Tests cover
  representative dashboard/report/monthly/list flows.
- **Hard-delete/restore accidentally scoped out**: every intentional bypass uses
  the explicit `withDeleted` helper; code review checks all soft-delete service
  queries. Migration uses raw collections/withDeleted.
- **Large member batches / long transactions**: member delete tags many docs in
  one transaction; acceptable for co-op scale, with indexes on `member` and
  `deletionBatch`. Notifications/approvals side effects are bulk updates.
- **Reserved unique keys**: soft-deleted member/account/payment identifiers cannot
  be reused until purge; intentional to keep restore safe. Only SavingsDue has a
  replacement-generation exception, handled by partial index + 409 restore check.
- **Files/privacy**: soft-deleted member/account files remain stored until
  permanent purge; required for restore and cleaned in purge.
- **Custom role naming**: role rename changes delete ability immediately because
  predicate reads live role string; documented. Only the custom role named Admin
  (case-insensitive) qualifies, not all elevated staff roles.

## My calls (decided so builder does not have to guess)

1. Unified routes `/api/records/:entity/:id` (soft) and
   `/api/records/:entity/:id/restore`, keeping `/api/admin/permanent`; super-admin
   active permanent delete unchanged in endpoint.
2. `DeletionBatch` shape/statuses, four soft-delete fields, root-only operations,
   and reused hard-delete cascade helpers with active-only claiming.
3. Soft delete hides approvals/notifications/reminders/enrollments/documents via
   the same batch; they are not separately restorable. Member delete deactivates
   linked users and bumps tokenVersion; restore re-enables only previously active
   users and does not decrement tokenVersion.
4. Files persist while soft-deleted; permanent cleanup checks all surviving refs
   including soft-deleted batches. Active-target permanent delete closes over
   every overlapping deleted batch and physically purges each whole batch (root
   included) so no batch is ever partially purged; member-batch purge deletes
   `affected.users` after re-checking self/Super-Admin guards.
5. Unique keys remain reserved except active SavingsDue partial unique index;
   MSA default/additional allocation uses max over all rows including deleted.
6. Super Admin management lists include root-deleted rows active-first in the
   same table/pagination; cascaded children never appear. Financial summaries and
   all non-management/member-self-service/statements/dashboards/reports remain
   active-only.
7. `/savings/my/accounts` is the one root-inclusive exception for Super Admin
   because it backs Settings → My Savings, which has delete controls; other
   `/savings/my/*` stay active-only for everyone.
8. Custom Admin read access to account-requests and permission-based nav entries
   on affected pages; approve/reject unchanged built-in restriction.
9. Shared frontend `RecordDeleteActions` owns role/state rendering; Roles page
   stays on direct `PermanentDeleteButton`; old member-delete and transaction
   reverse routes/UI removed.
10. Soft-delete reconciliation marks orphan dues deleted without altering their
    fields; batch-tagged dues (root or cascade) restore untouched, preserving
    cancelled/paid state. Only surviving active dues repointed during soft delete
    (`meta.reconciledDueIds`) and touched accounts recompute on restore from all
    active docs, rather than snapshot-replaying stale balances.
11. `listPendingKyc` hides and `decideKyc` blocks (409 `KYC_MEMBER_DELETED`)
    users linked to a soft-deleted member until their batch is restored.
