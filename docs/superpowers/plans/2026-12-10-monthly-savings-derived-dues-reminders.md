# Monthly Savings — Derived Dues & Daily Reminders Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stop advance `SavingsDue` bills for monthly savings, compute unpaid months live from `joinDate` and paid months, and send daily in-app/email/SMS reminders from the 1st through the configured due day.

**Architecture:** A new `monthly-savings.service.js` is the single source of truth for unpaid monthly periods and live pricing. Monthly `SavingsDue` rows are created or refreshed only when a payment starts, then flow through the existing payment/approval/ledger pipeline. A `SavingsReminder` claim row plus a reminder service makes one reminder per member per Dhaka day across three channels. The cron endpoint runs half-yearly generation, overdue refresh, reminders, and cleanup.

**Tech Stack:** Node.js 20 ESM, Express 5, Mongoose 9, node:test + supertest + mongodb-memory-server, Next.js 14 (App Router, `.jsx`), existing SMTP/JSON mail transport, `fetch` for SMS.

**Spec:** `docs/superpowers/specs/2026-12-10-monthly-savings-derived-dues-reminders-design.md`

## Global Constraints

- Keep the names **Monthly Savings / মাসিক সঞ্চয়** everywhere. Never use "DPS".
- Plain JavaScript only: backend `.js`, frontend `.jsx`; no TypeScript.
- No bulk or lazy advance creation of monthly `SavingsDue` rows.
- Join month counts as a full payable month; no proration.
- Monthly principal, due day, and late-fee percent come from the current `Settings → Savings Configuration` record at calculation time.
- Late fee is the configured percent of principal **per overdue month**, applied after `due day 23:59:59.999 Asia/Dhaka`.
- Half-yearly and one-time behavior stays unchanged.
- Monthly `SavingsDue` is created/refreshed only when a payment for that period starts.
- Reminders run only on Dhaka days `1..monthlyDueDay` inclusive, at most one per member per Dhaka day, and stop when the month is paid.
- Full EN/BN i18n: every new UI string exists in both dictionaries and no raw keys render.
- Do not discard unrelated working-tree changes. Stage only the files listed in each task.

## Review Focus

- **Mid-month join / due-day boundary:** a member joining on the due day still owes that month; a payment at `23:59:59.999` Dhaka is on time, one millisecond later is overdue.
- **Timezone drift:** server timezone must never change period keys, due instants, reminder day, or "one per day" claims.
- **Settings changed after join:** principal, due day, and late fee recalculate every read; paid months stay paid and are never repriced.
- **Pending offline payment:** a member cannot start a second payment for the same month, reminders stop once the slip is submitted, and approval/rejection returns the month to the correct state.
- **Concurrent reminder triggers:** cron and page-load safety nets firing together must still produce exactly one reminder row/notification per member per day, and a failed email or SMS must not block the other channels.

---

### Task 1: Monthly Savings Computation Service

**Files:**
- Create: `backend/src/services/monthly-savings.service.js`
- Test: `backend/tests/monthly-savings.test.js`

**Interfaces:**
- Consumes: `getSavingsSettings()` / `settingsRules()` from `savings-settings.service.js`, `SavingsDue`, `Payment`, `Member`, `SavingsSettings`.
- Produces:
  - `periodOf(date = new Date()) -> 'YYYY-MM'` (Dhaka calendar)
  - `dayOfMonth(date = new Date()) -> 1..31` (Dhaka calendar)
  - `monthlyDueDate(period, dueDay) -> Date` (exact `17:59:59.999Z`)
  - `listMonthlyPeriods(startPeriod, endPeriod) -> string[]`
  - `buildMonthlyState({ member, dueRows, pendingByDueId, now, rules }) -> MonthlyState`
  - `getMonthlySavingsState(memberId, { now, rules } = {}) -> Promise<MonthlyState>`

`MonthlyState` shape used by every later task:

```js
{
  memberId: String,
  joinPeriod: 'YYYY-MM',
  periods: [{
    period, principalPaisa, lateFeePaisa, totalPaisa, dueDate,
    status: 'due' | 'overdue', isCurrentPeriod,
    dueId: String|null, dueNo: String|null,
    pendingPayment: { _id, paymentNo } | null,
  }],
  summary: {
    unpaidCount, dueCount, overdueCount, pendingCount,
    principalPaisa, lateFeePaisa, totalPaisa,
    dueTotalPaisa, overdueTotalPaisa,
    currentPeriod, deadline, dueDay, lateFeePercent, reminderWindowOpen,
  },
}
```

- [ ] **Step 1: Write the failing computation tests**

Create `backend/tests/monthly-savings.test.js` with the standard suite setup used by other tests (`MongoMemoryReplSet`, `ensureChartOfAccounts`, admin user, `hashPassword`). Use a fixed reference instant and a join date that crosses a year boundary:

```js
const NOW = new Date('2026-12-10T06:00:00.000Z'); // 10 Dec 2026, 12:00 Dhaka
const member = await Member.create(makeMember({ joinDate: new Date('2025-11-15T00:00:00.000Z') }));
const state = await getMonthlySavingsState(member._id, { now: NOW });
```

Assertions:
- `state.periods.map(p => p.period)` starts `2025-11` and ends `2026-12`, length `14`.
- Every unpaid period has `principalPaisa === 1000000`; the 13 periods before `2026-12` have `lateFeePaisa === 50000` and `status === 'overdue'`; `2026-12` has `lateFeePaisa === 0` and `status === 'due'`.
- `state.summary` equals `{ unpaidCount: 14, dueCount: 1, overdueCount: 13, pendingCount: 0, principalPaisa: 14000000, lateFeePaisa: 650000, totalPaisa: 14650000, dueTotalPaisa: 1000000, overdueTotalPaisa: 13650000, currentPeriod: '2026-12', dueDay: 20, lateFeePercent: 5, reminderWindowOpen: true }`; `state.summary.deadline.toISOString() === '2026-12-20T17:59:59.999Z'`.
- Create a paid monthly `SavingsDue` for `2025-12`; a fresh state has length `13`, excludes `2025-12`, and `summary.principalPaisa === 13000000`.
- Update settings through `updateSavingsSettings({ monthlyPrincipalPaisa: 1200000, monthlyDueDay: 25, lateFeePercent: 7.5 }, admin, null)`; a fresh state has `periods[0].principalPaisa === 1200000`, `periods[0].lateFeePaisa === 90000`, last period `totalPaisa === 1200000` (10 Dec is before the 25th), and `summary.totalPaisa === 17970000`.
- `monthlyDueDate('2026-04', 20).toISOString() === '2026-04-20T17:59:59.999Z'`, and `periodOf(new Date('2026-12-31T18:00:00.000Z')) === '2027-01'` (Dhaka already January).

- [ ] **Step 2: Run the test and verify it fails**

Run: `node --test tests/monthly-savings.test.js`
Expected: FAIL with `Cannot find module '../src/services/monthly-savings.service.js'`.

- [ ] **Step 3: Implement `monthly-savings.service.js`**

Exact rules:
- `DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000`; `monthlyDueDate` returns `new Date(Date.UTC(year, month - 1, dueDay, 23, 59, 59, 999) - DHAKA_OFFSET_MS)`.
- `periodOf`/`dayOfMonth` use `Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka', ... })`.
- `listMonthlyPeriods` walks year/month arithmetic and zero-pads months.
- `buildMonthlyState`: start at `periodOf(member.joinDate || member.createdAt || now)`, end at `periodOf(now)`. Skip periods whose matching row in `dueRows` has `status === 'paid'`. Price every remaining period from `rules.monthlyPrincipalPaisa`; apply `Math.round(principal * rules.lateFeePercent / 100)` when `now > dueDate`. Set `pendingPayment` from `pendingByDueId` when a due row exists and has a pending payment.
- `getMonthlySavingsState` loads the member (`MEMBER_NOT_FOUND` when missing), all monthly due rows for the member (select `period status dueNo`), then pending `Payment` rows whose `savingsDue` is one of those ids (select `_id paymentNo savingsDue`), builds `pendingByDueId`, and delegates.
- Gate `reminderWindowOpen` with `dayOfMonth(now) <= rules.monthlyDueDay` (and day >= 1).
- Export aliases needed later: `dhakaEndOfDay(year, month, day)` as `endOfDhakaDay` for reuse by the payment task.

- [ ] **Step 4: Run the test and verify it passes**

Run: `node --test tests/monthly-savings.test.js`
Expected: PASS, all assertions.

- [ ] **Step 5: Commit**

```bash
git add backend/src/services/monthly-savings.service.js backend/tests/monthly-savings.test.js
git commit -m "feat(savings): compute monthly savings state from join and paid months"
```

---

### Task 2: Payment-Time Monthly Due and Member Pay Endpoint

**Files:**
- Modify: `backend/src/services/monthly-savings.service.js`
- Modify: `backend/src/controllers/savings.controller.js`
- Modify: `backend/src/routes/savings.routes.js`
- Modify: `backend/src/validators/savings.validator.js`
- Test: `backend/tests/monthly-savings-payment.test.js`

**Interfaces:**
- Consumes: Task 1 `getMonthlySavingsState`, `monthlyDueDate`; `paySavingsDue`, `nextDocNo`, `writeAudit`, `getSavingsSettings`.
- Produces:
  - `syncMonthlyDue(memberId, period, actor, req, { now, session } = {}) -> Promise<SavingsDue>`
  - `payMonthlySaving(period, payload, actor, req, { idempotencyKey } = {}) -> Promise<payment result>`
  - `POST /api/savings/my/months/:period/pay` (multipart field `slip`)

- [ ] **Step 1: Write the failing payment tests**

Create `backend/tests/monthly-savings-payment.test.js`. Setup: chart of accounts, admin, a member whose `joinDate` is the first day of the current Dhaka month, a linked portal `User`, an active `SavingsAccount`, and `memberToken`.

Assertions:
- `GET /api/savings/my/dues` first returns `monthly.summary.totalPaisa === 1000000` and `monthly.periods.length === 1`.
- `POST /api/savings/my/months/<currentPeriod>/pay` with `method=bkash`, `amount=10000` returns `201`; exactly one monthly due exists, `status === 'paid'`, `principalPaisa === 1000000`; one confirmed `Payment`; one posted `SavingsTransaction`; account `balancePaisa === 1000000`; a fresh state has `unpaidCount === 0`.
- Repeating the same request returns `409` with code `DUE_ALREADY_PAID` and does not create a second payment.
- A period before the join month and a future period both return `400` with code `PERIOD_NOT_PAYABLE`.
- Update settings to `monthlyPrincipalPaisa: 1100000` before paying; the created due/payment amount is `1100000` (live pricing).
- Pay the next test member with `method=cash` and a PDF slip: response `201`, payment `pending`, due still unpaid; the state row has `pendingPayment.paymentNo`; a second pay attempt returns `409 PAYMENT_ALREADY_PENDING`; admin `POST /api/savings/payments/:id/verify {approved:true}` then leaves the due `paid` and the state `unpaidCount === 0`.

- [ ] **Step 2: Run the test and verify it fails**

Run: `node --test tests/monthly-savings-payment.test.js`
Expected: FAIL with `404` on `/api/savings/my/months/.../pay`.

- [ ] **Step 3: Implement `syncMonthlyDue` and `payMonthlySaving`**

Behavior:
- `syncMonthlyDue` loads the state for `memberId` at `now`; finds the period row.
  - Missing row: query the paid row. If paid, throw `ApiError.conflict(..., 'DUE_ALREADY_PAID')`; otherwise throw `ApiError.badRequest('That month is not payable for this member.', 'PERIOD_NOT_PAYABLE')`.
  - Row has `pendingPayment`: throw `ApiError.conflict(..., 'PAYMENT_ALREADY_PENDING')`.
  - Upsert with `findOneAndUpdate({ member, savingsType: 'monthly', period, status: { $nin: ['paid', 'cancelled'] } }, { $set: { principalPaisa, lateFeePaisa, lateFeePercent, totalDuePaisa, dueDate, status }, $setOnInsert: { dueNo, member, savingsType, period, createdBy } }, { new: true, upsert: true, session })`.
  - Catch duplicate-key `11000`, re-read the row, and throw `DUE_ALREADY_PAID` when it is paid.
  - Write `savings_due.monthly_synced` audit with `after` amounts.
- `payMonthlySaving` requires `actor.memberId` (`MEMBER_NOT_LINKED` otherwise), calls `syncMonthlyDue`, then calls `paySavingsDue(due._id, { ...payload, amount: due.totalDuePaisa / 100 }, actor, req, { idempotencyKey })`.
- Controller `payMonthlySaving` mirrors `payDue` response messages.
- Validator: `monthlyPayPeriodParam = [param('period').matches(/^\d{4}-(0[1-9]|1[0-2])$/).withMessage('validation.period')]`; reuse the amount/method/slip rules from `paySavingsDueRules` without the id param.
- Route before `router.use(requireStaff)`:
  `router.post('/my/months/:period/pay', requireRoles(ROLES.MEMBER), uploadSlipSingle('slip'), payMonthlySavingsRules, validate, savingsController.payMonthlySaving);`

- [ ] **Step 4: Run the test and verify it passes**

Run: `node --test tests/monthly-savings-payment.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/src/services/monthly-savings.service.js backend/src/controllers/savings.controller.js backend/src/routes/savings.routes.js backend/src/validators/savings.validator.js backend/tests/monthly-savings-payment.test.js
git commit -m "feat(savings): create monthly due only when payment starts"
```

---

### Task 3: Remove Monthly Advance Generation, Cleanup, Cron Rework

**Files:**
- Modify: `backend/src/services/savings.service.js`
- Modify: `backend/src/controllers/savings.controller.js`
- Modify: `backend/src/controllers/cron.controller.js`
- Modify: `backend/src/services/monthly-savings.service.js` (cleanup helper)
- Test: `backend/tests/monthly-savings-cleanup.test.js`
- Rewrite: `backend/tests/savings-automation.test.js`, `backend/tests/savings-cron.test.js`, `backend/tests/savings-lazy.test.js`
- Update: `backend/tests/member-payments.test.js`, `backend/tests/savings-settings.test.js`

**Interfaces:**
- Produces:
  - `ensureCurrentPeriodDues(actor, req, opts) -> { monthly: 0, halfYearly: number }`
  - `ensureDuesForPeriod` / `generateDuesForPeriod` throw `MONTHLY_DUES_COMPUTED` for `monthly`.
  - `removeObsoleteMonthlyDues() -> { removedCount: number }`
  - `listDues(query)` accepts `excludeUnpaidMonthly: 'true'`.
  - Cron summary: `{ generatedCount, overdueUpdatedCount, period: { monthly, halfYearly }, breakdown: { monthly: 0, halfYearly }, reminders, cleanup: { removedCount }, timestamp }`.

- [ ] **Step 1: Write failing cleanup and removal tests**

Create `backend/tests/monthly-savings-cleanup.test.js`:
- Create active member, admin; create five monthly rows: unpaid without payment, unpaid with a pending `Payment`, paid, cancelled, and a half-yearly unpaid row.
- `removeObsoleteMonthlyDues()` returns `{ removedCount: 1 }`; only the unpaid monthly row without a pending payment is gone; the other four exist.
- `removeObsoleteMonthlyDues()` again returns `0`.
- `ensureDuesForPeriod('monthly', currentMonthlyPeriod(), admin, null)` rejects with `/computed/i` and code `MONTHLY_DUES_COMPUTED`.
- `POST /api/savings/dues/generate` with `savingsType=monthly` returns `400` and the same code; with `savingsType=half_yearly` and the current half-yearly period returns `201`.
- `POST /api/cron/run-savings-cycle` with the test secret returns `generatedCount === 1`, `breakdown.monthly === 0`, `breakdown.halfYearly === 1`, and creates no monthly row.

- [ ] **Step 2: Run it and verify it fails**

Run: `node --test tests/monthly-savings-cleanup.test.js`
Expected: FAIL because monthly generation still succeeds and `removeObsoleteMonthlyDues` is missing.

- [ ] **Step 3: Implement the removal and cleanup**

- In `savings.service.js`, remove the monthly entry from `ensureCurrentPeriodDues` (keep return `{ monthly: 0, halfYearly }`), remove the `monthly` cooldown key, and return `monthly: 0` for compatibility.
- At the top of `ensureDuesForPeriod`, after `assertValidPeriod`: `if (savingsType === SAVINGS_TYPES.MONTHLY) throw ApiError.badRequest('Monthly savings are computed from paid months and are created when a payment starts.', 'MONTHLY_DUES_COMPUTED');`
- In `createOfflinePayment`, when `savingsType === 'monthly'` and no `dueId`, call `syncMonthlyDue(memberId, payload.period, actor, req)` instead of `ensureSavingsDue`.
- Add `removeObsoleteMonthlyDues()` in `monthly-savings.service.js`: find pending payment due ids (`Payment.find({ status: 'pending', savingsDue: { $ne: null } }).distinct('savingsDue')`), then `SavingsDue.deleteMany({ savingsType: 'monthly', status: { $in: ['due', 'overdue'] }, _id: { $nin: pendingDueIds } })`.
- `listDues`: when `query.excludeUnpaidMonthly === 'true'`, add `filter.$nor = [{ savingsType: 'monthly', status: { $in: ['due', 'overdue'] } }]`.
- `savings.controller.listDues`: call `removeObsoleteMonthlyDues()` before listing, then pass `excludeUnpaidMonthly: 'true'` for staff? No — staff keep pending monthly rows: call only cleanup, do not exclude.
- `cron.controller.executeSavingsCycle`: remove the monthly generation promise; run half-yearly generation, then `refreshOverdueDuesNow({ notify: true })`, then (Task 4 will add reminders), then `removeObsoleteMonthlyDues()`. Keep `period.monthly` as the display period. Return the summary shape above with a placeholder `reminders` object until Task 4.

- [ ] **Step 4: Rewrite the affected tests to the new contract**

- `savings-automation.test.js`: first test becomes "generates only the current half-yearly due"; expect `{ monthly: 0, halfYearly: 1 }`, no monthly row. The explicit-period test uses `half_yearly/2030-H1`. Due-date test uses half-yearly and `syncMonthlyDue` for `2030-04` (or asserts `monthlyDueDate` directly). Inactive test asserts `halfYearly === 1` and no monthly row.
- `savings-cron.test.js`: first run expects `generatedCount === 1`, no monthly row, one half-yearly row; second run `generatedCount === 0`. Move the late-fee test to a half-yearly row so cleanup cannot remove it.
- `savings-lazy.test.js`: opening My Dues creates only the half-yearly due; `items` contains the half-yearly row and `monthly.periods` contains the computed month; repeated dashboard loads still leave exactly one half-yearly row.
- `member-payments.test.js`: replace the 2030-03 monthly offline example with the current monthly period; replace the monthly generation used for "cannot pay another member's due" with half-yearly generation.
- `savings-settings.test.js`: change bulk-generation tests to `half_yearly`/`2030-H1`; keep direct `ensureSavingsDue('monthly', ...)` tests because that helper still serves payment-time rows.

- [ ] **Step 5: Run the affected tests**

Run: `node --test tests/monthly-savings-cleanup.test.js tests/savings-automation.test.js tests/savings-cron.test.js tests/savings-lazy.test.js tests/member-payments.test.js tests/savings-settings.test.js`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add backend/src/services/savings.service.js backend/src/services/monthly-savings.service.js backend/src/controllers/savings.controller.js backend/src/controllers/cron.controller.js backend/tests/monthly-savings-cleanup.test.js backend/tests/savings-automation.test.js backend/tests/savings-cron.test.js backend/tests/savings-lazy.test.js backend/tests/member-payments.test.js backend/tests/savings-settings.test.js
git commit -m "refactor(savings): remove monthly advance dues and clean obsolete rows"
```

---

### Task 4: Reminder Model, Email, SMS, and Daily Reminder Service

**Files:**
- Create: `backend/src/models/SavingsReminder.js`
- Create: `backend/src/services/sms.service.js`
- Create: `backend/src/services/savings-reminder.service.js`
- Modify: `backend/src/config/constants.js`
- Modify: `backend/src/config/env.js`
- Modify: `backend/src/services/email.service.js`
- Modify: `backend/src/controllers/cron.controller.js`
- Modify: `backend/tests/helpers/test-env.js`
- Modify: `backend/.env.example`
- Test: `backend/tests/savings-reminders.test.js`

**Interfaces:**
- Produces:
  - `NOTIFICATION_TYPE.SAVINGS_REMINDER = 'savings_reminder'`
  - `SavingsReminder` unique `(member, reminderDate)`; `reminderDate` is `'YYYY-MM-DD'` Dhaka.
  - `sendMonthlySavingsReminderEmail({ to, name, language, unpaidCount, totalPaisa, deadline, overdueCount, lateFeePaisa })`
  - `isSmsEnabled() -> boolean`; `sendSms({ to, message }) -> { sent, skipped? }`
  - `runSavingsReminders({ now = new Date(), actor = null, req = null } = {}) -> { considered, sentCount, skippedCount, channels: { inApp, email, sms }, windowOpen }`
  - `runReminderSafetyNet(actor, req)` (cooldown-gated, fire-and-forget).
  - Cron summary `reminders` is the return value of `runSavingsReminders`.

- [ ] **Step 1: Write the failing reminder tests**

Create `backend/tests/savings-reminders.test.js`. Set `SMS_ENABLED=false` in `test-env.js`; clear `testOutbox` and `SavingsReminder` in `beforeEach`.

Tests:
- Outside the window: create an active member with unpaid months; call `runSavingsReminders({ now: new Date('2026-12-21T06:00:00.000Z') })` (day 21, due day 20) → `sentCount === 0`, `windowOpen === false`, no `SavingsReminder` row, no notification/email.
- Inside the window: `now = new Date('2026-12-10T06:00:00.000Z')`; active member joined `2025-11-15` with a linked `User` (`language: 'en'`) → `sentCount === 1`, `channels.inApp === 1`, `channels.email === 1`, one `Notification` of type `savings_reminder`, one `testOutbox` entry with subject `Monthly Savings Reminder`, `SavingsReminder` row has `unpaidCount === 14` and `totalPaisa === 14650000`.
- A second run same day → `sentCount === 0`, `skippedCount === 1`, still one notification/email.
- Next day (`2026-12-11`) → `sentCount === 1`, a second row/notification.
- BN user (`language: 'bn'`, member email present) gets a BN subject (`মাসিক সঞ্চয়`) and the email lands in `testOutbox`.
- A member with all months paid, and an inactive member, produce nothing (`considered` counts only eligible active members).
- A month with a pending cash payment is excluded from reminder content but still counted in `summary.unpaidCount`; if that is the only unpaid month, the member is skipped.
- SMS disabled: `channels.sms === 0` and the reminder row marks SMS `skipped`. Then set `config.sms.enabled = true`, `config.sms.apiUrl = 'https://sms.test/send'`, stub `global.fetch`, run for a fresh member → fetch called once with `{ to, senderId, message }` and the row marks SMS `sent`; restore `config` and `fetch`.
- Concurrent calls `Promise.all([runSavingsReminders({now}), runSavingsReminders({now})])` produce exactly one notification and one reminder row.

- [ ] **Step 2: Run and verify it fails**

Run: `node --test tests/savings-reminders.test.js`
Expected: FAIL with missing `SavingsReminder` / `savings-reminder.service.js`.

- [ ] **Step 3: Add model, constants, env, email, SMS**

`SavingsReminder` schema:
```js
{
  member: { type: ObjectId, ref: 'Member', required: true, index: true },
  reminderDate: { type: String, required: true }, // YYYY-MM-DD Dhaka
  unpaidCount: Number, totalPaisa: Number,
  status: { type: String, enum: ['processing', 'sent', 'failed', 'skipped'], default: 'processing' },
  channels: {
    inApp: { type: String, enum: ['sent', 'skipped', 'failed'], default: 'skipped' },
    email: { type: String, enum: ['sent', 'skipped', 'failed'], default: 'skipped' },
    sms: { type: String, enum: ['sent', 'skipped', 'failed'], default: 'skipped' },
  },
  errors: { type: [String], default: [] },
  sentAt: Date,
}
```
Add `savingsReminderSchema.index({ member: 1, reminderDate: 1 }, { unique: true });`

`constants.js`: add `SAVINGS_REMINDER: 'savings_reminder'`.

`env.js`:
```js
reminders: {
  enabled: bool(process.env.SAVINGS_REMINDERS_ENABLED, true),
  lazyEnabled: bool(process.env.SAVINGS_REMINDER_LAZY_ENABLED, true),
  cooldownMs: int(process.env.SAVINGS_REMINDER_COOLDOWN_MS, 5 * 60 * 1000),
},
sms: {
  enabled: bool(process.env.SMS_ENABLED, false),
  apiUrl: process.env.SMS_API_URL || '',
  apiKey: process.env.SMS_API_KEY || '',
  senderId: process.env.SMS_SENDER_ID || 'SHOMITI',
  authHeader: process.env.SMS_AUTH_HEADER || 'Authorization',
  authPrefix: process.env.SMS_AUTH_PREFIX || 'Bearer ',
},
```

Email: `sendMonthlySavingsReminderEmail` uses `mailShell`, formats money with two decimals, includes unpaid count, total, deadline, and late-fee line when `overdueCount > 0`; action links to `${config.frontendUrl}/savings/my/dues`; subject EN `Monthly Savings Reminder`, BN `মাসিক সঞ্চয়ের তাগাদা`.

SMS service posts JSON `{ to, senderId, message }` with `Content-Type: application/json`, optional auth header, `AbortSignal.timeout(10000)`, throws on non-2xx, returns `{ sent: false, skipped: true }` when disabled/misconfigured.

`test-env.js`: add `process.env.SMS_ENABLED = 'false'`, `process.env.SAVINGS_REMINDERS_ENABLED = 'true'`, `process.env.SAVINGS_REMINDER_LAZY_ENABLED = 'false'`.

`.env.example`: add the SMS block and reminder toggles with comments.

- [ ] **Step 4: Implement `savings-reminder.service.js`**

Algorithm:
1. If `!config.reminders.enabled`, return zeros.
2. Load rules; `windowOpen = dayOfMonth(now) >= 1 && dayOfMonth(now) <= rules.monthlyDueDay`; return zeros with `windowOpen: false` when closed.
3. Load active members (`_id code fullName fullNameBn phone email joinDate userId`), all monthly due rows for them, and pending payments for those rows; build per-member state with `buildMonthlyState`.
4. Eligible periods = unpaid periods with `pendingPayment === null`. A member is considered when state has any unpaid period; eligible when eligible periods length > 0.
5. `reminderDate = `${periodOf(now)}-${String(dayOfMonth(now)).padStart(2,'0')}`` (use `Intl` day, not UTC).
6. Claim: `SavingsReminder.create([{ member, reminderDate, unpaidCount, totalPaisa }])`; on `11000` increment `skippedCount` and continue.
7. Send channels independently with `Promise.allSettled`:
   - in-app: `notifyMemberUser({ memberId, type: SAVINGS_REMINDER, title, message, link: '/savings/my/dues', metadata: { unpaidCount, totalPaisa, deadline, periods } })`; null → `skipped`.
   - email: recipient `user.email || member.email`; language `user.language || 'bn'`; no recipient → `skipped`.
   - sms: `isSmsEnabled() && member.phone`; else `skipped`.
8. Update the claimed row with channel results, `status` = `sent` if any channel sent else `failed`/`skipped`, `sentAt`.
9. Return `{ considered, sentCount, skippedCount, channels: { inApp, email, sms }, windowOpen }` where channel counts are `sent` totals.
10. `runReminderSafetyNet` returns immediately; if disabled/cooldown active it does nothing; otherwise starts `runSavingsReminders` and logs failures. Use a module-level in-flight promise and `config.reminders.cooldownMs` timestamp.

Content builder (exported as `buildSavingsReminderContent` for tests):
- EN title `Monthly Savings Reminder`; EN message `You have {count} unpaid monthly savings month(s). Total payable: ৳{amount}. Pay by {deadline} to avoid the late fee.` plus ` A late fee of ৳{fee} applies to {overdueCount} overdue month(s).`
- BN title `মাসিক সঞ্চয়ের তাগাদা`; BN message `আপনার {count} মাসের মাসিক সঞ্চয় বাকি আছে। মোট পরিশোধযোগ্য: ৳{amount}। বিলম্ব ফি এড়াতে {deadline} তারিখের মধ্যে পরিশোধ করুন।` plus ` {overdueCount} মাসের জন্য ৳{fee} বিলম্ব ফি প্রযোজ্য।`
- Deadline formatted `DD MMM YYYY` in `Asia/Dhaka`.

Wire cron: replace the placeholder with `const reminders = await runSavingsReminders({ now: new Date(), actor, req });` and include it in the summary.

- [ ] **Step 5: Run the reminder test**

Run: `node --test tests/savings-reminders.test.js`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add backend/src/models/SavingsReminder.js backend/src/services/sms.service.js backend/src/services/savings-reminder.service.js backend/src/config/constants.js backend/src/config/env.js backend/src/services/email.service.js backend/src/controllers/cron.controller.js backend/tests/helpers/test-env.js backend/.env.example backend/tests/savings-reminders.test.js
git commit -m "feat(savings): daily in-app, email and SMS reminders for unpaid months"
```

---

### Task 5: Member Dashboard and Dues APIs

**Files:**
- Modify: `backend/src/services/dashboard.service.js`
- Modify: `backend/src/services/savings.service.js`
- Modify: `backend/src/controllers/savings.controller.js`
- Modify: `backend/src/controllers/dashboard.controller.js` (only if it needs no change; verify)
- Test: `backend/tests/monthly-savings-api.test.js`

**Interfaces:**
- Consumes: `getMonthlySavingsState`, `runReminderSafetyNet`, `listDues({ excludeUnpaidMonthly })`.
- Produces:
  - `GET /api/savings/my/dues` → `{ ...pagedItems, monthly: MonthlyState }`, unpaid monthly rows excluded from `items`; paid/cancelled monthly history stays.
  - `GET /api/savings/my` → adds `monthly: MonthlyState`; `duesSummary` counts/amounts include computed monthly obligations plus real dues.
  - `GET /api/dashboard/my` → adds `monthlySavings: MonthlyState`; `dues.items` excludes unpaid monthly rows; `dues.summary` merges computed monthly counts/amounts.

- [ ] **Step 1: Write the failing API tests**

Create `backend/tests/monthly-savings-api.test.js` with a member joined two months ago, a linked user, one paid monthly row, and one half-yearly due.

Assertions:
- `GET /api/savings/my/dues` → `monthly.periods` contains the current and previous month, `monthly.summary.unpaidCount === 2` (or 2 minus the paid one), `items` has the half-yearly due but no unpaid monthly rows, and the paid monthly row is still returned when `status=paid`.
- `GET /api/savings/my` → `monthly.summary.totalPaisa` equals the computed total, `duesSummary.totalDueCount` includes the computed months plus the half-yearly due, `duesSummary.totalDuePaisa` equals the sum.
- `GET /api/dashboard/my` → `monthlySavings.summary.unpaidCount` is correct and `dues.items.every(item => item.savingsType !== 'monthly' || item.status === 'paid')`.
- After paying the current month through the Task 2 endpoint, both APIs drop that period from `periods` and totals decrease by the live price.
- The lazy safety net is disabled in tests, so request counts stay deterministic; assert `Notification.countDocuments({ type: 'savings_reminder' }) === 0` on these GETs.

- [ ] **Step 2: Run and verify it fails**

Run: `node --test tests/monthly-savings-api.test.js`
Expected: FAIL because responses have no `monthly` / `monthlySavings`.

- [ ] **Step 3: Implement dashboard aggregation**

- `dashboard.service.getMemberDashboard`: after existing automation calls, `const monthly = await getMonthlySavingsState(memberId);` and `runReminderSafetyNet(actor, req).catch(() => {})`. Query dues with `savingsType: { $ne: 'monthly' }` (or filter in JS) so only real dues remain in `dues.items`. Merge summary:
  ```
  totalOverdueCount = real.overdue.length + monthly.summary.overdueCount
  totalOverdueAmount = realOverdueAmount + monthly.summary.overdueTotalPaisa
  totalDueCount = real.due.length + monthly.summary.dueCount
  totalDueAmount = realDueAmount + monthly.summary.dueTotalPaisa
  totalItems = real.length + monthly.summary.unpaidCount
  totalAmount = totalOverdueAmount + totalDueAmount
  ```
  Return `monthlySavings: monthly`.
- `savings.service.getMemberSavingsDashboard`: compute `monthly = await getMonthlySavingsState(memberId)`; keep the existing real-dues aggregate (exclude monthly unpaid rows from it); return `monthly` and merged `duesSummary`.
- `savings.controller.myDues`: call `getMonthlySavingsState`; `listDues({ ...query, memberId, excludeUnpaidMonthly: 'true' })`; return `{ ...result, monthly }`.
- `savings.controller.mySavingsDashboard`: call `runReminderSafetyNet(req.user, req).catch(() => {})` after the existing automation; no other response change (service now includes `monthly`).
- `savings.controller.listDues`: call `removeObsoleteMonthlyDues()`; keep staff listing unchanged otherwise.
- Ensure the empty-member responses include `monthly: null` or an empty state so frontend guards are simple. Use `monthly: null` for unlinked accounts.

- [ ] **Step 4: Run the API test**

Run: `node --test tests/monthly-savings-api.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/src/services/dashboard.service.js backend/src/services/savings.service.js backend/src/controllers/savings.controller.js backend/tests/monthly-savings-api.test.js
git commit -m "feat(savings): expose computed monthly obligations in member dashboard APIs"
```

---

### Task 6: Frontend Member Dashboard, My Dues, My Savings, Admin Guard, i18n

**Files:**
- Modify: `frontend/components/dashboard/MemberDashboard.jsx`
- Modify: `frontend/app/savings/my/dues/page.jsx`
- Modify: `frontend/app/savings/my/page.jsx`
- Modify: `frontend/app/savings/dues/page.jsx`
- Modify: `frontend/lib/i18n.js`
- Test: `frontend` build + manual key scan

**Interfaces:**
- Consumes: `dashboardData.monthlySavings` (Task 5), `data.monthly` on My Dues, `data.monthly.summary` on My Savings, `POST /savings/my/months/:period/pay`.
- Produces: reminder banner, computed month rows with Pay, pending-verification state, translated admin guard.

- [ ] **Step 1: Add EN and BN i18n keys**

Add both blocks near the existing `savings.*` and `dashboard.*` groups (identical key order in both dictionaries):
```
savings.monthlySavings, savings.monthlySavingsSubtitle, savings.unpaidMonths,
savings.overdueMonths, savings.payableAmount, savings.payBefore,
savings.lateFeeWarning, savings.monthlyPaid, savings.noMonthlyDues,
savings.noMonthlyDuesDesc, savings.pendingReview, savings.payMonthTitle,
savings.paymentPendingBlocked, savings.monthlyDuesComputed, savings.currentMonth,
dashboard.monthlySavingsReminderTitle, dashboard.monthlySavingsReminderDesc,
dashboard.monthlySavingsLateFee, validation.period
```
Use the exact copy from the spec: banner shows count, total payable, and the deadline before the late fee. BN uses **মাসিক সঞ্চয়** (not DPS).

- [ ] **Step 2: Update `MemberDashboard.jsx`**

- Read `const monthly = dashboardData?.monthlySavings;` and compute `monthlySummary = monthly?.summary`.
- Replace the overdue-only banner block with:
  - monthly banner when `monthlySummary?.unpaidCount > 0`: title, `dashboard.monthlySavingsReminderDesc` with `{count, amount: formatMoney(totalPaisa), date: formatDate(deadline)}`, late-fee line when `overdueCount > 0`, button to `/savings/my/dues`.
  - keep the existing generic overdue banner only for real (non-monthly) overdue dues.
- Build `monthlyRows = (monthly?.periods || []).map(period => ({ ...period, savingsType: 'monthly', __computed: true, _id: `monthly-${period.period}`, totalDuePaisa: period.totalPaisa }))`.
- Dues table rows = `[...monthlyRows, ...dues.items.filter(d => d.savingsType !== 'monthly')]` sorted by due date; summary counts use `dues.summary` (already merged).
- Pay action: computed row pushes `/savings/my/dues`; pending row shows `savings.pendingReview` text instead of a button.
- Import `SAVINGS_DUE_STATUS` from `@/lib/constants` if such a file exists; otherwise replace the existing undefined reference with the literal `'paid'`.

- [ ] **Step 3: Update My Dues page**

- `const monthly = data?.monthly; const monthlyPeriods = monthly?.periods || [];`
- Add a computed monthly panel above the filter card:
  - summary strip: unpaid months, total payable, deadline, late-fee warning.
  - table with Period, Principal, Late Fee, Total, Due Date, Status, Action.
  - status badge uses `period.status` (`due`/`overdue`); show `savings.currentMonth` tag for `isCurrentPeriod`.
  - Pay button opens the existing modal with `payTarget = { kind: 'monthly', period: entry.period, dueNo: entry.dueNo || entry.period, totalDuePaisa: entry.totalPaisa }`.
  - pending row: show `savings.pendingReview`, no button.
- Change real due Pay to set `payTarget = { kind: 'due', id: due._id, dueNo: due.dueNo, totalDuePaisa: due.totalDuePaisa }`.
- `handlePay` posts FormData to `/savings/my/months/${payTarget.period}/pay` when `kind === 'monthly'`, else `/savings/dues/${payTarget.id}/pay`; both use the same amount/slip fields and idempotency key.
- Modal title: monthly uses `savings.payMonthTitle` with `{period}`; real dues keep `savings.payTitle`.
- Empty state: show the monthly panel even when `dues.length === 0`, and use `savings.noMonthlyDues` / `savings.noMonthlyDuesDesc` when there is nothing at all.
- Keep paid/cancelled monthly history in the lower table.

- [ ] **Step 4: Update My Savings page**

- Read `const monthly = dashboard.monthly || {}; const monthlySummary = monthly.summary || {};`
- Add a fifth summary card or a dedicated panel: `savings.unpaidMonths` with count and `savings.payableAmount` with `formatMoney(totalPaisa)`, link to `/savings/my/dues`.
- Do not change the accounts/schemes/transaction sections.

- [ ] **Step 5: Guard admin monthly generation**

In `frontend/app/savings/dues/page.jsx`, catch `requestError?.code === 'MONTHLY_DUES_COMPUTED'` and show `toast.error(tr('savings.monthlyDuesComputed'))`; otherwise keep the existing message. No other admin dues behavior changes.

- [ ] **Step 6: Verify no raw keys and build**

Run: `npm run build` in `frontend`.
Expected: production build succeeds.
Then scan the touched files for `tr('...')` literals and confirm every key exists in both `en` and `bn` maps:
`rg "tr\('(savings|dashboard|validation)\.[^']+'" frontend/components/dashboard/MemberDashboard.jsx frontend/app/savings/my/dues/page.jsx frontend/app/savings/my/page.jsx frontend/app/savings/dues/page.jsx`
Compare against `frontend/lib/i18n.js`; no key may be missing from either map.

- [ ] **Step 7: Commit**

```bash
git add frontend/components/dashboard/MemberDashboard.jsx frontend/app/savings/my/dues/page.jsx frontend/app/savings/my/page.jsx frontend/app/savings/dues/page.jsx frontend/lib/i18n.js
git commit -m "feat(ui): show computed monthly savings and reminders with EN/BN copy"
```

---

### Task 7: Full Verification and Documentation

**Files:**
- Modify: `backend/.env.example` (only if Task 4 missed anything)
- Modify: `README.md` / `docs/` (savings automation section)
- Test: full backend suite, frontend build

**Interfaces:**
- Consumes everything above.
- Produces a verified branch with no monthly advance-generation references.

- [ ] **Step 1: Run the full backend suite**

Run: `npm test` in `backend`.
Expected: every test file passes, including the new monthly/reminder/cleanup/API tests and the rewritten automation/cron/lazy/payment/settings tests.

- [ ] **Step 2: Fix failures at the root**

For any failure, read the failing assertion and the service path it exercises; do not weaken tests or add `skip`. Re-run the single file first, then the full suite.

- [ ] **Step 3: Run the frontend build**

Run: `npm run build` in `frontend`.
Expected: success with no missing translation keys and no reference errors.

- [ ] **Step 4: Update docs**

Add a short section to `README.md` (or the existing savings docs) describing:
- monthly savings are computed from `joinDate` and paid months, priced live from settings;
- when a monthly due row is created;
- the daily reminder window and channels;
- the SMS env variables and the cron URL/secret.

- [ ] **Step 5: Final consistency scan**

Run:
`rg "ensureDuesForPeriod\(['\"]monthly|saveDuesForPeriod|generateDuesForPeriod\(['\"]monthly|SAVINGS_AUTOMATION_COOLDOWN_MS|node-cron" backend frontend`
Expected: only the guard/tests that assert monthly generation is rejected; no production caller generates monthly dues in advance.

- [ ] **Step 6: Commit**

```bash
git add README.md backend/.env.example
git commit -m "docs(savings): document derived monthly dues and reminder setup"
```

---

## Self-Review Checklist

- [ ] Every spec requirement maps to Task 1–7: computation, live pricing, join month, payment-time due, no advance bills, cleanup, reminders (in-app/email/SMS), one-per-day, window, EN/BN, admin guard, tests.
- [ ] Every cross-task name matches: `MonthlyState`, `getMonthlySavingsState`, `syncMonthlyDue`, `payMonthlySaving`, `removeObsoleteMonthlyDues`, `runSavingsReminders`, `runReminderSafetyNet`, `monthlySavings`, `monthly`.
- [ ] Every Review Focus line has a test: mid-month join (Task 1), timezone (Task 1), settings changes (Task 1/2), pending payments (Task 2/4), concurrent reminders (Task 4).
- [ ] No task tells the implementer to "handle edge cases" or "add validation" without naming the behavior.
