# Expenses Module — Fully Dynamic & Localized

Date: 2026-12-07
Status: approved in conversation
Scope: `backend/src/{routes,controllers,services,validators}` (expenses), `frontend/app/expenses/page.jsx`,
`frontend/components/ui/common.jsx` (additive only), `frontend/lib/i18n.js` (en + bn)

## Intent

The Expenses screen is the only UI for a module that already has a 3-tier approval workflow in the API.
Today it is half-migrated: an uncommitted rewrite adds period tabs and KPI cards, but every label is an
`isBn ? '…' : '…'` ternary wrapped in a `safeText()` helper, totals are computed from the current page,
date filters are silently ignored by the backend, and the edit action calls a route that does not exist.

Goal: a single Expenses module where the backend is the source of truth for filtering and totals, the UI
has no hardcoded strings, and switching language changes every visible word without a single raw key.

## Why now

- `PATCH /expenses/:id` is missing → editing a draft returns 404.
- `GET /expenses` accepts `from`/`to`; the page sends `startDate`/`endDate` → filters do nothing.
- KPI cards sum the current page only (max 100 rows) → wrong totals on real data.
- `en` and `bn` expense keys have drifted (5 keys only in `bn`, `expenses.create` declared twice in `bn`).
- The "Review" button opens the edit modal, which is invalid for pending rows.

## Goals

1. Period filtering (All Time / Daily / Monthly / Yearly) accurate at the database level, with correct pagination.
2. Dynamic KPIs from a summary endpoint: total entries, total expense, approved expense, pending approval count.
3. Create/edit/submit with inline validation and toasts (no `alert()`), amounts converted from `amountPaisa` to BDT.
4. Categories loaded from the backend, including an "All Categories" filter option.
5. Complete `en` + `bn` coverage for the module through the central dictionary; identical key sets.
6. Compact, single-row desktop filter bar; one status badge + one approver badge, no duplication.
7. A review panel for pending expenses (approve/reject) because the existing "Review" action is broken and
   the workflow has no UI at all.

## Non-goals

- Adding a user-entered spend date (`expenseDate`). Period filtering uses `createdAt`, which is the date the
  table already displays and matches `docs/TECHNICAL-SPEC.md` §13. Changing this means a schema field, a form
  control and a backfill — a separate decision.
- Expense attachments/upload UI.
- Category management (create/rename categories). Categories remain free-text values already present on records.
- Reworking the Approvals page.
- Repo-wide i18n drift (keys missing outside the `expenses.*` namespace).

## Anti-goals

- Client-side re-filtering of server results (double filtering, drifting pagination).
- A `safeText()`-style helper that *guesses* whether a key is missing. Every key must exist in both dictionaries.
- Duplicating workflow state in two badges (status + stage) where one suffices.
- Writing to the production Atlas cluster during verification.

## Constraints

- Money is integer paisa end to end (`amountPaisa`); the API accepts and returns BDT `amount` (virtual).
- Dhaka time is canonical for day boundaries (`Asia/Dhaka`, UTC+06:00, no DST); the service already uses
  `nowInDhaka()` for approval timestamps.
- `getPagination` caps `limit` at 100; totals must therefore come from aggregation, never from rows.
- Approval roles: treasurer → general secretary → president, `super_admin` may act at any stage;
  self-approval is forbidden by the existing service.
- Frontend money/date formatting comes from `@/components/ui/common`; `useLang().tr` is the only text source.

## Approaches considered

### A. Frontend-only polish (rejected)
Keep the current API, filter/summarize in the browser. Zero backend risk, but totals stay wrong beyond 100
rows and pagination can't be accurate. Directly contradicts "100% accurate across large datasets".

### B. One summary endpoint + browser filtering (rejected)
Add `/expenses/summary` only. Fixes KPIs but leaves period filtering client-side, so page 2 of a monthly
filter can be empty while the KPI says otherwise. Two sources of truth.

### C. Shared server-side filter, summary aggregation, PATCH route (chosen)
A single `buildExpenseFilter()` feeds list, summary and categories; `startDate`/`endDate` are first-class
query params; KPIs come from one `$group` aggregation. Adds the missing `PATCH` route and a review panel.
Cost: touching backend routes/service/validators and adding a test file. Benefit: list, KPIs and pagination
cannot disagree by construction.

## Design

### Backend

**`buildExpenseFilter(query)`** (new, module-private in `expense.service.js`)
- `status`, `category`, `search` (regex on `title`, `expenseNo`, `payee`) as today.
- `createdAt` range from `startDate` / `endDate`, falling back to legacy `from` / `to`.
  - `YYYY-MM-DD` → `T00:00:00.000+06:00` / `T23:59:59.999+06:00`.
  - Full ISO datetimes are used as given.
  - Invalid or inverted ranges throw `ApiError.badRequest(..., 'INVALID_DATE_RANGE')`.
- Used by `listExpenses`, `getExpenseSummary` and `listExpenseCategories` (categories gain optional range
  support but the page will call it unfiltered so the dropdown is stable).

**`GET /expenses`** — unchanged response shape `{ items, meta }`, now honours `startDate`/`endDate`.
Sort stays `createdAt: -1`.

**`GET /expenses/summary`** — declared before `/:id`. Response:
```json
{ "summary": {
  "totalEntries": 0, "totalPaisa": 0, "approvedPaisa": 0,
  "pendingCount": 0, "pendingPaisa": 0,
  "byStatus": { "draft": { "count": 0, "amountPaisa": 0 } }
} }
```
Computed with `$group` by `status` + `$sum`, then reduced in JS. No documents loaded.

**`PATCH /expenses/:id`** — new route, roles super_admin/treasurer/general_secretary, `updateExpenseRules`.
Service `updateExpense`:
- 404 when missing; `409 EXPENSE_LOCKED` unless status is `draft` or `rejected`.
- `403 NOT_AUTHORIZED_EDITOR` unless the actor is `super_admin` or the creator. A draft is the author's
  work in progress, so one treasurer may not rewrite another's; the route roles are what let the author in.
- Applies `title`, `category`, `amount` (→ paisa), `payee`, `paymentMethod`, `description`.
- Editing a `rejected` expense returns it to `draft` and clears `rejectedBy`, `rejectedAt`,
  `rejectionReason`, `currentApproverRole` and the stale `approvals` chain so the workflow restarts cleanly.
- Writes an `expense.updated` audit entry with before/after.

**Validators** — `startDate`/`endDate` ISO-8601 checks on the list rules (custom: date-only or datetime);
`updateExpenseRules` mirrors the create rules but every field is optional.

**Not changed** — submit/approve/reject logic, ledger posting, sequences, model.

### Frontend

`frontend/app/expenses/page.jsx` is rewritten in place (no new route), keeping the WIP layout:

- **State**: `page`, `search`, `status`, `category`, `period`, `date`, `month`, `year`, plus modal state.
- **Query**: `useApi('/expenses', params)` and `useApi('/expenses/summary', sameFilters)`; both react to the
  same memoised filter object, so KPIs and rows always describe the same set.
- **Period switcher**: segmented control (All Time / Daily / Monthly / Yearly) with a contextual
  `<input type="date">`, `<input type="month">`, or year `<Select>`; the whole bar is one horizontal row from
  `md` up (search grows, selects fixed width, reset appears only when a filter is active).
- **KPI cards**: four `StatCard`s reading `summary` (entries, total, approved, pending). The active period is
  shown as the card's `sub`, localized (`expenses.period.dailyAt`, `monthlyAt`, `yearlyAt`, `allTime`).
- **Table**: Expense No · Date · Title (with description) · Category · Amount · Payee · Status · Approver ·
  Actions. The status badge is deliberately **coarse** — `draft`, `pending`, `approved`, `rejected` — and the
  Approver column carries the stage (`role.treasurer` / `role.general_secretary` / `role.president`) only for
  `pending_*` rows. This is what removes the duplication: "Pending · General Secretary" instead of
  "Pending General Secretary · General Secretary". The filter dropdown keeps the granular statuses so a stage
  can still be isolated. Edit is offered for own `draft`/`rejected` rows (or any, for `super_admin`), Submit
  for own `draft`, Review for `pending_*`.
- **Modal (create/edit)**: title, category (combobox — see below), amount in BDT (paisa/100), payment method,
  payee, description. Validation messages come from `expenses.validation.*`; save confirmation and failures
  use `toast`.
- **Category control**: `<Input list="expense-categories">` backed by a `<datalist>` populated from
  `GET /expenses/categories`. Categories are derived from existing rows, so a `Select` would make the first
  expense on a fresh database impossible to create. The combobox keeps the list dynamic while letting a new
  category be typed. The filter bar keeps a real `Select` with an "All Categories" option.
- **Server error messages**: `describeExpenseError(error, tr)` resolves `expenses.error.<CODE>` first
  (`EXPENSE_LOCKED`, `NOT_AUTHORIZED_EDITOR`, `INVALID_DATE_RANGE`, `EXPENSE_NOT_DRAFT`,
  `EXPENSE_ALREADY_APPROVED`, `EXPENSE_ALREADY_REJECTED`, `EXPENSE_NOT_PENDING`,
  `NOT_AUTHORIZED_APPROVER`, `SELF_APPROVAL_NOT_ALLOWED`, `REJECTION_REASON_REQUIRED`,
  `EXPENSE_NOT_FOUND`, `AMOUNT_INVALID`) and falls back to `describeApiError`. `ApiError.code` is already
  parsed by the axios interceptor, so this is a pure frontend map and keeps toasts localized.
- **Review panel**: read-only summary + approval history, with Approve / Reject (reason required) shown only
  when the viewer can act at the current stage (`super_admin` or role matches `currentApproverRole`, and not
  the creator). Uses the existing approve/reject endpoints, then reloads list + summary.
- **Empty/error states**: localized title, description and a working CTA.

**`frontend/components/ui/common.jsx`** (additive):
- `EmptyState` accepts `action` and `className` (currently ignored — the empty-state button never renders).
- `StatusBadge` falls back to a humanised status instead of printing `status.unknown_key`.

### i18n

One `expenses.*` namespace in `en` and `bn` with identical keys, grouped as:
`expenses.period.*`, `expenses.kpi.*`, `expenses.table.*`, `expenses.form.*`, `expenses.validation.*`,
`expenses.empty.*`, `expenses.toast.*`, `expenses.review.*`, plus the existing workflow labels.
Reuse `status.*`, `role.*`, `method.*`, `common.*`, `error.*` instead of duplicating them.
Remove the duplicate `expenses.create` in `bn` and the drift (keys present in only one language).

An i18n key-coverage check runs in verification, **scoped to this module**:
- every `tr('…')`/`t('…')` literal in `frontend/app/expenses/page.jsx` and the two `common.jsx` additions must
  exist in both dictionaries;
- the `expenses.*` namespace must have an identical key set in `en` and `bn`.

The rest of the dictionary has pre-existing drift (roughly 51 keys only in `en`, 20 only in `bn`, in
dashboard/members/ledger/etc.). Fixing that is a separate repo-wide task and is **not** a gate here.

## Verification

1. **Backend integration tests** (`backend/tests/expenses.test.js`, `mongodb-memory-server`, replicaset for
   transactions): create → edit draft → submit → treasurer → GS → president → approved (ledger entry exists);
   reject → edit → status returns to draft with cleared rejection; `PATCH` rejected for pending/approved rows
   and for an unrelated member; `startDate`/`endDate` day boundaries include first and last day records and
   exclude adjacent days; summary equals the sum over all pages of a 40-record set with `limit=10`;
   pagination `meta` correct per period; search/status/category combinations; date validation errors.
2. **i18n check**: key parity `en` vs `bn` and coverage of every literal used by the module.
3. **Build**: `npm run build` in `frontend`.
4. **Full-stack click-through**: temporary backend on `mongodb-memory-server` (never Atlas) + `next dev`
   pointed at it; log in, create, edit, submit, approve through all three tiers, switch Daily/Monthly/Yearly,
   toggle English ↔ Bengali, assert no `expenses.` text in the DOM and no console errors.

## Decisions left to the builder

- Exact Tailwind classes for the compact filter row and KPI grid (follow existing `brand` palette).
- Whether categories are fetched once or on filter change (fetch once; the dropdown should stay stable).
- Test fixture sizes and how many records beyond one page are seeded.
- Whether the review panel shows the full audit trail or a condensed list (condensed).
