# Historical Monthly Savings Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a configurable savings start month, staff backdated monthly entries with audited late-fee waivers, and full EN/BN UI, without letting members backdate or pay past months online.

**Architecture:** The start month is a settings field consumed by the single monthly-state builder, so every reader agrees. A waiver is a first-class field on `SavingsDue` that all five late-fee writers respect. Historical business dates flow through `paySavingsDue` → `applyPosting` → `postJournal` as explicit internal options, while document numbers and `createdAt` stay at recording time. Staff-only behaviour is permission-gated, and member payment of past periods is rejected in the service.

**Tech Stack:** Node 20, Express 5, Mongoose 9, MongoDB, Node's built-in test runner + `mongodb-memory-server` + `supertest`, Next.js (App Router), React, Tailwind, plain JavaScript (`.js`/`.jsx`), custom `tr()` i18n.

**Spec:** `docs/superpowers/specs/2026-12-11-historical-monthly-savings-design.md`

## Global Constraints

- Plain JavaScript only — `.js`/`.jsx`, ES modules. No TypeScript, no new dependencies.
- Money is integer paisa. Convert to taka only at the UI/PDF edge.
- Calendar decisions (current month, due dates, historical dates) use Asia/Dhaka.
- Every user-visible string goes through `tr()` and must exist in **both** the `en` and `bn` objects in `frontend/lib/i18n.js`. No raw keys.
- Authorization is permission-based. Do not add role-name checks for new behaviour. The one exception is the existing member-only payment endpoints.
- `authenticate` (backend/src/middleware/auth.js:33-39) always attaches `req.user.permissions` as an array, resolved from the assigned `Role`. A service-level check may treat a missing `permissions` array as an internal/system caller; routes must still use `requirePermission`. Do not make a route trust a service-level check for authorization.
- New staff routes must be registered **below** `router.use(requireStaff)` in `backend/src/routes/savings.routes.js:96`.
- Do not change half-yearly or one-time due generation, dashboard totals, report exports, or cash/bank approval mechanics.
- Tests: `cd backend && node --test tests/<file>.test.js` for one file; `cd backend && npm test` for all. Frontend verification: `cd frontend && npm run build`.
- Commit after every task with the message shown in that task.

## Review Focus

1. **A member opens My Dues after the start month is saved.** They must see past months with amounts and status but no Pay action, and a forced request must fail cleanly with `HISTORICAL_PAYMENT_STAFF_ONLY` without creating a due row.
2. **A staff member waives a fee, then any staff dues page loads.** That page runs `refreshOverdueDues` + `removeObsoleteMonthlyDues`. The zero fee and the row itself must survive, and a later payment must not re-add the fee.
3. **A historical cash/bank entry sits pending, then is approved.** `Payment.paidAt`, the ledger entry date and `SavingsDue.paidAt` must all be the historical date; the JV number must stay in the current year and `confirmedAt` must be the approval time.
4. **A typo in the start month (future, pre-2000, malformed).** It must be rejected with a clear message and must never generate a multi-thousand-entry period list.
5. **A custom `admin`/`accounts` role logs in.** It must see Savings and Settings in the sidebar, be able to set the start month, and be rejected if it tries to change a principal or rate without `savings.configure`.

---

### Task 1: Settings field, snapshot and validation

**Files:**
- Modify: `backend/src/models/SavingsSettings.js`
- Modify: `backend/src/services/savings-settings.service.js`
- Modify: `backend/src/validators/savings.validator.js:90-123`
- Test: `backend/tests/savings-settings.test.js`

**Interfaces:**
- Consumes: nothing new.
- Produces: `settingsRules(settings)` returns `{ monthlyPrincipalPaisa, halfYearlyPrincipalPaisa, monthlyDueDay, lateFeePercent, savingsStartPeriod, savingsStartConfiguredAt }`.
- Produces: `updateSavingsSettings(payload, actor, req)` accepts `savingsStartPeriod: string | null` and sets `savingsStartConfiguredAt` on the first non-null save.
- Produces: error codes `INVALID_START_PERIOD`, `RATE_CONFIG_PERMISSION_REQUIRED`.

- [ ] **Step 1: Write the failing tests**

Append this `describe` block to `backend/tests/savings-settings.test.js`. Import `AuditLog` and `SavingsSettings` are already imported there.

```js
describe('savings start period', () => {
  const RATE_FIELDS = {
    monthlyPrincipalPaisa: 1200000,
    halfYearlyPrincipalPaisa: 6000000,
    monthlyDueDay: 20,
    lateFeePercent: 5,
  };

  test('first save stores the month and a roster cutoff', async () => {
    const settings = await updateSavingsSettings(
      { ...RATE_FIELDS, savingsStartPeriod: '2025-10' },
      admin,
      null,
    );
    assert.equal(settings.savingsStartPeriod, '2025-10');
    assert.ok(settings.savingsStartConfiguredAt instanceof Date);
  });

  test('changing or re-saving the month keeps the original cutoff', async () => {
    const first = await updateSavingsSettings(
      { ...RATE_FIELDS, savingsStartPeriod: '2025-10' },
      admin,
      null,
    );
    const cutoff = first.savingsStartConfiguredAt.getTime();

    const same = await updateSavingsSettings(
      { savingsStartPeriod: '2025-10' },
      admin,
      null,
    );
    assert.equal(same.savingsStartConfiguredAt.getTime(), cutoff);

    const changed = await updateSavingsSettings(
      { savingsStartPeriod: '2025-01' },
      admin,
      null,
    );
    assert.equal(changed.savingsStartPeriod, '2025-01');
    assert.equal(changed.savingsStartConfiguredAt.getTime(), cutoff);
  });

  test('clearing removes the month and the cutoff; re-setting takes a new cutoff', async () => {
    await updateSavingsSettings(
      { ...RATE_FIELDS, savingsStartPeriod: '2025-10' },
      admin,
      null,
    );
    const cleared = await updateSavingsSettings(
      { savingsStartPeriod: null },
      admin,
      null,
    );
    assert.equal(cleared.savingsStartPeriod, null);
    assert.equal(cleared.savingsStartConfiguredAt, null);

    const again = await updateSavingsSettings(
      { savingsStartPeriod: '2025-11' },
      admin,
      null,
    );
    assert.ok(again.savingsStartConfiguredAt instanceof Date);
  });

  test('rejects malformed, pre-2000 and future months', async () => {
    for (const value of ['2025-13', '25-10', '2025-1', '1999-12', '2999-01']) {
      await assert.rejects(
        () => updateSavingsSettings({ savingsStartPeriod: value }, admin, null),
        (error) => error.code === 'INVALID_START_PERIOD',
        `expected ${value} to be rejected`,
      );
    }
  });

  test('audits the start month before and after', async () => {
    await updateSavingsSettings(
      { ...RATE_FIELDS, savingsStartPeriod: '2025-10' },
      admin,
      null,
    );
    const audit = await AuditLog.findOne({ action: 'savings_settings.updated' })
      .sort({ at: -1 })
      .lean();
    assert.equal(audit.before.savingsStartPeriod, null);
    assert.equal(audit.after.savingsStartPeriod, '2025-10');
    assert.ok(audit.after.savingsStartConfiguredAt);
  });

  test('a manual-entry-only actor may set the month but not a rate', async () => {
    const manualActor = {
      _id: admin._id,
      role: 'custom_manual',
      permissions: ['savings.view', 'savings.manual_entry_all'],
    };
    const settings = await updateSavingsSettings(
      { savingsStartPeriod: '2025-10' },
      manualActor,
      null,
    );
    assert.equal(settings.savingsStartPeriod, '2025-10');

    await assert.rejects(
      () => updateSavingsSettings(
        { ...RATE_FIELDS, savingsStartPeriod: '2025-10' },
        manualActor,
        null,
      ),
      (error) => error.code === 'RATE_CONFIG_PERMISSION_REQUIRED',
    );
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd backend && node --test tests/savings-settings.test.js`
Expected: FAIL — `settings.savingsStartPeriod` is `undefined`, and invalid values are not rejected.

- [ ] **Step 3: Add the model fields**

In `backend/src/models/SavingsSettings.js` add after `lateFeePercent`:

```js
savingsStartPeriod: {
  type: String,
  default: null,
  match: [/^\d{4}-(0[1-9]|1[0-2])$/, 'Start period must use YYYY-MM'],
},
savingsStartConfiguredAt: { type: Date, default: null },
```

- [ ] **Step 4: Extend the settings service**

In `backend/src/services/savings-settings.service.js`:

1. Add `'savingsStartPeriod'` to `EDITABLE_FIELDS`.
2. Add a private `currentDhakaPeriod()` using `Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka', year: 'numeric', month: '2-digit' })` — do **not** import from `monthly-savings.service.js` (that would create an import cycle).
3. In `normalizeUpdates`, handle the field before the `changed.length` check:

```js
if (payload.savingsStartPeriod !== undefined) {
  const raw = payload.savingsStartPeriod;
  if (raw === null || raw === '') {
    updates.savingsStartPeriod = null;
  } else {
    const value = String(raw);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) {
      throw ApiError.badRequest('Start period must use YYYY-MM.', 'INVALID_START_PERIOD');
    }
    if (value < '2000-01') {
      throw ApiError.badRequest('Start period is too far in the past.', 'INVALID_START_PERIOD');
    }
    if (value > currentDhakaPeriod()) {
      throw ApiError.badRequest('Start period cannot be in the future.', 'INVALID_START_PERIOD');
    }
    updates.savingsStartPeriod = value;
  }
}
```

4. At the top of `updateSavingsSettings`, before `Object.assign`, enforce field-level authorization:

```js
const RATE_FIELDS = ['monthlyPrincipalPaisa', 'halfYearlyPrincipalPaisa', 'monthlyDueDay', 'lateFeePercent'];
const permissions = actor?.permissions;
if (
  Array.isArray(permissions)
  && !permissions.includes('savings.configure')
  && RATE_FIELDS.some((field) => payload[field] !== undefined)
) {
  throw ApiError.forbidden(
    'Changing savings rates requires the rate configuration permission.',
    'RATE_CONFIG_PERMISSION_REQUIRED',
  );
}
```

5. After `normalizeUpdates`, apply the snapshot rule:

```js
const hadStart = Boolean(settings.savingsStartPeriod);
const nextStart = updates.savingsStartPeriod;
if (!hadStart && nextStart) {
  updates.savingsStartConfiguredAt = new Date();
} else if (hadStart && nextStart === null) {
  updates.savingsStartConfiguredAt = null;
}
```

Note: `updates.savingsStartPeriod === null` is only present when the caller explicitly clears. A change from one non-null value to another leaves `savingsStartConfiguredAt` untouched.

6. Add both fields to `settingsRules()`.

- [ ] **Step 5: Extend the settings validator**

In `backend/src/validators/savings.validator.js`, inside `updateSavingsSettingsRules`:

```js
body('savingsStartPeriod')
  .optional({ nullable: true })
  .custom((value) => {
    if (value === null || value === '') return true;
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(value))) throw new Error('validation.pattern');
    return true;
  }),
```

Add `'savingsStartPeriod'` to the `fields` array in the `body().custom(...)` rule at line 112 so a payload with only the start month is accepted.

- [ ] **Step 6: Run the tests to verify they pass**

Run: `cd backend && node --test tests/savings-settings.test.js`
Expected: PASS, including the pre-existing tests in that file.

- [ ] **Step 7: Commit**

```bash
git add backend/src/models/SavingsSettings.js backend/src/services/savings-settings.service.js backend/src/validators/savings.validator.js backend/tests/savings-settings.test.js
git commit -m "feat(savings): add configurable savings start period"
```

---

### Task 2: Start-month computation and reminder rules

**Files:**
- Modify: `backend/src/services/monthly-savings.service.js:100-175`
- Modify: `backend/src/services/savings-reminder.service.js:100-110`
- Test: `backend/tests/monthly-savings.test.js`

**Interfaces:**
- Consumes: `settingsRules()` from Task 1.
- Produces: `buildMonthlyState()` result gains `startPeriod`; `joinPeriod` stays as an alias of the same value.
- Produces: each period entry gains `lateFeeWaived: boolean` and `lateFeeWaivedPaisa: number` (used by Task 3).

- [ ] **Step 1: Write the failing tests**

Append to the `monthly savings computation` describe block in `backend/tests/monthly-savings.test.js`:

```js
async function setCreatedAt(memberId, createdAt) {
  await Member.updateOne({ _id: memberId }, { $set: { createdAt } }, { timestamps: false });
}

test('start month applies to a member already on the roster', async () => {
  await updateSavingsSettings({ savingsStartPeriod: '2025-10' }, admin, null);
  const settings = await SavingsSettings.findOne({ key: 'global' });
  const member = await Member.create(
    makeMember({ joinDate: new Date('2026-06-15T00:00:00.000Z') }),
  );
  await setCreatedAt(member._id, new Date(settings.savingsStartConfiguredAt.getTime() - 60_000));

  const state = await getMonthlySavingsState(member._id, { now: NOW });
  assert.equal(state.startPeriod, '2025-10');
  assert.equal(state.joinPeriod, '2025-10');
  assert.equal(state.periods[0].period, '2025-10');
});

test('start month does not apply to a member created after the cutoff', async () => {
  await updateSavingsSettings({ savingsStartPeriod: '2025-10' }, admin, null);
  const settings = await SavingsSettings.findOne({ key: 'global' });
  const member = await Member.create(
    makeMember({ joinDate: new Date('2026-06-15T00:00:00.000Z') }),
  );
  await setCreatedAt(member._id, new Date(settings.savingsStartConfiguredAt.getTime() + 60_000));

  const state = await getMonthlySavingsState(member._id, { now: NOW });
  assert.equal(state.periods[0].period, '2026-06');
});

test('an earlier join date wins over the start month', async () => {
  await updateSavingsSettings({ savingsStartPeriod: '2025-10' }, admin, null);
  const member = await Member.create(
    makeMember({ joinDate: new Date('2025-05-15T00:00:00.000Z') }),
  );

  const state = await getMonthlySavingsState(member._id, { now: NOW });
  assert.equal(state.periods[0].period, '2025-05');
});

test('a start month without a cutoff is ignored', async () => {
  await SavingsSettings.create({ key: 'global', savingsStartPeriod: '2025-10' });
  const member = await Member.create(
    makeMember({ joinDate: new Date('2026-06-15T00:00:00.000Z') }),
  );

  const state = await getMonthlySavingsState(member._id, { now: NOW });
  assert.equal(state.periods[0].period, '2026-06');
});

test('cancelled months are excluded from the payable list', async () => {
  const member = await Member.create(
    makeMember({ joinDate: new Date('2026-10-15T00:00:00.000Z') }),
  );
  await SavingsDue.create({
    dueNo: 'DUE-CANCELLED-1',
    member: member._id,
    savingsType: 'monthly',
    period: '2026-11',
    principalPaisa: 1000000,
    totalDuePaisa: 1000000,
    dueDate: monthlyDueDate('2026-11', 20),
    status: 'cancelled',
    createdBy: admin._id,
  });

  const state = await getMonthlySavingsState(member._id, { now: NOW });
  assert.ok(!state.periods.some((entry) => entry.period === '2026-11'));
});

test('reminders include months from the configured start period', async () => {
  const { runSavingsReminders } = await import('../src/services/savings-reminder.service.js');
  await updateSavingsSettings({ savingsStartPeriod: '2025-10' }, admin, null);
  const settings = await SavingsSettings.findOne({ key: 'global' });
  const member = await Member.create(
    makeMember({ joinDate: new Date('2026-06-15T00:00:00.000Z') }),
  );
  await setCreatedAt(member._id, new Date(settings.savingsStartConfiguredAt.getTime() - 60_000));
  const reminderUser = await User.create({
    name: 'Reminder Member',
    email: `reminder-${Date.now()}@test.local`,
    phone: `018${String(Date.now()).slice(-8)}`,
    role: 'member',
    passwordHash: await hashPassword('Member@12345'),
    isActive: true,
    status: 'active',
    memberId: member._id,
  });

  const result = await runSavingsReminders({ now: NOW });
  assert.ok(result.considered >= 1);

  const notification = await Notification.findOne({
    user: reminderUser._id,
    type: 'savings_reminder',
  }).lean();
  assert.ok(notification, 'expected an in-app reminder');
  assert.ok(
    notification.metadata.periods.some((row) => row.period === '2025-10'),
    'the reminder payload must include historical months',
  );
});
```

Add `import Notification from '../src/models/Notification.js';` to the test file's imports.

The reminder test is deliberately end-to-end: it proves the reminder service uses `settingsRules(settings)` and selects `createdAt`, not just that `buildMonthlyState` works. `tests/helpers/test-env.js` sets `SAVINGS_REMINDERS_ENABLED=true`, `MAIL_TRANSPORT=json` and `SMS_ENABLED=false`, so the run stays offline. It runs after `beforeEach` has cleared members, so only this test's member is considered.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd backend && node --test tests/monthly-savings.test.js`
Expected: FAIL — `state.startPeriod` is `undefined`, and the start-month tests compute from `joinDate`.

- [ ] **Step 3: Implement the start rule**

In `buildMonthlyState`, replace line 111 with:

```js
const joinPeriod = periodOf(member.joinDate || member.createdAt || now);
const currentPeriod = periodOf(now);
let startPeriod = joinPeriod;
if (rules.savingsStartPeriod && rules.savingsStartConfiguredAt) {
  if (joinPeriod < rules.savingsStartPeriod) {
    startPeriod = joinPeriod;
  } else if (member.createdAt && new Date(member.createdAt) <= new Date(rules.savingsStartConfiguredAt)) {
    startPeriod = rules.savingsStartPeriod;
  }
}
if (startPeriod > currentPeriod) startPeriod = currentPeriod;
```

Return `startPeriod` and keep `joinPeriod: startPeriod`.

- [ ] **Step 4: Exclude cancelled rows and expose waiver fields**

In the period loop, change the skip to:

```js
if (dueRow?.status === SAVINGS_DUE_STATUS.PAID || dueRow?.status === SAVINGS_DUE_STATUS.CANCELLED) continue;
const waived = dueRow?.lateFeeWaived === true;
const lateFeePaisa = waived ? 0 : (isOverdue ? Math.round(principalPaisa * lateFeePercent / 100) : 0);
```

Add to the pushed entry:

```js
lateFeeWaived: waived,
lateFeeWaivedPaisa: waived ? Number(dueRow?.lateFeeWaivedPaisa || 0) : 0,
```

- [ ] **Step 5: Fix the reminder caller**

In `backend/src/services/savings-reminder.service.js`:

1. Add a static import next to the other service imports:
```js
import { getSavingsSettings, settingsRules } from './savings-settings.service.js';
```
2. Replace the dynamic import and the partial rules object (lines 99-104) with:
```js
const settings = await getSavingsSettings();
const effectiveRules = settingsRules(settings);
```
3. Add `createdAt` to the member select at line 109:
```js
.select('_id code fullName fullNameBn phone email joinDate userId createdAt')
```

There is no import cycle: `savings-settings.service.js` only imports the settings model, `ApiError`, and `writeAudit`.

- [ ] **Step 6: Run the tests to verify they pass**

Run: `cd backend && node --test tests/monthly-savings.test.js`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add backend/src/services/monthly-savings.service.js backend/src/services/savings-reminder.service.js backend/tests/monthly-savings.test.js
git commit -m "feat(savings): compute monthly dues from configured start month"
```

---

### Task 3: Waiver integrity across every late-fee writer

**Files:**
- Modify: `backend/src/models/SavingsDue.js`
- Modify: `backend/src/services/monthly-savings.service.js` (`getMonthlySavingsState`, `syncMonthlyDue`, `removeObsoleteMonthlyDues`)
- Modify: `backend/src/services/savings.service.js` (`refreshOverdueDues`, `ensureSavingsDue`, `paySavingsDue`)
- Test: `backend/tests/monthly-savings-waiver.test.js` (new)

**Interfaces:**
- Consumes: period entries from Task 2 (`lateFeeWaived`, `lateFeeWaivedPaisa`).
- Produces: `SavingsDue` fields `lateFeeWaived`, `lateFeeWaivedPaisa`, `lateFeeWaivedBy`, `lateFeeWaivedAt`.
- Produces: a waived due keeps `lateFeePaisa === 0` and `totalDuePaisa === principalPaisa` through `refreshOverdueDues`, `ensureSavingsDue`, `syncMonthlyDue` and `removeObsoleteMonthlyDues`.

- [ ] **Step 1: Write the failing tests**

Create `backend/tests/monthly-savings-waiver.test.js`:

```js
import './helpers/test-env.js';
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import User from '../src/models/User.js';
import Member from '../src/models/Member.js';
import SavingsDue from '../src/models/SavingsDue.js';
import SavingsSettings from '../src/models/SavingsSettings.js';
import {
  getMonthlySavingsState,
  monthlyDueDate,
  syncMonthlyDue,
  removeObsoleteMonthlyDues,
} from '../src/services/monthly-savings.service.js';
import {
  ensureSavingsDue,
  refreshOverdueDues,
} from '../src/services/savings.service.js';
import { hashPassword } from '../src/utils/password.js';

const NOW = new Date('2026-12-10T06:00:00.000Z');
const PERIOD = '2026-10';
const PRINCIPAL = 1000000;
const WAIVED_FEE = 50000;

let mongoServer;
let admin;
let member;
let due;

const makeMember = (overrides = {}) => ({
  code: `SNN-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
  fullName: 'Waiver Test Member',
  nid: String(Date.now()) + Math.floor(Math.random() * 1000),
  phone: `017${String(Math.floor(Math.random() * 100000000)).padStart(8, '0')}`,
  status: 'active',
  ...overrides,
});

before(async () => {
  mongoServer = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });
  await mongoose.connect(mongoServer.getUri());
  admin = await User.create({
    name: 'Waiver Admin',
    email: 'waiver.admin@test.local',
    phone: '01700000777',
    role: 'super_admin',
    passwordHash: await hashPassword('Admin@12345'),
    isActive: true,
    status: 'active',
  });
});

after(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

beforeEach(async () => {
  await Promise.all([
    SavingsDue.deleteMany({}),
    SavingsSettings.deleteMany({}),
    Member.deleteMany({}),
  ]);
  member = await Member.create(makeMember({ joinDate: new Date('2026-10-15T00:00:00.000Z') }));
  due = await SavingsDue.create({
    dueNo: `DUE-WAIVED-${Date.now()}`,
    member: member._id,
    savingsType: 'monthly',
    period: PERIOD,
    principalPaisa: PRINCIPAL,
    lateFeePaisa: 0,
    lateFeePercent: 5,
    totalDuePaisa: PRINCIPAL,
    dueDate: monthlyDueDate(PERIOD, 20),
    // Stored as `due` with a past due date: this is the state refreshOverdueDues
    // and ensureSavingsDue would normally rewrite with a late fee.
    status: 'due',
    lateFeeWaived: true,
    lateFeeWaivedPaisa: WAIVED_FEE,
    lateFeeWaivedBy: admin._id,
    lateFeeWaivedAt: NOW,
    createdBy: admin._id,
  });
});

describe('waived monthly dues', () => {
  test('the computed state reports a zero late fee', async () => {
    const state = await getMonthlySavingsState(member._id, { now: NOW });
    const entry = state.periods.find((row) => row.period === PERIOD);
    assert.equal(entry.lateFeePaisa, 0);
    assert.equal(entry.totalPaisa, PRINCIPAL);
    assert.equal(entry.lateFeeWaived, true);
    assert.equal(entry.lateFeeWaivedPaisa, WAIVED_FEE);
  });

  test('refreshOverdueDues does not re-add the fee', async () => {
    await refreshOverdueDues(NOW, { notify: false });
    const stored = await SavingsDue.findById(due._id);
    assert.equal(stored.lateFeePaisa, 0);
    assert.equal(stored.totalDuePaisa, PRINCIPAL);
    assert.equal(stored.lateFeeWaived, true);
  });

  test('ensureSavingsDue does not re-add the fee', async () => {
    await ensureSavingsDue(member._id, 'monthly', PERIOD, admin, null, { notify: false });
    const stored = await SavingsDue.findById(due._id);
    assert.equal(stored.lateFeePaisa, 0);
    assert.equal(stored.totalDuePaisa, PRINCIPAL);
  });

  test('syncMonthlyDue keeps the zero fee and the waiver flag', async () => {
    const synced = await syncMonthlyDue(member._id, PERIOD, admin, null, { now: NOW });
    assert.equal(synced.lateFeePaisa, 0);
    assert.equal(synced.totalDuePaisa, PRINCIPAL);
    assert.equal(synced.lateFeeWaived, true);
  });

  test('cleanup does not delete the waived row', async () => {
    await removeObsoleteMonthlyDues();
    const stored = await SavingsDue.findById(due._id);
    assert.ok(stored);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd backend && node --test tests/monthly-savings-waiver.test.js`
Expected: FAIL — the state shows a 50,000 late fee, `refreshOverdueDues`/`ensureSavingsDue` rewrite it, and cleanup deletes the row.

- [ ] **Step 3: Add the model fields**

In `backend/src/models/SavingsDue.js` after `paidAt`:

```js
lateFeeWaived: { type: Boolean, default: false, index: true },
lateFeeWaivedPaisa: { type: Number, default: 0, min: 0 },
lateFeeWaivedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
lateFeeWaivedAt: Date,
```

- [ ] **Step 4: Include the waiver in the state query**

In `getMonthlySavingsState`, change the select to:

```js
.select('period status dueNo lateFeeWaived lateFeeWaivedPaisa')
```

- [ ] **Step 5: Make `syncMonthlyDue` waiver-aware**

The function already gets the fee from the period entry (which is 0 when waived after Task 2). Add `lateFeeWaived: false` to `$setOnInsert` only — never to `$set`:

```js
$setOnInsert: {
  dueNo: await nextDocNo('DUE', 'savings-due', { date: dueDate }),
  member: memberId,
  savingsType: SAVINGS_TYPES.MONTHLY,
  period,
  lateFeeWaived: false,
  createdBy: actor._id,
},
```

In the `!periodEntry` branch (lines 232-238), after the `PAID` check, add a cancelled check before `PERIOD_NOT_PAYABLE`:

```js
if (existing?.status === SAVINGS_DUE_STATUS.CANCELLED) {
  throw ApiError.conflict('This month has been cancelled.', 'DUE_CANCELLED');
}
```

Keep the existing duplicate-key catch as-is.

- [ ] **Step 6: Protect the other writers**

1. `refreshOverdueDues` query at `savings.service.js:218`: add `lateFeeWaived: { $ne: true }` to the query **and** to each `bulkWrite` `updateOne.filter` (line 239), so a waiver written between the read and the write cannot be overwritten.
2. `ensureSavingsDue` at `:312`: change the condition to `if (existing.lateFeeWaived !== true && existing.status === SAVINGS_DUE_STATUS.DUE && new Date() > existing.dueDate)`.
3. `paySavingsDue` at `:463`: change to `if (due.lateFeeWaived !== true && due.status === SAVINGS_DUE_STATUS.DUE && new Date() > due.dueDate)`.
4. `removeObsoleteMonthlyDues` delete filter: add `lateFeeWaived: { $ne: true }`. Update its doc comment to say it keeps paid, cancelled, waived, and rows with pending payments.

- [ ] **Step 7: Run the tests to verify they pass**

Run: `cd backend && node --test tests/monthly-savings-waiver.test.js`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add backend/src/models/SavingsDue.js backend/src/services/monthly-savings.service.js backend/src/services/savings.service.js backend/tests/monthly-savings-waiver.test.js
git commit -m "feat(savings): preserve waived late fees across all writers"
```

---

### Task 4: Historical business dates through payment, ledger and receipt

**Files:**
- Create: `backend/src/utils/dhaka-date.js`
- Modify: `backend/src/services/savings.service.js` (`paySavingsDue`, `verifyPayment`, `applyPosting`)
- Modify: `backend/src/services/ledger.service.js` (`postJournal`)
- Modify: `backend/src/services/receipt.service.js`
- Test: `backend/tests/dhaka-date.test.js` (new)
- Test: `backend/tests/monthly-savings-dates.test.js` (new)

**Interfaces:**
- Produces: `parseDhakaDateInput(value) -> Date` (throws `ApiError` with `INVALID_PAYMENT_DATE`).
- Produces: `dhakaCalendarDate(value) -> 'YYYY-MM-DD'`.
- Produces: `paySavingsDue(dueId, payload, actor, req, { idempotencyKey, paidAt })`.
- Produces: `applyPosting({ txn, actor, session, effectiveDate })`.
- Produces: `postJournal({..., date, numberingDate })`.

- [ ] **Step 1: Write the failing date-helper tests**

Create `backend/tests/dhaka-date.test.js`:

```js
import './helpers/test-env.js';
import { test } from 'node:test';
import assert from 'node:assert';
import { parseDhakaDateInput, dhakaCalendarDate } from '../src/utils/dhaka-date.js';

test('date-only values become noon Dhaka', () => {
  const date = parseDhakaDateInput('2025-11-18');
  assert.equal(date.toISOString(), '2025-11-18T06:00:00.000Z');
});

test('datetime without an offset is Dhaka wall time', () => {
  const date = parseDhakaDateInput('2025-11-18T10:30');
  assert.equal(date.toISOString(), '2025-11-18T04:30:00.000Z');
});

test('ISO strings with an offset are kept as that instant', () => {
  const date = parseDhakaDateInput('2025-11-18T04:30:00.000Z');
  assert.equal(date.toISOString(), '2025-11-18T04:30:00.000Z');
});

test('invalid values are rejected with INVALID_PAYMENT_DATE', () => {
  assert.throws(
    () => parseDhakaDateInput('18/11/2025'),
    (error) => error.code === 'INVALID_PAYMENT_DATE',
  );
});

test('dhakaCalendarDate uses the Dhaka calendar day', () => {
  assert.equal(
    dhakaCalendarDate(new Date('2025-11-18T20:00:00.000Z')),
    '2025-11-19',
  );
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd backend && node --test tests/dhaka-date.test.js`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement the helper**

Create `backend/src/utils/dhaka-date.js`. It must:

- Match `/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/` first → build `new Date(`${value}T12:00:00+06:00`)`.
- Otherwise, if the value matches `/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/` (no `Z`/offset) → append `+06:00` before parsing.
- Otherwise parse with `new Date(value)` and accept it only if `!Number.isNaN(date.getTime())`.
- On any failure throw `ApiError.badRequest('Invalid payment date.', 'INVALID_PAYMENT_DATE')`.
- `dhakaCalendarDate(date)` returns `YYYY-MM-DD` from `Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka', ... })`.

- [ ] **Step 4: Write the failing pipeline tests**

Create `backend/tests/monthly-savings-dates.test.js`. Reuse the setup pattern from `backend/tests/monthly-savings-payment.test.js` (chart of accounts, active member, active `SavingsAccount`, admin). The test body:

```js
const PAST_DATE = new Date('2025-11-18T06:00:00.000Z');
const PERIOD = '2025-11';

test('a historical paidAt lands on payment, due, transaction and journal', async () => {
  const due = await SavingsDue.create({
    dueNo: `DUE-DATE-${Date.now()}`,
    member: member._id,
    savingsType: 'monthly',
    period: PERIOD,
    principalPaisa: 1000000,
    lateFeePaisa: 0,
    lateFeePercent: 5,
    totalDuePaisa: 1000000,
    dueDate: monthlyDueDate(PERIOD, 20),
    status: 'overdue',
    createdBy: admin._id,
  });

  const result = await paySavingsDue(
    due._id,
    { amount: 10000, method: 'bkash' },
    admin,
    null,
    { paidAt: PAST_DATE },
  );

  assert.equal(result.payment.paidAt.toISOString(), PAST_DATE.toISOString());
  const storedDue = await SavingsDue.findById(due._id);
  assert.equal(storedDue.paidAt.toISOString(), PAST_DATE.toISOString());
  const txn = await SavingsTransaction.findById(result.transaction._id);
  assert.equal(txn.postedAt.toISOString(), PAST_DATE.toISOString());
  const entry = await JournalEntry.findOne({ sourceId: txn._id });
  assert.equal(entry.date.toISOString(), PAST_DATE.toISOString());
  assert.ok(entry.entryNo.startsWith(`JV-${new Date().getFullYear()}-`));
});

test('a pending cash entry keeps the historical date through approval', async () => {
  const due = await SavingsDue.create({ /* same shape */ });

  const result = await paySavingsDue(
    due._id,
    { amount: 10000, method: 'cash' },
    admin,
    null,
    { paidAt: PAST_DATE },
  );
  assert.equal(result.payment.paidAt.toISOString(), PAST_DATE.toISOString());

  await verifyPayment(result.payment._id, { approved: true }, admin, null);
  const storedDue = await SavingsDue.findById(due._id);
  assert.equal(storedDue.paidAt.toISOString(), PAST_DATE.toISOString());
  const txn = await SavingsTransaction.findOne({ payment: result.payment._id });
  assert.equal(txn.postedAt.toISOString(), PAST_DATE.toISOString());
  const entry = await JournalEntry.findOne({ sourceId: txn._id });
  assert.equal(entry.date.toISOString(), PAST_DATE.toISOString());
});
```

- [ ] **Step 5: Run to verify it fails**

Run: `cd backend && node --test tests/monthly-savings-dates.test.js`
Expected: FAIL — `paidAt` is the current time and the journal date is today.

- [ ] **Step 6: Implement the pipeline**

1. `paySavingsDue(dueId, payload, actor, req, { idempotencyKey, paidAt } = {})`:
   - `const businessDate = paidAt || nowInDhaka();`
   - Immediate payment doc: `paidAt: businessDate`.
   - Pending cash/bank: `paidAt: paidAt || undefined`.
   - Immediate transaction: `postedAt: businessDate`.
   - Immediate due: `due.paidAt = businessDate`.
   - Immediate posting: `applyPosting({ txn, actor, session, effectiveDate: businessDate })`.
   - Keep all `nextDocNo(... { date: nowInDhaka() })` calls unchanged.
2. `verifyPayment`:
   - `const effectiveDate = pmt.paidAt || nowInDhaka();`
   - `pmt.paidAt = effectiveDate;`
   - `applyPosting({ txn, actor, session, effectiveDate });`
   - `due.paidAt = effectiveDate;`
3. `applyPosting({ txn, actor, session, effectiveDate = nowInDhaka() })`:
   - `txn.postedAt = effectiveDate;`
   - `postJournal({ ..., date: effectiveDate, numberingDate: new Date() })`.
   - Keep the existing `payment.paidAt = payment.paidAt || nowInDhaka()` fallback at the end of `applyPosting`. Immediate and verified payments already carry the historical date, so the fallback only fills genuinely missing values.
4. `postJournal` gains `numberingDate = date`; `nextDocNo('JV', 'journal-entry', { date: numberingDate })` while `entry.date` keeps `date`.
5. Receipt: after the table at `receipt.service.js:200`, if `due.lateFeeWaived === true`, add:

```js
doc.moveDown(0.5);
doc.fontSize(9).fillColor('#8a6d3b').text('Late fee waived — historical migration entry.');
```

- [ ] **Step 7: Run the tests to verify they pass**

Run: `cd backend && node --test tests/dhaka-date.test.js tests/monthly-savings-dates.test.js`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add backend/src/utils/dhaka-date.js backend/src/services/savings.service.js backend/src/services/ledger.service.js backend/src/services/receipt.service.js backend/tests/dhaka-date.test.js backend/tests/monthly-savings-dates.test.js
git commit -m "feat(savings): carry historical payment dates through ledger and receipt"
```

---

### Task 5: Manual entry — monthly sync, waiver write, backdate option

**Files:**
- Modify: `backend/src/services/savings.service.js:919-1030`
- Modify: `backend/src/validators/savings.validator.js:156-173`
- Test: `backend/tests/monthly-savings-manual-entry.test.js` (new)

**Interfaces:**
- Consumes: `syncMonthlyDue()` from Task 2, waiver fields from Task 3, `parseDhakaDateInput`/`paidAt` option from Task 4.
- Produces: `createManualSavingsEntry(payload, actor, req, { idempotencyKey })` where `payload` is `{ memberId, savingsType, period, method, paidAt?, waiveLateFee?, amount?, isCustomAmount?, providerRef?, senderNumber?, bankName?, note? }`.
- Produces: audit action `savings.late_fee_waived`.

- [ ] **Step 1: Write the failing tests**

Create `backend/tests/monthly-savings-manual-entry.test.js` with the standard setup (MongoMemoryReplSet, `ensureChartOfAccounts`, admin, member with `joinDate` two months ago, active `SavingsAccount`). Import `createManualSavingsEntry` and `AuditLog`. Helpers:

```js
import { periodOf } from '../src/services/monthly-savings.service.js';

function shiftPeriod(period, delta) {
  const [year, month] = period.split('-').map(Number);
  const index = year * 12 + (month - 1) + delta;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
}

const CURRENT = periodOf(new Date());
const PAST = shiftPeriod(CURRENT, -2);
const PAST_DATE = `${PAST}-15`;

// `authenticate` attaches permissions to req.user; service tests that exercise a
// waiver must supply the same shape explicitly. Assigned in before().
let staffActor;
```

In `before`, after `admin` is created, add:

```js
staffActor = {
  ...admin.toObject(),
  permissions: ['savings.manual_entry_all', 'savings.configure'],
};
```

Tests:

```js
test('a monthly entry ignores amount and records the principal when waived', async () => {
  const before = await AuditLog.countDocuments({ action: 'savings.late_fee_waived' });
  const result = await createManualSavingsEntry({
    memberId: String(member._id),
    savingsType: 'monthly',
    period: PAST,
    amount: 1,
    isCustomAmount: true,
    method: 'bkash',
    paidAt: PAST_DATE,
    waiveLateFee: true,
  }, staffActor, null);

  assert.equal(result.due.lateFeePaisa, 0);
  assert.equal(result.due.lateFeeWaived, true);
  assert.equal(result.due.lateFeeWaivedPaisa, 50000);
  assert.equal(result.payment.amountPaisa, 1000000);
  assert.equal(await AuditLog.countDocuments({ action: 'savings.late_fee_waived' }), before + 1);

  const audit = await AuditLog.findOne({ action: 'savings.manual_entry_created' }).sort({ at: -1 }).lean();
  assert.equal(audit.after.waiveLateFee, true);
  assert.equal(audit.after.lateFeeWaivedPaisa, 50000);
  assert.equal(audit.after.period, PAST);
  assert.equal(audit.after.paidAt, PAST_DATE);
});

test('a monthly entry without a waiver pays principal plus late fee', async () => {
  const result = await createManualSavingsEntry({
    memberId: String(member._id),
    savingsType: 'monthly',
    period: PAST,
    method: 'bkash',
    paidAt: PAST_DATE,
  }, admin, null);
  assert.equal(result.due.lateFeeWaived, false);
  assert.equal(result.payment.amountPaisa, 1050000);
});

test('a waiver on a non-monthly entry is rejected', async () => {
  await assert.rejects(
    () => createManualSavingsEntry({
      memberId: String(member._id),
      savingsType: 'half_yearly',
      period: '2026-H1',
      amount: 50000,
      method: 'cash',
      waiveLateFee: true,
    }, admin, null),
    (error) => error.code === 'WAIVER_NOT_ALLOWED',
  );
});

test('a future payment date is rejected', async () => {
  await assert.rejects(
    () => createManualSavingsEntry({
      memberId: String(member._id),
      savingsType: 'monthly',
      period: PAST,
      method: 'cash',
      paidAt: `${shiftPeriod(CURRENT, 1)}-15`,
    }, admin, null),
    (error) => error.code === 'INVALID_PAYMENT_DATE',
  );
});

test('a payment date before the period is rejected', async () => {
  await assert.rejects(
    () => createManualSavingsEntry({
      memberId: String(member._id),
      savingsType: 'monthly',
      period: PAST,
      method: 'cash',
      paidAt: `${shiftPeriod(PAST, -1)}-28`,
    }, admin, null),
    (error) => error.code === 'INVALID_PAYMENT_DATE',
  );
});

test('an already-paid month is rejected', async () => {
  await createManualSavingsEntry({
    memberId: String(member._id),
    savingsType: 'monthly',
    period: PAST,
    method: 'bkash',
  }, admin, null);
  await assert.rejects(
    () => createManualSavingsEntry({
      memberId: String(member._id),
      savingsType: 'monthly',
      period: PAST,
      method: 'bkash',
    }, admin, null),
    (error) => error.code === 'DUE_ALREADY_PAID',
  );
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd backend && node --test tests/monthly-savings-manual-entry.test.js`
Expected: FAIL — the custom amount 1 is used, no waiver is applied, and no waiver audit exists.

- [ ] **Step 3: Implement the monthly path**

In `createManualSavingsEntry`:

1. Add `import { parseDhakaDateInput, dhakaCalendarDate } from '../utils/dhaka-date.js';` to `savings.service.js`. Then replace the `paidAt` handling at the top:

```js
const parsedPaidAt = paidAt ? parseDhakaDateInput(paidAt) : null;
if (parsedPaidAt) {
  const today = dhakaCalendarDate(new Date());
  const inputDay = dhakaCalendarDate(parsedPaidAt);
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(String(paidAt));
  if ((dateOnly && inputDay > today) || (!dateOnly && parsedPaidAt > new Date())) {
    throw ApiError.badRequest('Payment date cannot be in the future.', 'INVALID_PAYMENT_DATE');
  }
}
```

2. Branch on the savings type before the existing `SavingsDue.findOne` block:

```js
let due;
if (savingsType === SAVINGS_TYPES.MONTHLY) {
  if (parsedPaidAt && dhakaCalendarDate(parsedPaidAt).slice(0, 7) < period) {
    throw ApiError.badRequest('Payment date cannot be before the savings month.', 'INVALID_PAYMENT_DATE');
  }
  due = await syncMonthlyDue(memberId, period, actor, req);
  if (waiveLateFee) {
    if (!(actor?.permissions || []).includes('savings.manual_entry_all')) {
      throw ApiError.forbidden('Waiving a late fee requires manual entry permission.', 'WAIVER_NOT_ALLOWED');
    }
    if (due.lateFeePaisa > 0) {
      const waivedPaisa = due.lateFeePaisa;
      due.lateFeePaisa = 0;
      due.totalDuePaisa = due.principalPaisa;
      due.lateFeeWaived = true;
      due.lateFeeWaivedPaisa = waivedPaisa;
      due.lateFeeWaivedBy = actor._id;
      due.lateFeeWaivedAt = new Date();
      await due.save();
      await writeAudit({
        actor: actor._id,
        action: 'savings.late_fee_waived',
        entityType: 'SavingsDue',
        entityId: due._id,
        after: {
          member: String(due.member),
          period: due.period,
          dueNo: due.dueNo,
          lateFeeWaivedPaisa: waivedPaisa,
          lateFeePercent: due.lateFeePercent,
          waivedBy: actor._id,
        },
        req,
      });
    }
  }
} else {
  if (waiveLateFee) {
    throw ApiError.badRequest('Late fees can only be waived on monthly savings.', 'WAIVER_NOT_ALLOWED');
  }
  // existing create/find block for half_yearly and one_time
}
```

3. Keep the existing busy checks (`DUE_ALREADY_PAID`, `DUPLICATE_PENDING_ENTRY`) for the non-monthly branch; `syncMonthlyDue` already handles them for monthly.
3a. The waiver permission check reads `actor.permissions`, which `authenticate` always provides. New waiver tests pass the `staffActor` defined in Step 1; non-waiver tests can keep using the raw `admin` document because the check is only reached inside the `waiveLateFee` branch.

4. Call `paySavingsDue` with the internal option and no `paidAt` in the payload:

```js
const result = await paySavingsDue(
  due._id,
  {
    amount: due.totalDuePaisa / 100,
    method,
    providerRef,
    senderNumber,
    bankName,
    note: note || 'Manual savings entry',
  },
  actor,
  req,
  { idempotencyKey, paidAt: parsedPaidAt || undefined },
);
```

5. Extend the `savings.manual_entry_created` audit `after` object:

```js
paidAt: paidAt || null,
waiveLateFee: Boolean(waiveLateFee),
lateFeeWaivedPaisa: due.lateFeeWaived ? due.lateFeeWaivedPaisa : 0,
period: due.period,
```

- [ ] **Step 4: Update the validator**

In `createManualEntryRules` (`savings.validator.js:156`):

- `body('period').trim().isLength({ min: 1, max: 20 })` stays.
- Replace the required `amount` rule with an optional custom rule, then add a body custom rule:

```js
body('amount').optional({ values: 'falsy' }).custom((value) => {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('validation.amount');
  return true;
}),
body('waiveLateFee').optional().isBoolean().toBoolean(),
body('isCustomAmount').optional().isBoolean().toBoolean(),
body().custom((_value, { req }) => {
  if (req.body.savingsType === 'monthly') {
    if (req.body.isCustomAmount === true) throw new Error('validation.enum');
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(req.body.period || ''))) {
      throw new Error('validation.pattern');
    }
    return true;
  }
  if (!req.body.amount) throw new Error('validation.required');
  return true;
}),
```

Remove the old duplicate `isCustomAmount` rule.

- [ ] **Step 5: Run the tests to verify they pass**

Run: `cd backend && node --test tests/monthly-savings-manual-entry.test.js`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add backend/src/services/savings.service.js backend/src/validators/savings.validator.js backend/tests/monthly-savings-manual-entry.test.js
git commit -m "feat(savings): backdated manual entries with audited late-fee waiver"
```

---

### Task 6: Permissions, staff endpoint, and member past-month guard

**Files:**
- Modify: `backend/src/routes/savings.routes.js`
- Modify: `backend/src/controllers/savings.controller.js`
- Modify: `backend/src/validators/savings.validator.js`
- Modify: `backend/src/services/savings.service.js` (`paySavingsDue`)
- Modify: `backend/src/services/monthly-savings.service.js` (`payMonthlySaving`)
- Test: `backend/tests/monthly-savings-api.test.js`

**Interfaces:**
- Consumes: everything from Tasks 1-5.
- Produces: `GET /api/savings/members/:memberId/monthly` → `{ success: true, data: { monthly } }`.
- Produces: settings GET/PATCH behind `savings.configure` OR `savings.manual_entry_all`.
- Produces: error `HISTORICAL_PAYMENT_STAFF_ONLY`.

- [ ] **Step 1: Seed roles and write the failing API tests**

In `backend/tests/monthly-savings-api.test.js` add:

```js
import Role from '../src/models/Role.js';
import { DEFAULT_SYSTEM_ROLES } from '../src/config/constants.js';
import { periodOf } from '../src/services/monthly-savings.service.js';
```

In `before`, after connecting and before creating the admin user, seed the system roles and the two custom roles:

```js
await Role.create(DEFAULT_SYSTEM_ROLES);
await Role.create({
  name: 'custom_manual',
  description: 'Manual savings entries only',
  isSystemLocked: false,
  permissions: ['savings.view', 'savings.manual_entry_all'],
});
await Role.create({
  name: 'custom_configure',
  description: 'Savings rate configuration',
  isSystemLocked: false,
  permissions: ['savings.view', 'savings.configure'],
});

const manualUser = await User.create({
  name: 'Manual Staff',
  email: 'manual.staff@test.local',
  phone: '01700000601',
  role: 'custom_manual',
  passwordHash: await hashPassword('Staff@12345'),
  isActive: true,
  status: 'active',
});
manualStaffToken = signAccessToken(manualUser);

const configureUser = await User.create({
  name: 'Configure Staff',
  email: 'configure.staff@test.local',
  phone: '01700000602',
  role: 'custom_configure',
  passwordHash: await hashPassword('Staff@12345'),
  isActive: true,
  status: 'active',
});
configureStaffToken = signAccessToken(configureUser);
```

Declare the new token variables at the top.

Tests:

```js
test('GET /api/savings/members/:id/monthly returns the historical list for staff', async () => {
  const res = await withAuth(
    request(app).get(`/api/savings/members/${member._id}/monthly`),
    manualStaffToken,
  );
  assert.equal(res.status, 200);
  assert.ok(Array.isArray(res.body.data.monthly.periods));
  assert.ok(res.body.data.monthly.periods.length >= 3);
});

test('a member token cannot read the staff monthly endpoint', async () => {
  const res = await withAuth(
    request(app).get(`/api/savings/members/${member._id}/monthly`),
    memberToken,
  );
  assert.equal(res.status, 403);
});

test('settings are readable with manual-entry permission and writable for the start month', async () => {
  const getRes = await withAuth(request(app).get('/api/savings/settings'), manualStaffToken);
  assert.equal(getRes.status, 200);

  const patchRes = await withAuth(request(app).patch('/api/savings/settings'), manualStaffToken)
    .send({ savingsStartPeriod: '2025-10' });
  assert.equal(patchRes.status, 200);
  assert.equal(patchRes.body.data.settings.savingsStartPeriod, '2025-10');
});

test('manual-entry permission cannot change a rate', async () => {
  const res = await withAuth(request(app).patch('/api/savings/settings'), manualStaffToken)
    .send({ monthlyPrincipalPaisa: 1200000 });
  assert.equal(res.status, 403);
});

test('configure permission can change a rate', async () => {
  const res = await withAuth(request(app).patch('/api/savings/settings'), configureStaffToken)
    .send({ monthlyPrincipalPaisa: 1200000 });
  assert.equal(res.status, 200);
});

test('a member cannot pay a past monthly period', async () => {
  const past = '2026-10';
  const res = await withAuth(
    request(app).post(`/api/savings/my/months/${past}/pay`),
    memberToken,
  ).field('method', 'bkash').field('amount', '10000');
  assert.equal(res.status, 403);
  assert.equal(res.body.error.code, 'HISTORICAL_PAYMENT_STAFF_ONLY');
  assert.equal(await SavingsDue.countDocuments({ period: past, member: member._id }), 0);
});

test('a member cannot pay a past monthly due by id', async () => {
  const past = '2026-10';
  const due = await SavingsDue.create({
    dueNo: `DUE-GUARD-${Date.now()}`,
    member: member._id,
    savingsType: 'monthly',
    period: past,
    principalPaisa: 1000000,
    totalDuePaisa: 1000000,
    dueDate: new Date('2026-10-20T17:59:59.999Z'),
    status: 'overdue',
    createdBy: admin._id,
  });
  const res = await withAuth(
    request(app).post(`/api/savings/dues/${due._id}/pay`),
    memberToken,
  ).field('method', 'bkash').field('amount', '10000');
  assert.equal(res.status, 403);
  assert.equal(res.body.error.code, 'HISTORICAL_PAYMENT_STAFF_ONLY');
});

test('the current month remains payable by the member', async () => {
  const current = periodOf(new Date());
  const res = await withAuth(
    request(app).post(`/api/savings/my/months/${current}/pay`),
    memberToken,
  ).field('method', 'bkash').field('amount', '10000');
  assert.equal(res.status, 201);
});
```

The `past` period is valid because the fixture member joined `2026-10-15`. If these tests run after 2026-12, use `shiftPeriod(periodOf(new Date()), -2)` instead of the literal. Do that now: define `const PAST_PERIOD = shiftPeriod(periodOf(new Date()), -2);` in the test file and use it in the two guard tests. Keep the current-month test using `periodOf(new Date())`.

- [ ] **Step 2: Run to verify it fails**

Run: `cd backend && node --test tests/monthly-savings-api.test.js`
Expected: FAIL — the monthly endpoint is 404, settings still use `requireRoles`, and member past-month payments succeed.

- [ ] **Step 3: Add the controller and route**

Controller in `backend/src/controllers/savings.controller.js`:

```js
export const memberMonthlyState = asyncHandler(async (req, res) => {
  const monthly = await getMonthlySavingsState(String(req.params.memberId));
  res.json({ success: true, data: { monthly } });
});
```

Router, next to the existing `/members/:memberId/accounts` route:

```js
router.get(
  '/members/:memberId/monthly',
  requirePermission('savings.view', 'savings.manual_entry_all'),
  memberMonthlyStateRules,
  validate,
  savingsController.memberMonthlyState,
);
```

The OR keeps the endpoint usable by staff who can record manual entries but do not hold `savings.view`.

Add `memberMonthlyStateRules` to the imports from the validator. In the validator:

```js
export const memberMonthlyStateRules = [
  param('memberId').isMongoId().withMessage('validation.identifier'),
];
```

(Import `param` from `express-validator` if it is not already imported.)

- [ ] **Step 4: Change the settings route gate**

Replace both settings `requireRoles(ROLES.SUPER_ADMIN, ROLES.TREASURER)` calls with:

```js
requirePermission('savings.configure', 'savings.manual_entry_all'),
```

- [ ] **Step 5: Add the member past-month guard**

In `backend/src/services/savings.service.js`, add a private helper near `nowInDhaka`:

```js
function currentDhakaPeriod() {
  const { year, month } = dhakaDateParts(new Date());
  return `${year}-${String(month).padStart(2, '0')}`;
}

function assertMemberMayPay(due, actor) {
  if (actor?.role !== ROLES.MEMBER) return;
  if (due.savingsType !== SAVINGS_TYPES.MONTHLY) return;
  if (due.period < currentDhakaPeriod()) {
    throw ApiError.forbidden(
      'Past monthly savings can only be recorded by staff.',
      'HISTORICAL_PAYMENT_STAFF_ONLY',
    );
  }
}
```

Call `assertMemberMayPay(due, actor)` in `paySavingsDue` immediately after the ownership check at line 451.

In `backend/src/services/monthly-savings.service.js`, add to `payMonthlySaving` before `syncMonthlyDue`:

```js
if (actor?.role === ROLES.MEMBER && period < periodOf(new Date())) {
  throw ApiError.forbidden(
    'Past monthly savings can only be recorded by staff.',
    'HISTORICAL_PAYMENT_STAFF_ONLY',
  );
}
```

Import `ROLES` in that file.

- [ ] **Step 6: Run the tests to verify they pass**

Run: `cd backend && node --test tests/monthly-savings-api.test.js`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add backend/src/routes/savings.routes.js backend/src/controllers/savings.controller.js backend/src/validators/savings.validator.js backend/src/services/savings.service.js backend/src/services/monthly-savings.service.js backend/tests/monthly-savings-api.test.js
git commit -m "feat(savings): permission-based settings, staff monthly API, past-month guard"
```

---

### Task 7: Navigation permission fallback for custom roles

**Files:**
- Modify: `frontend/lib/navigation.js`
- Modify: `frontend/components/layout/SidebarV2.jsx:16-17`
- Modify: `frontend/components/layout/GlobalSearch.jsx:367`

**Interfaces:**
- Produces: `menuSectionsForRole(role, permissions = [])` and `searchHrefsForRole(role, permissions = [])`.
- Behavior: built-in role names keep exactly today's menu. Any other role sees items flagged `always: true` plus items whose `anyPermission` intersects the supplied permissions.

- [ ] **Step 1: Implement the matcher**

In `frontend/lib/navigation.js`:

```js
function matchesItem(item, builtInRole, permissions) {
  if (item.always) return true;
  if (builtInRole && item.roles?.includes(builtInRole)) return true;
  if (!builtInRole && item.anyPermission?.length) {
    return item.anyPermission.some((permission) => permissions.includes(permission));
  }
  return false;
}

export function menuSectionsForRole(role, permissions = []) {
  const builtInRole = ALL_ROLES.includes(role) ? role : null;
  return NAV_SECTIONS.map(({ items, ...section }) => ({
    ...section,
    items: items
      .filter((item) => matchesItem(item, builtInRole, permissions))
      .map(stripRoles),
  })).filter((section) => section.items.length > 0);
}
```

Update `searchHrefsForRole(role, permissions = [])` to call `menuSectionsForRole(role, permissions)`. Keep `SEARCH_ONLY_HREFS` keyed by a **built-in** role: compute `const builtInRole = ALL_ROLES.includes(role) ? role : null;` and only merge `SEARCH_ONLY_HREFS[builtInRole]` when it is non-null, so a custom role never inherits the member search shortcuts.

Add `always: true` to the `/dashboard` item. Add to the `/savings` item:

```js
anyPermission: ['savings.view', 'savings.manual_entry_all', 'savings.configure'],
```

Add the following to the `/settings` item (not the same list as `/savings`; `savings.view` alone must not surface Settings to a custom role):

```js
anyPermission: ['savings.configure', 'savings.manual_entry_all'],
```

- [ ] **Step 2: Pass permissions from the shell**

`SidebarV2.jsx`:

```js
const role = user?.role || 'member';
const menuConfig = useMemo(
  () => menuSectionsForRole(role, user?.permissions || []),
  [role, user],
);
```

`GlobalSearch.jsx` line 367: `menuSectionsForRole(user?.role, user?.permissions || [])`. Leave the static `ALL_ROLES` index at line 237 unchanged.

- [ ] **Step 3: Verify the build**

Run: `cd frontend && npm run build`
Expected: build succeeds with no lint/type errors.

- [ ] **Step 4: Commit**

```bash
git add frontend/lib/navigation.js frontend/components/layout/SidebarV2.jsx frontend/components/layout/GlobalSearch.jsx
git commit -m "feat(nav): permission-aware menu for custom roles"
```

---

### Task 8: Settings start-month picker (EN/BN)

**Files:**
- Modify: `frontend/app/settings/page.jsx:43-79, 442-580`
- Modify: `frontend/lib/i18n.js` (both `en` and `bn`)

**Interfaces:**
- Consumes: `GET/PATCH /savings/settings` returning `settings.savingsStartPeriod`.
- Produces: `savingsForm.savingsStartPeriod` (`'YYYY-MM'` or `''`).

- [ ] **Step 1: Add the form state and permissions**

At the top of `SettingsPage`:

```js
const hasPermission = useAuthStore((state) => state.hasPermission);
const canManageSavings = hasPermission('savings.configure') || hasPermission('savings.manual_entry_all');
const canConfigureRates = hasPermission('savings.configure');
```

Add `Select` to the `@/components/ui/common` import list (it is not imported today). Replace the existing role check at line 66. Pass `canConfigureRates={canConfigureRates}` to `SavingsConfigSection`.

Add `savingsStartPeriod: ''` to `emptySavingsForm` and to `toSavingsForm`:

```js
savingsStartPeriod: settings.savingsStartPeriod || '',
```

- [ ] **Step 2: Add the picker UI**

Inside `SavingsConfigSection`, derive the current Dhaka year/month with `new Date()` and render below the four rate inputs:

```jsx
<div className="sm:col-span-2 rounded-xl border border-brand-200 bg-brand-50/40 p-4">
  <div className="grid gap-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
    <Select
      label={tr('savings.startPeriodYear')}
      value={startYear}
      onChange={(event) => updateStartPeriod(event.target.value, startMonth)}
      disabled={!canManage}
    >
      {years.map((year) => (
        <option key={year} value={year}>{year}</option>
      ))}
    </Select>
    <Select
      label={tr('savings.startPeriodMonth')}
      value={startMonth}
      onChange={(event) => updateStartPeriod(startYear, event.target.value)}
      disabled={!canManage}
    >
      {MONTH_OPTIONS.map((option) => (
        <option key={option.value} value={option.value}>{option.label}</option>
      ))}
    </Select>
    <Button type="button" variant="secondary" onClick={clearStartPeriod} disabled={!form.savingsStartPeriod}>
      {tr('savings.startPeriodClear')}
    </Button>
  </div>
  <p className="mt-2 text-xs text-brand-600">{tr('savings.startPeriodHint')}</p>
</div>
```

Rules:

- Change the section's hook line to `const { tr, lang } = useLang();`.
- Derive the current Dhaka year and month without date libraries:
```js
const currentYear = Number(new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Dhaka', year: 'numeric',
}).format(new Date()));
const currentMonth = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Dhaka', month: '2-digit',
}).format(new Date());
const [formYear, formMonth] = String(form.savingsStartPeriod || '').split('-');
const startYear = formYear || String(currentYear);
const startMonth = formMonth || currentMonth;
```
- `years` = `Array.from({ length: currentYear - 2000 + 1 }, (_, i) => String(2000 + i))`.
- `common.month.*` keys do not exist in `frontend/lib/i18n.js`. Build the labels with one `Intl` formatter: `const monthFormatter = new Intl.DateTimeFormat(lang === 'bn' ? 'bn-BD' : 'en-US', { month: 'long' });` then `MONTH_OPTIONS = Array.from({ length: 12 }, (_, index) => ({ value: String(index + 1).padStart(2, '0'), label: monthFormatter.format(new Date(2024, index, 1)) }))`.
- `updateStartPeriod(year, month)` sets `savingsStartPeriod: `${year}-${month}``.
- `clearStartPeriod()` sets `''`.
- If `!form.savingsStartPeriod`, the hint still shows; changing either select sets the value.
- Add `disabled={!canConfigureRates}` to each of the four existing rate `Input`s, and change their `required` to `required={canConfigureRates}` so a manual-entry-only user can save the start month without filling rates.

- [ ] **Step 3: Build the PATCH payload conditionally**

In `handleSubmit`:

```js
const payload = { savingsStartPeriod: form.savingsStartPeriod || null };
if (canConfigureRates) {
  payload.monthlyPrincipalPaisa = Math.round(monthly * 100);
  payload.halfYearlyPrincipalPaisa = Math.round(halfYearly * 100);
  payload.monthlyDueDay = dueDay;
  payload.lateFeePercent = lateFee;
}
await apiPatch('/savings/settings', payload);
```

Only validate the four rate numbers when `canConfigureRates` is true. When false, render the rate inputs with `disabled` and show `tr('savings.startPeriodReadOnly')` under them.

- [ ] **Step 4: Add the i18n keys**

Add to the `en` object:

```
'savings.startPeriod': 'Savings start month',
'savings.startPeriodHint': 'Members already on the roster when this is saved will see unpaid monthly savings from this month. Members added later start from their join date.',
'savings.startPeriodYear': 'Year',
'savings.startPeriodMonth': 'Month',
'savings.startPeriodClear': 'Clear',
'savings.startPeriodCleared': 'Savings start month cleared.',
'savings.startPeriodInvalid': 'Start month cannot be later than the current month.',
'savings.startPeriodReadOnly': 'Only users with rate configuration permission can change principals and rates. You can still set the start month.',
```

Add to `bn`:

```
'savings.startPeriod': 'সঞ্চয় শুরুর মাস',
'savings.startPeriodHint': 'এটি সংরক্ষণের সময় যে সদস্যরা তালিকায় আছেন, তারা এই মাস থেকে বকেয়া মাসিক সঞ্চয় দেখবেন। পরে যোগ দেওয়া সদস্যরা তাদের যোগদানের তারিখ থেকে শুরু করবেন।',
'savings.startPeriodYear': 'বছর',
'savings.startPeriodMonth': 'মাস',
'savings.startPeriodClear': 'মুছুন',
'savings.startPeriodCleared': 'সঞ্চয় শুরুর মাস মুছে ফেলা হয়েছে।',
'savings.startPeriodInvalid': 'শুরুর মাস বর্তমান মাসের পরে হতে পারবে না।',
'savings.startPeriodReadOnly': 'শুধু রেট কনফিগার অনুমতিপ্রাপ্ত ব্যবহারকারীরা মূলধন ও রেট পরিবর্তন করতে পারবেন। আপনি শুরুর মাস নির্ধারণ করতে পারবেন।',
```

Update both languages:

- `savings.paidAt`: `'Payment Date'` / `'পরিশোধের তারিখ'`
- `savings.paidAtHint`: `'The date the payment was actually made (defaults to now)'` / `'পেমেন্টটি প্রকৃতপক্ষে যে তারিখে করা হয়েছে (ডিফল্ট: এখন)'`
- `savings.configHint`: `'Applies to dues generated after saving. A configured start month also shows historical unpaid months.'` / `'সংরক্ষণের পর তৈরি হওয়া বকেয়ার ক্ষেত্রে প্রযোজ্য। নির্ধারিত শুরুর মাস থাকলে আগের বকেয়া মাসগুলোও দেখা যাবে।'`
- `savings.configSubtitle`: `'Fixed principal, due day, late fee and historical start month'` / `'নির্ধারিত মূলধন, পরিশোধের দিন, বিলম্ব ফি ও ঐতিহাসিক শুরুর মাস'`
- `savings.monthlyDuesComputed`: include "or your savings start month" / "বা আপনার সঞ্চয় শুরুর মাস".

- [ ] **Step 5: Verify the build**

Run: `cd frontend && npm run build`
Expected: success.

- [ ] **Step 6: Commit**

```bash
git add frontend/app/settings/page.jsx frontend/lib/i18n.js
git commit -m "feat(settings): savings start month picker with EN/BN copy"
```

---

### Task 9: Manual entry modal — multi-month, historical date, waiver, deep link

**Files:**
- Modify: `frontend/app/savings/page.jsx`
- Create: `frontend/components/layout/ManualEntryParamSync.jsx`
- Modify: `frontend/lib/i18n.js`

**Interfaces:**
- Consumes: `GET /savings/members/:memberId/monthly`, `POST /savings/manual-entry` (Task 6).
- Produces: query params `manual=1&memberId=<id>&memberName=<name>&period=<YYYY-MM>` open the modal.

- [ ] **Step 1: Add the page state and fetch**

In `SavingsPage`:

```js
const [monthlySelection, setMonthlySelection] = useState([]);
const [waiveLateFee, setWaiveLateFee] = useState(false);
const [manualEntryError, setManualEntryError] = useState('');

const { data: monthlyData, loading: monthlyLoading, reload: reloadMonthly } = useApi(
  `/savings/members/${manualEntryForm.memberId}/monthly`,
  undefined,
  { enabled: manualEntryOpen && Boolean(manualEntryForm.memberId) && manualEntryForm.savingsType === 'monthly' },
);
const monthlyState = monthlyData?.monthly || null;
```

Reset `monthlySelection` and `waiveLateFee` when the member or type changes:

```js
useEffect(() => {
  setMonthlySelection([]);
  setWaiveLateFee(false);
}, [manualEntryForm.memberId, manualEntryForm.savingsType]);
```

- [ ] **Step 2: Rewrite the submit handler**

Replace `handleManualEntrySubmit` with:

```js
const handleManualEntrySubmit = async (event, options = {}) => {
  event.preventDefault();
  setManualEntryError('');

  const isMonthly = manualEntryForm.savingsType === 'monthly';
  const periods = isMonthly ? (options.periods || []) : [manualEntryForm.period];
  if (isMonthly && periods.length === 0) {
    setManualEntryError(tr('savings.selectMonthRequired'));
    return;
  }

  setManualEntryLoading(true);
  const failures = [];
  let success = 0;

  for (const period of periods) {
    try {
      const payload = {
        memberId: manualEntryForm.memberId,
        savingsType: manualEntryForm.savingsType,
        period,
        method: manualEntryForm.method,
        paidAt: manualEntryForm.paidAt || undefined,
        providerRef: manualEntryForm.providerRef || undefined,
        senderNumber: manualEntryForm.senderNumber || undefined,
        bankName: manualEntryForm.bankName || undefined,
        note: manualEntryForm.note || undefined,
      };
      if (isMonthly) {
        payload.waiveLateFee = Boolean(options.waiveLateFee);
      } else {
        payload.amount = Number(manualEntryForm.amount);
        payload.isCustomAmount = manualEntryForm.isCustomAmount;
      }
      await apiPost('/savings/manual-entry', payload);
      success += 1;
    } catch (error) {
      failures.push({ period, message: error?.message || tr('savings.manualEntryFailed') });
    }
  }

  if (success > 0) reload();
  if (isMonthly) reloadMonthly({ quiet: true });

  if (failures.length === 0) {
    toast.success(tr('savings.manualEntryCreated'));
    setManualEntryOpen(false);
    setMonthlySelection([]);
    setWaiveLateFee(false);
    setManualEntryForm({ /* existing reset object */ });
  } else {
    toast.error(tr('savings.manualEntryPartial', { success, failed: failures.length }));
    setMonthlySelection(failures.map((row) => row.period));
  }

  setManualEntryLoading(false);
};
```

- [ ] **Step 3: Update the modal**

Add props `monthlyState`, `monthlyLoading`, `selectedPeriods`, `onSelectionChange`, `waiveLateFee`, `onWaiveChange`, `error` to the modal signature.

For monthly, replace the period `Input` with:

- A title row `tr('savings.unpaidMonthsTitle')` + Select all / Clear buttons.
- If `monthlyLoading` → `<LoadingSpinner size="sm" />`.
- If empty → `tr('savings.unpaidMonthsEmpty')`.
- Otherwise a table/list. Each row has a checkbox (disabled when `entry.pendingPayment`), period, principal, late fee (`tr('savings.lateFeeWaived')` when `waiveLateFee` or `entry.lateFeeWaived`, else the amount), total, due date, status badge, and `tr('savings.pendingReview')` when pending.
- Below the list: `tr('savings.selectedMonths', { count: selectedPeriods.length })`, `tr('savings.selectedTotal', { amount: … })`, and when `waiveLateFee` `tr('savings.selectedWaivedTotal', { amount: … })`. Compute totals from the selected entries: waived total = sum of `principalPaisa`; normal total = sum of `totalPaisa`.

Hide the amount input and the custom-amount checkbox when `form.savingsType === 'monthly'`; show `tr('savings.monthlyAmountFixed')` instead.

Change the payment date input to `type="date"` (keep `form.paidAt`).

Add the waiver checkbox for monthly:

```jsx
<label className="flex items-start gap-2">
  <input
    type="checkbox"
    checked={waiveLateFee}
    onChange={(event) => onWaiveChange(event.target.checked)}
    className="mt-1 rounded border-brand-300 text-brand-700 focus:ring-brand-500"
  />
  <span>
    <span className="block text-sm font-medium text-brand-800">{tr('savings.waiveLateFee')}</span>
    <span className="block text-xs text-brand-500">{tr('savings.waiveLateFeeHint')}</span>
  </span>
</label>
```

Wire the form submit:

```jsx
onSubmit={(event) => onSubmit(event, { periods: selectedPeriods, waiveLateFee })}
```

In `SavingsPage`, update the `<ManualEntryModal ... />` call site (lines 440-453) to pass the new props:

```jsx
monthlyState={monthlyState}
monthlyLoading={monthlyLoading}
selectedPeriods={monthlySelection}
onSelectionChange={setMonthlySelection}
waiveLateFee={waiveLateFee}
onWaiveChange={setWaiveLateFee}
error={manualEntryError}
```

Render `error` near `FormActions`.

- [ ] **Step 4: Add the deep-link reader**

Create `frontend/components/layout/ManualEntryParamSync.jsx`:

```jsx
'use client';

import { Suspense, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';

function Reader({ onOpen }) {
  const router = useRouter();
  const searchParams = useSearchParams();

  useEffect(() => {
    if (searchParams.get('manual') !== '1') return;
    const memberId = searchParams.get('memberId');
    if (!memberId) return;
    onOpen({
      memberId,
      memberName: searchParams.get('memberName') || '',
      period: searchParams.get('period') || '',
    });
    router.replace('/savings');
  }, [searchParams, onOpen, router]);

  return null;
}

export default function ManualEntryParamSync({ onOpen }) {
  return (
    <Suspense fallback={null}>
      <Reader onOpen={onOpen} />
    </Suspense>
  );
}
```

In `SavingsPage`, add `onOpen` as a `useCallback` that sets the form (`memberId`, `memberSearch: memberName`, `savingsType: 'monthly'`, `period`), sets `monthlySelection` to `period ? [period] : []`, and opens the modal. Render `<ManualEntryParamSync onOpen={openManualEntryFromUrl} />` next to `<SearchParamSync />`.

- [ ] **Step 5: Add the i18n keys**

EN:

```
'savings.unpaidMonthsTitle': 'Unpaid months',
'savings.unpaidMonthsEmpty': 'No unpaid monthly savings for this member.',
'savings.selectAllMonths': 'Select all',
'savings.clearSelection': 'Clear',
'savings.selectedMonths': '{count} months selected',
'savings.selectedTotal': 'Total: {amount}',
'savings.selectedWaivedTotal': 'With waiver: {amount}',
'savings.selectMonthRequired': 'Select at least one unpaid month.',
'savings.lateFeeWaived': 'Waived',
'savings.waiveLateFee': 'Waive late fee (historical migration entry)',
'savings.waiveLateFeeHint': 'Records the principal only. The waiver is written to the audit trail.',
'savings.monthlyAmountFixed': 'The amount is taken from the monthly savings rules.',
'savings.manualEntryPartial': '{success} recorded, {failed} failed. Failed months stay selected.',
'savings.manualEntryFailed': 'Could not record this month.',
'savings.pastMonthStaffOnly': 'This month was handled at the office. Contact the treasurer.',
```

BN:

```
'savings.unpaidMonthsTitle': 'বকেয়া মাসসমূহ',
'savings.unpaidMonthsEmpty': 'এই সদস্যের কোনো বকেয়া মাসিক সঞ্চয় নেই।',
'savings.selectAllMonths': 'সব নির্বাচন করুন',
'savings.clearSelection': 'মুছুন',
'savings.selectedMonths': '{count} মাস নির্বাচিত',
'savings.selectedTotal': 'মোট: {amount}',
'savings.selectedWaivedTotal': 'মাফ সহ: {amount}',
'savings.selectMonthRequired': 'অন্তত একটি বকেয়া মাস নির্বাচন করুন।',
'savings.lateFeeWaived': 'মাফ করা হয়েছে',
'savings.waiveLateFee': 'বিলম্ব ফি মাফ করুন (ঐতিহাসিক মাইগ্রেশন এন্ট্রি)',
'savings.waiveLateFeeHint': 'শুধু মূলধন রেকর্ড করা হবে। মাফ করার তথ্য অডিট লগে সংরক্ষিত হবে।',
'savings.monthlyAmountFixed': 'পরিমাণ মাসিক সঞ্চয়ের নিয়ম থেকে নেওয়া হয়।',
'savings.manualEntryPartial': '{success}টি রেকর্ড হয়েছে, {failed}টি ব্যর্থ হয়েছে। ব্যর্থ মাসগুলো নির্বাচিত থাকবে।',
'savings.manualEntryFailed': 'এই মাসটি রেকর্ড করা যায়নি।',
'savings.pastMonthStaffOnly': 'এই মাসের হিসাব অফিসে সম্পন্ন হয়েছে। কোষাধ্যক্ষের সাথে যোগাযোগ করুন।',
```

Note `savings.pendingReview` already exists; reuse it.

- [ ] **Step 6: Verify the build**

Run: `cd frontend && npm run build`
Expected: success.

- [ ] **Step 7: Commit**

```bash
git add frontend/app/savings/page.jsx frontend/components/layout/ManualEntryParamSync.jsx frontend/lib/i18n.js
git commit -m "feat(savings): multi-month historical manual entry with waiver"
```

---

### Task 10: Member profile monthly dues card and account fix

**Files:**
- Modify: `frontend/app/members/[id]/page.jsx:61-151`
- Modify: `frontend/lib/i18n.js`

**Interfaces:**
- Consumes: `GET /savings/members/:memberId/monthly`.
- Produces: deep link `/savings?manual=1&memberId=<id>&memberName=<name>&period=<YYYY-MM>`.

- [ ] **Step 1: Replace the broken savings fetch**

Delete the `/members/${memberId}/savings` `useApi` call at lines 61-65. Add:

```js
const { data: monthlyData, loading: monthlyLoading, error: monthlyError } = useApi(
  `/savings/members/${memberId}/monthly`,
  undefined,
  { enabled: isAuthenticated && activeTab === 'savings' },
);
const monthlyDues = monthlyData?.monthly?.periods || [];
```

- [ ] **Step 2: Rewrite `renderSavings`**

Use:

```js
const accounts = memberResponse?.accounts || [];
const totalBalancePaisa = accounts.reduce((sum, account) => sum + (account.balancePaisa || 0), 0);
```

Render a "Monthly Savings Dues" card above the account cards:

```jsx
<div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 shadow-xs">
  <h3 className="font-semibold text-amber-900">{tr('members.monthlyDues')}</h3>
  {monthlyLoading && <LoadingSpinner size="sm" />}
  {monthlyError && <p className="text-sm text-rose-600">{monthlyError}</p>}
  {!monthlyLoading && !monthlyError && monthlyDues.length === 0 && (
    <p className="text-sm text-amber-700">{tr('members.monthlyDuesEmpty')}</p>
  )}
  {monthlyDues.length > 0 && (
    <ul className="mt-3 divide-y divide-amber-200/60">
      {monthlyDues.map((entry) => (
        <li key={entry.period} className="flex flex-wrap items-center justify-between gap-2 py-2">
          <span className="font-mono text-sm text-amber-900">{entry.period}</span>
          <span className="text-xs font-semibold uppercase text-amber-700">{tr(`savings.${entry.status}`)}</span>
          <span className="font-mono text-sm font-bold text-amber-900">{formatMoney(entry.totalPaisa)}</span>
          {canManualEntry && (
            <button
              type="button"
              className="btn-primary text-xs px-3 py-1.5"
              onClick={() => openManualEntry(entry.period)}
            >
              {tr('members.recordPayment')}
            </button>
          )}
        </li>
      ))}
    </ul>
  )}
</div>
```

Implement `openManualEntry(period)`:

```js
router.push(`/savings?manual=1&memberId=${member._id}&memberName=${encodeURIComponent(member.fullName || member.fullNameBn || member.code || '')}&period=${period}`);
```

Read `canManualEntry` from the store's permission helper:
```js
const hasPermission = useAuthStore((state) => state.hasPermission);
const canManualEntry = hasPermission('savings.manual_entry_all');
```

Account cards: render one card per account with `account.accountNo`, `account.scheme?.name || account.type`, and `formatMoney(account.balancePaisa || 0)`. Add a total card with `formatMoney(totalBalancePaisa)`. Drop the "total deposited" tile.

- [ ] **Step 3: Add the i18n keys**

EN: `'members.monthlyDues': 'Monthly Savings Dues'`, `'members.monthlyDuesEmpty': 'No unpaid monthly savings.'`, `'members.recordPayment': 'Record payment'`.
BN: `'members.monthlyDues': 'মাসিক সঞ্চয় বকেয়া'`, `'members.monthlyDuesEmpty': 'কোনো বকেয়া মাসিক সঞ্চয় নেই।'`, `'members.recordPayment': 'পেমেন্ট রেকর্ড করুন'`.

- [ ] **Step 4: Verify the build**

Run: `cd frontend && npm run build`
Expected: success.

- [ ] **Step 5: Commit**

```bash
git add frontend/app/members/[id]/page.jsx frontend/lib/i18n.js
git commit -m "feat(members): monthly dues card and account balance fix"
```

---

### Task 11: Member portal — historical months are read-only

**Files:**
- Modify: `frontend/app/savings/my/dues/page.jsx:196-291`
- Modify: `frontend/lib/i18n.js`

**Interfaces:**
- Consumes: `monthlySummary.currentPeriod` from `buildMonthlyState`.
- Produces: no Pay action for `period.period < currentPeriod`.

- [ ] **Step 1: Add the guard**

The page already defines `monthlySummary = monthly?.summary` (line 198), so `monthlySummary?.currentPeriod` is the correct path. In the monthly table action cell, replace the Pay condition:

```jsx
const currentPeriod = monthlySummary?.currentPeriod || '';
const isHistorical = currentPeriod && period.period < currentPeriod;
```

Then render:

```jsx
{(period.status === 'due' || period.status === 'overdue') && period.pendingPayment && (
  <span className="text-xs text-amber-600">{tr('savings.pendingReview')}</span>
)}
{(period.status === 'due' || period.status === 'overdue') && !period.pendingPayment && isHistorical && (
  <span className="text-xs text-amber-700">{tr('savings.pastMonthStaffOnly')}</span>
)}
{(period.status === 'due' || period.status === 'overdue') && !period.pendingPayment && !isHistorical && (
  <button type="button" className="btn-primary text-xs px-3 py-1.5" onClick={() => openPay({ ...period, kind: 'monthly', dueNo: period.period, totalDuePaisa: period.totalPaisa })}>
    {tr('savings.pay')}
  </button>
)}
```

- [ ] **Step 2: Surface the API error**

In the monthly payment catch block (around line 161), if `error.code === 'HISTORICAL_PAYMENT_STAFF_ONLY'`, toast `tr('savings.pastMonthStaffOnly')` instead of the generic message.

- [ ] **Step 3: Add the error key**

EN: `'error.HISTORICAL_PAYMENT_STAFF_ONLY': 'Past monthly savings can only be recorded by staff.'`
BN: `'error.HISTORICAL_PAYMENT_STAFF_ONLY': 'আগের মাসের সঞ্চয় শুধু কর্মীরা রেকর্ড করতে পারবেন।'`

`savings.pastMonthStaffOnly` was added in Task 9.

- [ ] **Step 4: Verify the build**

Run: `cd frontend && npm run build`
Expected: success.

- [ ] **Step 5: Commit**

```bash
git add frontend/app/savings/my/dues/page.jsx frontend/lib/i18n.js
git commit -m "feat(savings): make historical months read-only for members"
```

---

### Task 12: Full verification and i18n sweep

**Files:**
- No new files. Run checks; fix anything they surface.

- [ ] **Step 1: Run the complete backend suite**

Run: `cd backend && npm test`
Expected: all tests pass, including the new waiver, date, manual-entry and API tests.

- [ ] **Step 2: Build the frontend**

Run: `cd frontend && npm run build`
Expected: production build succeeds.

- [ ] **Step 3: Verify every new key exists twice**

Run from the repo root:

```bash
node -e "const fs=require('fs');const s=fs.readFileSync('frontend/lib/i18n.js','utf8');const keys=['savings.startPeriod','savings.startPeriodHint','savings.startPeriodYear','savings.startPeriodMonth','savings.startPeriodClear','savings.startPeriodCleared','savings.startPeriodInvalid','savings.startPeriodReadOnly','savings.unpaidMonthsTitle','savings.unpaidMonthsEmpty','savings.selectAllMonths','savings.clearSelection','savings.selectedMonths','savings.selectedTotal','savings.selectedWaivedTotal','savings.selectMonthRequired','savings.lateFeeWaived','savings.waiveLateFee','savings.waiveLateFeeHint','savings.monthlyAmountFixed','savings.manualEntryPartial','savings.manualEntryFailed','savings.pastMonthStaffOnly','error.HISTORICAL_PAYMENT_STAFF_ONLY','members.monthlyDues','members.monthlyDuesEmpty','members.recordPayment'];let bad=0;for(const k of keys){const n=s.split(\"'\"+k+\"':\").length-1;if(n<2){console.log('MISSING',k,n);bad++;}}process.exit(bad?1:0)"
```

Expected: exit code 0 with no output.

- [ ] **Step 4: Confirm no raw i18n keys render**

`rg` is not guaranteed to be on PATH in this environment, so use Node:

```bash
node -e "const fs=require('fs'),path=require('path');const found=new Set();const walk=d=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);if(e.isDirectory())walk(p);else if(/[.]jsx?$/.test(e.name)){const s=fs.readFileSync(p,'utf8');for(const m of s.matchAll(/tr[(]\s*'([^']+)'/g))found.add(m[1]);}}};['frontend/app','frontend/components'].forEach(walk);for(const k of found){if(/startPeriod|unpaidMonthsTitle|waiveLateFee|selectedMonths|pastMonthStaffOnly|monthlyDues/.test(k))console.log(k);}"
```

Expected: every printed key is one of the keys added in Tasks 8-11.

- [ ] **Step 5: Re-run the two most failure-prone suites**

Run: `cd backend && node --test tests/monthly-savings-waiver.test.js tests/monthly-savings-dates.test.js`
Expected: PASS.

- [ ] **Step 6: Commit any fixes**

```bash
git add -A
git commit -m "test: verify historical monthly savings end to end"
```

---

## Self-Review Notes

- Spec §1 → Task 1. §2 → Task 2. §3 (waiver integrity) → Task 3. §4 (permissions) → Tasks 1, 6, 7. §5 (staff API/views) → Tasks 6, 9, 10. §6 (manual entry) → Tasks 4, 5. §6.1 (member guard) → Task 6. §7 (pipeline) → Task 4. §8 (model) → Task 3. §9 (validation) → Tasks 1, 5, 6. §10 (i18n) → Tasks 8, 9, 10, 11. §11 (sketches) → Tasks 8-11.
- The five Review Focus items map to: (1) Task 6 + Task 11; (2) Task 3; (3) Task 4; (4) Task 1; (5) Tasks 1, 6, 7.
- Names used consistently: `savingsStartPeriod`, `savingsStartConfiguredAt`, `lateFeeWaived`, `lateFeeWaivedPaisa`, `startPeriod`, `paidAt`, `effectiveDate`, `numberingDate`, `HISTORICAL_PAYMENT_STAFF_ONLY`, `RATE_CONFIG_PERMISSION_REQUIRED`, `savings.late_fee_waived`.
