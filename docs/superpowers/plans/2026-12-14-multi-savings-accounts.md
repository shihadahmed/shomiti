# Multi-Savings Accounts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove the unused Schemes page/navigation and implement a multi-savings account system where every member gets 1 default active savings account, can apply for additional accounts via Settings, and super_admin/admin/treasurer can approve/reject applications.

**Architecture:** 
- New `MemberSavingsAccount` model tracks per-member savings accounts with accountNumber, startPeriod, status (pending/approved/rejected), and audit fields
- Default account (accountNumber=1) created for existing members from their join date/savings start period
- Monthly/half-yearly dues generation updated to create dues per active savings account
- Member Settings UI adds "Savings Accounts & Expansion" tab with application form and history
- Admin approval UI at `/savings/account-requests` (staff-only) for approve/reject with AuditLog
- Full EN/BN i18n with zero raw keys

**Tech Stack:** Next.js 14 App Router, Mongoose, React, Tailwind, react-toastify, existing i18n system

**Spec:** This plan implements the requirements from the user request.

## Global Constraints
- All UI strings must use `tr('key')` from `frontend/lib/i18n.js` — zero raw keys
- Bengali translations required for every new English key
- Follow existing patterns: `useApi` hook, `apiPost`/`apiGet`, `AppShell`, `PageHeader`, `Card`, `StatCard`, `Tabs`, `Badge`, `Button`, `LoadingSpinner`, `EmptyState`
- Role checks via `useAuthStore` hooks: `hasRole`, `hasPermission`
- Audit logging via `writeAudit` from backend
- Pagination via existing `Pagination` component and `meta` from API responses
- Date handling in Asia/Dhaka timezone (existing utilities)

## Review Focus
1. **Member without default account** — Existing members must get accountNumber=1 auto-created on first access
2. **Duplicate pending applications** — Must block new application if one already pending
3. **Due generation per account** — Monthly/half-yearly dues must track which savings account they belong to
4. **Approval permissions** — Only super_admin, admin, treasurer can access approval UI
5. **Audit trail** — Every approve/reject must log to AuditLog with actor, entity, before/after state

---

## Task List

### Phase 1: Cleanup - Remove Schemes Page & Navigation

#### Task 1: Remove `/savings/my/schemes` page and route
**Files:**
- Delete: `frontend/app/savings/my/schemes/page.jsx`
- Modify: `frontend/lib/navigation.js` (remove nav item for `/savings/my/schemes`)

- [ ] **Step 1: Delete the Schemes page file**
```bash
rm C:/software/shomiti/frontend/app/savings/my/schemes/page.jsx
```

- [ ] **Step 2: Remove navigation entry for My Schemes**
Remove the nav item with `href: '/savings/my/schemes'` from `NAV_SECTIONS` in `frontend/lib/navigation.js`

- [ ] **Step 3: Verify build passes**
Run: `npm run build` in frontend directory
Expected: PASS (no broken imports)

#### Task 2: Clean up i18n keys for removed Schemes page
**Files:**
- Modify: `frontend/lib/i18n.js` (remove `savings.mySchemes`, `savings.mySchemesSubtitle` and their Bengali equivalents)

- [ ] **Step 1: Remove English keys** `savings.mySchemes`, `savings.mySchemesSubtitle`
- [ ] **Step 2: Remove Bengali keys** `savings.mySchemes`, `savings.mySchemesSubtitle`
- [ ] **Step 3: Verify no runtime errors**

---

### Phase 2: Backend - MemberSavingsAccount Model & Services

#### Task 3: Create MemberSavingsAccount Mongoose model
**Files:**
- Create: `backend/src/models/MemberSavingsAccount.js`

**Interfaces:**
- Consumes: `mongoose`, `MEMBER_STATUS` from constants
- Produces: `MemberSavingsAccount` model with schema:
  - `member` (ObjectId, ref: 'Member', required, index)
  - `accountNumber` (Number, required, min: 1)
  - `startPeriod` (String, required, format: YYYY-MM)
  - `note` (String, trim, maxlength: 500)
  - `status` (String, enum: ['pending', 'approved', 'rejected'], default: 'pending', index)
  - `reviewedBy` (ObjectId, ref: 'User')
  - `reviewedAt` (Date)
  - `rejectionReason` (String, trim, maxlength: 500)
  - `createdBy` (ObjectId, ref: 'User')
  - Compound index: `{ member: 1, accountNumber: 1 }` unique
  - Compound index: `{ member: 1, status: 1 }`

- [ ] **Step 1: Write the model file** with schema, indexes, virtuals
- [ ] **Step 2: Export model** with `mongoose.models.MemberSavingsAccount || mongoose.model(...)`
- [ ] **Step 3: Verify syntax** - no lint errors

#### Task 4: Add constants for account status
**Files:**
- Modify: `backend/src/config/constants.js`

- [ ] **Step 1: Add `MEMBER_SAVINGS_ACCOUNT_STATUS` enum** with PENDING, APPROVED, REJECTED
- [ ] **Step 2: Add `MEMBER_SAVINGS_ACCOUNT_STATUS_VALUES`**

#### Task 5: Create service functions for MemberSavingsAccount
**Files:**
- Create: `backend/src/services/member-savings-account.service.js`

**Interfaces:**
- Consumes: `MemberSavingsAccount`, `Member`, `ApiError`, `writeAudit`, `SAVINGS_TYPES`
- Produces: Service functions:
  - `getDefaultStartPeriod(member)` — returns member's savings start period (from settings or join date)
  - `ensureDefaultAccount(memberId, actor, req)` — creates accountNumber=1 if none exists, returns account
  - `getMemberAccounts(memberId)` — returns all accounts for member
  - `getActiveAccounts(memberId)` — returns only approved accounts
  - `applyForAdditionalAccount(memberId, { startPeriod, note }, actor, req)` — validates no pending, creates pending account
  - `approveAccount(accountId, actor, req)` — sets status=approved, reviewedBy, reviewedAt, logs audit
  - `rejectAccount(accountId, { rejectionReason }, actor, req)` — sets status=rejected, reviewedBy, reviewedAt, rejectionReason, logs audit
  - `getPendingApplications({ page, limit })` — paginated list for admin review
  - `getApplicationById(accountId)` — single application detail

- [ ] **Step 1: Write service file** with all functions
- [ ] **Step 2: Add proper error handling** (ApiError codes: NO_DEFAULT_ACCOUNT, PENDING_EXISTS, INVALID_PERIOD, NOT_FOUND, ALREADY_PROCESSED)
- [ ] **Step 3: Verify imports work**

#### Task 6: Update monthly savings service to use MemberSavingsAccount
**Files:**
- Modify: `backend/src/services/monthly-savings.service.js`
- Modify: `backend/src/services/savings.service.js` (getMemberSavingsDashboard, getHistoricalMemberDues)

**Interfaces:**
- Consumes: `MemberSavingsAccount` model, `getActiveAccounts` from new service
- Produces: Modified `buildMonthlyState` and `getMonthlySavingsState` to:
  - Accept optional `accountId` filter
  - Calculate dues per active savings account from each account's `startPeriod`
  - Return array of account states instead of single state

- [ ] **Step 1: Import `getActiveAccounts` from new service**
- [ ] **Step 2: Modify `buildMonthlyState`** to accept `accounts` array and return per-account periods
- [ ] **Step 3: Modify `getMonthlySavingsState`** to fetch active accounts and call buildMonthlyState per account
- [ ] **Step 4: Update `getMemberSavingsDashboard`** to include per-account monthly data
- [ ] **Step 5: Update `getHistoricalMemberDues`** to show dues per account

#### Task 7: Create controller endpoints for MemberSavingsAccount
**Files:**
- Create: `backend/src/controllers/member-savings-account.controller.js`

**Interfaces:**
- Consumes: Service functions from Task 5
- Produces: Controller functions:
  - `getMyAccounts(req, res)` — GET `/savings/my/accounts` — returns member's accounts
  - `applyForAccount(req, res)` — POST `/savings/my/accounts` — member applies for new account
  - `listApplications(req, res)` — GET `/savings/account-requests` — admin lists pending (with pagination)
  - `getApplication(req, res)` — GET `/savings/account-requests/:id` — admin views single
  - `approveApplication(req, res)` — PATCH `/savings/account-requests/:id/approve` — admin approves
  - `rejectApplication(req, res)` — PATCH `/savings/account-requests/:id/reject` — admin rejects with reason

- [ ] **Step 1: Write controller file** with all functions using `asyncHandler`
- [ ] **Step 2: Add validation** for apply (startPeriod required, YYYY-MM format, not in future)
- [ ] **Step 3: Add role/permission checks** (member for apply, staff for admin endpoints)

#### Task 8: Add routes for MemberSavingsAccount
**Files:**
- Create: `backend/src/routes/member-savings-account.routes.js`
- Modify: `backend/src/routes/savings.routes.js` (import and mount new routes)

**Interfaces:**
- Consumes: Controller from Task 7, middleware (authenticate, requireStaff, requireRoles, validate)
- Produces: Routes mounted at `/api/savings`:
  - `GET /my/accounts` (member) — getMyAccounts
  - `POST /my/accounts` (member) — applyForAccount
  - `GET /account-requests` (staff: super_admin, admin, treasurer) — listApplications
  - `GET /account-requests/:id` (staff) — getApplication
  - `PATCH /account-requests/:id/approve` (staff) — approveApplication
  - `PATCH /account-requests/:id/reject` (staff) — rejectApplication

- [ ] **Step 1: Write routes file**
- [ ] **Step 2: Mount in savings.routes.js** (after staff middleware for admin routes)
- [ ] **Step 3: Add validators** for apply (startPeriod, note), approve/reject (rejectionReason for reject)

#### Task 9: Add validators for MemberSavingsAccount
**Files:**
- Create: `backend/src/validators/member-savings-account.validator.js`
- Modify: `backend/src/validators/savings.validator.js` (export new validators)

- [ ] **Step 1: Write validator rules** for apply, approve, reject
- [ ] **Step 2: Export from savings.validator.js**

---

### Phase 3: Frontend - Member Settings UI

#### Task 10: Add i18n keys for Savings Accounts feature
**Files:**
- Modify: `frontend/lib/i18n.js`

- [ ] **Step 1: Add English keys** for:
  - Settings tab: `settings.savingsAccounts`, `settings.savingsAccountsSubtitle`
  - Account list: `savings.accounts.title`, `savings.accounts.subtitle`, `savings.accounts.accountNumber`, `savings.accounts.startPeriod`, `savings.accounts.status`, `savings.accounts.active`, `savings.accounts.pending`, `savings.accounts.rejected`
  - Application form: `savings.accounts.apply`, `savings.accounts.applyTitle`, `savings.accounts.applySubtitle`, `savings.accounts.startPeriod`, `savings.accounts.startPeriodPlaceholder`, `savings.accounts.note`, `savings.accounts.notePlaceholder`, `savings.accounts.submit`, `savings.accounts.cancel`
  - History: `savings.accounts.history`, `savings.accounts.noApplications`, `savings.accounts.pendingReview`, `savings.accounts.approvedOn`, `savings.accounts.rejectedOn`, `savings.accounts.rejectionReason`
  - Admin: `savings.accountRequests.title`, `savings.accountRequests.subtitle`, `savings.accountRequests.member`, `savings.accountRequests.requestedPeriod`, `savings.accountRequests.requestedAt`, `savings.accountRequests.approve`, `savings.accountRequests.reject`, `savings.accountRequests.rejectionReason`, `savings.accountRequests.rejectionReasonPlaceholder`, `savings.accountRequests.noPending`, `savings.accountRequests.approveConfirm`, `savings.accountRequests.rejectConfirm`, `savings.accountRequests.approved`, `savings.accountRequests.rejected`
  - Toast: `toast.accountApplied`, `toast.accountApproved`, `toast.accountRejected`, `toast.accountApplicationFailed`, `toast.approvalFailed`, `toast.rejectionFailed`, `toast.pendingExists`
  - Common: `common.active`, `common.pending`, `common.rejected`, `common.approved`

- [ ] **Step 2: Add Bengali translations** for all above keys
- [ ] **Step 3: Verify keys are accessible** via `tr('key')`

#### Task 11: Create SavingsAccountsSection component for Settings page
**Files:**
- Create: `frontend/components/savings/SavingsAccountsSection.jsx`
- Modify: `frontend/app/settings/page.jsx` (import and add new tab)

**Interfaces:**
- Consumes: `useApi`, `apiPost`, `useAuthStore`, `useLang`, UI components
- Produces: Component with:
  - Tab/section in Settings page (only for members)
  - Active accounts list: Account #, Start Month, Status badge
  - "Apply for Additional Savings" modal: Start Month picker (Select with months from join date to current), Note textarea
  - Application history table: Requested Period, Requested At, Status, Rejection Reason (if rejected)
  - Prevents submit if pending application exists
  - Toast notifications on success/error

- [ ] **Step 1: Create component file** with all UI logic
- [ ] **Step 2: Add new tab** to Settings page tabs array (after 'savings' tab)
- [ ] **Step 3: Render component** when activeTab === 'savingsAccounts'
- [ ] **Step 4: Add API calls** to `/savings/my/accounts` (GET, POST)
- [ ] **Step 5: Handle loading/error/empty states**

#### Task 12: Update MemberDashboard to show per-account monthly dues
**Files:**
- Modify: `frontend/components/dashboard/MemberDashboard.jsx`

**Interfaces:**
- Consumes: Updated API response from `getMemberSavingsDashboard` (includes per-account monthly data)
- Produces: Updated dues table showing Account # column, dues grouped by account

- [ ] **Step 1: Update dues rendering** to handle array of monthly states per account
- [ ] **Step 2: Add Account # column** to dues table
- [ ] **Step 3: Group monthly rows by account** with visual separation

---

### Phase 4: Frontend - Admin Approval UI

#### Task 13: Create SavingsAccountRequests page for admin
**Files:**
- Create: `frontend/app/savings/account-requests/page.jsx`
- Modify: `frontend/lib/navigation.js` (add nav item for staff)

**Interfaces:**
- Consumes: `useApi`, `apiPost`, `useAuthStore`, `useLang`, `Pagination`, UI components
- Produces: Page accessible to super_admin, admin, treasurer:
  - Table of pending applications: Member, Account #, Requested Period, Note, Requested At, Actions
  - Pagination
  - Approve button (confirms, calls PATCH /approve, toast, reload)
  - Reject button (opens modal for reason, calls PATCH /reject, toast, reload)
  - Empty state when no pending applications

- [ ] **Step 1: Create page component** with table, pagination, modals
- [ ] **Step 2: Add navigation entry** in finance section for staff roles
- [ ] **Step 3: Add role check** (only super_admin, admin, treasurer)
- [ ] **Step 4: Implement approve/reject** with confirmation modals

#### Task 14: Add i18n keys for Admin approval page (if any missing)
**Files:**
- Modify: `frontend/lib/i18n.js`

- [ ] **Step 1: Verify all keys from Task 10 are present**
- [ ] **Step 2: Add any missing keys** for admin page

---

### Phase 5: Integration & Verification

#### Task 15: Create migration script for existing members
**Files:**
- Create: `backend/src/scripts/migrate-default-savings-accounts.js`

**Interfaces:**
- Consumes: `Member`, `MemberSavingsAccount`, `getSavingsSettings`, `periodOf`
- Produces: Script that:
  - Iterates all active members
  - For each member without any MemberSavingsAccount, creates accountNumber=1 with startPeriod from member's join date or savings start period from settings
  - Logs created accounts

- [ ] **Step 1: Write migration script**
- [ ] **Step 2: Run script** in development
- [ ] **Step 3: Verify all members have accountNumber=1**

#### Task 16: Update ManualEntryModal for multi-account support
**Files:**
- Modify: `frontend/components/savings/ManualEntryModal.jsx`
- Modify: `backend/src/services/savings.service.js` (createManualSavingsEntry, createManualHalfYearlyEntry)

**Interfaces:**
- Consumes: Active accounts list for member
- Produces: Modal with account selector when member has >1 active account, passes accountId to backend

- [ ] **Step 1: Fetch active accounts** for member in modal
- [ ] **Step 2: Add Account Select dropdown** (if >1 account)
- [ ] **Step 3: Pass accountId** to manual entry API
- [ ] **Step 4: Update backend** to associate transaction with account

#### Task 17: End-to-end verification
**Files:** All

- [ ] **Step 1: Test default account creation** - new member gets accountNumber=1
- [ ] **Step 2: Test member applies for account** - shows in Settings, creates pending
- [ ] **Step 3: Test duplicate prevention** - cannot apply if pending exists
- [ ] **Step 4: Test admin approves** - account becomes active, dues generate from startPeriod
- [ ] **Step 4: Test admin rejects** - account status=rejected, reason logged
- [ ] **Step 5: Test monthly dues per account** - each account generates independent dues
- [ ] **Step 6: Test Manual Entry** - can select account when multiple exist
- [ ] **Step 7: Test i18n** - switch EN/BN, verify all labels translate
- [ ] **Step 8: Test navigation** - Schemes page gone, new tabs/pages accessible by role

---

## Checkpoint: After Phase 1 (Tasks 1-2)
- [ ] Schemes page removed
- [ ] Navigation cleaned
- [ ] Build passes

## Checkpoint: After Phase 2 (Tasks 3-9)
- [ ] Model, service, controller, routes all working
- [ ] API endpoints return correct data
- [ ] Migration script creates default accounts

## Checkpoint: After Phase 3 (Tasks 10-12)
- [ ] Settings page shows Savings Accounts tab
- [ ] Member can apply for additional account
- [ ] Dashboard shows per-account dues

## Checkpoint: After Phase 4 (Tasks 13-14)
- [ ] Admin can view/approve/reject applications
- [ ] Navigation shows for staff

## Checkpoint: Complete (All Tasks)
- [ ] All acceptance criteria met
- [ ] Full lifecycle verified
- [ ] Ready for review

## Risks and Mitigations

| Risk | Impact | Mitigation |
|------|--------|------------|
| Existing members without default account | High | Migration script runs on deploy; `ensureDefaultAccount` called on first API access |
| Due generation complexity with multiple accounts | High | Modify `buildMonthlyState` to accept accounts array; test thoroughly |
| i18n key mismatches | Medium | Use grep to verify all `tr('key')` calls have matching keys in both locales |
| Permission bypass | High | Server-side role checks in controller + middleware; not just UI hiding |
| Audit log gaps | Medium | Use `writeAudit` in every approve/reject service function |

## Open Questions
- Should `admin` role be added to constants or use existing `super_admin`/`treasurer`? (Using existing STAFF_ROLES + checking for specific roles)
- Should half-yearly dues also be per-account? (Yes, per requirements)
- What happens to pending application if member becomes inactive? (Keep as-is, admin can still reject)