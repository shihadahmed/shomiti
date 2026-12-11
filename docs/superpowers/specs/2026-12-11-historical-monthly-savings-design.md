# Historical Monthly Savings — Start Month, Backdated Entries, Waived Late Fees

Date: 2026-12-11
Status: Draft for approval (revision 2 — after adversarial code review)

## Intent

The cooperative operated offline before digitization. Members joined and paid
monthly savings long before their records existed in this system, so the current
computation (join month → current month) hides every pre-digitization month.

This change adds an optional **savings start month** to Savings Settings. For
members already on the roster when that month is first saved, monthly dues are
computed from the start month (or their earlier `joinDate`) through the current
month. Members and authorized staff then see the full historical unpaid list.
Authorized staff can record a historical payment with the **real payment date**
and can **waive the late fee** for a payment that was actually made on time
offline. The waiver is audited. Members cannot backdate a payment or waive a
fee themselves.

Naming stays **Monthly Savings / মাসিক সঞ্চয়**.

## Changes from revision 1 (review findings)

Revision 1 assumed a few things about the code that are false. This revision
fixes them:

1. A waiver is **not** a stored flag that only `paySavingsDue` needs to respect.
   Four other writers recompute or delete late fees. The waiver is now
   first-class in `buildMonthlyState`, `syncMonthlyDue`, `refreshOverdueDues`,
   `ensureSavingsDue`, and `removeObsoleteMonthlyDues`.
2. `applyPosting` is a private function in `savings.service.js`, not
   `ledger.service.js`. Pending cash/bank payments currently drop `paidAt`.
3. Reminders pass a **partial** rules object and omit `createdAt`, so they would
   never see the start month.
4. Monthly manual entry currently honours a custom `amount`; monthly must ignore
   it once pricing moves to `syncMonthlyDue`.
5. Admin dashboard totals and due/late-fee reports are built from materialized
   `SavingsDue` rows and do **not** include computed monthly dues. That is
   pre-existing behaviour and is now an explicit non-goal, not a claim.
6. `savings.manual_entry_all` must not unlock rate editing. The start month is
   editable with that permission; principals/rates still require
   `savings.configure`.
7. Custom roles currently fall back to the member menu. Navigation gets a scoped
   permission fallback so `admin`/`accounts` can reach the screens.
8. The existing API test setup has no `Role` documents, so every
   `requirePermission` route returns 403. Tests must seed roles.
9. The member profile reads `account.currentBalance`, but accounts expose
   `balancePaisa`; it also calls a route that does not exist.

## Goals

- Add optional `SavingsSettings.savingsStartPeriod` (`YYYY-MM`, e.g. `2025-10`)
  and expose a month/year picker in **Settings → Savings & Payment Rules**.
- Apply the start month only to members already on the roster when the setting is
  first saved (the chosen **roster snapshot** rule). Members added later start at
  their `joinDate`. An explicit `joinDate` earlier than the start month always
  wins.
- Let authorized staff list every computed unpaid month for a selected member,
  in the Manual Savings Entry modal and on the member profile's Savings tab.
- Let authorized staff record one or more of those months with a historical
  `paidAt`; the payment, receipt, savings transaction and ledger entry carry the
  historical date.
- Let authorized staff waive the late fee per entry. The due records the waiver
  and an explicit audit entry is written. The waiver survives every later
  recomputation.
- Keep member self-service strict: no backdating, no waiver flag, no elevation
  of privilege, and **no online payment of a month before the current month**.
  Historical months are recorded and settled by staff during the migration.
- Leave dashboard and report totals unchanged (confirmed decision).
- Full English and Bengali copy for every new label, hint and validation
  message. No raw i18n keys.

## Non-goals

- No per-member savings start field. (`joinDate` remains the member-level
  override; the roster snapshot covers founders whose join date was not
  backdated.)
- No bulk historical import and no new batch payment endpoint. Multiple months
  are submitted as separate payments/receipts, one per month.
- No change to half-yearly or one-time due generation.
- **No change to dashboard totals or reports.** `dashboard.service.js:105-139`
  and `report.service.js:44-71` aggregate materialized `SavingsDue` rows.
  Computed historical monthly dues therefore do not appear in admin dashboard
  totals or the dues/late-fee exports. This is pre-existing behaviour for
  monthly dues and is out of scope.
- No change to cash/bank approval mechanics: a cash or bank manual entry is
  still pending until approved. The month stays in the computed unpaid list with
  a "pending review" marker until approval.
- No automatic waiver and no member-facing waiver control.
- No change to the member statement's date filter semantics (it still filters on
  record creation time). The receipt and ledger are the authoritative historical
  dates.
- No member self-service payment for months before the current Dhaka month. Those
  months are visible but read-only in the member portal; staff record them.
- No fix for the pre-existing dead `Payment.findOne({ idempotencyKey })` guard
  (`Payment` has no such field). Manual entry does not send an idempotency key,
  so this change neither relies on nor worsens it.

## Constraints and verified facts

- `buildMonthlyState()` (`backend/src/services/monthly-savings.service.js:100`)
  computes `startPeriod` from `joinDate || createdAt` at line 111, derives the
  late fee from the live percentage at lines 130-132, and returns
  `{ memberId, joinPeriod, periods, summary }`.
- `getMonthlySavingsState()` selects only `period status dueNo` at line 194, so
  waiver fields never reach the list today.
- `syncMonthlyDue()` overwrites `lateFeePaisa/totalDuePaisa` at line 256 and
  numbers the due from its `dueDate` at line 258.
- `refreshOverdueDues()` (`savings.service.js:216-260`) and `ensureSavingsDue()`
  (`:282-362`, recalc at `:312-319`) rewrite late fees for `due` rows.
- `removeObsoleteMonthlyDues()` (`monthly-savings.service.js:323-336`) deletes
  every unpaid monthly row without a pending payment and runs on each staff dues
  request (`savings.controller.js:13-19`).
- `paySavingsDue()` (`savings.service.js:438-622`) ignores `payload.paidAt`,
  recalculates the fee at `:463-473`, sets `paidAt` to `nowInDhaka()` at `:528`
  and `:572`.
- `verifyPayment()` sets `pmt.paidAt = pmt.paidAt || nowInDhaka()` at `:677` and
  `due.paidAt = nowInDhaka()` at `:697`.
- `applyPosting()` is private in `savings.service.js:725-784`; it hardcodes
  `txn.postedAt = nowInDhaka()` at `:746` and calls `postJournal` without a date
  at `:763-770`.
- `postJournal()` uses `date` for both `entry.date` and the JV number
  (`ledger.service.js:93`).
- `createManualSavingsEntry()` (`savings.service.js:919-1030`) honours
  `isCustomAmount` for monthly at `:949-955` and passes `paidAt` into a payload
  field that `paySavingsDue` ignores at `:998`.
- `updateSavingsSettingsRules` counts only four rate fields as "provided"
  (`savings.validator.js:111-122`); `settingsRules()` returns only those four
  (`savings-settings.service.js:110-117`).
- `requirePermission(...)` is OR-semantics (`authorize.js:19-31`); the savings
  router applies `requireStaff` at line 96, so new staff routes go below it.
- `savings.configure`, `savings.manual_entry_all` and `savings.view` are real
  permissions (`constants.js:280-284`). `treasurer` has all three
  (`constants.js:434-437`); `president` and `general_secretary` have
  `savings.view` only.
- `admin` and `accounts` are **custom** roles: `frontend/lib/navigation.js:193`
  maps unknown roles to `member`, and `/savings` (`:27-31`) and `/settings`
  (`:151-156`) are role-name lists.
- The member profile calls the non-existent `/members/:id/savings`
  (`frontend/app/members/[id]/page.jsx:61-65`) and reads
  `account.currentBalance` (`:142-146`). The profile response returns `accounts`
  next to `member` (`member.service.js:451-459`) and `SavingsAccount` uses
  `balancePaisa`.
- Reminders build `effectiveRules` from three fields and select members without
  `createdAt` (`savings-reminder.service.js:100-110`).
- `monthly-savings-api.test.js:45-54` creates a `super_admin` user without a
  `Role` document; `authenticate` derives permissions from `Role`
  (`auth.js:35-39`), so `requirePermission` routes would return 403.
- Money is integer paisa. Due dates and "current month" are computed in
  Asia/Dhaka.

## Approaches considered

**A. Global floor for every member.** Start = earlier of the member's join month
and `savingsStartPeriod`, for all members, forever. Simplest, but a member who
joins in 2027 would also appear to owe from 2025 until someone intervenes.
Rejected.

**B. Roster snapshot (chosen).** When a non-null start month is first saved,
record `savingsStartConfiguredAt`. The floor applies to members whose record
existed at that moment; members created later start at `joinDate`. A `joinDate`
earlier than the floor always wins. Keeps future joiners correct with one stored
timestamp.

**C. Per-member savings start.** Add an optional start month to each member, with
the global setting as a default. Most explicit, but adds member UI, validation,
API fields and a migration for every member. Rejected for now.

## Design

### 1. Settings model and service

`backend/src/models/SavingsSettings.js` gains:

- `savingsStartPeriod: { type: String, default: null }` — `^\d{4}-(0[1-9]|1[0-2])$`.
- `savingsStartConfiguredAt: { type: Date, default: null }` — server-managed
  roster cutoff.

`backend/src/services/savings-settings.service.js`:

- Add `savingsStartPeriod` to `EDITABLE_FIELDS`.
- `normalizeUpdates` accepts `null` or `''` to clear. A non-null value must match
  `YYYY-MM`, be between the floor `2000-01` and the current Dhaka month, and be
  otherwise rejected with `ApiError.badRequest(..., 'INVALID_START_PERIOD')`.
  The floor stops typo values (e.g. `1900-01`) from generating thousands of
  periods per member.
- **Snapshot once.** In `updateSavingsSettings`, when the stored value is `null`
  or missing and the new value is non-null, set
  `savingsStartConfiguredAt = new Date()`. Changing one non-null value to another
  keeps the original cutoff. Clearing sets both to `null`. Re-setting after a
  clear takes a new snapshot.
  Rationale: re-snapshotting on every edit would silently promote members who
  joined after the first save to "founders" whenever the start month is corrected.
- **Field-level authorization.** The route allows `savings.configure` or
  `savings.manual_entry_all`, but the service only permits rate fields
  (`monthlyPrincipalPaisa`, `halfYearlyPrincipalPaisa`, `monthlyDueDay`,
  `lateFeePercent`) when `actor.permissions` contains `savings.configure`. An
  actor with only `savings.manual_entry_all` may change
  `savingsStartPeriod` and nothing else. When `actor.permissions` is not an
  array (direct service call from tests/internal code) the check is skipped; the
  route is the authorization boundary.
- `settingsRules()` returns `savingsStartPeriod` and `savingsStartConfiguredAt`
  in addition to the existing rates.
- The existing `savings_settings.updated` audit already records before/after, so
  the start month and cutoff are audited automatically.

No migration: documents without the fields read as `null`.

### 2. Start-month computation

`backend/src/services/monthly-savings.service.js`, inside `buildMonthlyState()`:

```
joinPeriod = periodOf(member.joinDate || member.createdAt || now)
currentPeriod = periodOf(now)

startPeriod = joinPeriod
if (rules.savingsStartPeriod && rules.savingsStartConfiguredAt) {
  if (joinPeriod < rules.savingsStartPeriod) {
    startPeriod = joinPeriod                 // explicit earlier join date wins
  } else if (member.createdAt && member.createdAt <= rules.savingsStartConfiguredAt) {
    startPeriod = rules.savingsStartPeriod   // founding member, not backdated
  }
}
if (startPeriod > currentPeriod) startPeriod = currentPeriod
```

**Fail closed:** the floor applies only when the cutoff exists. A missing cutoff
means "not configured" and is ignored, so a partial rules object can never
retroactively bill every member. The reminders caller is fixed in §3 so this
does not happen in practice.

Add `startPeriod` to the returned state and keep `joinPeriod` as a
backwards-compatible alias for the same value. Every consumer that already reads
`getMonthlySavingsState()` (member dashboard, my-dues, staff APIs) picks up the
rule.

### 3. Waiver integrity (new, required before any UI)

A waived due must survive every existing late-fee writer. All of the following
change together:

1. **`getMonthlySavingsState`** selects
   `period status dueNo lateFeeWaived lateFeeWaivedPaisa`.
2. **`buildMonthlyState`** treats a due row's waiver as authoritative:

   ```
   const waived = dueRow?.lateFeeWaived === true;
   const lateFeePaisa = waived ? 0 : (isOverdue ? round(principal * percent / 100) : 0);
   ```

   Each period entry also returns `lateFeeWaived` and `lateFeeWaivedPaisa`.
   A `cancelled` row is excluded from `periods` (like `paid`) so it can never be
   presented as payable.
3. **`syncMonthlyDue`** takes the fee from the state entry (already 0 when
   waived) and must not resurrect it. It sets `lateFeeWaived` only on insert
   (`$setOnInsert: false`) and never clears it. The unique-key catch branch maps
   a `cancelled` row to `DUE_CANCELLED` instead of rethrowing a raw `11000`.
4. **`refreshOverdueDues`** adds `lateFeeWaived: { $ne: true }` to its query, so
   it neither recalculates nor notifies a waived row.
5. **`ensureSavingsDue`** skips the late-fee recomputation block when
   `existing.lateFeeWaived === true`.
6. **`paySavingsDue`** skips the late-fee recalculation at `:463-473` when
   `due.lateFeeWaived === true`.
7. **`removeObsoleteMonthlyDues`** adds `lateFeeWaived: { $ne: true }` to its
   delete filter. Without this, the cleanup that runs on every staff dues request
   can delete the waived row between the waiver write and the payment.

The waiver is written by `createManualSavingsEntry` immediately before calling
`paySavingsDue`. If the payment fails, the waived row survives (protected from
cleanup) and a retry re-uses it. No transaction spanning both calls is required;
the payment itself remains transactional.

### 4. Permissions and navigation

Savings settings API:

- `GET /api/savings/settings` → `requirePermission('savings.configure',
  'savings.manual_entry_all')`.
- `PATCH /api/savings/settings` → same route gate; field-level check in the
  service (§1) keeps rate changes behind `savings.configure`.
- The settings page shows the Savings tab when the user has either permission
  (mirrors the API). Rate inputs are disabled with an explanatory hint when the
  user lacks `savings.configure`; the start month stays editable.

Manual entry and staff member view:

- Manual entry stays behind `savings.manual_entry_all`.
- The new staff monthly-state endpoint is behind `savings.view` so the member
  profile can show the list; the Record Payment action remains behind
  `savings.manual_entry_all`.
- The waiver is enforced in the service as well as the route: the actor must
  carry `savings.manual_entry_all` and the savings type must be monthly.

Member portal:

- `POST /savings/my/months/:period/pay`, `POST /savings/dues/:id/pay` and
  `POST /savings/payments/offline` never read a waiver or a historical date from
  the request body. The backdate/waiver inputs are internal options passed only
  by `createManualSavingsEntry`.
- A member may only pay the **current** monthly period online. A monthly period
  earlier than the current Dhaka month is rejected for member actors with
  `403 HISTORICAL_PAYMENT_STAFF_ONLY`, on every payment entry point (see §6.1).

Navigation (`frontend/lib/navigation.js`):

- `menuSectionsForRole(role, permissions = [])` keeps today's exact behaviour for
  the five built-in role names.
- For any other (custom) role, an item is visible when it is flagged
  `always: true` or its `anyPermission` list intersects the user's permissions.
  Built-in role behaviour does not change.
- Flag `/dashboard` as `always: true`; give `/savings` the
  `anyPermission: ['savings.view', 'savings.manual_entry_all', 'savings.configure']`
  and `/settings` the same list. This lets a custom `admin`/`accounts` role reach
  both screens without impersonating a built-in role.
- `SidebarV2.jsx` and `GlobalSearch.jsx` pass `user.permissions` alongside the
  role. `searchHrefsForRole` takes the same optional argument.

### 5. Staff monthly-state API and views

New endpoint (below `router.use(requireStaff)`):

`GET /api/savings/members/:memberId/monthly`

- `requirePermission('savings.view')`.
- Validates `memberId` as a Mongo id (new `memberMonthlyStateRules`).
- Returns `{ success: true, data: { monthly } }` using
  `getMonthlySavingsState(memberId)`.

Manual Savings Entry modal (`frontend/app/savings/page.jsx`):

- When the modal is open, the member is selected, and the type is `monthly`, the
  page fetches the member's monthly state.
- Replace the free-text period field for monthly with a multi-select list of
  computed unpaid months. Each row shows period, principal, late fee (or
  "waived" when the waiver box is ticked), total, due date, status (`due` /
  `overdue`), and a disabled "pending review" state for months with a pending
  payment. Months without a late fee render the waiver as a no-op.
- Select-all / clear actions, a selected-count line, and a computed total (with
  and without the waiver).
- One period selected works exactly like today. Several selected periods are
  submitted sequentially; each creates its own payment, receipt and ledger
  entry. A summary toast reports successes and failures; failed rows stay
  selected for retry.
- The amount input and the "custom amount" checkbox are hidden for monthly.
  Monthly pricing always comes from the rules. For `half_yearly` and `one_time`
  the existing free-text period and amount fields are unchanged.
- Historical payment date input (`type="date"`, empty = now) and the
  **"Waive late fee (historical migration entry)"** checkbox are shown for
  monthly entries. The same date and waiver apply to every selected month. The
  checkbox is only reachable by users who can open the modal
  (`savings.manual_entry_all`).

Member profile Savings tab (`frontend/app/members/[id]/page.jsx`):

- Add a "Monthly Savings Dues" card above the account cards, fed by the new
  endpoint. It lists all computed unpaid months with amounts, due dates and
  status, plus a Record Payment action per row that opens the Manual Savings
  Entry modal pre-selected for that member and month.
- The Record Payment action is hidden without `savings.manual_entry_all`.
- Fix the tab's data source: delete the `/members/:id/savings` call, read
  `memberResponse.accounts`, and render `account.balancePaisa` with
  `formatMoney`. Show the total across accounts and drop the unsupported
  "total deposited" tile (the profile only returns the last 20 transactions).

Deep link from the member profile to the modal:
`/savings?manual=1&memberId=<id>&memberName=<name>&period=<YYYY-MM>`. The savings
page reads the params once on mount, pre-fills the modal, opens it, then clears
the params with `router.replace('/savings')` so a refresh does not reopen it.

### 6. Manual entry: historical date and waiver

New shared helper `backend/src/utils/dhaka-date.js`:

- `parseDhakaDateInput(value)` accepts:
  - `YYYY-MM-DD` → 12:00 Dhaka (`T06:00:00Z`), so the calendar date is stable in
    every viewer timezone;
  - `YYYY-MM-DDTHH:mm[:ss]` with no offset → interpreted as Dhaka wall time;
  - an ISO string with `Z` or an explicit offset → parsed as that instant.
- `dhakaCalendarDate(value)` returns `YYYY-MM-DD` for future-date checks.
- Rejects unparsable values with `INVALID_PAYMENT_DATE`.

`backend/src/services/savings.service.js` — `createManualSavingsEntry`:

- Parse `paidAt` with the helper. Reject a date-only value later than today's
  Dhaka calendar date, and a time-bearing value later than now. A date-only
  "today" is always accepted, even before noon (`INVALID_PAYMENT_DATE`).
- For monthly, reject a `paidAt` earlier than the first day of the selected
  period's month (`INVALID_PAYMENT_DATE`).
- Monthly entries go through `syncMonthlyDue()` first, so the period must be a
  currently computed unpaid month and prices are live. This also blocks unknown,
  future, already-paid, cancelled and pending periods. The `amount` and
  `isCustomAmount` payload fields are ignored for monthly; the validator makes
  `amount` optional and rejects `isCustomAmount` for monthly.
- If `waiveLateFee` is true and `due.lateFeePaisa > 0`:
  - require `savings.manual_entry_all`;
  - require `savingsType === 'monthly'` (otherwise `WAIVER_NOT_ALLOWED`);
  - capture the fee, set `lateFeePaisa = 0`, `totalDuePaisa = principalPaisa`,
    `lateFeeWaived = true`, `lateFeeWaivedPaisa`, `lateFeeWaivedBy`,
    `lateFeeWaivedAt`, and save;
  - write `savings.late_fee_waived` with the member, period, due number, the
    amount waived, the percentage and the actor.
  - If the computed fee is 0, the flag is a no-op: no fields and no audit entry.
- Non-monthly entries keep the existing create-and-pay path and keep the amount /
  custom-amount controls. `waiveLateFee` on a non-monthly entry is rejected.
- Call `paySavingsDue(due._id, { ... }, actor, req, { paidAt })`. The historical
  date is passed as an **internal option**, never read from `payload`.
- Extend the `savings.manual_entry_created` audit snapshot with `paidAt`,
  `waiveLateFee`, `lateFeeWaivedPaisa` and `period`.

### 6.1 Member payment guard (past months are staff-entry only)

The rule lives in `paySavingsDue()` so every payment path is covered, and is
also checked early in `payMonthlySaving()`:

```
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

- `currentDhakaPeriod()` uses the existing `dhakaDateParts()` helper in
  `savings.service.js` (line 57), so no new circular import is introduced.
- `payMonthlySaving()` runs the same check on the period before calling
  `syncMonthlyDue()`, so a rejected member payment does not leave a stray due
  row behind.
- Staff (any non-member actor) are unaffected; they use manual entry anyway.
- The member dues UI (`frontend/app/savings/my/dues/page.jsx`) uses the
  `monthlySummary.currentPeriod` already returned by `buildMonthlyState()`:
  earlier months render an amount and status but no Pay button, with the
  `savings.pastMonthStaffOnly` hint. If a stale UI still submits, the translated
  `HISTORICAL_PAYMENT_STAFF_ONLY` error is shown.

### 7. Payment pipeline and ledger

`backend/src/services/savings.service.js` — `paySavingsDue`:

- New internal option `{ paidAt }` (validated by the caller). Define
  `businessDate = paidAt || nowInDhaka()`.
- `Payment.paidAt`:
  - immediate (mobile/bkash/nagad/rocket): `businessDate`;
  - pending (cash/bank): `paidAt` when supplied, otherwise `undefined` (today's
    behaviour). This preserves the approval-time default while letting a
    historical pending entry keep its real date.
- `SavingsDue.paidAt` and `SavingsTransaction.postedAt` (immediate path):
  `businessDate`.
- `Payment.createdAt`, `confirmedAt`, `SavingsTransaction.createdAt` and all
  document numbers stay at the real recording time.
- Pass `effectiveDate: businessDate` to `applyPosting`, including the pending
  path (stored on the transaction for later approval) — see below.
- Skip the late-fee recalculation when `due.lateFeeWaived` is true.

`applyPosting({ txn, actor, session, effectiveDate = nowInDhaka() })`:

- `txn.postedAt = effectiveDate`.
- `postJournal({ ..., date: effectiveDate, numberingDate: new Date() })`.

`postJournal` gains an optional `numberingDate = date`; the JV number uses
`numberingDate` while `entry.date` uses `date`. For normal postings the two are
equal, so nothing changes. A backdated JV gets a current-year number and a
historical `date`, keeping the audit sequence monotonic.

`verifyPayment`:

- `const effectiveDate = pmt.paidAt || nowInDhaka();`
- Keep `pmt.paidAt = effectiveDate` and `pmt.confirmedAt = nowInDhaka()`.
- `applyPosting({ txn, actor, session, effectiveDate })`.
- `due.paidAt = effectiveDate` (not `nowInDhaka()`).
- `DUE` numbers continue to follow `dueDate` (existing behaviour) and are not
  part of the "real recording time" claim.

Receipt (`backend/src/services/receipt.service.js`):

- Already prints `payment.paidAt`, so the historical date appears automatically.
- When `due.lateFeeWaived` is true, print a short note under the table:
  "Late fee waived — historical migration entry." The late fee row remains and
  shows BDT 0.00 (the due's fee is already zero). Ensure the receipt's payment
  query populates `savingsDue` without a field restriction so the flag is
  available.

### 8. Data model additions

`backend/src/models/SavingsDue.js`:

- `lateFeeWaived: { type: Boolean, default: false, index: true }`
- `lateFeeWaivedPaisa: { type: Number, default: 0, min: 0 }`
- `lateFeeWaivedBy: { type: ObjectId, ref: 'User' }`
- `lateFeeWaivedAt: Date`

All are optional; existing documents are unaffected. The index supports the
cleanup and overdue queries.

### 9. Validation and errors

New or changed validators in `backend/src/validators/savings.validator.js`:

- `updateSavingsSettingsRules`: optional `savingsStartPeriod`, nullable, matching
  `YYYY-MM`; the body custom rule also counts it as a provided field.
- `createManualEntryRules`: `amount` optional for `monthly` and required
  otherwise (custom rule); monthly `period` must match `YYYY-MM`;
  `isCustomAmount` rejected for monthly; `waiveLateFee` optional boolean;
  `paidAt` stays ISO8601 (date-only accepted).
- New `memberMonthlyStateRules` (`memberId` is a Mongo id).

Error codes used by the UI:

- `INVALID_START_PERIOD`
- `INVALID_PAYMENT_DATE`
- `WAIVER_NOT_ALLOWED`
- `HISTORICAL_PAYMENT_STAFF_ONLY`
- `PERIOD_NOT_PAYABLE` (existing)
- `DUE_ALREADY_PAID` (existing)
- `PAYMENT_ALREADY_PENDING` (existing)
- `DUE_CANCELLED` (existing, now reachable from `syncMonthlyDue`)

### 10. UI copy and i18n

Every new string goes into both `en` and `bn` in `frontend/lib/i18n.js` and is
rendered through `tr()`. Required keys:

- Settings: `savings.startPeriod`, `savings.startPeriodHint`,
  `savings.startPeriodYear`, `savings.startPeriodMonth`,
  `savings.startPeriodClear`, `savings.startPeriodCleared`,
  `savings.startPeriodInvalid`, `savings.startPeriodReadOnly`.
- Monthly panel: `savings.unpaidMonthsTitle`, `savings.unpaidMonthsEmpty`,
  `savings.selectAllMonths`, `savings.clearSelection`,
  `savings.selectedMonths` (`{count}`), `savings.selectedTotal` (`{amount}`),
  `savings.selectedWaivedTotal` (`{amount}`), `savings.pendingReview`,
  `savings.lateFeeWaived`.
- Entry form: `savings.waiveLateFee`, `savings.waiveLateFeeHint`,
  `savings.monthlyAmountFixed`, `savings.manualEntryPartial` (`{success}`,
  `{failed}`), `savings.manualEntryFailed`.
- Member portal: `savings.pastMonthStaffOnly` ("This month was handled at the
  office. Contact the treasurer.") and a translated
  `error.HISTORICAL_PAYMENT_STAFF_ONLY`.
- Member profile: `members.monthlyDues`, `members.monthlyDuesEmpty`,
  `members.recordPayment`.

Existing keys to update in both languages:

- `savings.paidAt`: "Payment Date & Time" → "Payment Date" / "পরিশোধের তারিখ".
- `savings.paidAtHint`: mention the real historical date and default-to-now.
- `savings.configHint` (`i18n.js:597` / `:2074`): stop claiming "applies only to
  future dues"; explain the start month and the roster snapshot.
- `savings.configSubtitle` and `savings.monthlyDuesComputed`: mention that
  computation starts from the configured start month where applicable.

No key may render raw. A quick grep for `tr('savings.startPeriod` / `members.monthlyDues`
after implementation is the acceptance check.

### 11. Screen sketches

Settings → Savings & Payment Rules:

```
[ Monthly principal (৳) ]   [ Half-yearly principal (৳) ]
[ Monthly due day ]         [ Late fee (%) ]

[ Savings start month: 2025 ] [ October ]  [Clear]
  Members already on the roster when this is saved will see unpaid
  monthly savings from October 2025. Members added later start from
  their join date.
```

Manual Savings Entry (monthly):

```
Member: Rahima Begum (SNN-0012)                    [Change]

Unpaid months                          [Select all] [Clear]
[ ] 2025-10   ৳10,000 + ৳500 late   ৳10,500   overdue    [pending review?]
[ ] 2025-11   ৳10,000 + ৳500 late   ৳10,500   overdue
[ ] 2026-12   ৳10,000              ৳10,000   due

Payment date: [2025-11-18]
[x] Waive late fee (historical migration entry)
    Records the principal only. The waiver is written to the audit trail.

Selected: 2 months · ৳21,000 · with waiver ৳20,000
```

Member profile → Savings:

```
Monthly Savings Dues
2025-10  overdue  ৳10,500  [Record payment]
2025-11  overdue  ৳10,500  [Record payment]
2026-12  due      ৳10,000  [Record payment]
```

Member portal → My Dues (historical rows are read-only):

```
2025-10  overdue  ৳10,500   Contact the office
2025-11  overdue  ৳10,500   Contact the office
2026-12  due      ৳10,000   [Pay]
```

## Tests

Computation (`backend/tests/monthly-savings*.test.js`):

- No start month → existing join-month behaviour is unchanged.
- Start month + member created before the cutoff + later join date → months from
  the start month.
- Start month + member created after the cutoff → months from `joinDate`.
- `joinDate` earlier than the start month → join month wins.
- Paid months are still excluded; cancelled months are excluded; summary counts
  and late fees are correct for the longer history.
- Missing cutoff → floor is ignored (fail closed).
- Waived due → state reports zero late fee and `lateFeeWaived: true`.

Settings (`backend/tests/savings-settings.test.js`):

- First save sets `savingsStartConfiguredAt`; changing the value keeps it;
  clearing removes both; re-setting after a clear takes a new timestamp.
- Future, malformed and pre-2000 values are rejected.
- Audit before/after contains the start month.
- An actor with only `savings.manual_entry_all` can change the start month but is
  rejected when the payload contains a rate field.

Manual entry and payment (`backend/tests/monthly-savings-*.test.js`):

- Monthly entry with waiver: due has zero late fee, `lateFeeWaived` is true, the
  amount paid is the principal, `savings.late_fee_waived` exists.
- Monthly entry without waiver: principal + late fee is paid.
- Waiver on a half-yearly entry is rejected.
- After waiver, `refreshOverdueDues`, `ensureSavingsDue`,
  `syncMonthlyDue` and `removeObsoleteMonthlyDues` leave the zero fee and the row
  intact.
- Historical `paidAt` lands on `Payment.paidAt`, `SavingsDue.paidAt`,
  `SavingsTransaction.postedAt`, and the journal entry `date`; the receipt date
  is the historical date; the JV number keeps the current year.
- Pending cash entry keeps the historical `paidAt`; approval posts the ledger on
  the historical date and sets `due.paidAt` to it.
- A future `paidAt` and a date-only "today" before noon are handled per §6.
- A member token posting `waiveLateFee` or `paidAt` to a member pay endpoint
  neither waives the fee nor backdates the payment.
- A member cannot pay a past monthly period through `/my/months/:period/pay`,
  `/dues/:id/pay` or `/payments/offline`; each returns
  `403 HISTORICAL_PAYMENT_STAFF_ONLY` and leaves no due/payment behind. The
  current period still succeeds.
- Monthly manual entry for a period outside the computed unpaid list is rejected.

API (`backend/tests/monthly-savings-api.test.js`):

- **Seed `Role` documents** (as `backend/tests/kyc.test.js:65-73` does) before
  creating users, otherwise every `requirePermission` route returns 403.
- `GET /savings/members/:memberId/monthly` returns the historical list for
  staff; a member token is rejected; an unknown member id is a 404/400.
- Settings GET/PATCH are allowed for a custom role carrying
  `savings.manual_entry_all` or `savings.configure`, and rejected otherwise.
- PATCH with only `savings.manual_entry_all` and a rate field returns 403.

Verification: `cd backend && npm test` and `cd frontend && npm run build`.

## Risks and limitations

- **Roster snapshot treats every current member as a founder.** A member who
  joined recently but is already on the roster would also be computed from the
  global start month, even if their `joinDate` is later. Mitigation: save the
  start month before adding recent joiners, or add the per-member start field
  (Option C) later. This trade-off is the user's chosen Option B.
- **Snapshot is immutable until cleared.** Correcting the start month does not
  change who counts as a founder. To re-snapshot, clear the field, save, then set
  the month again.
- **Historical months are staff-entry only.** Members see them but cannot pay
  them online, which removes the double-payment risk during migration. Staff
  record the real offline payment with a historical date and an optional waiver.
- **Historical months use current prices.** Principal, due day and late-fee
  percentage come from the live settings; no rate history is stored.
- **Cash/bank entries remain pending until approved.** The month still shows as
  unpaid (with a pending marker) until the approval step. This preserves the
  existing dual-control rule.
- **Reminders may become noisy.** Once the start month is saved, an eligible
  member can receive a reminder mentioning many unpaid months. This is intended
  for visibility but should be announced to members.
- **Backdated ledger dates** can land in periods that were already reported.
  There is no accounting period lock in this system.
- **Dashboard and reports stay due-row based.** Historical computed dues do not
  appear in admin dashboard totals, the overdue list or the dues/late-fee exports
  until a due row is materialized by a payment. Pre-existing behaviour.
- **Settings access widens to manual-entry staff for the start month only.**
  Rates stay behind `savings.configure`. This is a deliberate narrowing of the
  revision 1 design.
- **`nowInDhaka()` is a pseudo-instant** (server-local fields shifted by the Dhaka
  offset). Existing fields keep using it; historical dates are stored as real
  instants. Near midnight the two bases can differ by up to six hours. Fixing
  that globally is out of scope.

## Open items

None. The start-month rule was chosen as the roster snapshot (Option B).
