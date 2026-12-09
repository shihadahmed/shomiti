# Monthly Savings — Derived Dues & Daily Reminders

Date: 2026-12-10
Status: Approved (Option A)

## Intent

Stop creating advance `SavingsDue` bills for monthly savings. A member's monthly
obligation becomes a computed value: months from their `joinDate` month through
the current month, minus months already paid. Amounts are priced live from the
active **Settings → Savings Configuration** record. Remind unpaid active members
daily from the 1st until the configured due day through in-app notifications,
email, and SMS.

Naming stays **Monthly Savings / মাসিক সঞ্চয়**. Half-yearly savings keep their
current due-generation behavior. Nothing is called "DPS".

## Goals

- No bulk or lazy creation of monthly `SavingsDue` rows.
- One source of truth for unpaid months: join month → current month, minus paid
  monthly periods.
- Live pricing: principal and late-fee percentage always come from current
  Savings Settings. Due day comes from current Settings at calculation time.
- A monthly due row is created only when a payment for that month starts.
- Daily reminders on days 1..`monthlyDueDay` (Asia/Dhaka), one per member per
  day, across available channels, stopping immediately after payment.
- Clean up obsolete unpaid monthly due rows that have no pending payment.
- EN/BN UI with no raw i18n keys.

## Non-goals

- No change to half-yearly or one-time due behavior.
- No change to ledger, approval, or receipt mechanics.
- No partial payments.
- No new admin reminder-management screen.
- No "DPS" terminology anywhere.

## Computation

Service: `backend/src/services/monthly-savings.service.js`.

For a member and a reference instant `now`:

1. Build `YYYY-MM` periods from the Dhaka calendar month of `joinDate` through
   the Dhaka calendar month of `now`, inclusive.
2. Paid periods = monthly `SavingsDue` rows for the member with
   `status = paid`, matched by `period`.
3. Unpaid periods = the difference.
4. For each unpaid period compute:
   - `dueDate` = configured `monthlyDueDay` at 23:59:59.999 Asia/Dhaka (UTC+6),
     in that period's month.
   - `principalPaisa` = current `monthlyPrincipalPaisa`.
   - `lateFeePaisa` = principal × current `lateFeePercent` when
     `now > dueDate`, else 0.
   - `status` = `overdue` when a late fee applies, else `due`.
5. Summaries: `unpaidCount`, `overdueCount`, `principalPaisa`, `lateFeePaisa`,
   `totalPaisa`, `deadline` (current period due date), `currentPeriod`.

Join-month rule: the join month counts as a full payable month. If its due day
has already passed, it carries the late fee.

## Payment flow (Option A)

New member endpoint: `POST /api/savings/my/months/:period/pay`
(multipart, same slip handling as due payments).

1. Resolve the authenticated member.
2. Validate the period is a computed unpaid month.
3. Compute the payable amount from Settings at request time.
4. Find or create the monthly `SavingsDue` for that member/period:
   - existing paid → conflict;
   - existing unpaid → sync principal, late fee, total, due date and status to
     the live computation;
   - missing → create it with the current computation.
5. Call the existing `paySavingsDue` with the computed amount. Approval, ledger,
   receipt and notification behavior stay unchanged.
6. The existing due-based endpoint remains for half-yearly, one-time and any
   real due row.

Admin manual entry continues to create/record month payments as today.

## API shape additions

- `GET /api/savings/my/dues` adds `monthly: { periods, summary }`; unpaid
  monthly rows are excluded from `items` to avoid double display.
- `GET /api/savings/my` adds `monthly` summary; `duesSummary` includes computed
  monthly counts/amount plus real half-yearly dues.
- `GET /api/dashboard/my` adds `monthlySavings` with the same periods/summary.
- `GET /api/savings/dues` (staff) excludes obsolete unpaid monthly rows after
  cleanup; paid history and half-yearly remain.
- `POST /api/cron/run-savings-cycle` additionally runs reminders and returns
  `reminders: { considered, sent, skipped, channels }`.
- `POST /api/savings/dues/generate` rejects `savingsType = monthly` with
  `MONTHLY_DUES_COMPUTED`; half-yearly generation is unchanged.

## Reminders

Service: `backend/src/services/savings-reminder.service.js`.

Window: Dhaka day-of-month between 1 and `monthlyDueDay` inclusive. Outside the
window no reminders are sent (late fees apply after the due day).

Recipients: active members with `unpaidCount > 0` (current or previous months).

Channels:
- **In-app**: `Notification` type `savings_reminder`, link `/savings/my/dues`,
  metadata with month count, total, deadline, period list.
- **Email**: new `sendMonthlySavingsReminderEmail` in the existing email
  service, using the member's language (`User.language`, default `bn`).
- **SMS**: provider-agnostic `backend/src/services/sms.service.js`, disabled by
  default. Posts JSON `{ to, senderId, message }` to `SMS_API_URL` with a
  configurable auth header. Only attempted when `SMS_ENABLED=true` and the
  member has a phone.

Dedup: new `SavingsReminder` model with unique `(member, reminderDate)` and
`reminderDate` as `YYYY-MM-DD` in Dhaka. The row is claimed before sending, then
updated with per-channel results, so a retry cannot send twice in one day.
Sending is serialized per process and failure of one channel never blocks the
others.

Triggers:
- Daily cron endpoint (awaited).
- Lazy safety net on member/admin savings/dashboard responses, cooldown-gated
  and fire-and-forget, so a missing cPanel cron cannot silence reminders.

Message content shows unpaid month count, total payable, and the current-month
deadline; overdue months mention the late fee. Copy exists in EN and BN.

## Cleanup

`removeObsoleteMonthlyDues()` deletes monthly `SavingsDue` rows with status
`due` or `overdue` that have no pending `Payment` referencing them. Paid and
cancelled rows are preserved as history. Runs idempotently from the cron cycle
and is also exposed as `npm run migrate:cleanup-monthly-dues`.

## Removed behavior

- `ensureCurrentPeriodDues` only ensures the current half-yearly period.
- Monthly lazy generation, monthly cron generation, and monthly `due_generated`
  notifications stop.
- `refreshOverdueDues*` continues for real due rows (half-yearly and
  payment-time monthly rows).

## UI

- Member dashboard: monthly savings banner (unpaid count, total, deadline,
  late-fee warning) + computed month rows in the dues section.
- My Dues: computed unpaid-month panel with Pay per month, pending-payment
  state, and the existing table for paid/half-yearly history.
- My Savings: monthly unpaid summary card.
- Admin dues page: keeps history/half-yearly; monthly generation button rejects
  monthly with a clear translated message.
- All new strings added to both EN and BN maps in `frontend/lib/i18n.js`.

## Tests

- Computation: join month inclusion, paid exclusion, live settings changes,
  late fee after the due day, timezone-exact due dates.
- Payment: creates a due only at payment time, amount matches live settings,
  repeated payment blocked, reminders stop after payment.
- Reminders: window boundaries, one per day per member, EN/BN content,
  email outbox entries, SMS called only when enabled, previous unpaid months
  included, pending payments still reminded.
- Cleanup: removes obsolete unpaid monthly rows, keeps pending/paid/cancelled.
- Existing suite updated: lazy tests now expect no monthly bills; cron summary
  counts only half-yearly generation plus reminders.

## Risks

- Legacy unpaid monthly rows: cleanup is destructive by design; pending
  payments keep their rows.
- Settings changes alter outstanding computed amounts (intended).
- Reminder email/SMS delivery depends on credentials; failures are recorded and
  never block the request or other members.
