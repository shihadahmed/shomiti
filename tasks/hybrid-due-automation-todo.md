# Implementation Plan: Hybrid Due & Late-Fee Automation

## Overview
Replace the `node-cron` in-process background timer with a rock-solid **Hybrid Due & Late-Fee Automation** architecture combining:
1. **On-Demand lazy evaluation** - Auto-generates dues/updates late fees whenever members/admins access savings pages
2. **Secure HTTP Cron endpoint** - For cPanel/external schedulers (`POST /api/cron/run-savings-cycle`) with secret protection

This ensures monthly/half-yearly savings dues and 5% late fees never miss a cycle even on shared cPanel hosting or server restarts.

## Task List

### Phase 1: Remove node-cron Dependency
- [x] Task 1: Remove `node-cron` from `backend/package.json`
- [x] Task 2: Remove cron import and job initialization from `backend/src/server.js`
- [x] Task 3: Remove `backend/src/jobs/savings.jobs.js` file (or refactor to pure helpers)

### Phase 2: On-Demand Due Generation & Late-Fee Helpers
- [x] Task 4: Add `ensureCurrentPeriodDues()` helper in `backend/src/services/savings.service.js` that:
  - Checks current month (YYYY-MM) and current half-yearly cycle (YYYY-H1/H2)
  - Generates missing dues for all active members using `generateDuesForPeriod()`
  - Uses in-memory cooldown (5 min) to avoid repeated work
- [x] Task 5: Add `refreshOverdueDuesIfNeeded()` helper that calls existing `refreshOverdueDues()` with cooldown
- [x] Task 6: Export both helpers from savings service

### Phase 3: Integrate On-Demand Checks into Key Endpoints
- [x] Task 7: Call `ensureCurrentPeriodDues()` + `refreshOverdueDuesIfNeeded()` in member dashboard (`/dashboard/my`)
- [x] Task 8: Call in admin dashboard (`/dashboard/`)
- [x] Task 9: Call in member dues page (`/savings/my/dues`)
- [x] Task 10: Call in admin dues list (`/savings/dues`)
- [x] Task 11: Call in member savings dashboard (`/savings/my`)

### Phase 4: Secure HTTP Cron Endpoint
- [x] Task 12: Create `cron.controller.js` with `runSavingsCycle()` handler:
  - Validates `x-cron-secret` header or `?secret=` query against `process.env.CRON_SECRET`
  - Runs full cycle: monthly + half-yearly generation + overdue refresh
  - Returns JSON summary (`generatedCount`, `overdueUpdatedCount`, `period`)
- [x] Task 13: Create `cron.routes.js` with `POST /cron/run-savings-cycle` (also allow GET for cPanel curl)
- [x] Task 14: Register cron routes in `backend/src/routes/index.js` under `/api`

### Phase 5: Configuration & Documentation
- [x] Task 15: Add `CRON_SECRET` to `.env.example` with setup note for cPanel Cron Jobs
- [x] Task 16: Update README or docs with cron job setup instructions

### Phase 6: Verification
- [x] Task 17: Verify server starts without `node-cron`
- [x] Task 18: Test member dashboard auto-generates missing current-month dues
- [x] Task 19: Test admin dashboard auto-generates missing dues
- [x] Task 20: Test dues past 20th automatically include 5% late fee
- [x] Task 21: Test `/api/cron/run-savings-cycle` with valid secret succeeds
- [x] Task 22: Test `/api/cron/run-savings-cycle` with invalid secret returns 401/403
- [x] Task 23: Run existing test suite to ensure no regressions (all 73 tests pass, including 14 new automation/cron/lazy tests)

## Acceptance Criteria
- [x] `node-cron` removed from package.json
- [x] Server starts without cron initialization
- [x] Member dashboard auto-generates missing current-month dues without duplicates
- [x] Admin dashboard auto-generates missing dues
- [x] Dues past due date (20th) automatically include 5% late fee
- [x] `/api/cron/run-savings-cycle` with valid `CRON_SECRET` succeeds and returns summary
- [x] `/api/cron/run-savings-cycle` with invalid secret returns 401/403
- [x] All existing tests pass