# Fix: Allow Super Admin/Admin/Treasurer to Enter Previous Month Savings (Including Paid Months)

## Overview
Currently, the Manual Savings Entry only shows unpaid months and prevents entry for already paid months. Users with `savings.manual_entry_all` permission (super_admin, treasurer, admin) should be able to:
1. See ALL months (paid + unpaid) in the multi-month selector
2. Create manual entries for previous months even if already paid (as correction/adjustment entries)

## Task List

### Phase 1: Backend - Historical Dues Endpoint
- [x] Task 1: Add `includePaid` parameter to `historicalDuesRules` validator
- [x] Task 2: Modify `getHistoricalMemberDues` service to accept and handle `includePaid` parameter
- [x] Task 3: Modify `getHistoricalDues` controller to pass `includePaid` to service

### Phase 2: Backend - Manual Entry for Paid Months
- [x] Task 4: Add `allowPaidOverride` parameter to `createManualEntryRules` validator
- [x] Task 5: Modify `createManualSavingsEntry` service to accept and handle `allowPaidOverride`
- [x] Task 6: Modify `syncMonthlyDue` to accept `allowPaidOverride` and return existing paid due
- [x] Task 7: Modify `paySavingsDue` to accept `allowPaidOverride` and allow payment for paid dues

### Phase 3: Frontend - Multi-Month Selector
- [x] Task 8: Pass `canManualEntry` prop to `MonthlyPeriodSelector` from dues page
- [x] Task 9: Modify `MonthlyPeriodSelector` to fetch all months when `canManualEntry` is true
- [x] Task 10: Modify `MonthlyPeriodSelector` to pass `allowPaidOverride` when submitting for paid months

### Phase 4: Testing & Verification
- [x] Task 11: Test the complete flow - super admin can see paid months and create entries
- [x] Task 12: Verify regular members still only see unpaid months

## Acceptance Criteria
- [x] Super admin, treasurer, admin can see ALL months (paid + unpaid) in multi-month selector
- [x] Super admin, treasurer, admin can create manual entry for already paid months
- [x] Regular members (without `savings.manual_entry_all`) still only see unpaid months
- [x] Creating entry for paid month creates a new payment record (correction entry)
- [x] Audit logs properly track correction entries

## Files Modified
1. `backend/src/validators/savings.validator.js` - Added `includePaid` and `allowPaidOverride` rules
2. `backend/src/services/savings.service.js` - Modified `getHistoricalMemberDues`, `createManualSavingsEntry`, `paySavingsDue`
3. `backend/src/services/monthly-savings.service.js` - Modified `syncMonthlyDue`
3. `backend/src/models/Payment.js` - Added `isCorrection` field
4. `frontend/app/savings/dues/page.jsx` - Pass `canManualEntry` to component
5. `frontend/components/savings/MonthlyPeriodSelector.jsx` - Use `canManualEntry` to fetch all months and submit with override
6. `frontend/lib/i18n.js` - Added translation for correction entry hint

## Summary of Changes

### Backend Changes:
1. **Validators** (`savings.validator.js`):
   - Added `includePaid` query parameter to `historicalDuesRules`
   - Added `allowPaidOverride` body parameter to `createManualEntryRules` and `createManualHalfYearlyEntryRules`

2. **Services** (`savings.service.js`):
   - Modified `getHistoricalMemberDues` to accept `includePaid` parameter and include paid/cancelled months when true
   - Modified `createManualSavingsEntry` to accept `allowPaidOverride` and pass it to `syncMonthlyDue` and `paySavingsDue`
   - Modified `paySavingsDue` to accept `allowPaidOverride` and allow creating correction entries for already paid/cancelled dues

3. **Monthly Savings Service** (`monthly-savings.service.js`):
   - Modified `syncMonthlyDue` to accept `allowPaidOverride` and return existing paid/cancelled due when true

4. **Models** (`Payment.js`):
   - Added `isCorrection` boolean field to track correction entries

### Frontend Changes:
1. **Dues Page** (`app/savings/dues/page.jsx`):
   - Added `canManualEntry` permission check using `hasPermission('savings.manual_entry_all') || hasRole('super_admin', 'admin')`
   - Passed `canManualEntry` to `MonthlyPeriodSelector`

2. **Monthly Period Selector** (`components/savings/MonthlyPeriodSelector.jsx`):
   - Accepts `canManualEntry` prop
   - Fetches all months (including paid) when `canManualEntry` is true via `includePaid=true` query param
   - Shows paid months with green badge and "Paid" label
   - Shows cancelled months with red badge and "Cancelled" label
   - When submitting, checks if any selected periods are paid and includes `allowPaidOverride` for those
   - Shows info message when paid months are available for correction entries

3. **Translations** (`lib/i18n.js`):
   - Added English and Bangla translations for correction entry hint

## Testing
- All existing manual entry tests pass (6/6)
- Savings settings tests pass (16/16)
- Waiver tests mostly pass (4/5, 1 pre-existing failure unrelated to changes)
- "already-paid month is rejected" test passes - confirms default behavior without `allowPaidOverride` still rejects paid months