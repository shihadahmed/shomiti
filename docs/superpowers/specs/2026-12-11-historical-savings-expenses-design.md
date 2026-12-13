# Historical Savings & Expenses — Backdated Manual Entry System

## Intent & Why

Enable authorized staff (`super_admin`, `admin`, `treasurer`, `accounts` / roles with `savings.manual_entry_all` and expense permissions) to record **historical/backdated entries** across all three manual entry workflows:

1. **Manual Monthly Savings Entry** — Select any active member, multi-select previous unpaid months from configured start month, enter actual historical payment date, choose payment method, optionally waive late fees (logged in AuditLog)
2. **Manual Half-Yearly Savings Entry** — Select any active member, choose previous/current half-yearly cycle (e.g., `2025-H2`, `2026-H1`, `2026-H2`), enter historical payment date, payment method, reference/voucher, optionally waive late fees
3. **Manual Expense Entry** — Full backdated expense recording with Expense Date (any previous month/date), Title, Category, Amount, Payment Source, Paid To/Vendor, Voucher/Reference No, optional Receipt/Voucher Attachment, Notes

All entries post **double-entry ledger journals dated on the historical date**, generate downloadable receipts/vouchers, and log comprehensive AuditLog entries.

---

## Goals

- **Historical Monthly Savings**: Staff can record payments for any unpaid month from `savingsStartPeriod` up to current month
- **Historical Half-Yearly Savings**: Staff can record payments for any half-yearly cycle (Jun 30 / Dec 31 cycles)
- **Historical Expenses**: Staff can record expenses with any past Expense Date, posting ledger journal on that date
- **Permissions**: Strict RBAC — only authorized staff can create backdated entries, waive late fees, or access expenses
- **Audit Trail**: Every backdated entry logs `performedBy`, `targetMember`, `paidAt`, `waiveLateFee`, `lateFeeWaivedPaisa` in AuditLog
- **Duplicate Prevention**: Block duplicate entries for same member + period/cycle
- **i18n**: Full EN/BN localization with zero raw keys in UI
- **Receipts/Vouchers**: Downloadable money receipts for savings, expense vouchers for expenses

---

## Non-Goals

- Member self-service for backdated entries (remains staff-only)
- Automatic late fee calculation for future months (existing logic handles this)
- Recurring expense templates
- Expense approval workflow changes (existing 3-tier approval remains)

---

## Constraints

- **Backend**: Plain JavaScript (`.js`), Node.js/Express, MongoDB/Mongoose
- **Frontend**: Plain JavaScript (`.jsx`), Next.js 14+ App Router, React Server Components where applicable
- **i18n**: All UI text via `tr('key')` from `frontend/lib/i18n.js`
- **Date Handling**: All dates in Asia/Dhaka timezone via `dhaka-date.js` utilities
- **Permissions**: Enforced via `requirePermission` middleware and role checks
- **AuditLog**: Every state-changing operation must write audit entry with `session` support

---

## Approaches Considered

### Approach A: Extend Existing Endpoints (Chosen)

**Pros:**
- Reuses existing `createManualEntry` service and `createExpense` service
- Minimal new code surface area
- Consistent with existing permission model
- Single API contract per domain

**Cons:**
- Need to validate historical date logic in existing validators
- Monthly savings multi-month selection needs new frontend component

### Approach B: New Dedicated Endpoints

**Pros:**
- Clean separation of concerns
- Explicit historical entry APIs

**Cons:**
- Duplicates existing logic (due creation, payment processing, ledger posting)
- More endpoints to maintain and secure
- Inconsistent with current architecture

### Approach C: Batch Processing Endpoint

**Pros:**
- Efficient for bulk historical migration

**Cons:**
- Over-engineered for typical use case (staff recording few months)
- Complex error handling (partial success)
- Not needed for day-to-day operations

---

## Design — Backend Changes

### 1. Savings Service Extensions (`backend/src/services/savings.service.js`)

#### `createManualSavingsEntry` — Already supports historical dates via `paidAt`
- ✅ Accepts `paidAt` (ISO 8601 or YYYY-MM-DD) parsed via `parseDhakaDateInput`
- ✅ Validates `paidAt` not in future
- ✅ For monthly: validates `paidAt` not before savings month
- ✅ Supports `waiveLateFee` with permission check
- ✅ Posts ledger journal on `effectiveDate = paidAt || nowInDhaka()`
- ✅ Logs `savings.manual_entry_created` audit with `performedBy`, `targetMember`, `paidAt`, `waiveLateFee`, `lateFeeWaivedPaisa`

**Enhancement needed**: Support **multi-month** in single request for monthly savings

#### New: `createManualHalfYearlyEntry` (or extend existing)
- Accept: `memberId`, `period` (YYYY-H1/YYYY-H2), `paidAt`, `method`, `providerRef`, `senderNumber`, `bankName`, `note`, `waiveLateFee`
- Validate period format `^\d{4}-H[12]$`
- Check for existing due → block if PAID or PENDING payment
- Create/fetch due with historical `dueDate` (Jun 30 or Dec 31 of that half-year)
- Process payment with `paidAt` as effective date
- Waive late fee if requested (permission check)
- Post ledger journal on `paidAt` date
- Generate receipt

### 2. Expense Service Extensions (`backend/src/services/expense.service.js`)

#### New Fields for Expense Model (`backend/src/models/Expense.js`)
```javascript
expenseDate: { type: Date, index: true }, // The actual date expense was incurred (historical)
voucherNo: { type: String, trim: true, maxlength: 100 }, // Voucher/Reference number
```

#### `createExpense` — Extend to accept `expenseDate` and `voucherNo`
- Validate `expenseDate` not in future (use `parseDhakaDateInput`)
- Store `expenseDate` on expense document
- When approved → `postExpenseToLedger` uses `expenseDate` as journal `date`
- Add `voucherNo` to expense

#### `listExpenses` — Add filter support
- `expenseDateFrom`, `expenseDateTo` filters (distinct from `createdAt` filters)
- `paymentSource` filter (map from `paymentMethod`)

### 3. Validators (`backend/src/validators/`)

#### `savings.validator.js` — Add `createManualHalfYearlyEntryRules`
```javascript
body('memberId').isMongoId(),
body('period').matches(/^\d{4}-H[12]$/),
body('paidAt').optional().isISO8601(),
body('method').isIn(PAYMENT_METHOD_VALUES),
body('providerRef').optional().trim(),
body('senderNumber').optional().trim(),
body('bankName').optional().trim(),
body('note').optional().trim(),
body('waiveLateFee').optional().isBoolean().toBoolean(),
```

#### `expense.validator.js` — Extend `createExpenseRules`
```javascript
body('expenseDate').optional().isISO8601().withMessage('validation.date'),
body('voucherNo').optional().trim().isLength({ max: 100 }),
body('paymentSource').optional().isIn(['cash', 'bkash', 'nagad', 'rocket', 'bank_transfer']),
```

#### `expense.validator.js` — Extend `listExpenseRules`
```javascript
query('expenseDateFrom').optional().isISO8601(),
query('expenseDateTo').optional().isISO8601(),
query('paymentSource').optional().isIn(['cash', 'bkash', 'nagad', 'rocket', 'bank_transfer']),
```

### 4. Routes (`backend/src/routes/`)

#### `savings.routes.js` — Add half-yearly manual entry endpoint
```javascript
router.post(
  '/manual-entry/half-yearly',
  requirePermission('savings.manual_entry_all'),
  createManualHalfYearlyEntryRules,
  validate,
  savingsController.createManualHalfYearlyEntry,
);
```

#### `expense.routes.js` — Already supports create/list with staff middleware
- No new routes needed; extend existing `create` and `list` handlers

### 5. Controllers (`backend/src/controllers/`)

#### `savings.controller.js` — Add `createManualHalfYearlyEntry`
```javascript
export const createManualHalfYearlyEntry = asyncHandler(async (req, res) => {
  const result = await savingsService.createManualHalfYearlyEntry(req.body, req.user, req);
  res.status(201).json({ success: true, data: result, message: 'Half-yearly savings entry created.' });
});
```

#### `expense.controller.js` — Extend `create` and `list`
- Pass `expenseDate` and `voucherNo` to service
- Pass `expenseDateFrom`, `expenseDateTo`, `paymentSource` to service list

---

## Design — Frontend Changes

### 1. Monthly Savings Manual Entry (`frontend/app/savings/manual-entry/page.jsx` or modal in dues page)

**Current**: Single-month manual entry form
**Enhanced**: Multi-month selector for monthly savings

#### New Component: `MonthlySavingsPeriodSelector`
- Fetch unpaid months via `GET /savings/historical-dues?memberId=xxx`
- Display checkboxes for each unpaid month (period, principal, lateFee, total, dueDate, status)
- "Select All" / "Clear" buttons
- Show selected count and total amount
- "Waive Late Fee (Historical Entry)" checkbox (only enabled if `savings.manual_entry_all` permission)
- Single "Record Payment" button → loops through selected months calling `POST /savings/manual-entry` per month

#### i18n Keys Needed (EN/BN):
```
savings.manualEntryMultiTitle: "Manual Monthly Savings Entry (Multiple Months)"
savings.unpaidMonths: "Unpaid Months"
savings.selectMonths: "Select months to record payment"
savings.selectedMonthsCount: "{count} months selected"
savings.selectedTotal: "Total: {amount}"
savings.waiveLateFeeHistorical: "Waive late fee (historical migration entry)"
savings.waiveLateFeeHint: "Records principal only. Waiver logged in audit trail."
savings.recordPayment: "Record Payment"
savings.manualEntryMultiSuccess: "{success} recorded, {failed} failed."
savings.paymentDate: "Payment Date"
savings.paymentDateHint: "Actual date the payment was made (for historical entries)"
```

### 2. Half-Yearly Savings Manual Entry (New page or modal)

**New Page**: `frontend/app/savings/manual-entry/half-yearly/page.jsx` or modal in dues page

#### Form Fields:
- Member Search (autocomplete via `/members?search=`)
- Savings Type: Fixed to "Half-Yearly"
- Period: Select dropdown with cycles from `savingsStartPeriod` year to current (e.g., `2025-H2`, `2026-H1`, `2026-H2`)
- Payment Date (date picker, defaults to today, allows past dates)
- Payment Method: cash, bkash, nagad, rocket, bank_transfer
- Reference/Voucher No (optional)
- Sender Number (for mobile payments)
- Bank Name (for bank transfer)
- Waive Late Fee checkbox (permission-gated)
- Notes

#### i18n Keys:
```
savings.halfYearlyManualEntry: "Manual Half-Yearly Savings Entry"
savings.halfYearlyPeriod: "Half-Yearly Cycle"
savings.halfYearlyPeriodPlaceholder: "Select cycle (e.g., 2026-H1)"
savings.halfYearlyCycles: "Available cycles from start period"
savings.voucherNo: "Voucher / Reference No"
savings.voucherNoPlaceholder: "Optional voucher or reference number"
```

### 3. Expense Manual Entry (`frontend/app/expenses/page.jsx` — enhance existing)

**Current**: Basic expense create/edit modal with title, category, amount, paymentMethod, payee, description
**Enhanced**: Add historical date support, voucher no, attachment, payment source filter

#### Enhanced Expense Modal Fields:
- **Expense Date** (date picker, required, allows past dates, defaults to today) — maps to `expenseDate`
- **Title** (required)
- **Category** (select: Office Rent, Utility/Internet, Printing & Stationery, Software/Hosting, Bank Charge, Meeting/Event, Miscellaneous)
- **Amount (BDT)** (required)
- **Payment Source** (select: Cash in Hand, Bank Account, bKash/Nagad) — maps to `paymentMethod`
- **Paid To / Vendor** (maps to `payee`)
- **Voucher / Reference No** (maps to `voucherNo`)
- **Receipt/Voucher Attachment** (file upload: JPG/PNG/PDF) — maps to `attachment`
- **Notes** (maps to `description`)

#### Expense History Table Filters:
- Month/Year selector (filters by `expenseDate`)
- Date Range (From/To `expenseDate`)
- Category filter
- Payment Source filter
- Status filter (existing)

#### i18n Keys:
```
expenses.expenseDate: "Expense Date"
expenses.expenseDateHint: "Date the expense was incurred (allows backdated entries)"
expenses.paymentSource: "Payment Source"
expenses.paymentSource.cash: "Cash in Hand"
expenses.paymentSource.bank: "Bank Account"
expenses.paymentSource.mobile: "bKash / Nagad"
expenses.voucherNo: "Voucher / Reference No"
expenses.voucherNoPlaceholder: "Voucher or reference number"
expenses.attachment: "Receipt / Voucher Attachment"
expenses.attachmentHint: "JPG, PNG, PDF up to 5 MB"
expenses.paidTo: "Paid To / Vendor"
expenses.category.officeRent: "Office Rent"
expenses.category.utility: "Utility / Internet"
expenses.category.printing: "Printing & Stationery"
expenses.category.software: "Software / Hosting"
expenses.category.bankCharge: "Bank Charge"
expenses.category.meeting: "Meeting / Event"
expenses.category.misc: "Miscellaneous"
expenses.filter.expenseDate: "Expense Date"
expenses.filter.expenseDateFrom: "From"
expenses.filter.expenseDateTo: "To"
expenses.filter.paymentSource: "Payment Source"
expenses.manualEntry: "Manual Expense Entry"
expenses.manualEntryTitle: "Record Expense (Manual / Backdated)"
expenses.voucherTitle: "Expense Voucher"
expenses.voucherGenerated: "Expense voucher generated."
```

### 4. Expense Voucher Generation

**New Service**: `buildExpenseVoucherPdf(expense)` in `receipt.service.js`
- Similar to `buildPaymentReceiptPdf` but for expenses
- Includes: Voucher No, Expense Date, Title, Category, Amount, Payment Source, Paid To, Voucher Ref, Approval chain
- Downloadable from expense detail view

---

## Permissions & Safeguards

| Action | Required Permission | Roles |
|--------|---------------------|-------|
| Manual Monthly Savings (single/multi) | `savings.manual_entry_all` | super_admin, treasurer |
| Manual Half-Yearly Savings | `savings.manual_entry_all` | super_admin, treasurer |
| Waive Late Fee (savings) | `savings.manual_entry_all` | super_admin, treasurer |
| Create Expense (any date) | `expenses.create` | super_admin, treasurer, general_secretary |
| View Expense History (all dates) | `expenses.create` or `expenses.approve_tier1` | super_admin, treasurer, general_secretary, president |
| Expense Approval | Existing 3-tier | treasurer → GS → President |

**Member Role**: Cannot access any manual entry endpoints, cannot waive fees, cannot access expenses page.

**Duplicate Prevention**:
- Monthly: Unique index on `SavingsDue(member, savingsType, period)` + check for `PAID` status or `PENDING` payment
- Half-Yearly: Same unique index
- Expense: No unique constraint (multiple expenses per day allowed), but UI warns

---

## Verification Plan

### Backend Tests
1. **Monthly Savings Multi-Month**: POST `/savings/manual-entry` for 3 historical months (Nov 2025, Dec 2025, Jan 2026) → verify 3 dues created, 3 payments CONFIRMED, 3 ledger journals dated on respective `paidAt`, 3 receipts downloadable
2. **Monthly Late Fee Waiver**: POST with `waiveLateFee: true` for overdue month → verify `lateFeeWaived: true`, `lateFeeWaivedPaisa` recorded, audit log `savings.late_fee_waived`
3. **Half-Yearly Savings**: POST `/savings/manual-entry/half-yearly` for `2025-H2` with `paidAt: 2025-12-15` → verify due created with period `2025-H2`, ledger journal dated `2025-12-15`, receipt downloadable
4. **Half-Yearly Waiver**: Same with `waiveLateFee: true` → verify waiver logged
5. **Expense Backdated**: POST `/expenses` with `expenseDate: 2025-11-20` → verify expense created, on approval ledger journal dated `2025-11-20`, voucher downloadable
6. **Expense Filters**: GET `/expenses?expenseDateFrom=2025-11-01&expenseDateTo=2025-11-30&category=Office Rent` → verify filtered results
7. **Permission Denial**: Member token calling manual entry endpoints → 403
8. **Duplicate Block**: Second POST for same member+period → 409 conflict

### Frontend Tests
1. **Monthly Multi-Select**: Open manual entry, select member, see unpaid months list, multi-select 3 months, check waiver, submit → toast success, dues page shows PAID
2. **Half-Yearly Form**: Open half-yearly manual entry, select member, choose `2025-H2`, pick past date, submit → success, receipt downloads
3. **Expense Form**: Open expense modal, pick past expense date, fill all fields, attach PDF, submit → draft created, submit for approval → approved → voucher downloads
4. **Expense Filters**: Use date range, category, payment source filters → table updates correctly
5. **i18n**: Switch language to BN → all labels, placeholders, toasts in Bengali, zero raw keys

---

## Implementation Order

1. **Backend — Expense Model & Service** (add `expenseDate`, `voucherNo`, extend create/list)
2. **Backend — Savings Service** (add `createManualHalfYearlyEntry`)
3. **Backend — Validators & Routes** (new rules, new endpoint)
4. **Backend — Controllers** (new handler, extended expense handlers)
5. **Frontend — i18n Keys** (add all EN/BN keys to `i18n.js`)
6. **Frontend — Monthly Multi-Month Selector** (new component in manual entry flow)
7. **Frontend — Half-Yearly Manual Entry** (new page/modal)
8. **Frontend — Expense Form Enhancement** (add fields, attachment upload, filters)
9. **Frontend — Expense Voucher PDF** (new receipt service function + download button)
10. **Integration Testing** (full flow verification per Verification Plan)

---

## Open Questions

1. **Half-Yearly Manual Entry UI**: Should this be a new page `/savings/manual-entry/half-yearly` or a modal in the existing dues page? (Recommendation: New page for clarity)
2. **Monthly Multi-Month**: Should the multi-month selector be a separate page or a modal? (Recommendation: Modal in dues page with "Record Multiple Months" button for staff)
3. **Expense Categories**: Are the 7 categories listed final, or should they be configurable via settings? (Current: Hardcoded in i18n; Future: Settings-driven)
4. **Attachment Storage**: Reuse existing `uploadSlipSingle` middleware for expense attachments? (Yes, consistent)
5. **Voucher Numbering**: Use existing `nextDocNo('EXP', 'expense')` for expense voucher, or separate series? (Use existing expenseNo as voucher reference)

---

## Acceptance Criteria

- [ ] Staff can record monthly savings for any previous unpaid month(s) from configured start month
- [ ] Staff can record half-yearly savings for any previous/current cycle
- [ ] Staff can record expenses with any past expense date
- [ ] All entries post double-entry ledger journal on the historical date
- [ ] All entries generate downloadable receipts/vouchers
- [ ] Late fee waiver logged in AuditLog with `performedBy`, `waivedPaisa`
- [ ] Duplicate entries blocked with clear error
- [ ] Members cannot access any backdated entry features
- [ ] Full EN/BN i18n with zero raw keys in UI
- [ ] Expense history filterable by expense date range, category, payment source
- [ ] All existing tests pass, new tests added for historical flows