# Member Management: Sort & Pagination Enhancement

## Overview
Update the Member Management list to support explicit serial order sorting (1 to Last / Last to 1) and selectable page size (10, 25, 50, 100 rows per page).

## Task List

### Phase 1: Backend - Sort & Pagination Support

- [x] **Task 1**: Update `member.service.js` - `listMembers` function to accept `sortBy` and `sortOrder` parameters, default to `memberCode` ascending
- [x] **Task 2**: Update `member.validator.js` - Add validation for `sortBy` and `sortOrder` query parameters
- [x] **Task 3**: Ensure pagination utility supports limit up to 100 (already done, verify)

### Phase 2: Frontend - State & Query Parameters

- [x] **Task 4**: Add `sortBy`, `sortOrder`, and `limit` state to `MembersPage.jsx`
- [x] **Task 5**: Update `queryParams` memo to include sort and limit parameters
- [x] **Task 6**: Add handlers for sort change and page size change (reset page to 1)

### Phase 3: Frontend - UI Components

- [x] **Task 7**: Add Sort dropdown in filter bar with "Serial: 1 → Last" and "Serial: Last → 1" options
- [x] **Task 8**: Add clickable sort toggle on MEMBER CODE column header
- [x] **Task 9**: Add page size selector (10/25/50/100) in filter bar or pagination footer
- [x] **Task 10**: Update `Pagination` component or filter bar to show page size selector

### Phase 4: Localization (i18n)

- [x] **Task 11**: Add English translations for new sort and page size labels
- [x] **Task 12**: Add Bengali translations for new sort and page size labels

### Phase 5: Verification

- [x] **Task 13**: Test backend API with various sort and page size combinations (tests pass)
- [x] **Task 14**: Test frontend UI interactions and persistence (build succeeds)
- [x] **Task 15**: Verify Bengali/English language switching works correctly

## Checkpoint: After Phase 1-2
- [x] Backend API accepts and applies sort/page size parameters
- [x] Frontend state management works correctly

## Checkpoint: After Phase 3-4
- [x] UI components render correctly in both languages
- [x] Filter bar stays aligned on one row

## Checkpoint: Complete
- [x] All acceptance criteria met
- [x] Ready for review