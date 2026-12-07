# Expenses Module — Dynamic & Localized Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the Expenses module server-driven and fully bilingual — accurate date-range filtering and totals, dynamic categories/KPIs, a working edit path, and zero hardcoded UI text in English or Bengali.

**Architecture:** One `buildExpenseFilter()` in the expense service feeds the list and a new summary aggregation, so rows and KPIs can never disagree. The Next.js page keeps its current layout but drops every `isBn` ternary and `safeText()` call in favour of `tr('expenses.*')` keys that exist identically in both dictionaries.

**Tech Stack:** Express 5, Mongoose 9, express-validator, node:test + supertest + mongodb-memory-server, Next.js 14 App Router, React 18, Tailwind, react-toastify.

**Spec:** `docs/superpowers/specs/2026-12-07-expenses-module-design.md`

## Global Constraints

- Money is integer paisa in the database (`amountPaisa`); the API accepts/returns BDT `amount` via the model virtual.
- Day boundaries are Asia/Dhaka (+06:00, no DST): `YYYY-MM-DD` → `T00:00:00.000+06:00` / `T23:59:59.999+06:00`.
- `getPagination` caps `limit` at 100; totals must come from aggregation, never from loaded rows.
- Approval chain: treasurer → general secretary → president; `super_admin` may act at any stage; self-approval is forbidden by the existing service.
- Frontend text comes only from `useLang().tr(...)`. No `isBn ? … : …`, no `safeText`, no `alert()`.
- `expenses.*` keys must be identical in `en` and `bn`; `status.*`, `role.*`, `method.*`, `common.*`, `error.*` are reused.
- Verification must not write to the production Atlas cluster; use `mongodb-memory-server`.
- Do not commit the pre-existing uncommitted changes in `frontend/app/expenses/page.jsx` except as part of the tasks below (they are the same file being rewritten).

## Review Focus

1. **A range ending on the last day of a month or year** — the whole final day must be included (23:59:59.999 +06:00), not truncated at midnight; otherwise December totals silently lose a day.
2. **Editing a rejected expense and resubmitting it** — stale `approvals` and rejection metadata must be cleared, or earlier approvals get double-counted in the next chain.
3. **A second finance officer opening someone else's draft** — must be refused with 403, not silently allowed to rewrite another author's work in progress.
4. **The very first expense on an empty database** — categories are derived from existing records, so the form must still accept a typed category or the module can't bootstrap.
5. **Bengali rendering of period labels, role names and error toasts** — no leftover `{placeholder}` tokens, no `expenses.` strings, no English server messages after switching language.

---

### Task 1: Backend date-range filtering on `createdAt`

**Files:**
- Modify: `backend/src/services/expense.service.js:235-279`
- Modify: `backend/src/validators/expense.validator.js:32-40`
- Test: `backend/tests/expenses.test.js` (create)

**Interfaces:**
- Consumes: nothing new.
- Produces: `buildExpenseFilter(query)` (module-private) returning a Mongo filter object; query params `startDate` / `endDate` (ISO date or datetime), with `from` / `to` kept as aliases; `400 INVALID_DATE_RANGE` on bad or inverted ranges.

- [ ] **Step 1: Write the test harness and the failing date-range tests**

Create `backend/tests/expenses.test.js` with this content (later tasks append to it):

```js
import './helpers/test-env.js';
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import app from '../src/app.js';
import User from '../src/models/User.js';
import Role from '../src/models/Role.js';
import Expense from '../src/models/Expense.js';
import { signAccessToken } from '../src/utils/jwt.js';
import { hashPassword } from '../src/utils/password.js';
import { ensureChartOfAccounts } from '../src/services/ledger.service.js';

let mongoServer;
let phoneSeq = 0;
const ACTORS = {};
const TOKENS = {};
const PASSWORD = 'Expense@12345';

const as = (key) => (req) => req
  .set('Authorization', `Bearer ${TOKENS[key]}`)
  .set('X-Requested-With', 'XMLHttpRequest');

async function makeActor(key, role) {
  phoneSeq += 1;
  const user = await User.create({
    name: `${key} actor`,
    email: `${key}@expense.test`,
    phone: `018${String(phoneSeq).padStart(8, '0')}`,
    role,
    passwordHash: await hashPassword(PASSWORD),
    isActive: true,
    status: 'active',
  });
  ACTORS[key] = user;
  TOKENS[key] = signAccessToken(user);
  return user;
}

async function createExpense({ actorKey = 'treasurer', overrides = {}, createdAt } = {}) {
  const res = await as(actorKey)(request(app).post('/expenses')).send({
    title: 'Test expense',
    category: 'Office',
    amount: 1250.5,
    paymentMethod: 'cash',
    payee: 'Stationery Mart',
    description: 'Pens and paper',
    ...overrides,
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const expense = res.body.data.expense;
  if (createdAt) {
    await Expense.collection.updateOne(
      { _id: new mongoose.Types.ObjectId(expense._id) },
      { $set: { createdAt: new Date(createdAt) } },
    );
  }
  return expense;
}

before(async () => {
  mongoServer = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });
  await mongoose.connect(mongoServer.getUri());

  await Role.create([
    { name: 'super_admin', description: 'Super admin', isSystemLocked: true, permissions: [] },
    { name: 'treasurer', description: 'Treasurer', permissions: [] },
    { name: 'general_secretary', description: 'General Secretary', permissions: [] },
    { name: 'president', description: 'President', permissions: [] },
    { name: 'member', description: 'Member', isSystemLocked: true, permissions: [] },
  ]);

  await makeActor('super_admin', 'super_admin');
  await makeActor('treasurer', 'treasurer');
  await makeActor('treasurer2', 'treasurer');
  await makeActor('general_secretary', 'general_secretary');
  await makeActor('president', 'president');
  await makeActor('member', 'member');
  await ensureChartOfAccounts();
});

after(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

describe('GET /expenses date range', () => {
  beforeEach(async () => {
    await Expense.deleteMany({});
  });

  test('startDate and endDate include the whole Dhaka day', async () => {
    await createExpense({ overrides: { title: 'Before' }, createdAt: '2026-12-06T23:59:59.000+06:00' });
    await createExpense({ overrides: { title: 'First moment' }, createdAt: '2026-12-07T00:00:00.000+06:00' });
    await createExpense({ overrides: { title: 'Last moment' }, createdAt: '2026-12-07T23:59:59.000+06:00' });
    await createExpense({ overrides: { title: 'After' }, createdAt: '2026-12-08T00:00:01.000+06:00' });

    const res = await as('treasurer')(
      request(app).get('/expenses').query({ startDate: '2026-12-07', endDate: '2026-12-07', limit: 50 }),
    );

    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.data.items.map((row) => row.title).sort(), ['First moment', 'Last moment']);
  });

  test('rejects an inverted range', async () => {
    const res = await as('treasurer')(
      request(app).get('/expenses').query({ startDate: '2026-12-08', endDate: '2026-12-07' }),
    );

    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'INVALID_DATE_RANGE');
  });

  test('accepts legacy from/to as aliases', async () => {
    await createExpense({ overrides: { title: 'Inside' }, createdAt: '2026-12-07T12:00:00.000+06:00' });

    const res = await as('treasurer')(
      request(app).get('/expenses').query({ from: '2026-12-07', to: '2026-12-07' }),
    );

    assert.equal(res.status, 200);
    assert.equal(res.body.data.meta.total, 1);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test --test-concurrency=1 tests/expenses.test.js` (workdir `backend`)
Expected: FAIL — the boundary test returns all four rows because `startDate`/`endDate` are ignored.

- [ ] **Step 3: Implement the date range in the expense service**

In `backend/src/services/expense.service.js`, above `listExpenses` add:

```js
const DHAKA_OFFSET = '+06:00';
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function parseRangeBound(value, edge) {
  const raw = String(value).trim();
  if (DATE_ONLY.test(raw)) {
    const time = edge === 'start' ? '00:00:00.000' : '23:59:59.999';
    return new Date(`${raw}T${time}${DHAKA_OFFSET}`);
  }
  return new Date(raw);
}

function buildExpenseFilter(query = {}) {
  const filter = {};

  if (query.status) filter.status = query.status;
  if (query.category) filter.category = query.category;
  if (query.search?.trim()) {
    filter.$or = [
      { title: new RegExp(escapeRegex(query.search.trim()), 'i') },
      { expenseNo: new RegExp(escapeRegex(query.search.trim()), 'i') },
      { payee: new RegExp(escapeRegex(query.search.trim()), 'i') },
    ];
  }

  const startRaw = query.startDate || query.from;
  const endRaw = query.endDate || query.to;
  if (startRaw || endRaw) {
    const from = startRaw ? parseRangeBound(startRaw, 'start') : null;
    const to = endRaw ? parseRangeBound(endRaw, 'end') : null;
    const invalid = (date) => date && Number.isNaN(date.getTime());
    if (invalid(from) || invalid(to) || (from && to && from > to)) {
      throw ApiError.badRequest('Choose a valid date range.', 'INVALID_DATE_RANGE');
    }
    filter.createdAt = {};
    if (from) filter.createdAt.$gte = from;
    if (to) filter.createdAt.$lte = to;
  }

  if (query.myApprovals === 'true' && query.userId) {
    const statusForRole = EXPENSE_STATUS_ORDER.find(
      (s) => getRequiredApproverRole(s) === query.userRole
        || (query.userRole === ROLES.SUPER_ADMIN && s !== EXPENSE_STATUS.DRAFT),
    );
    if (statusForRole) filter.status = statusForRole;
  }

  return filter;
}
```

Then replace the body of `listExpenses` so it uses the shared builder:

```js
export async function listExpenses(query = {}) {
  const { page, limit, skip } = getPagination(query);
  const filter = buildExpenseFilter(query);

  const [items, total] = await Promise.all([
    Expense.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate('createdBy', 'name role')
      .populate('approvals.user', 'name role')
      .populate('rejectedBy', 'name'),
    Expense.countDocuments(filter),
  ]);

  return { items, meta: paginationMeta(total, page, limit) };
}
```

- [ ] **Step 4: Widen the validator for the new params**

In `backend/src/validators/expense.validator.js` replace the `from`/`to` lines with:

```js
  query('from').optional({ values: 'falsy' }).isISO8601().withMessage('validation.date'),
  query('to').optional({ values: 'falsy' }).isISO8601().withMessage('validation.date'),
  query('startDate').optional({ values: 'falsy' }).isISO8601({ strict: false }).withMessage('validation.date'),
  query('endDate').optional({ values: 'falsy' }).isISO8601({ strict: false }).withMessage('validation.date'),
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `node --test --test-concurrency=1 tests/expenses.test.js` (workdir `backend`)
Expected: PASS — 3 passing date-range tests.

- [ ] **Step 6: Commit**

```bash
git add backend/src/services/expense.service.js backend/src/validators/expense.validator.js backend/tests/expenses.test.js
git commit -m "feat(expenses): filter list by startDate/endDate on Dhaka day bounds"
```

---

### Task 2: Summary endpoint for the KPI cards

**Files:**
- Modify: `backend/src/services/expense.service.js` (add `getExpenseSummary`, export it)
- Modify: `backend/src/controllers/expense.controller.js` (add `summary`)
- Modify: `backend/src/routes/expense.routes.js:20-22` (route before `/:id`)
- Test: `backend/tests/expenses.test.js` (append)

**Interfaces:**
- Consumes: `buildExpenseFilter(query)` from Task 1.
- Produces: `getExpenseSummary(query) -> { totalEntries, totalPaisa, approvedPaisa, pendingCount }`; `GET /expenses/summary` → `{ success: true, data: { summary: { … } } }`.

- [ ] **Step 1: Append the failing summary tests**

```js
describe('GET /expenses/summary', () => {
  beforeEach(async () => {
    await Expense.deleteMany({});
  });

  test('totals match the sum over every page of the same filter', async () => {
    const statuses = ['draft', 'pending_treasurer', 'pending_gs', 'pending_president', 'approved', 'rejected'];
    for (let i = 0; i < 24; i += 1) {
      const expense = await createExpense({
        overrides: { title: `Bulk ${i}`, amount: 100 + i },
        createdAt: '2026-12-10T12:00:00.000+06:00',
      });
      await Expense.collection.updateOne(
        { _id: new mongoose.Types.ObjectId(expense._id) },
        { $set: { status: statuses[i % statuses.length] } },
      );
    }

    const rows = [];
    let page = 1;
    let pages = 1;
    do {
      const res = await as('treasurer')(request(app).get('/expenses').query({
        startDate: '2026-12-10', endDate: '2026-12-10', page, limit: 10,
      }));
      assert.equal(res.status, 200, JSON.stringify(res.body));
      rows.push(...res.body.data.items);
      pages = res.body.data.meta.pages;
      page += 1;
    } while (page <= pages);

    const res = await as('treasurer')(request(app).get('/expenses/summary').query({
      startDate: '2026-12-10', endDate: '2026-12-10',
    }));
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const summary = res.body.data.summary;

    assert.equal(rows.length, 24);
    assert.equal(summary.totalEntries, rows.length);
    assert.equal(summary.totalPaisa, rows.reduce((sum, row) => sum + row.amountPaisa, 0));
    assert.equal(
      summary.approvedPaisa,
      rows.filter((row) => row.status === 'approved').reduce((sum, row) => sum + row.amountPaisa, 0),
    );
    assert.equal(summary.pendingCount, rows.filter((row) => row.status.startsWith('pending_')).length);
  });

  test('returns zeros when nothing matches', async () => {
    const res = await as('treasurer')(request(app).get('/expenses/summary').query({
      startDate: '2030-01-01', endDate: '2030-01-31',
    }));
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.data.summary, {
      totalEntries: 0, totalPaisa: 0, approvedPaisa: 0, pendingCount: 0,
    });
  });

  test('applies status and category filters', async () => {
    await createExpense({ overrides: { title: 'Office A', category: 'Office', amount: 10 } });
    await createExpense({ overrides: { title: 'Travel A', category: 'Travel', amount: 20 } });

    const res = await as('treasurer')(request(app).get('/expenses/summary').query({ category: 'Travel' }));
    assert.equal(res.status, 200);
    assert.equal(res.body.data.summary.totalEntries, 1);
    assert.equal(res.body.data.summary.totalPaisa, 2000);
  });

  test('rejects an invalid range', async () => {
    const res = await as('treasurer')(request(app).get('/expenses/summary').query({
      startDate: '2026-12-08', endDate: '2026-12-07',
    }));
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'INVALID_DATE_RANGE');
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test --test-concurrency=1 tests/expenses.test.js` (workdir `backend`)
Expected: FAIL — `GET /expenses/summary` returns 422 `validation.identifier` (it is matched by `/:id`).

- [ ] **Step 3: Implement `getExpenseSummary`**

Add to `backend/src/services/expense.service.js` after `listExpenses`:

```js
const PENDING_EXPENSE_STATUSES = [
  EXPENSE_STATUS.PENDING_TREASURER,
  EXPENSE_STATUS.PENDING_GS,
  EXPENSE_STATUS.PENDING_PRESIDENT,
];

export async function getExpenseSummary(query = {}) {
  const filter = buildExpenseFilter(query);

  const [row] = await Expense.aggregate([
    { $match: filter },
    {
      $group: {
        _id: null,
        totalEntries: { $sum: 1 },
        totalPaisa: { $sum: '$amountPaisa' },
        approvedPaisa: {
          $sum: { $cond: [{ $eq: ['$status', EXPENSE_STATUS.APPROVED] }, '$amountPaisa', 0] },
        },
        pendingCount: {
          $sum: { $cond: [{ $in: ['$status', PENDING_EXPENSE_STATUSES] }, 1, 0] },
        },
      },
    },
  ]);

  return {
    totalEntries: row?.totalEntries || 0,
    totalPaisa: row?.totalPaisa || 0,
    approvedPaisa: row?.approvedPaisa || 0,
    pendingCount: row?.pendingCount || 0,
  };
}
```

Add `getExpenseSummary` to the default export object at the bottom of the file.

- [ ] **Step 4: Add the controller and route**

In `backend/src/controllers/expense.controller.js`:

```js
export const summary = asyncHandler(async (req, res) => {
  const summary = await expenseService.getExpenseSummary(req.query);
  res.json({ success: true, data: { summary } });
});
```

Add `summary` to the default export. In `backend/src/routes/expense.routes.js`, insert **before** the `/categories` line:

```js
router.get('/summary', listExpenseRules, validate, expenseController.summary);
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `node --test --test-concurrency=1 tests/expenses.test.js` (workdir `backend`)
Expected: PASS — the four summary tests plus the three date-range tests.

- [ ] **Step 6: Commit**

```bash
git add backend/src/services/expense.service.js backend/src/controllers/expense.controller.js backend/src/routes/expense.routes.js backend/tests/expenses.test.js
git commit -m "feat(expenses): add filtered summary endpoint for KPI totals"
```

---

### Task 3: `PATCH /expenses/:id` for draft and rejected expenses

**Files:**
- Modify: `backend/src/validators/expense.validator.js` (add `updateExpenseRules`)
- Modify: `backend/src/services/expense.service.js` (add `updateExpense`, export it)
- Modify: `backend/src/controllers/expense.controller.js` (add `update`)
- Modify: `backend/src/routes/expense.routes.js` (PATCH route)
- Test: `backend/tests/expenses.test.js` (append)

**Interfaces:**
- Consumes: `toPaisa`, `writeAudit`, `EXPENSE_STATUS`.
- Produces: `updateExpense(id, payload, actor, req) -> Expense`. Errors: `404 EXPENSE_NOT_FOUND`, `409 EXPENSE_LOCKED`, `403 NOT_AUTHORIZED_EDITOR`. Editing a `rejected` expense returns it to `draft`, clears `rejectedBy`/`rejectedAt`/`rejectionReason`/`currentApproverRole` and sets `approvals` to `[]`.

- [ ] **Step 1: Append the failing update tests**

```js
describe('PATCH /expenses/:id', () => {
  beforeEach(async () => {
    await Expense.deleteMany({});
  });

  test('the creator can edit a draft and the amount round-trips in paisa', async () => {
    const expense = await createExpense({ overrides: { title: 'Original', amount: 10 } });

    const res = await as('treasurer')(request(app).patch(`/expenses/${expense._id}`)).send({
      title: 'Revised',
      category: 'Office',
      amount: 999.99,
      paymentMethod: 'bkash',
      payee: 'New payee',
      description: 'Corrected',
    });

    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.data.expense.title, 'Revised');
    assert.equal(res.body.data.expense.amountPaisa, 99999);
    assert.equal(res.body.data.expense.status, 'draft');
  });

  test('super_admin can edit another user draft', async () => {
    const expense = await createExpense({ actorKey: 'treasurer' });
    const res = await as('super_admin')(request(app).patch(`/expenses/${expense._id}`))
      .send({ title: 'Admin edit' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.data.expense.title, 'Admin edit');
  });

  test('another treasurer cannot edit a draft they did not create', async () => {
    const expense = await createExpense({ actorKey: 'treasurer' });
    const res = await as('treasurer2')(request(app).patch(`/expenses/${expense._id}`))
      .send({ title: 'Hijack' });
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, 'NOT_AUTHORIZED_EDITOR');
  });

  test('a submitted expense is locked', async () => {
    const expense = await createExpense({ actorKey: 'treasurer' });
    await as('treasurer')(request(app).post(`/expenses/${expense._id}/submit`)).send({});

    const res = await as('treasurer')(request(app).patch(`/expenses/${expense._id}`))
      .send({ title: 'Too late' });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'EXPENSE_LOCKED');
  });

  test('editing a rejected expense returns it to draft and clears the old chain', async () => {
    const expense = await createExpense({ actorKey: 'treasurer' });
    await as('treasurer')(request(app).post(`/expenses/${expense._id}/submit`)).send({});
    await as('treasurer')(request(app).post(`/expenses/${expense._id}/approve`)).send({});
    const rejected = await as('general_secretary')(request(app).post(`/expenses/${expense._id}/reject`))
      .send({ reason: 'Missing bill' });
    assert.equal(rejected.status, 200, JSON.stringify(rejected.body));
    assert.equal(rejected.body.data.expense.status, 'rejected');

    const res = await as('treasurer')(request(app).patch(`/expenses/${expense._id}`))
      .send({ title: 'Resubmitted later', amount: 500 });

    assert.equal(res.status, 200, JSON.stringify(res.body));
    const updated = res.body.data.expense;
    assert.equal(updated.status, 'draft');
    assert.equal(updated.currentApproverRole, null);
    assert.equal(updated.approvals.length, 0);
    assert.ok(!updated.rejectionReason);
    assert.ok(!updated.rejectedBy);
    assert.ok(!updated.rejectedAt);
  });

  test('rejects a zero amount with a translation key', async () => {
    const expense = await createExpense({ actorKey: 'treasurer' });
    const res = await as('treasurer')(request(app).patch(`/expenses/${expense._id}`))
      .send({ amount: 0 });
    assert.equal(res.status, 422);
    assert.equal(res.body.error.details[0].message, 'validation.amount');
  });

  test('members cannot reach the route at all', async () => {
    const expense = await createExpense({ actorKey: 'treasurer' });
    const res = await as('member')(request(app).patch(`/expenses/${expense._id}`))
      .send({ title: 'Nope' });
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, 'STAFF_ONLY');
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test --test-concurrency=1 tests/expenses.test.js` (workdir `backend`)
Expected: FAIL — `PATCH /expenses/:id` returns 404 `ROUTE_NOT_FOUND`.

- [ ] **Step 3: Add the validator**

In `backend/src/validators/expense.validator.js`:

```js
export const updateExpenseRules = [
  param('id').isMongoId().withMessage('validation.identifier'),
  body('title').optional().trim().notEmpty().withMessage('validation.required').isLength({ max: 200 }),
  body('category').optional().trim().notEmpty().withMessage('validation.required').isLength({ max: 100 }),
  body('amount').optional().custom((value) => {
    const amount = Number(value);
    if (!Number.isFinite(amount) || amount <= 0) throw new Error('validation.amount');
    if (!/^\d+(\.\d{1,2})?$/.test(String(value))) throw new Error('validation.amountFormat');
    return true;
  }),
  body('payee').optional({ values: 'falsy' }).trim().isLength({ max: 160 }),
  body('paymentMethod').optional().isIn(['cash', 'bkash', 'nagad', 'rocket', 'bank_transfer']).withMessage('validation.enum'),
  body('description').optional({ values: 'falsy' }).trim().isLength({ max: 1000 }),
];
```

- [ ] **Step 4: Add the service function**

In `backend/src/services/expense.service.js` after `submitExpense`:

```js
const EDITABLE_EXPENSE_STATUSES = [EXPENSE_STATUS.DRAFT, EXPENSE_STATUS.REJECTED];

export async function updateExpense(expenseId, payload, actor, req) {
  const expense = await Expense.findById(expenseId);
  if (!expense) throw ApiError.notFound('Expense not found.', 'EXPENSE_NOT_FOUND');

  if (!EDITABLE_EXPENSE_STATUSES.includes(expense.status)) {
    throw ApiError.conflict('Only draft or rejected expenses can be edited.', 'EXPENSE_LOCKED');
  }
  const isOwner = String(expense.createdBy) === String(actor._id);
  if (actor.role !== ROLES.SUPER_ADMIN && !isOwner) {
    throw ApiError.forbidden('You can only edit expenses you created.', 'NOT_AUTHORIZED_EDITOR');
  }

  const before = expense.toObject();

  if (payload.title !== undefined) expense.title = payload.title;
  if (payload.category !== undefined) expense.category = payload.category;
  if (payload.amount !== undefined) {
    const amountPaisa = toPaisa(payload.amount);
    if (!Number.isSafeInteger(amountPaisa) || amountPaisa <= 0) {
      throw ApiError.badRequest('Amount must be a positive value.', 'AMOUNT_INVALID');
    }
    expense.amountPaisa = amountPaisa;
  }
  if (payload.payee !== undefined) expense.payee = payload.payee;
  if (payload.paymentMethod !== undefined) expense.paymentMethod = payload.paymentMethod;
  if (payload.description !== undefined) expense.description = payload.description;

  if (expense.status === EXPENSE_STATUS.REJECTED) {
    expense.status = EXPENSE_STATUS.DRAFT;
    expense.currentApproverRole = null;
    expense.rejectedBy = undefined;
    expense.rejectedAt = undefined;
    expense.rejectionReason = undefined;
    expense.approvals = [];
  }

  await expense.save();

  await writeAudit({
    actor: actor._id,
    action: 'expense.updated',
    entityType: 'Expense',
    entityId: expense._id,
    before,
    after: expense,
    req,
  });

  return expense;
}
```

Add `updateExpense` to the default export.

- [ ] **Step 5: Wire the controller and route**

In `backend/src/controllers/expense.controller.js`:

```js
export const update = asyncHandler(async (req, res) => {
  const expense = await expenseService.updateExpense(req.params.id, req.body, req.user, req);
  res.json({ success: true, data: { expense }, message: 'Expense updated.' });
});
```

Add `update` to the default export. In `backend/src/routes/expense.routes.js`, after the `POST /` block:

```js
router.patch(
  '/:id',
  requireRoles(ROLES.SUPER_ADMIN, ROLES.TREASURER, ROLES.GENERAL_SECRETARY),
  updateExpenseRules,
  validate,
  expenseController.update,
);
```

Import `updateExpenseRules` in the named import list.

- [ ] **Step 6: Run the full backend suite**

Run: `npm test` (workdir `backend`)
Expected: PASS — the new expenses tests and the existing auth/KYC tests.

- [ ] **Step 7: Commit**

```bash
git add backend/src/validators/expense.validator.js backend/src/services/expense.service.js backend/src/controllers/expense.controller.js backend/src/routes/expense.routes.js backend/tests/expenses.test.js
git commit -m "feat(expenses): allow creators to edit draft and rejected expenses"
```

---

### Task 4: Complete `expenses.*` dictionary and a coverage check

**Files:**
- Modify: `frontend/lib/i18n.js` — `en` block after `'expenses.mandatoryComment'` (~line 657) and `bn` block after `'expenses.selectCategory'` (~line 2019)
- Create: `frontend/scripts/check-i18n.mjs`

**Interfaces:**
- Consumes: `dictionaries` exported from `frontend/lib/i18n.js`.
- Produces: every key in the table below in both languages; `node scripts/check-i18n.mjs` exits 0 only when `expenses.*` keys match across languages and every `tr('…')`/`t('…')` literal in `app/expenses/page.jsx` resolves in both.

- [ ] **Step 1: Write the failing coverage check**

Create `frontend/scripts/check-i18n.mjs`:

```js
import { readFile, writeFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = path.resolve(import.meta.dirname, '..');
const source = await readFile(path.join(root, 'lib/i18n.js'), 'utf8');
const scratch = await mkdtemp(path.join(tmpdir(), 'i18n-check-'));
const modulePath = path.join(scratch, 'i18n.mjs');
await writeFile(modulePath, source, 'utf8');

const { dictionaries } = await import(pathToFileURL(modulePath).href);
const en = dictionaries.en;
const bn = dictionaries.bn;

const failures = [];

const enExpenseKeys = Object.keys(en).filter((key) => key.startsWith('expenses.')).sort();
const bnExpenseKeys = Object.keys(bn).filter((key) => key.startsWith('expenses.')).sort();

for (const key of enExpenseKeys) if (!(key in bn)) failures.push(`bn is missing ${key}`);
for (const key of bnExpenseKeys) if (!(key in en)) failures.push(`en is missing ${key}`);

const pagePath = path.join(root, 'app/expenses/page.jsx');
const page = await readFile(pagePath, 'utf8');
const used = new Set([...page.matchAll(/\b(?:tr|t)\(\s*'([^']+)'/g)].map((match) => match[1]));

for (const key of used) {
  if (!(key in en)) failures.push(`en is missing ${key} (used in expenses page)`);
  if (!(key in bn)) failures.push(`bn is missing ${key} (used in expenses page)`);
}

if (failures.length) {
  console.error(`i18n check failed:\n- ${failures.join('\n- ')}`);
  process.exit(1);
}

console.log(`i18n ok — ${enExpenseKeys.length} expenses keys in each language, ${used.size} literals resolved.`);
```

Add to `frontend/package.json` scripts: `"check:i18n": "node scripts/check-i18n.mjs"`.

- [ ] **Step 2: Run it to verify it fails**

Run: `npm run check:i18n` (workdir `frontend`)
Expected: FAIL — `en is missing expenses.editTitle`, `en is missing expenses.details`, and the page's period/KPI keys.

- [ ] **Step 3: Add the keys**

Append to the `en` dictionary immediately after `'expenses.mandatoryComment'`:

```js
  'expenses.editTitle': 'Edit Expense',
  'expenses.details': 'Expense Details',
  'expenses.paymentMethod': 'Payment Method',
  'expenses.searchPlaceholder': 'Search by expense no, title, or payee…',
  'expenses.selectCategory': 'Select or type a category',
  'expenses.period.all': 'All Time',
  'expenses.period.daily': 'Daily',
  'expenses.period.monthly': 'Monthly',
  'expenses.period.yearly': 'Yearly',
  'expenses.period.allLabel': 'All time',
  'expenses.period.dailyLabel': 'On {date}',
  'expenses.period.monthlyLabel': 'In {month}',
  'expenses.period.yearlyLabel': 'In {year}',
  'expenses.period.rangeLabel': '{from} – {to}',
  'expenses.period.allTimeNote': 'Showing every recorded expense.',
  'expenses.kpi.totalEntries': 'Total Entries',
  'expenses.kpi.totalAmount': 'Total Expense',
  'expenses.kpi.approvedAmount': 'Approved Expense',
  'expenses.kpi.pendingCount': 'Pending Approval',
  'expenses.table.expenseNo': 'Expense No',
  'expenses.table.date': 'Date',
  'expenses.table.title': 'Title',
  'expenses.table.category': 'Category',
  'expenses.table.amount': 'Amount',
  'expenses.table.payee': 'Payee',
  'expenses.table.status': 'Status',
  'expenses.table.approver': 'Approver',
  'expenses.table.actions': 'Actions',
  'expenses.action.submit': 'Submit',
  'expenses.filter.allStatuses': 'All Status',
  'expenses.filter.allCategories': 'All Categories',
  'expenses.filter.reset': 'Reset',
  'expenses.form.amountBdt': 'Amount (BDT)',
  'expenses.form.categoryHint': 'Pick an existing category or type a new one.',
  'expenses.form.payeePlaceholder': 'Vendor or person paid',
  'expenses.form.descriptionPlaceholder': 'Purpose and details of the expense',
  'expenses.form.saveChanges': 'Save Changes',
  'expenses.form.createSubmit': 'Create Expense',
  'expenses.validation.titleRequired': 'Give this expense a title.',
  'expenses.validation.categoryRequired': 'Choose or type a category.',
  'expenses.validation.amountInvalid': 'Enter an amount above 0 with at most 2 decimals.',
  'expenses.empty.title': 'No expenses found',
  'expenses.empty.period': 'Nothing was recorded in this period.',
  'expenses.empty.hint': 'Record your first expenditure to get started.',
  'expenses.empty.clearFilters': 'Clear Filters',
  'expenses.error.title': 'Failed to load expenses',
  'expenses.toast.created': 'Expense created.',
  'expenses.toast.updated': 'Expense updated.',
  'expenses.review.title': 'Review Expense',
  'expenses.review.awaiting': 'This expense is awaiting approval.',
  'expenses.review.history': 'Approval History',
  'expenses.review.noHistory': 'No approvals recorded yet.',
  'expenses.review.commentPlaceholder': 'Optional note for this decision',
  'expenses.review.reasonPlaceholder': 'Reason for rejection (required)',
  'expenses.review.reasonRequired': 'A rejection reason is required.',
  'expenses.review.noAction': 'This expense is with another approver.',
  'expenses.error.EXPENSE_LOCKED': 'Only draft or rejected expenses can be edited.',
  'expenses.error.NOT_AUTHORIZED_EDITOR': 'You can only edit expenses you created.',
  'expenses.error.INVALID_DATE_RANGE': 'Choose a valid date range.',
  'expenses.error.EXPENSE_NOT_DRAFT': 'Only draft expenses can be submitted.',
  'expenses.error.EXPENSE_ALREADY_APPROVED': 'This expense is already approved.',
  'expenses.error.EXPENSE_ALREADY_REJECTED': 'This expense is already rejected.',
  'expenses.error.EXPENSE_NOT_PENDING': 'This expense is not awaiting approval.',
  'expenses.error.NOT_AUTHORIZED_APPROVER': 'You cannot approve at this stage.',
  'expenses.error.SELF_APPROVAL_NOT_ALLOWED': 'You cannot approve your own expense.',
  'expenses.error.REJECTION_REASON_REQUIRED': 'A rejection reason is required.',
  'expenses.error.EXPENSE_NOT_FOUND': 'This expense no longer exists.',
  'expenses.error.AMOUNT_INVALID': 'Enter a valid amount.',
```

In the `bn` block, delete the second `'expenses.create': 'নতুন ব্যয়',` (the duplicate) and replace the existing `'expenses.selectCategory'` value with `'শ্রেণি বাছুন বা লিখুন'`. Then append after it:

```js
  'expenses.editTitle': 'ব্যয় সম্পাদনা',
  'expenses.details': 'ব্যয়ের বিবরণ',
  'expenses.paymentMethod': 'পেমেন্ট মাধ্যম',
  'expenses.searchPlaceholder': 'ব্যয় নং, শিরোনাম বা প্রাপ্তিকারী খুঁজুন…',
  'expenses.period.all': 'সর্বকাল',
  'expenses.period.daily': 'দৈনিক',
  'expenses.period.monthly': 'মাসিক',
  'expenses.period.yearly': 'বাৎসরিক',
  'expenses.period.allLabel': 'সর্বকাল',
  'expenses.period.dailyLabel': '{date} তারিখে',
  'expenses.period.monthlyLabel': '{month} মাসে',
  'expenses.period.yearlyLabel': '{year} সালে',
  'expenses.period.rangeLabel': '{from} – {to}',
  'expenses.period.allTimeNote': 'সকল রেকর্ড করা ব্যয় দেখানো হচ্ছে।',
  'expenses.kpi.totalEntries': 'মোট এন্ট্রি',
  'expenses.kpi.totalAmount': 'মোট ব্যয়',
  'expenses.kpi.approvedAmount': 'অনুমোদিত ব্যয়',
  'expenses.kpi.pendingCount': 'অনুমোদনের অপেক্ষায়',
  'expenses.table.expenseNo': 'ব্যয় নং',
  'expenses.table.date': 'তারিখ',
  'expenses.table.title': 'শিরোনাম',
  'expenses.table.category': 'শ্রেণি',
  'expenses.table.amount': 'পরিমাণ',
  'expenses.table.payee': 'প্রাপ্তিকারী',
  'expenses.table.status': 'অবস্থা',
  'expenses.table.approver': 'অনুমোদনকারী',
  'expenses.table.actions': 'কার্যক্রম',
  'expenses.action.submit': 'জমা দিন',
  'expenses.filter.allStatuses': 'সকল অবস্থা',
  'expenses.filter.allCategories': 'সকল শ্রেণি',
  'expenses.filter.reset': 'রিসেট',
  'expenses.form.amountBdt': 'পরিমাণ (টাকা)',
  'expenses.form.categoryHint': 'পুরোনো শ্রেণি বাছুন বা নতুন লিখুন।',
  'expenses.form.payeePlaceholder': 'প্রাপ্তিকারী বা প্রতিষ্ঠানের নাম',
  'expenses.form.descriptionPlaceholder': 'ব্যয়ের উদ্দেশ্য ও বিবরণ',
  'expenses.form.saveChanges': 'পরিবর্তন সংরক্ষণ',
  'expenses.form.createSubmit': 'ব্যয় যোগ করুন',
  'expenses.validation.titleRequired': 'এই ব্যয়ের একটি শিরোনাম দিন।',
  'expenses.validation.categoryRequired': 'একটি শ্রেণি বাছুন বা লিখুন।',
  'expenses.validation.amountInvalid': 'শূন্যের বেশি পরিমাণ দিন, সর্বোচ্চ ২ দশমিক অঙ্ক।',
  'expenses.empty.title': 'কোনো ব্যয় পাওয়া যায়নি',
  'expenses.empty.period': 'এই সময়ে কোনো ব্যয় রেকর্ড করা হয়নি।',
  'expenses.empty.hint': 'শুরু করতে প্রথম ব্যয়টি রেকর্ড করুন।',
  'expenses.empty.clearFilters': 'ফিল্টার মুছুন',
  'expenses.error.title': 'ব্যয় লোড করা যায়নি',
  'expenses.toast.created': 'নতুন ব্যয় যোগ হয়েছে।',
  'expenses.toast.updated': 'ব্যয় হালনাগাদ হয়েছে।',
  'expenses.review.title': 'ব্যয় পর্যালোচনা',
  'expenses.review.awaiting': 'এই ব্যয়টি অনুমোদনের অপেক্ষায় আছে।',
  'expenses.review.history': 'অনুমোদনের ইতিহাস',
  'expenses.review.noHistory': 'এখনও কোনো অনুমোদন নেই।',
  'expenses.review.commentPlaceholder': 'এই সিদ্ধান্তের জন্য ঐচ্ছিক মন্তব্য',
  'expenses.review.reasonPlaceholder': 'প্রত্যাখ্যানের কারণ (আবশ্যক)',
  'expenses.review.reasonRequired': 'প্রত্যাখ্যানের কারণ আবশ্যক।',
  'expenses.review.noAction': 'এই ব্যয়টি অন্য একজন অনুমোদনকারীর কাছে আছে।',
  'expenses.error.EXPENSE_LOCKED': 'শুধু খসড়া বা প্রত্যাখ্যাত ব্যয় সম্পাদনা করা যায়।',
  'expenses.error.NOT_AUTHORIZED_EDITOR': 'শুধু নিজের তৈরি ব্যয় সম্পাদনা করতে পারবেন।',
  'expenses.error.INVALID_DATE_RANGE': 'সঠিক তারিখ পরিসীমা বাছুন।',
  'expenses.error.EXPENSE_NOT_DRAFT': 'শুধু খসড়া ব্যয় জমা দেওয়া যায়।',
  'expenses.error.EXPENSE_ALREADY_APPROVED': 'এই ব্যয় ইতিমধ্যে অনুমোদিত।',
  'expenses.error.EXPENSE_ALREADY_REJECTED': 'এই ব্যয় ইতিমধ্যে প্রত্যাখ্যাত।',
  'expenses.error.EXPENSE_NOT_PENDING': 'এই ব্যয়টি অনুমোদনের অপেক্ষায় নেই।',
  'expenses.error.NOT_AUTHORIZED_APPROVER': 'এই ধাপে আপনি অনুমোদন করতে পারবেন না।',
  'expenses.error.SELF_APPROVAL_NOT_ALLOWED': 'নিজের ব্যয় নিজে অনুমোদন করতে পারবেন না।',
  'expenses.error.REJECTION_REASON_REQUIRED': 'প্রত্যাখ্যানের কারণ আবশ্যক।',
  'expenses.error.EXPENSE_NOT_FOUND': 'এই ব্যয়টি আর নেই।',
  'expenses.error.AMOUNT_INVALID': 'সঠিক পরিমাণ দিন।',
```

Also fix the three pending-stage Bengali labels so the filter dropdown reads naturally:
`'status.pending_treasurer': 'তহবিলদারের অপেক্ষায়'`, `'status.pending_gs': 'সাধারণ সম্পাদকের অপেক্ষায়'`, `'status.pending_president': 'সভাপতির অপেক্ষায়'`.

- [ ] **Step 4: Run the check**

Run: `npm run check:i18n` (workdir `frontend`)
Expected: PASS — reports 60+ `expenses` keys in each language. (The page still uses old keys; that is fine until Task 6.)

- [ ] **Step 5: Commit**

```bash
git add frontend/lib/i18n.js frontend/scripts/check-i18n.mjs frontend/package.json
git commit -m "feat(i18n): complete expenses namespace in English and Bengali"
```

---

### Task 5: Shared UI additions the expenses page depends on

**Files:**
- Modify: `frontend/components/ui/common.jsx:96-108` (`StatusBadge`), `:227-237` (`EmptyState`), `:239-262` (`StatCard`)

**Interfaces:**
- Produces: `EmptyState({ icon, title, description, action, className })` renders `action`; `StatCard` accepts `tone` values `brand | gold | sky | rose | emerald | amber`; `StatusBadge` falls back to a humanised label instead of a raw `status.*` key.

- [ ] **Step 1: Make `EmptyState` render its action**

```jsx
export function EmptyState({ icon = 'file', title, description, action, className = '' }) {
  return (
    <div className={`empty-state ${className}`}>
      <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-100 text-brand-400">
        <Icon name={icon} className="h-6 w-6" />
      </div>
      <p className="text-sm font-semibold text-brand-900">{title || t('common.noData')}</p>
      {description && <p className="mt-1 max-w-sm text-sm text-brand-500">{description}</p>}
      {action && <div className="mt-4 flex flex-wrap items-center justify-center gap-2">{action}</div>}
    </div>
  );
}
```

Use the existing `.empty-state` stylesheet class; do not add a new one.

- [ ] **Step 2: Add the two `StatCard` tones**

In the `tones` map add `emerald: 'bg-emerald-50 text-emerald-700'` and `amber: 'bg-amber-50 text-amber-700'`.

- [ ] **Step 3: Stop `StatusBadge` printing raw keys**

```jsx
export function StatusBadge({ status }) {
  const safeStatus = status || 'pending';
  const styles = { /* existing map, unchanged */ };
  const key = `status.${safeStatus}`;
  const label = t(key);
  const fallback = safeStatus.replace(/_/g, ' ');
  return (
    <span className={`badge ${styles[safeStatus] || 'badge-slate'}`}>
      {label === key ? fallback : label}
    </span>
  );
}
```

- [ ] **Step 4: Verify the build still compiles**

Run: `npm run build` (workdir `frontend`)
Expected: PASS — build completes; this also proves `EmptyState`/`StatusBadge` call sites are unaffected.

- [ ] **Step 5: Commit**

```bash
git add frontend/components/ui/common.jsx
git commit -m "fix(ui): render empty-state actions and humanise unknown status badges"
```

---

### Task 6: Expenses page — data flow, period switcher, KPIs, filters, table

**Files:**
- Modify: `frontend/app/expenses/page.jsx` (replace the page component; the modal stays until Task 7)

**Interfaces:**
- Consumes: `GET /expenses` + `GET /expenses/summary` (Tasks 1–2), `EmptyState`/`StatCard` additions (Task 5), keys from Task 4.
- Produces: `buildPeriodRange(period, { date, month, year }) -> { startDate, endDate } | {}`; `coarseStatus(status) -> 'draft' | 'pending' | 'approved' | 'rejected'`; `requiredRole(status) -> role | null`; `canActOn(expense, user) -> boolean`.

- [ ] **Step 1: Replace the data layer**

At the top of `frontend/app/expenses/page.jsx` keep the existing imports and add `describeApiError` from `@/lib/useApi` and `useAuthStore`'s `user`. Remove `safeText` entirely.

```jsx
const PENDING_STATUSES = ['pending_treasurer', 'pending_gs', 'pending_president'];
const STATUS_ROLE = {
  pending_treasurer: 'treasurer',
  pending_gs: 'general_secretary',
  pending_president: 'president',
};

function coarseStatus(status) {
  if (PENDING_STATUSES.includes(status)) return 'pending';
  return status;
}

function requiredRole(status) {
  return STATUS_ROLE[status] || null;
}

function canActOn(expense, user) {
  if (!user || !PENDING_STATUSES.includes(expense.status)) return false;
  if (String(expense.createdBy?._id || expense.createdBy) === String(user._id)) return false;
  return user.role === 'super_admin' || user.role === requiredRole(expense.status);
}

function buildPeriodRange(period, { date, month, year }) {
  if (period === 'daily' && date) return { startDate: date, endDate: date };
  if (period === 'monthly' && month) {
    const [y, m] = month.split('-').map(Number);
    const lastDay = new Date(y, m, 0).getDate();
    return { startDate: `${month}-01`, endDate: `${month}-${String(lastDay).padStart(2, '0')}` };
  }
  if (period === 'yearly' && year) return { startDate: `${year}-01-01`, endDate: `${year}-12-31` };
  return {};
}
```

State: `page`, `searchInput`, `search`, `status`, `category`, `period`, `date`, `month`, `year`, plus the existing modal state. Apply search with a 400 ms debounce:

```jsx
useEffect(() => {
  const timer = setTimeout(() => {
    setSearch(searchInput.trim());
    setPage(1);
  }, 400);
  return () => clearTimeout(timer);
}, [searchInput]);
```

Both requests share one memoised filter object:

```jsx
const periodRange = useMemo(
  () => buildPeriodRange(period, { date, month, year }),
  [period, date, month, year],
);

const listParams = useMemo(() => ({
  page, limit: 15,
  search: search || undefined,
  status: status || undefined,
  category: category || undefined,
  ...periodRange,
}), [page, search, status, category, periodRange]);

const summaryParams = useMemo(() => ({
  search: search || undefined,
  status: status || undefined,
  category: category || undefined,
  ...periodRange,
}), [search, status, category, periodRange]);

const { data, loading, error, reload } = useApi('/expenses', listParams, { enabled: isAuthenticated });
const { data: summaryData, reload: reloadSummary } = useApi('/expenses/summary', summaryParams, { enabled: isAuthenticated });
const summary = summaryData?.summary;
const reloadAll = useCallback(() => { reload(); reloadSummary(); }, [reload, reloadSummary]);
```

Remove the old client-side `expenses` filter memo, the `limit: periodFilter === 'all' ? 15 : 100` hack, and the `periodFilter === 'all' && <Pagination …>` condition. Render `<Pagination meta={data?.meta} onPage={setPage} />` unconditionally.

- [ ] **Step 2: Build the period switcher**

One card, tabs left, contextual control right, wrapping only below `sm`:

```jsx
<div className="mb-4 flex flex-col gap-3 rounded-2xl border border-brand-200/80 bg-white px-3 py-2.5 shadow-xs sm:flex-row sm:items-center sm:justify-between">
  <div role="tablist" className="inline-flex items-center gap-0.5 rounded-xl bg-brand-50 p-1">
    {['all', 'daily', 'monthly', 'yearly'].map((id) => (
      <button
        key={id}
        type="button"
        role="tab"
        aria-selected={period === id}
        onClick={() => { setPeriod(id); setPage(1); }}
        className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
          period === id ? 'bg-brand-800 text-white shadow-xs' : 'text-brand-600 hover:bg-brand-100 hover:text-brand-900'
        }`}
      >
        {tr(`expenses.period.${id}`)}
      </button>
    ))}
  </div>
  <div className="flex items-center gap-2">
    {period === 'all' && <span className="text-xs text-brand-500">{tr('expenses.period.allTimeNote')}</span>}
    {period === 'daily' && <input type="date" value={date} onChange={(e) => { setDate(e.target.value); setPage(1); }} className="input w-auto py-1.5 text-xs" aria-label={tr('expenses.period.daily')} />}
    {period === 'monthly' && <input type="month" value={month} onChange={(e) => { setMonth(e.target.value); setPage(1); }} className="input w-auto py-1.5 text-xs" aria-label={tr('expenses.period.monthly')} />}
    {period === 'yearly' && (
      <select value={year} onChange={(e) => { setYear(e.target.value); setPage(1); }} className="input w-auto py-1.5 text-xs" aria-label={tr('expenses.period.yearly')}>
        {yearOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    )}
  </div>
</div>
```

`tr(\`expenses.period.${id}\`)` is a template literal, so the coverage script cannot see it; Task 4 already defines all four keys.

- [ ] **Step 3: Build the four KPI cards**

```jsx
const periodSub = period === 'all'
  ? tr('expenses.period.allLabel')
  : period === 'daily'
    ? tr('expenses.period.dailyLabel', { date: formattedDate })
    : period === 'monthly'
      ? tr('expenses.period.monthlyLabel', { month: formattedMonth })
      : tr('expenses.period.yearlyLabel', { year });

<div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
  <StatCard label={tr('expenses.kpi.totalEntries')} value={formatNumber(summary?.totalEntries || 0)} sub={periodSub} icon="calendar" tone="brand" />
  <StatCard label={tr('expenses.kpi.totalAmount')} value={formatMoney(summary?.totalPaisa || 0)} sub={periodSub} icon="wallet" tone="sky" />
  <StatCard label={tr('expenses.kpi.approvedAmount')} value={formatMoney(summary?.approvedPaisa || 0)} sub={periodSub} icon="check" tone="emerald" />
  <StatCard label={tr('expenses.kpi.pendingCount')} value={formatNumber(summary?.pendingCount || 0)} sub={periodSub} icon="clock" tone="amber" />
</div>
```

Import `formatNumber` and `StatCard` from `@/components/ui/common`. Build `formattedDate` with `formatDate(date)` and `formattedMonth` with `formatDate(`${month}-01`)`.

- [ ] **Step 4: Build the single-row filter bar**

```jsx
<form onSubmit={(e) => e.preventDefault()} className="mb-4 flex flex-col gap-2.5 rounded-2xl border border-brand-200/80 bg-white p-3 shadow-xs lg:flex-row lg:items-center">
  <div className="min-w-0 flex-1">
    <SearchInput value={searchInput} onChange={(e) => setSearchInput(e.target.value)} placeholder={tr('expenses.searchPlaceholder')} className="w-full" />
  </div>
  <div className="flex flex-wrap items-center gap-2.5">
    <div className="w-[calc(50%-5px)] sm:w-44">
      <Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} options={statusOptions} aria-label={tr('expenses.table.status')} />
    </div>
    <div className="w-[calc(50%-5px)] sm:w-44">
      <Select value={category} onChange={(e) => { setCategory(e.target.value); setPage(1); }} options={categoryOptions} aria-label={tr('expenses.table.category')} />
    </div>
    <Button type="button" variant="secondary" onClick={resetFilters} disabled={!hasActiveFilters}>
      {tr('expenses.filter.reset')}
    </Button>
  </div>
</form>
```

`statusOptions` = `[{ value: '', label: tr('expenses.filter.allStatuses') }, ...EXPENSE_STATUS_VALUES.map((value) => ({ value, label: tr(`status.${value}`) }))]` with `EXPENSE_STATUS_VALUES = ['draft','pending_treasurer','pending_gs','pending_president','approved','rejected']` declared as a module constant.
`categoryOptions` = `[{ value: '', label: tr('expenses.filter.allCategories') }, ...categories.map((c) => ({ value: c, label: c }))]`, where `categories = (catData?.items || []).map((item) => item.category)`.

- [ ] **Step 5: Build the table with coarse status + approver**

Columns, all from keys: `expenses.table.expenseNo/date/title/category/amount/payee/status/approver/actions`. Amount header and cells use `text-right`; every other header `class="th"` and cell `class="td"` as today. Status cell:

```jsx
<StatusBadge status={coarseStatus(expense.status)} />
```

Approver cell:

```jsx
{requiredRole(expense.status) ? (
  <span className="badge badge-blue">{tr(`role.${requiredRole(expense.status)}`)}</span>
) : (
  <span className="text-xs text-brand-400">—</span>
)}
```

Actions: Edit for `expense.status === 'draft' || expense.status === 'rejected'` **and** (`user.role === 'super_admin'` or creator); Submit for own drafts; Review for `PENDING_STATUSES.includes(expense.status)`. Labels: `tr('common.edit')`, `tr('expenses.action.submit')`, `tr('approvals.review')`.

- [ ] **Step 6: Localize the empty and error states**

```jsx
<EmptyState
  icon={error ? 'alert' : 'calendar'}
  title={error ? tr('expenses.error.title') : tr('expenses.empty.title')}
  description={error || (hasActiveFilters ? tr('expenses.empty.period') : tr('expenses.empty.hint'))}
  className="p-12"
  action={hasActiveFilters
    ? <Button variant="secondary" onClick={resetFilters}>{tr('expenses.empty.clearFilters')}</Button>
    : <Button variant="primary" onClick={openAdd}><Icon name="plus" className="h-4 w-4" />{tr('expenses.create')}</Button>}
/>
```

- [ ] **Step 7: Verify the build and the key check**

Run: `npm run check:i18n` then `npm run build` (workdir `frontend`)
Expected: both PASS.

- [ ] **Step 8: Commit**

```bash
git add frontend/app/expenses/page.jsx
git commit -m "feat(expenses): server-driven period filters, summary KPIs and localized table"
```

---

### Task 7: Create/edit modal with dynamic categories, paisa conversion and toasts

**Files:**
- Modify: `frontend/app/expenses/page.jsx` (`ExpenseModal`, `openEdit`, `handleSubmit`)

**Interfaces:**
- Consumes: `expenses.*` modal keys, `GET /expenses/categories`, `PATCH /expenses/:id`.
- Produces: `ExpenseModal({ open, onClose, isEditing, form, errors, onChange, categories, submitting, onSubmit })`; `validateExpenseForm(form, tr) -> errors`.

- [ ] **Step 1: Add the validator**

```jsx
function validateExpenseForm(form, tr) {
  const errors = {};
  if (!form.title.trim()) errors.title = tr('expenses.validation.titleRequired');
  if (!form.category.trim()) errors.category = tr('expenses.validation.categoryRequired');
  const amountPaisa = Math.round(Number(form.amount) * 100);
  if (!form.amount || !Number.isFinite(amountPaisa) || amountPaisa <= 0) {
    errors.amount = tr('expenses.validation.amountInvalid');
  }
  return errors;
}
```

Use it in `handleSubmit` in place of the inline `nextErrors` block, and keep the existing `amount: Number(form.amount)` payload.

- [ ] **Step 2: Convert paisa to BDT in edit mode**

In `openEdit`, replace the amount resolution with:

```jsx
amount: expense.amountPaisa != null ? String(expense.amountPaisa / 100) : '',
```

- [ ] **Step 3: Build the category combobox**

Inside `ExpenseModal`, replace the category `Select` with:

```jsx
<Input
  label={tr('expenses.category')}
  list="expense-category-options"
  value={form.category}
  onChange={(e) => onChange({ ...form, category: e.target.value })}
  error={errors.category}
  placeholder={tr('expenses.selectCategory')}
  hint={tr('expenses.form.categoryHint')}
  required
/>
<datalist id="expense-category-options">
  {categories.map((category) => <option key={category} value={category} />)}
</datalist>
```

- [ ] **Step 4: Localize the remaining fields and actions**

- Amount: `label={tr('expenses.form.amountBdt')}`, `inputMode="decimal"`.
- Payment method options: `['cash','bkash','nagad','rocket','bank_transfer'].map((value) => ({ value, label: tr(\`method.${value}\`) }))`.
- Payee: `placeholder={tr('expenses.form.payeePlaceholder')}`.
- Description: `multiline`, `placeholder={tr('expenses.form.descriptionPlaceholder')}`.
- Section title: `tr('expenses.details')`.
- Cancel: `tr('common.cancel')`; submit: `isEditing ? tr('expenses.form.saveChanges') : tr('expenses.form.createSubmit')`; `loadingLabel={tr('common.saving')}`.
- Modal title is passed from the page: `isEditing ? tr('expenses.editTitle') : tr('expenses.create')`.

- [ ] **Step 5: Replace failures with toasts**

```jsx
try {
  if (editingExpense) {
    await apiPatch(`/expenses/${editingExpense._id}`, payload);
    toast.success(tr('expenses.toast.updated'));
  } else {
    await apiPost('/expenses', payload);
    toast.success(tr('expenses.toast.created'));
  }
  closeModal();
  reloadAll();
} catch (requestError) {
  const message = describeExpenseError(requestError, tr);
  setFormErrors({ submit: message });
  toast.error(message);
}
```

Also switch `submitExpense` to `describeExpenseError` + `reloadAll()` and delete every `alert(` call from the file.

- [ ] **Step 6: Verify**

Run: `npm run check:i18n` then `npm run build` (workdir `frontend`)
Expected: both PASS.

- [ ] **Step 7: Commit**

```bash
git add frontend/app/expenses/page.jsx
git commit -m "feat(expenses): dynamic category combobox, BDT edit conversion and localized toasts"
```

---

### Task 8: Review panel (approve/reject) and localized server errors

**Files:**
- Modify: `frontend/app/expenses/page.jsx` (add `ReviewModal`, `describeExpenseError`, review state)

**Interfaces:**
- Consumes: `POST /expenses/:id/approve` (`{ comment? }`), `POST /expenses/:id/reject` (`{ reason }`), `canActOn`.
- Produces: `describeExpenseError(error, tr) -> string`; `ReviewModal({ open, expense, canAct, onClose, onDone })`.

- [ ] **Step 1: Add the error mapper**

```jsx
import { describeApiError } from '@/lib/useApi';

function describeExpenseError(error, tr) {
  const code = error?.code;
  if (code) {
    const key = `expenses.error.${code}`;
    const message = tr(key);
    if (message !== key) return message;
  }
  return describeApiError(error);
}
```

Note: `describeExpenseError` is used in Task 7 — if Task 7 is executed first, create this helper there and leave the rest of Task 8 for now.

- [ ] **Step 2: Build the review modal**

`ReviewModal` shows: title, expense number, date, category, amount, payee, description, status badge (coarse), approver badge (when pending), and `tr('expenses.review.history')` listing `expense.approvals` as `{name} · {role label} · {decision} · {date}` with the comment underneath. When there are none, show `tr('expenses.review.noHistory')`.

When `canAct`: a `Textarea` for the comment (`tr('expenses.review.commentPlaceholder')`) plus Approve/Reject buttons. Reject swaps the field to a required reason (`tr('expenses.review.reasonPlaceholder')`) and blocks submit with `tr('expenses.review.reasonRequired')` when empty. When `!canAct` and the status is pending, show `tr('expenses.review.noAction')`.

```jsx
const approve = async () => {
  try {
    await apiPost(`/expenses/${expense._id}/approve`, { comment: comment.trim() || undefined });
    toast.success(tr('expenses.approvedMsg'));
    onDone();
  } catch (requestError) {
    const message = describeExpenseError(requestError, tr);
    setError(message);
    toast.error(message);
  }
};

const reject = async () => {
  if (!reason.trim()) { setError(tr('expenses.review.reasonRequired')); return; }
  try {
    await apiPost(`/expenses/${expense._id}/reject`, { reason: reason.trim() });
    toast.success(tr('expenses.rejectedMsg'));
    onDone();
  } catch (requestError) {
    const message = describeExpenseError(requestError, tr);
    setError(message);
    toast.error(message);
  }
};
```

- [ ] **Step 3: Wire the row action**

Add `reviewingExpense` state; the Review button sets it and opens the modal; `onDone` closes the modal and calls `reloadAll()`.

- [ ] **Step 4: Verify**

Run: `npm run check:i18n` then `npm run build` (workdir `frontend`)
Expected: both PASS.

- [ ] **Step 5: Commit**

```bash
git add frontend/app/expenses/page.jsx
git commit -m "feat(expenses): add approve/reject review panel with localized errors"
```

---

### Task 9: End-to-end verification

**Files:**
- Create (outside the repo): `%LOCALAPPDATA%\Temp\opencode\expenses-e2e\server.mjs`
- Create (outside the repo): `%LOCALAPPDATA%\Temp\opencode\expenses-e2e\ui.mjs`

**Interfaces:**
- Consumes: everything above.
- Produces: evidence that create → edit → submit → 3-tier approve and Daily/Monthly/Yearly + language switching work with no raw keys.

- [ ] **Step 1: Run the backend suite**

Run: `npm test` (workdir `backend`)
Expected: PASS, including `tests/expenses.test.js`.

- [ ] **Step 2: Run the i18n coverage check and the production build**

Run: `npm run check:i18n` then `npm run build` (workdir `frontend`)
Expected: both PASS. Record the `expenses` key count printed by the check.

- [ ] **Step 3: Start an isolated backend on in-memory Mongo**

Set `MAIL_ENABLED=false`, `NODE_ENV=test`, `MONGODB_URI` unused (never connect to it), then in `server.mjs`: import `../app` via absolute `file:///C:/software/shomiti/backend/src/app.js`, start `MongoMemoryReplSet`, `mongoose.connect`, seed roles/users (`super_admin`, `treasurer`, `general_secretary`, `president`, password `Expense@12345`), call `ensureChartOfAccounts()`, insert 40 expenses spread over three months with mixed statuses via `Expense.collection.insertMany`, then `app.listen(4001)`. Print `ready` on success.

- [ ] **Step 4: Start the frontend against it**

Run: `$env:NEXT_PUBLIC_API_URL='http://localhost:4001/api'; npm run dev` (workdir `frontend`)
Expected: `Ready on http://localhost:3000`.

- [ ] **Step 5: Drive the browser**

In a temp directory run `npm init -y && npm i playwright-core`, then `ui.mjs` launches the installed Chrome
(`C:\Program Files\Google\Chrome\Application\chrome.exe`) headless and:
1. logs in as `treasurer`, lands on `/expenses`, asserts the KPI values equal `GET /expenses/summary`;
2. switches Daily → today, Monthly → current month, Yearly → current year, asserting the request URL carries
   `startDate`/`endDate` and the table stays paginated;
3. creates an expense, edits its amount, submits it for approval, and asserts both toasts appear;
4. logs in as treasurer → approve, `general_secretary` → approve, `president` → approve, and asserts the badge
   reaches `approved`;
5. switches to Bengali via `localStorage.setItem('shomiti.lang','bn')` + the `languagechange` event, then
   asserts the page contains Bengali KPI labels and that `document.body.innerText` matches neither
   `/expenses\.[a-z]/i` nor `/\{[a-zA-Z]+\}/`;
6. fails on any `console` error or `pageerror`.

- [ ] **Step 6: Report and clean up**

Kill both servers, delete the temp scripts, and report: backend test counts, i18n key count, build result, and
each E2E assertion with its observed value. If the browser step cannot run in this environment, say exactly
which steps were verified another way and do not claim the browser checks passed.

---

## Self-Review

- **Spec coverage:** date filtering (T1), summary KPIs (T2), edit path (T3), i18n namespace + parity (T4),
  EmptyState/StatusBadge (T5), period switcher/KPIs/filters/table (T6), modal + categories + paisa (T7),
  review panel + error mapping (T8), verification (T9). Approve/reject endpoints already exist; no task
  re-implements them.
- **Type consistency:** `buildExpenseFilter`, `getExpenseSummary` → `{totalEntries,totalPaisa,approvedPaisa,pendingCount}`,
  `updateExpense` → `Expense`, `buildPeriodRange` → `{startDate,endDate}`, `coarseStatus`, `requiredRole`,
  `canActOn`, `validateExpenseForm`, `describeExpenseError` are named identically wherever reused.
- **Review Focus tests:** last-day ranges (T1), stale approvals after reject (T3), foreign draft edit (T3),
  empty-category creation (T7 combobox + T9 step 5), Bengali interpolation (T4 parity + T9 step 5).
