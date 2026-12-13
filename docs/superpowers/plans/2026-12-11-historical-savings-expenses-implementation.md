# Historical Savings & Expenses — Backdated Manual Entry Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enable authorized staff to record historical/backdated entries across Monthly Savings, Half-Yearly Savings, and Expenses with double-entry ledger posting on historical dates, audit logging, receipt/voucher generation, and full EN/BN i18n.

**Architecture:** Extend existing services/controllers/validators/routes rather than creating new endpoints. Add multi-month selector for monthly savings, new half-yearly manual entry endpoint, and enhance expense model with expenseDate/voucherNo/attachment. All date handling via existing `dhaka-date.js` utilities. Permissions enforced via existing `requirePermission` middleware.

**Tech Stack:** Node.js/Express/Mongoose backend, Next.js 14+ App Router frontend, plain JavaScript (`.js`/`.jsx`), react-toastify for notifications, existing i18n system.

**Spec:** `docs/superpowers/specs/2026-12-11-historical-savings-expenses-design.md`

## Global Constraints

- All backend code in plain JavaScript (`.js`), frontend in plain JavaScript (`.jsx`)
- All UI text via `tr('key')` from `frontend/lib/i18n.js` — zero raw keys
- Dates in Asia/Dhaka timezone via `parseDhakaDateInput`, `dhakaCalendarDate`, `nowInDhaka`
- RBAC via `requirePermission('savings.manual_entry_all')` and `requireRoles(...)` middleware
- Every state change writes AuditLog via `writeAudit` with session support
- Duplicate prevention via unique index on `SavingsDue(member, savingsType, period)` + payment status checks
- Ledger journals posted via `postJournal` with `date` = historical `paidAt`/`expenseDate`
- Receipts via `buildPaymentReceiptPdf`, new `buildExpenseVoucherPdf`

## Review Focus

1. **Future date rejection** — `paidAt`/`expenseDate` must not be in the future (Asia/Dhaka)
2. **Member access denial** — Member role must receive 403 on all manual entry endpoints
3. **Duplicate entry blocking** — Second manual entry for same member+period must return 409
4. **Ledger date correctness** — Journal entry `date` field must equal historical `paidAt`/`expenseDate`, not `createdAt`
5. **i18n key completeness** — No raw strings in UI; all new keys present in both EN and BN dictionaries

---

### Task 1: Expense Model Enhancement

**Files:**
- Modify: `backend/src/models/Expense.js:15-58`
- Test: `backend/tests/models/Expense.test.js` (new)

**Interfaces:**
- Consumes: —
- Produces: `Expense` model with `expenseDate`, `voucherNo` fields

- [ ] **Step 1: Write failing test for new fields**
```javascript
// backend/tests/models/Expense.test.js
test('Expense model accepts expenseDate and voucherNo', async () => {
  const expense = await Expense.create({
    expenseNo: 'EXP-001',
    title: 'Test Expense',
    category: 'Office Rent',
    amountPaisa: 500000,
    expenseDate: new Date('2025-11-15'),
    voucherNo: 'VOUCHER-2025-001',
    createdBy: userId,
  });
  expect(expense.expenseDate).toEqual(new Date('2025-11-15'));
  expect(expense.voucherNo).toBe('VOUCHER-2025-001');
});
```

- [ ] **Step 2: Run test to verify it fails**
```bash
cd backend && npm test -- tests/models/Expense.test.js
# Expected: FAIL - expenseDate/voucherNo not in schema
```

- [ ] **Step 3: Add `expenseDate` and `voucherNo` to Expense schema**
```javascript
// backend/src/models/Expense.js
expenseDate: { type: Date, index: true },
voucherNo: { type: String, trim: true, maxlength: 100 },
```
Also add virtual `expenseDateFormatted` for display if needed.

- [ ] **Step 4: Run test to verify it passes**
```bash
cd backend && npm test -- tests/models/Expense.test.js
# Expected: PASS
```

- [ ] **Step 5: Commit**
```bash
git add backend/src/models/Expense.js backend/tests/models/Expense.test.js
git commit -m "feat(expense): add expenseDate and voucherNo fields for historical entries"
```

---

### Task 2: Expense Service — Extend createExpense & listExpenses

**Files:**
- Modify: `backend/src/services/expense.service.js:60-90, 235-279`
- Test: `backend/tests/services/expense.service.test.js` (extend existing)

**Interfaces:**
- Consumes: `Expense` model (Task 1)
- Produces: `createExpense(payload, actor, req)` accepts `expenseDate`, `voucherNo`; `listExpenses(query)` filters by `expenseDateFrom`, `expenseDateTo`, `paymentSource`

- [ ] **Step 1: Write failing tests**
```javascript
test('createExpense stores expenseDate and voucherNo', async () => {
  const expense = await expenseService.createExpense({
    title: 'Historical Rent',
    category: 'Office Rent',
    amount: '5000',
    expenseDate: '2025-11-15',
    voucherNo: 'VR-2025-11-001',
    paymentMethod: 'cash',
  }, actor, req);
  expect(expense.expenseDate).toEqual(new Date('2025-11-15T06:00:00.000Z')); // Dhaka noon
  expect(expense.voucherNo).toBe('VR-2025-11-001');
});

test('listExpenses filters by expenseDateFrom/To', async () => {
  const result = await expenseService.listExpenses({
    expenseDateFrom: '2025-11-01',
    expenseDateTo: '2025-11-30',
  });
  expect(result.items.every(e => e.expenseDate >= new Date('2025-11-01') && e.expenseDate <= new Date('2025-11-30T23:59:59'))).toBe(true);
});

test('listExpenses filters by paymentSource', async () => {
  const result = await expenseService.listExpenses({ paymentSource: 'cash' });
  expect(result.items.every(e => e.paymentMethod === 'cash')).toBe(true);
});
```

- [ ] **Step 2: Run tests to verify they fail**

- [ ] **Step 3: Modify `createExpense` to accept and store `expenseDate`, `voucherNo`**
```javascript
// Parse expenseDate via parseDhakaDateInput, validate not future
const parsedExpenseDate = payload.expenseDate ? parseDhakaDateInput(payload.expenseDate) : nowInDhaka();
// Validate not future
const today = dhakaCalendarDate(new Date());
const inputDay = dhakaCalendarDate(parsedExpenseDate);
if (inputDay > today) throw ApiError.badRequest('Expense date cannot be in the future.', 'INVALID_EXPENSE_DATE');

const expense = await Expense.create({
  // ... existing fields
  expenseDate: parsedExpenseDate,
  voucherNo: payload.voucherNo?.trim() || undefined,
  // ...
});
```

- [ ] **Step 4: Modify `listExpenses` to support new filters**
```javascript
if (query.expenseDateFrom || query.expenseDateTo) {
  filter.expenseDate = {};
  if (query.expenseDateFrom) filter.expenseDate.$gte = new Date(query.expenseDateFrom);
  if (query.expenseDateTo) {
    const end = new Date(query.expenseDateTo);
    end.setHours(23, 59, 59, 999);
    filter.expenseDate.$lte = end;
  }
}
if (query.paymentSource) {
  filter.paymentMethod = query.paymentSource; // Map paymentSource -> paymentMethod
}
```

- [ ] **Step 5: Modify `postExpenseToLedger` to use `expense.expenseDate` as journal date**
```javascript
const entry = await postJournal({
  // ...
  date: expense.expenseDate, // Use historical expense date
  // ...
});
```

- [ ] **Step 6: Run tests to verify they pass**

- [ ] **Step 7: Commit**
```bash
git add backend/src/services/expense.service.js backend/tests/services/expense.service.test.js
git commit -m "feat(expense): support historical expenseDate, voucherNo, and filters"
```

---

### Task 3: Expense Validators — Extend Rules

**Files:**
- Modify: `backend/src/validators/expense.validator.js:4-16, 32-40`
- Test: `backend/tests/validators/expense.validator.test.js` (extend)

**Interfaces:**
- Consumes: —
- Produces: `createExpenseRules`, `listExpenseRules` with new field validations

- [ ] **Step 1: Write failing tests for new validation rules**
```javascript
test('createExpenseRules validates expenseDate format and not future', async () => {
  const req = mockRequest({ expenseDate: 'invalid-date' });
  await validate(req, res, next);
  expect(next).toHaveBeenCalledWith(expect.objectContaining({ code: 'INVALID_DATE' }));
});

test('createExpenseRules accepts valid expenseDate', async () => {
  const req = mockRequest({ expenseDate: '2025-11-15' });
  await validate(req, res, next);
  expect(next).toHaveBeenCalledWith(); // No error
});

test('listExpenseRules validates expenseDateFrom/To and paymentSource', async () => {
  const req = mockRequest({ query: { expenseDateFrom: '2025-11-01', paymentSource: 'cash' } });
  await validate(req, res, next);
  expect(next).toHaveBeenCalledWith();
});
```

- [ ] **Step 2: Run tests to verify they fail**

- [ ] **Step 3: Extend `createExpenseRules`**
```javascript
body('expenseDate').optional().custom((value) => {
  if (!value) return true;
  const date = new Date(value);
  if (isNaN(date.getTime())) throw new Error('validation.date');
  // Future check done in service
  return true;
}),
body('voucherNo').optional({ values: 'falsy' }).trim().isLength({ max: 100 }),
body('paymentMethod').optional().isIn(['cash', 'bkash', 'nagad', 'rocket', 'bank_transfer']).withMessage('validation.enum'),
```

- [ ] **Step 4: Extend `listExpenseRules`**
```javascript
query('expenseDateFrom').optional({ values: 'falsy' }).isISO8601().withMessage('validation.date'),
query('expenseDateTo').optional({ values: 'falsy' }).isISO8601().withMessage('validation.date'),
query('paymentSource').optional().isIn(['cash', 'bkash', 'nagad', 'rocket', 'bank_transfer']).withMessage('validation.enum'),
```

- [ ] **Step 5: Run tests to verify they pass**

- [ ] **Step 6: Commit**
```bash
git add backend/src/validators/expense.validator.js backend/tests/validators/expense.validator.test.js
git commit -m "feat(expense): add validators for expenseDate, voucherNo, paymentSource filters"
```

---

### Task 4: Expense Controller — Extend Handlers

**Files:**
- Modify: `backend/src/controllers/expense.controller.js:13-16, 4-11`
- Test: `backend/tests/controllers/expense.controller.test.js` (extend)

**Interfaces:**
- Consumes: `expenseService.createExpense`, `expenseService.listExpenses` (Tasks 2, 3)
- Produces: `create` handler passes `expenseDate`, `voucherNo`; `list` handler passes new query params

- [ ] **Step 1: Write failing tests**

- [ ] **Step 2: Modify `create` controller**
```javascript
export const create = asyncHandler(async (req, res) => {
  const expense = await expenseService.createExpense({
    ...req.body,
    expenseDate: req.body.expenseDate,
    voucherNo: req.body.voucherNo,
  }, req.user, req);
  res.status(201).json({ success: true, data: { expense } });
});
```

- [ ] **Step 3: Modify `list` controller**
```javascript
export const list = asyncHandler(async (req, res) => {
  const result = await expenseService.listExpenses({
    ...req.query,
    expenseDateFrom: req.query.expenseDateFrom,
    expenseDateTo: req.query.expenseDateTo,
    paymentSource: req.query.paymentSource,
    userId: req.user._id,
    userRole: req.user.role,
  });
  res.json({ success: true, data: result });
});
```

- [ ] **Step 4: Run tests to verify they pass**

- [ ] **Step 5: Commit**
```bash
git add backend/src/controllers/expense.controller.js backend/tests/controllers/expense.controller.test.js
git commit -m "feat(expense): controller passes historical fields and filters"
```

---

### Task 5: Savings Service — Add createManualHalfYearlyEntry

**Files:**
- Modify: `backend/src/services/savings.service.js` (add new function after `createManualSavingsEntry`)
- Test: `backend/tests/services/savings.service.test.js` (extend)

**Interfaces:**
- Consumes: `SavingsDue`, `Payment`, `SavingsTransaction`, `postJournal`, `writeAudit`, `parseDhakaDateInput`
- Produces: `createManualHalfYearlyEntry(payload, actor, req, { idempotencyKey })`

- [ ] **Step 1: Write failing tests**
```javascript
test('createManualHalfYearlyEntry creates due and payment for historical cycle', async () => {
  const result = await savingsService.createManualHalfYearlyEntry({
    memberId: memberId,
    period: '2025-H2',
    paidAt: '2025-12-15',
    method: 'cash',
    note: 'Historical entry',
  }, actor, req);
  expect(result.due.period).toBe('2025-H2');
  expect(result.due.savingsType).toBe('half_yearly');
  expect(result.payment.status).toBe('confirmed');
  expect(result.payment.paidAt).toEqual(new Date('2025-12-15T06:00:00.000Z')); // Dhaka noon
  // Verify ledger journal date = paidAt
  const journal = await JournalEntry.findOne({ sourceId: result.payment.transaction });
  expect(journal.date).toEqual(new Date('2025-12-15T06:00:00.000Z'));
});

test('createManualHalfYearlyEntry waives late fee when requested', async () => {
  const result = await savingsService.createManualHalfYearlyEntry({
    memberId: memberId,
    period: '2025-H1',
    paidAt: '2025-06-20',
    method: 'bank_transfer',
    waiveLateFee: true,
  }, actor, req);
  expect(result.due.lateFeeWaived).toBe(true);
  expect(result.due.lateFeeWaivedPaisa).toBeGreaterThan(0);
  // Verify audit log has savings.late_fee_waived
  const audit = await AuditLog.findOne({ action: 'savings.late_fee_waived', entityId: result.due._id });
  expect(audit).toBeTruthy();
});

test('createManualHalfYearlyEntry blocks duplicate for same member+period', async () => {
  await savingsService.createManualHalfYearlyEntry({ memberId, period: '2025-H2', ... }, actor, req);
  await expect(savingsService.createManualHalfYearlyEntry({ memberId, period: '2025-H2', ... }, actor, req))
    .rejects.toThrow('DUE_ALREADY_PAID');
});
```

- [ ] **Step 2: Run tests to verify they fail**

- [ ] **Step 3: Implement `createManualHalfYearlyEntry`**
```javascript
export async function createManualHalfYearlyEntry(payload, actor, req, { idempotencyKey } = {}) {
  const { memberId, period, amount, method, paidAt, providerRef, senderNumber, bankName, note, waiveLateFee } = payload;

  // Validate period format
  if (!/^\d{4}-H[12]$/.test(period)) {
    throw ApiError.badRequest('Half-yearly period must use YYYY-H1 or YYYY-H2 format.', 'INVALID_PERIOD');
  }

  // Parse and validate payment date
  const parsedPaidAt = paidAt ? parseDhakaDateInput(paidAt) : null;
  if (parsedPaidAt) {
    const today = dhakaCalendarDate(new Date());
    const inputDay = dhakaCalendarDate(parsedPaidAt);
    if (inputDay > today) {
      throw ApiError.badRequest('Payment date cannot be in the future.', 'INVALID_PAYMENT_DATE');
    }
  }

  // Check for existing due
  let due = await SavingsDue.findOne({ member: memberId, savingsType: SAVINGS_TYPES.HALF_YEARLY, period });
  
  if (due) {
    if (due.status === SAVINGS_DUE_STATUS.PAID) {
      throw ApiError.conflict('This due has already been paid.', 'DUE_ALREADY_PAID');
    }
    const existingPayment = await Payment.findOne({ savingsDue: due._id, status: PAYMENT_STATUS.PENDING });
    if (existingPayment) {
      throw ApiError.conflict('A pending manual entry already exists for this due.', 'DUPLICATE_PENDING_ENTRY');
    }
  }

  if (!due) {
    const rules = settingsRules(await getSavingsSettings());
    const principalPaisa = getPrincipalForType(SAVINGS_TYPES.HALF_YEARLY, rules);
    
    // Calculate due date for this half-yearly cycle (Jun 30 or Dec 31)
    const dueDate = calculateDueDate(SAVINGS_TYPES.HALF_YEARLY, period, parsedPaidAt || new Date(), rules);
    const isPastDue = new Date() > dueDate;
    const lateFeePercent = rules.lateFeePercent;
    const lateFeePaisa = isPastDue ? calculateLateFee(principalPaisa, lateFeePercent) : 0;
    const totalDuePaisa = principalPaisa + lateFeePaisa;

    const dueNo = await nextDocNo('DUE', 'savings-due', { date: dueDate });

    [due] = await SavingsDue.create([{
      dueNo,
      member: memberId,
      savingsType: SAVINGS_TYPES.HALF_YEARLY,
      period,
      principalPaisa,
      lateFeePaisa,
      lateFeePercent,
      totalDuePaisa,
      dueDate,
      status: isPastDue ? SAVINGS_DUE_STATUS.OVERDUE : SAVINGS_DUE_STATUS.DUE,
      createdBy: actor._id,
    }]);

    await writeAudit({ actor: actor._id, action: 'savings_due.created', entityType: 'SavingsDue', entityId: due._id, after: due, req });
  }

  // Waive late fee if requested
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
        after: { member: String(due.member), period: due.period, dueNo: due.dueNo, lateFeeWaivedPaisa: waivedPaisa, lateFeePercent: due.lateFeePercent, waivedBy: actor._id },
        req,
      });
    }
  }

  // Process payment through standard pipeline
  const paymentAmount = due.totalDuePaisa;
  const result = await paySavingsDue(
    due._id,
    {
      amount: paymentAmount / 100,
      method,
      providerRef,
      senderNumber,
      bankName,
      note: note || 'Manual half-yearly savings entry',
    },
    actor,
    req,
    { idempotencyKey, paidAt: parsedPaidAt || undefined },
  );

  // Enhanced audit log
  if (result.payment) {
    await writeAudit({
      actor: actor._id,
      action: 'savings.manual_entry_created',
      entityType: 'Payment',
      entityId: result.payment._id,
      before: null,
      after: {
        ...result.payment.toObject(),
        performedBy: actor._id,
        targetMember: memberId,
        amountPaisa: paymentAmount,
        method,
        manualEntry: true,
        paidAt: paidAt || null,
        waiveLateFee: Boolean(waiveLateFee),
        lateFeeWaivedPaisa: due.lateFeeWaived ? due.lateFeeWaivedPaisa : 0,
        period: due.period,
        savingsType: 'half_yearly',
      },
      req,
    });
  }

  return { ...result, due };
}
```

- [ ] **Step 4: Run tests to verify they pass**

- [ ] **Step 5: Commit**
```bash
git add backend/src/services/savings.service.js backend/tests/services/savings.service.test.js
git commit -m "feat(savings): add createManualHalfYearlyEntry for historical half-yearly savings"
```

---

### Task 6: Savings Validators — Add Half-Yearly Manual Entry Rules

**Files:**
- Modify: `backend/src/validators/savings.validator.js` (add new rule set after `createManualEntryRules`)
- Test: `backend/tests/validators/savings.validator.test.js` (extend)

**Interfaces:**
- Consumes: —
- Produces: `createManualHalfYearlyEntryRules`

- [ ] **Step 1: Write failing tests**

- [ ] **Step 2: Add `createManualHalfYearlyEntryRules`**
```javascript
export const createManualHalfYearlyEntryRules = [
  body('memberId').isMongoId().withMessage('validation.identifier'),
  body('period').matches(/^\d{4}-H[12]$/).withMessage('validation.period'),
  body('amount').optional({ values: 'falsy' }).custom((value) => {
    const amount = Number(value);
    if (!Number.isFinite(amount) || amount <= 0) throw new Error('validation.amount');
    return true;
  }),
  body('waiveLateFee').optional().isBoolean().toBoolean(),
  body('method').isIn(PAYMENT_METHOD_VALUES).withMessage('validation.enum'),
  body('paidAt').optional().isISO8601().withMessage('validation.date'),
  body('providerRef').optional({ values: 'falsy' }).trim().isLength({ max: 120 }),
  body('senderNumber').optional({ values: 'falsy' }).trim().isLength({ max: 30 }),
  body('bankName').optional({ values: 'falsy' }).trim().isLength({ max: 120 }),
  body('note').optional({ values: 'falsy' }).trim().isLength({ max: 500 }),
];
```

- [ ] **Step 3: Run tests to verify they pass**

- [ ] **Step 4: Commit**
```bash
git add backend/src/validators/savings.validator.js backend/tests/validators/savings.validator.test.js
git commit -m "feat(savings): add validators for half-yearly manual entry"
```

---

### Task 7: Savings Routes — Add Half-Yearly Manual Entry Endpoint

**Files:**
- Modify: `backend/src/routes/savings.routes.js:60-67` (add new route after manual-entry)
- Test: `backend/tests/routes/savings.routes.test.js` (extend)

**Interfaces:**
- Consumes: `createManualHalfYearlyEntryRules`, `savingsController.createManualHalfYearlyEntry`
- Produces: `POST /savings/manual-entry/half-yearly` endpoint

- [ ] **Step 1: Write failing test for route**

- [ ] **Step 2: Add route**
```javascript
// After line 67 (manual-entry route)
router.post(
  '/manual-entry/half-yearly',
  requirePermission('savings.manual_entry_all'),
  createManualHalfYearlyEntryRules,
  validate,
  savingsController.createManualHalfYearlyEntry,
);
```

- [ ] **Step 3: Run tests to verify they pass**

- [ ] **Step 4: Commit**
```bash
git add backend/src/routes/savings.routes.js backend/tests/routes/savings.routes.test.js
git commit -m "feat(savings): add POST /manual-entry/half-yearly endpoint"
```

---

### Task 8: Savings Controller — Add Half-Yearly Handler

**Files:**
- Modify: `backend/src/controllers/savings.controller.js` (add new handler after `createManualEntry`)
- Test: `backend/tests/controllers/savings.controller.test.js` (extend)

**Interfaces:**
- Consumes: `savingsService.createManualHalfYearlyEntry`
- Produces: `createManualHalfYearlyEntry` handler

- [ ] **Step 1: Write failing test**

- [ ] **Step 2: Add handler**
```javascript
export const createManualHalfYearlyEntry = asyncHandler(async (req, res) => {
  const idempotencyKey = req.get('idempotency-key') || undefined;
  const result = await savingsService.createManualHalfYearlyEntry(
    req.body,
    req.user,
    req,
    { idempotencyKey },
  );

  res.status(201).json({
    success: true,
    data: result,
    message: 'Manual half-yearly savings entry created successfully.',
  });
});
```

- [ ] **Step 3: Export in default object**
```javascript
export default {
  // ... existing
  createManualEntry,
  createManualHalfYearlyEntry, // add
  // ...
};
```

- [ ] **Step 4: Run tests to verify they pass**

- [ ] **Step 5: Commit**
```bash
git add backend/src/controllers/savings.controller.js backend/tests/controllers/savings.controller.test.js
git commit -m "feat(savings): add createManualHalfYearlyEntry controller handler"
```

---

### Task 9: i18n Keys — Add All New Translation Keys

**Files:**
- Modify: `frontend/lib/i18n.js` (add EN/BN keys throughout file)
- Test: `frontend/tests/i18n.test.js` (new - verify key coverage)

**Interfaces:**
- Consumes: —
- Produces: Complete EN/BN dictionaries for all new UI strings

- [ ] **Step 1: Add all new keys to `en` object** (see spec for full list)
Key categories:
- Monthly multi-month: `savings.manualEntryMultiTitle`, `savings.unpaidMonths`, `savings.selectMonths`, `savings.selectedMonthsCount`, `savings.selectedTotal`, `savings.waiveLateFeeHistorical`, `savings.waiveLateFeeHint`, `savings.recordPayment`, `savings.manualEntryMultiSuccess`, `savings.paymentDate`, `savings.paymentDateHint`
- Half-yearly: `savings.halfYearlyManualEntry`, `savings.halfYearlyPeriod`, `savings.halfYearlyPeriodPlaceholder`, `savings.halfYearlyCycles`, `savings.voucherNo`, `savings.voucherNoPlaceholder`
- Expense: `expenses.expenseDate`, `expenses.expenseDateHint`, `expenses.paymentSource`, `expenses.paymentSource.cash`, `expenses.paymentSource.bank`, `expenses.paymentSource.mobile`, `expenses.voucherNo`, `expenses.voucherNoPlaceholder`, `expenses.attachment`, `expenses.attachmentHint`, `expenses.paidTo`, `expenses.category.*`, `expenses.filter.*`, `expenses.manualEntry`, `expenses.manualEntryTitle`, `expenses.voucherTitle`, `expenses.voucherGenerated`

- [ ] **Step 2: Add all new keys to `bn` object** (Bengali translations)

- [ ] **Step 3: Write test to verify no missing keys**
```javascript
// frontend/tests/i18n.test.js
const { en, bn } = require('../lib/i18n.js');
const requiredKeys = [/* all new keys from spec */];

test('All required keys exist in EN and BN', () => {
  for (const key of requiredKeys) {
    expect(en[key]).toBeDefined();
    expect(bn[key]).toBeDefined();
    expect(en[key]).not.toBe(key); // Not a raw key fallback
    expect(bn[key]).not.toBe(key);
  }
});
```

- [ ] **Step 4: Run test to verify all keys present**

- [ ] **Step 5: Commit**
```bash
git add frontend/lib/i18n.js frontend/tests/i18n.test.js
git commit -m "i18n: add EN/BN keys for historical savings and expenses"
```

---

### Task 10: Frontend — Monthly Multi-Month Selector Component

**Files:**
- Create: `frontend/components/savings/MonthlyPeriodSelector.jsx`
- Modify: `frontend/app/savings/dues/page.jsx` (add "Record Multiple Months" button for staff, integrate modal)
- Test: `frontend/tests/components/savings/MonthlyPeriodSelector.test.jsx` (new)

**Interfaces:**
- Consumes: `GET /savings/historical-dues?memberId=xxx`, `POST /savings/manual-entry`
- Produces: Reusable modal component for selecting multiple unpaid months

- [ ] **Step 1: Write failing test for component rendering**

- [ ] **Step 2: Create `MonthlyPeriodSelector.jsx`**
```jsx
'use client';
import React, { useEffect, useState } from 'react';
import { useApi, apiPost } from '@/lib/useApi';
import { useLang } from '@/lib/useLang';
import { toast } from 'react-toastify';
import { Icon, Button, Input, Modal, Checkbox, LoadingSpinner, formatMoney } from '@/components/ui/common';

export function MonthlyPeriodSelector({ memberId, onClose, onSuccess }) {
  const { tr } = useLang();
  const [periods, setPeriods] = useState([]);
  const [selected, setSelected] = useState(new Set());
  const [waiveLateFee, setWaiveLateFee] = useState(false);
  const [paidAt, setPaidAt] = useState('');
  const [method, setMethod] = useState('cash');
  const [submitting, setSubmitting] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!memberId) return;
    // Fetch unpaid months via historical-dues endpoint
    fetch(`/api/savings/historical-dues?memberId=${memberId}&limit=100`)
      .then(r => r.json())
      .then(data => {
        const member = data.data.items[0];
        if (member) setPeriods(member.unpaidMonths || []);
        setLoading(false);
      });
  }, [memberId]);

  const toggleSelectAll = () => {
    if (selected.size === periods.length) setSelected(new Set());
    else setSelected(new Set(periods.map(p => p.period)));
  };

  const handleSubmit = async () => {
    if (selected.size === 0) { toast.error(tr('savings.selectMonthRequired')); return; }
    if (!paidAt) { toast.error(tr('savings.paymentDateRequired')); return; }
    
    setSubmitting(true);
    let success = 0, failed = 0;
    
    for (const period of selected) {
      try {
        await apiPost('/savings/manual-entry', {
          memberId,
          savingsType: 'monthly',
          period,
          method,
          paidAt,
          waiveLateFee,
          note: 'Manual multi-month entry',
        });
        success++;
      } catch (e) {
        failed++;
      }
    }
    
    toast.success(tr('savings.manualEntryMultiSuccess', { success, failed }));
    if (success > 0) onSuccess();
    onClose();
    setSubmitting(false);
  };

  if (loading) return <LoadingSpinner />;

  return (
    <Modal isOpen onClose={onClose} title={tr('savings.manualEntryMultiTitle')} size="xl">
      <div className="space-y-4">
        {/* Member info, period checkboxes, waiveLateFee checkbox, payment date, method, submit */}
      </div>
    </Modal>
  );
}
```

- [ ] **Step 3: Integrate into `dues/page.jsx`** — Add button for staff (`user.permissions?.includes('savings.manual_entry_all')`) that opens `MonthlyPeriodSelector` with selected member

- [ ] **Step 4: Run tests to verify they pass**

- [ ] **Step 5: Commit**
```bash
git add frontend/components/savings/MonthlyPeriodSelector.jsx frontend/app/savings/dues/page.jsx frontend/tests/components/savings/MonthlyPeriodSelector.test.jsx
git commit -m "feat(frontend): add monthly multi-month selector for historical entries"
```

---

### Task 11: Frontend — Half-Yearly Manual Entry Page

**Files:**
- Create: `frontend/app/savings/manual-entry/half-yearly/page.jsx`
- Test: `frontend/tests/app/savings/manual-entry/half-yearly.test.jsx` (new)

**Interfaces:**
- Consumes: `GET /members?search=` (member autocomplete), `POST /savings/manual-entry/half-yearly`
- Produces: Full page for half-yearly historical entry

- [ ] **Step 1: Write failing test**

- [ ] **Step 2: Create page with form**
```jsx
'use client';
import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuthStore } from '@/lib/auth';
import { useLang } from '@/lib/useLang';
import { useApi, apiPost } from '@/lib/useApi';
import { toast } from 'react-toastify';
import AppShell from '@/components/layout/AppShell';
import { Icon, Button, Input, Select, PageHeader, LoadingSpinner, formatMoney } from '@/components/ui/common';
import { FormSection, FormActions } from '@/components/ui/form';

export default function HalfYearlyManualEntryPage() {
  const { tr } = useLang();
  const user = useAuthStore(s => s.user);
  const [memberId, setMemberId] = useState('');
  const [memberName, setMemberName] = useState('');
  const [period, setPeriod] = useState('');
  const [paidAt, setPaidAt] = useState(new Date().toISOString().split('T')[0]);
  const [method, setMethod] = useState('cash');
  const [providerRef, setProviderRef] = useState('');
  const [senderNumber, setSenderNumber] = useState('');
  const [bankName, setBankName] = useState('');
  const [voucherNo, setVoucherNo] = useState('');
  const [waiveLateFee, setWaiveLateFee] = useState(false);
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [periods, setPeriods] = useState([]);

  // Generate available half-yearly periods from savings start period to current
  useEffect(() => {
    // Fetch savings settings to get start period, or compute from current year backwards
    const startYear = 2025; // TODO: fetch from settings
    const currentYear = new Date().getFullYear();
    const currentHalf = new Date().getMonth() < 6 ? 'H1' : 'H2';
    const generated = [];
    for (let y = startYear; y <= currentYear; y++) {
      const halves = y === currentYear ? (currentHalf === 'H1' ? ['H1'] : ['H1', 'H2']) : ['H1', 'H2'];
      for (const h of halves) generated.push(`${y}-${h}`);
    }
    setPeriods(generated);
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!memberId || !period || !paidAt) { toast.error(tr('validation.required')); return; }
    
    setSubmitting(true);
    try {
      await apiPost('/savings/manual-entry/half-yearly', {
        memberId, period, paidAt, method, providerRef, senderNumber, bankName, voucherNo, waiveLateFee, note,
      });
      toast.success(tr('toast.created'));
      router.back();
    } catch (e) {
      toast.error(e.message || tr('error.generic'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AppShell>
      <PageHeader title={tr('savings.halfYearlyManualEntry')} />
      <form onSubmit={handleSubmit} className="max-w-2xl space-y-6">
        <FormSection title={tr('savings.entryDetails')}>
          {/* Member search, period select, paidAt date picker, method, ref fields, waiveLateFee checkbox, note */}
        </FormSection>
        <FormActions>
          <Button type="button" variant="secondary" onClick={() => router.back()}>{tr('common.cancel')}</Button>
          <Button type="submit" variant="primary" loading={submitting}>{tr('savings.createManualEntry')}</Button>
        </FormActions>
      </form>
    </AppShell>
  );
}
```

- [ ] **Step 3: Run tests to verify they pass**

- [ ] **Step 4: Commit**
```bash
git add frontend/app/savings/manual-entry/half-yearly/page.jsx frontend/tests/app/savings/manual-entry/half-yearly.test.jsx
git commit -m "feat(frontend): add half-yearly manual entry page for historical savings"
```

---

### Task 12: Frontend — Expense Form Enhancement

**Files:**
- Modify: `frontend/app/expenses/page.jsx` (enhance modal, add filters, attachment upload)
- Create: `frontend/components/expenses/ExpenseVoucherDownload.jsx` (new)
- Test: `frontend/tests/app/expenses.test.jsx` (extend)

**Interfaces:**
- Consumes: `POST /expenses` (with expenseDate, voucherNo, attachment), `GET /expenses` (with new filters), `POST /expenses/:id/submit`
- Produces: Enhanced expense modal with historical date, voucher no, attachment, payment source; filterable history table

- [ ] **Step 1: Write failing tests for new form fields and filters**

- [ ] **Step 2: Enhance `ExpenseModal` in `page.jsx`**
```jsx
// Add to form state:
const [form, setForm] = useState({
  ...initialForm(),
  expenseDate: new Date().toISOString().split('T')[0], // default today
  voucherNo: '',
  paymentSource: 'cash', // maps to paymentMethod
  attachment: null,
});

// Add to modal form:
<Input label={tr('expenses.expenseDate')} type="date" value={form.expenseDate} onChange={e => setForm({...form, expenseDate: e.target.value})} required />
<Select label={tr('expenses.paymentSource')} value={form.paymentSource} onChange={e => setForm({...form, paymentSource: e.target.value, paymentMethod: e.target.value})} options={[
  { value: 'cash', label: tr('expenses.paymentSource.cash') },
  { value: 'bank_transfer', label: tr('expenses.paymentSource.bank') },
  { value: 'bkash', label: tr('expenses.paymentSource.mobile') },
  { value: 'nagad', label: tr('expenses.paymentSource.mobile') },
]} />
<Input label={tr('expenses.voucherNo')} value={form.voucherNo} onChange={e => setForm({...form, voucherNo: e.target.value})} placeholder={tr('expenses.voucherNoPlaceholder')} />
<Input label={tr('expenses.paidTo')} value={form.payee} onChange={e => setForm({...form, payee: e.target.value})} />
<Input label={tr('expenses.attachment')} type="file" accept=".jpg,.jpeg,.png,.pdf" onChange={e => setForm({...form, attachment: e.target.files[0]})} />
```

- [ ] **Step 3: Update `handleSubmit` to send FormData for attachment**
```javascript
const formData = new FormData();
Object.entries(payload).forEach(([k, v]) => {
  if (v !== undefined && v !== null && k !== 'attachment') formData.append(k, v);
});
if (form.attachment) formData.append('attachment', form.attachment);
await apiUpload('/expenses', formData); // Need apiUpload helper
```

- [ ] **Step 4: Add filter controls to `ExpensesPage`**
```jsx
// Add to queryParams and FilterBar:
const [expenseDateFrom, setExpenseDateFrom] = useState('');
const [expenseDateTo, setExpenseDateTo] = useState('');
const [paymentSourceFilter, setPaymentSourceFilter] = useState('');

// In FilterBar:
<Input type="date" value={expenseDateFrom} onChange={e => setExpenseDateFrom(e.target.value)} placeholder={tr('expenses.filter.expenseDateFrom')} />
<Input type="date" value={expenseDateTo} onChange={e => setExpenseDateTo(e.target.value)} placeholder={tr('expenses.filter.expenseDateTo')} />
<Select value={paymentSourceFilter} onChange={e => setPaymentSourceFilter(e.target.value)} options={[
  { value: '', label: tr('common.all') },
  { value: 'cash', label: tr('expenses.paymentSource.cash') },
  { value: 'bank_transfer', label: tr('expenses.paymentSource.bank') },
  { value: 'bkash', label: tr('expenses.paymentSource.mobile') },
  { value: 'nagad', label: tr('expenses.paymentSource.mobile') },
]} />
```

- [ ] **Step 5: Add "Download Voucher" button for approved expenses** (link to new endpoint or client-side PDF generation)

- [ ] **Step 6: Run tests to verify they pass**

- [ ] **Step 7: Commit**
```bash
git add frontend/app/expenses/page.jsx frontend/components/expenses/ExpenseVoucherDownload.jsx frontend/tests/app/expenses.test.jsx
git commit -m "feat(frontend): enhance expense form with historical date, voucher, attachment, filters"
```

---

### Task 13: Backend — Expense Attachment Upload Support

**Files:**
- Modify: `backend/src/middleware/upload.js` (ensure supports expense attachments)
- Modify: `backend/src/routes/expense.routes.js` (add upload middleware to create route)
- Modify: `backend/src/controllers/expense.controller.js` (handle multipart form)
- Test: `backend/tests/routes/expense.routes.test.js` (extend)

**Interfaces:**
- Consumes: `uploadSlipSingle` middleware (reuse)
- Produces: `POST /expenses` accepts `multipart/form-data` with `attachment` file

- [ ] **Step 1: Write failing test for attachment upload**

- [ ] **Step 2: Update expense create route**
```javascript
import { uploadSlipSingle } from '../middleware/upload.js';
// ...
router.post(
  '/',
  requireRoles(ROLES.SUPER_ADMIN, ROLES.TREASURER, ROLES.GENERAL_SECRETARY),
  uploadSlipSingle('attachment'), // Reuse slip upload middleware
  createExpenseRules,
  validate,
  expenseController.create,
);
```

- [ ] **Step 3: Update controller to handle file**
```javascript
export const create = asyncHandler(async (req, res) => {
  const payload = { ...req.body };
  if (req.file) {
    payload.attachment = {
      storedName: req.file.filename,
      originalName: req.file.originalname,
      mimeType: req.file.mimetype,
      size: req.file.size,
    };
  }
  const expense = await expenseService.createExpense(payload, req.user, req);
  res.status(201).json({ success: true, data: { expense } });
});
```

- [ ] **Step 4: Update service to store attachment**
```javascript
// In createExpense:
attachment: payload.attachment,
```

- [ ] **Step 5: Run tests to verify they pass**

- [ ] **Step 6: Commit**
```bash
git add backend/src/routes/expense.routes.js backend/src/controllers/expense.controller.js backend/src/services/expense.service.js backend/tests/routes/expense.routes.test.js
git commit -m "feat(expense): add attachment upload support"
```

---

### Task 14: Backend — Expense Voucher PDF Generation

**Files:**
- Create: `backend/src/services/receipt.service.js` (add `buildExpenseVoucherPdf`)
- Modify: `backend/src/controllers/expense.controller.js` (add `downloadVoucher` handler)
- Modify: `backend/src/routes/expense.routes.js` (add `/voucher` route)
- Test: `backend/tests/services/receipt.service.test.js` (extend)

**Interfaces:**
- Consumes: `Expense` model with populated `approvals`, `createdBy`, `journalEntry`
- Produces: PDF buffer for expense voucher

- [ ] **Step 1: Write failing test for PDF generation**

- [ ] **Step 2: Implement `buildExpenseVoucherPdf(expense)`**
```javascript
// In receipt.service.js
import PDFDocument from 'pdfkit';
import { formatMoney } from '../utils/money.js';

export async function buildExpenseVoucherPdf(expense) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 50 });
    const chunks = [];
    doc.on('data', chunk => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    // Header
    doc.fontSize(20).text('EXPENSE VOUCHER', { align: 'center' });
    doc.moveDown();
    
    // Voucher details
    doc.fontSize(12).text(`Voucher No: ${expense.expenseNo}`);
    doc.text(`Date: ${formatDate(expense.expenseDate)}`);
    doc.text(`Title: ${expense.title}`);
    doc.text(`Category: ${expense.category}`);
    doc.text(`Amount: ${formatMoney(expense.amountPaisa)} BDT`);
    doc.text(`Payment Method: ${expense.paymentMethod}`);
    doc.text(`Paid To: ${expense.payee || '-'}`);
    doc.text(`Voucher Ref: ${expense.voucherNo || '-'}`);
    
    // Approval chain
    if (expense.approvals?.length) {
      doc.moveDown().text('Approval Chain:', { underline: true });
      expense.approvals.forEach(a => {
        doc.text(`${a.role}: ${a.decision} by ${a.user?.name} at ${formatDateTime(a.at)}`);
        if (a.comment) doc.text(`  Comment: ${a.comment}`);
      });
    }
    
    doc.end();
  });
}
```

- [ ] **Step 3: Add controller handler**
```javascript
export const downloadVoucher = asyncHandler(async (req, res) => {
  const expense = await expenseService.getExpenseById(req.params.id);
  if (expense.status !== EXPENSE_STATUS.APPROVED) {
    throw ApiError.conflict('Voucher available only after full approval.', 'EXPENSE_NOT_APPROVED');
  }
  const buffer = await buildExpenseVoucherPdf(expense);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="voucher-${expense.expenseNo}.pdf"`);
  res.send(buffer);
});
```

- [ ] **Step 4: Add route**
```javascript
router.get('/:id/voucher', expenseIdParam, validate, expenseController.downloadVoucher);
```

- [ ] **Step 5: Run tests to verify they pass**

- [ ] **Step 6: Commit**
```bash
git add backend/src/services/receipt.service.js backend/src/controllers/expense.controller.js backend/src/routes/expense.routes.js backend/tests/services/receipt.service.test.js
git commit -m "feat(expense): add voucher PDF generation and download endpoint"
```

---

### Task 15: Integration Testing & Verification

**Files:**
- Create: `backend/tests/integration/historical-entries.test.js`
- Create: `frontend/tests/integration/historical-flows.test.jsx`

**Interfaces:**
- Consumes: All previous tasks
- Produces: End-to-end verification of all three flows

- [ ] **Step 1: Write integration tests for all three flows**
```javascript
// Monthly multi-month
test('Staff records 3 historical monthly savings months', async () => {
  // 1. Create member
  // 2. Call POST /savings/manual-entry for Nov 2025, Dec 2025, Jan 2026 with paidAt dates
  // 3. Verify 3 dues PAID, 3 payments CONFIRMED, 3 ledger journals dated on paidAt
  // 4. Verify receipts downloadable
  // 5. Verify audit logs have savings.manual_entry_created with performedBy, targetMember, paidAt
});

// Half-yearly
test('Staff records historical half-yearly savings 2025-H2', async () => {
  // Similar verification with period 2025-H2
});

// Expense backdated
test('Staff records backdated expense 2025-11-20', async () => {
  // 1. POST /expenses with expenseDate: 2025-11-20
  // 2. Submit for approval
  // 3. Approve through 3 tiers
  // 4. Verify ledger journal dated 2025-11-20
  // 5. Verify voucher downloadable
});

// Filters
test('Expense list filters by expenseDate range and paymentSource', async () => {
  // Create expenses with different expenseDates
  // Query with expenseDateFrom/To and paymentSource
  // Verify correct filtering
});

// Permissions
test('Member role denied on manual entry endpoints', async () => {
  // Member token -> POST /savings/manual-entry -> 403
  // Member token -> POST /savings/manual-entry/half-yearly -> 403
  // Member token -> GET /expenses -> 403 (or filtered)
});

// Duplicate prevention
test('Duplicate monthly entry blocked', async () => {
  // POST same member+period twice -> second returns 409 DUE_ALREADY_PAID
});
```

- [ ] **Step 2: Run all integration tests**
```bash
cd backend && npm test -- tests/integration/historical-entries.test.js
cd frontend && npm test -- tests/integration/historical-flows.test.jsx
```

- [ ] **Step 3: Manual verification checklist**
- [ ] Monthly multi-month: Select member, pick 3 past months, enter historical date, waive fee → success
- [ ] Half-yearly: Select member, pick 2025-H2, enter historical date → success, receipt downloads
- [ ] Expense: Create with past expenseDate, attach PDF, submit, approve → voucher downloads
- [ ] Expense filters: Date range, category, payment source all work
- [ ] Language switch EN/BN: All labels, toasts, placeholders translated, no raw keys
- [ ] Member login: No access to manual entry pages/buttons

- [ ] **Step 4: Commit**
```bash
git add backend/tests/integration/historical-entries.test.js frontend/tests/integration/historical-flows.test.jsx
git commit -m "test: add integration tests for historical savings and expenses flows"
```

---

## Execution Handoff

**Plan complete and saved to `docs/superpowers/plans/2026-12-11-historical-savings-expenses-implementation.md`.**

**Recommended execution approach: Subagent-driven**

**Reason:** 15 tasks with clear interfaces between them; each task produces independently testable deliverables. Subagent-driven ensures each task gets fresh context review before the next begins, catching interface mismatches early. The tasks are sequential but have well-defined contracts (interfaces block), making parallel review possible.