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
- [ ] Task 1: Add validation rules for historical dues query params in `backend/src/validators/savings.validator.js`
- [ ] Task 2: Add service function `getHistoricalMemberDues` in `backend/src/services/savings.service.js` (or new service)
- [ ] Task 3: Add controller `getHistoricalDues` in `backend/src/controllers/savings.controller.js`
- [ ] Task 4: Add route `GET /savings/historical-dues` in `backend/src/routes/savings.routes.js` with `requirePermission('savings.manual_entry_all')`

### Phase 2: Frontend - Historical Dues Table Component
- [ ] Task 5: Create `HistoricalDuesTable` component in `frontend/app/settings/page.jsx` (or new file)
- [ ] Task 6: Add filter controls: member search (name/code/phone), month/year filter
- [ ] Task 7: Add table with columns: Member (Name & ID), Unpaid Months (badges), Total Unpaid Count, Total Principal Due, Action button
- [ ] Task 8: Implement pagination and loading states
- [ ] Task 9: Add "Record / Entry" button that opens ManualEntryModal pre-filled

### Phase 3: Integration - Manual Entry Modal Reuse
- [ ] Task 10: Move `ManualEntryModal` to shared component (`frontend/components/savings/ManualEntryModal.jsx`)
- [ ] Task 11: Update Savings page to use shared modal
- [ ] Task 12: Update Settings page to use shared modal with pre-filled data

### Phase 4: Localization (EN/BN)
- [ ] Task 13: Add English translations for all new UI text in `frontend/lib/i18n.js`
- [ ] Task 14: Add Bengali translations for all new UI text in `frontend/lib/i18n.js`

### Phase 5: Settings Page Integration
- [ ] Task 15: Integrate HistoricalDuesTable into SavingsConfigSection in Settings page
- [ ] Task 16: Ensure Historical Start Month picker controls the table data
- [ ] Task 17: Add proper heading "Historical Savings Start Month" and align Clear button

### Phase 6: Verification
- [ ] Task 18: Build frontend and verify no errors
- [ ] Task 19: Test API endpoint manually
- [ ] Task 20: Verify EN/BN translations work correctly
- [ ] Task 21: Verify table filters, pagination, and modal pre-fill work end-to-end

## Acceptance Criteria
- [ ] Historical Start Month picker (Year + Month dropdowns) with "Historical Savings Start Month" heading and Clear button
- [ ] Table shows all active members with unpaid months from start period to current month
- [ ] Columns: Member (Name & ID), Unpaid Months (month badges like "Oct 2025"), Total Unpaid Count, Total Principal Due, Action ("Record / Entry")
- [ ] Filters: Member search (name/code/phone), Specific Month/Year filter
- [ ] Clicking "Record / Entry" opens ManualEntryModal pre-filled with member and their unpaid periods
- [ ] Modal supports multi-month selection for historical entry with waiveLateFee option
- [ ] Full English and Bengali translations with zero raw keys
- [ ] Clean layout with proper card widths and alignment
- [ ] Only users with `savings.manual_entry_all` permission see this tab/content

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