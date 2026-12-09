# Implementation Plan: Role-Based Manual Savings Entry System

## Overview
Implement a granular RBAC permission `savings.manual_entry_all` that allows authorized staff (super_admin, treasurer, admin) to create manual savings entries for any member. Standard members can only submit payments for their own unpaid dues. The system includes backend enforcement, audit logging, and full EN/BN localization.

## Architecture Decisions
- Use existing `requirePermission` middleware for backend authorization
- Reuse existing savings payment pipeline (`createOfflinePayment` -> `paySavingsDue`) for consistency
- Add new permission to existing PERMISSION_CATEGORIES structure
- New API endpoint: `POST /savings/manual-entry` protected by `requirePermission('savings.manual_entry_all')`
- Frontend: Show "Manual Savings Entry" button on `/savings` page for authorized users with modal form

## Task List

### Phase 1: Backend Permission & Configuration
- [ ] Task 1: Add `savings.manual_entry_all` permission to `backend/src/config/constants.js` (PERMISSION_CATEGORIES, ALL_PERMISSIONS, DEFAULT_SYSTEM_ROLES for super_admin and treasurer)
- [ ] Task 2: Add EN/BN translations for the new permission in `frontend/lib/i18n.js`

### Phase 2: Backend API Implementation
- [ ] Task 3: Add validation rules `createManualEntryRules` in `backend/src/validators/savings.validator.js`
- [ ] Task 4: Add service function `createManualSavingsEntry` in `backend/src/services/savings.service.js`
- [ ] Task 5: Add controller `createManualEntry` in `backend/src/controllers/savings.controller.js`
- [ ] Task 6: Add route `POST /savings/manual-entry` in `backend/src/routes/savings.routes.js` with `requirePermission('savings.manual_entry_all')`

### Phase 3: Frontend - Roles & Permissions UI
- [ ] Task 7: Add `savings.manual_entry_all` to PERMISSION_CATEGORIES in `frontend/app/roles/page.jsx`

### Phase 4: Frontend - Savings Page Manual Entry
- [ ] Task 8: Add "Manual Savings Entry" button on `/savings` page for users with `savings.manual_entry_all` permission
- [ ] Task 9: Create ManualEntryModal component with member search, savings type/period selection, amount, method, date, reference, slip, remarks
- [ ] Task 10: Integrate modal with API call to `/savings/manual-entry`

### Phase 5: Frontend - Member Self-Service (Own Dues Only)
- [ ] Task 11: Ensure `/savings/my/dues` or `/savings/my` allows members to submit manual payment only for their own unpaid/pending dues (existing `createOfflinePayment` already handles this)

### Phase 6: Verification
- [ ] Task 12: Build frontend and verify no errors
- [ ] Task 13: Test backend API manually or via existing tests

## Acceptance Criteria
- [ ] `savings.manual_entry_all` permission exists in constants and roles UI
- [ ] Super_admin and treasurer have this permission by default
- [ ] Users with permission see "Manual Savings Entry" button on `/savings`
- [ ] Modal allows selecting any active member, savings type/period, amount, method, date, reference, slip, remarks
- [ ] Backend rejects requests from users without permission (403)
- [ ] Backend rejects if targetMemberId !== req.user.memberId for non-authorized users
- [ ] Duplicate entries blocked (paid/pending dues)
- [ ] AuditLog records performedBy, targetMember, amountPaisa, method, timestamp
- [ ] All text works in English and Bengali with zero raw keys
- [ ] Build succeeds

## Risks and Mitigations
| Risk | Impact | Mitigation |
|------|--------|------------|
| Duplicate entry logic complexity | High | Reuse existing `createOfflinePayment`/`paySavingsDue` pipeline |
| Member search performance | Medium | Use existing text index on Member model |
| Permission edge cases | Medium | Test both role-based and permission-based checks |