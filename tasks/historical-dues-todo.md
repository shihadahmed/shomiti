# Implementation Plan: Historical Member Dues Table in Settings

## Overview
Add a "Historical Member Dues (Backdated Months)" table to the Settings → Savings & Payment Rules tab. This table shows all active members and their unpaid historical months from a configured start period, with filters and a "Record / Entry" action that opens the Manual Savings Entry modal pre-filled with the member and their unpaid months.

## Architecture Decisions
- Reuse existing `getMonthlySavingsState` service function to compute unpaid months per member
- Create new API endpoint `GET /savings/historical-dues` that returns paginated list of members with their unpaid months
- Add new frontend component `HistoricalDuesTable` in Settings page
- Reuse existing `ManualEntryModal` from savings page, passing pre-filled member and periods
- Full EN/BN localization in `frontend/lib/i18n.js`

## Task List

### Phase 1: Backend API - Historical Dues Endpoint
- [x] Task 1: Add validation rules for historical dues query params in `backend/src/validators/savings.validator.js`
- [x] Task 2: Add service function `getHistoricalMemberDues` in `backend/src/services/savings.service.js` (or new service)
- [x] Task 3: Add controller `getHistoricalDues` in `backend/src/controllers/savings.controller.js`
- [x] Task 4: Add route `GET /savings/historical-dues` in `backend/src/routes/savings.routes.js` with `requirePermission('savings.manual_entry_all')`

### Phase 2: Frontend - Historical Dues Table Component
- [x] Task 5: Create `HistoricalDuesTable` component in `frontend/app/settings/page.jsx` (or new file)
- [x] Task 6: Add filter controls: member search (name/code/phone), month/year filter
- [x] Task 7: Add table with columns: Member (Name & ID), Unpaid Months (badges), Total Unpaid Count, Total Principal Due, Action button
- [x] Task 8: Implement pagination and loading states
- [x] Task 9: Add "Record / Entry" button that opens ManualEntryModal pre-filled

### Phase 3: Integration - Manual Entry Modal Reuse
- [x] Task 10: Move `ManualEntryModal` to shared component (`frontend/components/savings/ManualEntryModal.jsx`)
- [x] Task 11: Update Savings page to use shared modal
- [x] Task 12: Update Settings page to use shared modal with pre-filled data

### Phase 4: Localization (EN/BN)
- [x] Task 13: Add English translations for all new UI text in `frontend/lib/i18n.js`
- [x] Task 14: Add Bengali translations for all new UI text in `frontend/lib/i18n.js`

### Phase 5: Settings Page Integration
- [x] Task 15: Integrate HistoricalDuesTable into SavingsConfigSection in Settings page
- [x] Task 16: Ensure Historical Start Month picker controls the table data
- [x] Task 17: Add proper heading "Historical Savings Start Month" and align Clear button

### Phase 6: Verification
- [x] Task 18: Build frontend and verify no errors
- [x] Task 19: Test API endpoint manually
- [x] Task 20: Verify EN/BN translations work correctly
- [x] Task 21: Verify table filters, pagination, and modal pre-fill work end-to-end

## Acceptance Criteria
- [x] Historical Start Month picker (Year + Month dropdowns) with "Historical Savings Start Month" heading and Clear button
- [x] Table shows all active members with unpaid months from start period to current month
- [x] Columns: Member (Name & ID), Unpaid Months (month badges like "Oct 2025"), Total Unpaid Count, Total Principal Due, Action ("Record / Entry")
- [x] Filters: Member search (name/code/phone), Specific Month/Year filter
- [x] Clicking "Record / Entry" opens ManualEntryModal pre-filled with member and their unpaid periods
- [x] Modal supports multi-month selection for historical entry with waiveLateFee option
- [x] Full English and Bengali translations with zero raw keys
- [x] Clean layout with proper card widths and alignment
- [x] Only users with `savings.manual_entry_all` permission see this tab/content

## Risks and Mitigations
| Risk | Impact | Mitigation |
|------|--------|------------|
| Performance with many members | High | Paginate backend query, use lean queries, index on member status |
| Complex modal state management | Medium | Reuse existing modal, pass pre-filled props |
| Month badge rendering | Low | Use existing date formatting utilities |
| Translation coverage | Medium | Add all keys systematically, verify both locales |

## Open Questions
- Should the table show members with ZERO unpaid months? (Current plan: only show members with unpaid months)
- What's the max number of months to display as badges before truncating? (Suggest: show first 6, then "+N more")
- Should the API support CSV export? (Future enhancement)

## Dependencies
- Existing `savings.manual_entry_all` permission (already implemented)
- Existing `ManualEntryModal` component (needs refactoring to shared)
- Existing `getMonthlySavingsState` service function
- Existing `createManualSavingsEntry` service function