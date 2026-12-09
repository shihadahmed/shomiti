# Implementation Plan: Hybrid Due & Late-Fee Automation

## Overview
Replace the `node-cron` in-process background timer with a rock-solid **Hybrid Due & Late-Fee Automation** architecture combining:
1. **On-Demand lazy evaluation** - Auto-generates dues/updates late fees whenever members/admins access savings pages
2. **Secure HTTP Cron endpoint** - For cPanel/external schedulers (`POST /api/cron/run-savings-cycle`) with secret protection

This ensures monthly/half-yearly savings dues and 5% late fees never miss a cycle even on shared cPanel hosting or server restarts.

## Architecture Decisions
- Remove `node-cron` dependency entirely
- Use existing unique index `(member, savingsType, period)` on SavingsDue to prevent duplicates via atomic upserts
- In-memory cooldown (5-10 min) to prevent redundant work during concurrent page loads
- Reuse existing `generateDuesForPeriod()` and `refreshOverdueDues()` functions
- Add new endpoint under `/api/cron` with `x-cron-secret` header or `?secret=` query validation
- Asia/Dhaka timezone for all date calculations

## Task List

### Phase 1: Remove node-cron Dependency
- [ ] Task 1: Remove `node-cron` from `backend/package.json`
- [ ] Task 2: Remove cron import and job initialization from `backend/src/server.js`
- [ ] Task 3: Remove `backend/src/jobs/savings.jobs.js` file (or refactor to pure helpers)

### Phase 2: On-Demand Due Generation & Late-Fee Helpers
- [ ] Task 4: Add `ensureCurrentPeriodDues()` helper in `backend/src/services/savings.service.js` that:
  - Checks current month (YYYY-MM) and current half-yearly cycle (YYYY-H1/H2)
  - Generates missing dues for all active members using `generateDuesForPeriod()`
  - Uses in-memory cooldown (5 min) to avoid repeated work
- [ ] Task 5: Add `refreshOverdueDuesIfNeeded()` helper that calls existing `refreshOverdueDues()` with cooldown
- [ ] Task 6: Export both helpers from savings service

### Phase 3: Integrate On-Demand Checks into Key Endpoints
- [ ] Task 7: Call `ensureCurrentPeriodDues()` + `refreshOverdueDuesIfNeeded()` in member dashboard (`/dashboard/my`)
- [ ] Task 8: Call in admin dashboard (`/dashboard/`)
- [ ] Task 9: Call in member dues page (`/savings/my/dues`)
- [ ] Task 10: Call in admin dues list (`/savings/dues`)
- [ ] Task 11: Call in member savings dashboard (`/savings/my`)

### Phase 4: Secure HTTP Cron Endpoint
- [ ] Task 12: Create `cron.controller.js` with `runSavingsCycle()` handler:
  - Validates `x-cron-secret` header or `?secret=` query against `process.env.CRON_SECRET`
  - Runs full cycle: monthly + half-yearly generation + overdue refresh
  - Returns JSON summary (`generatedCount`, `overdueUpdatedCount`, `period`)
- [ ] Task 13: Create `cron.routes.js` with `POST /cron/run-savings-cycle` (also allow GET for cPanel curl)
- [ ] Task 14: Register cron routes in `backend/src/routes/index.js` under `/api`

### Phase 5: Configuration & Documentation
- [ ] Task 15: Add `CRON_SECRET` to `.env.example` with setup note for cPanel Cron Jobs
- [ ] Task 16: Update README or docs with cron job setup instructions

### Phase 6: Verification
- [ ] Task 17: Verify server starts without `node-cron`
- [ ] Task 18: Test member dashboard auto-generates missing current-month dues
- [ ] Task 19: Test admin dashboard auto-generates missing dues
- [ ] Task 20: Test dues past 20th automatically include 5% late fee
- [ ] Task 21: Test `/api/cron/run-savings-cycle` with valid secret succeeds
- [ ] Task 22: Test `/api/cron/run-savings-cycle` with invalid secret returns 401/403
- [ ] Task 23: Run existing test suite to ensure no regressions

## Acceptance Criteria
- [ ] `node-cron` removed from package.json
- [ ] Server starts without cron initialization
- [ ] Member dashboard auto-generates missing current-month dues without duplicates
- [ ] Admin dashboard auto-generates missing dues
- [ ] Dues past due date (20th) automatically include 5% late fee
- [ ] `/api/cron/run-savings-cycle` with valid `CRON_SECRET` succeeds and returns summary
- [ ] `/api/cron/run-savings-cycle` with invalid secret returns 401/403
- [ ] All existing tests pass

## Risks and Mitigations
| Risk | Impact | Mitigation |
|------|--------|------------|
| Concurrent page loads causing duplicate due generation | High | Unique index on (member, savingsType, period) + in-memory cooldown |
| On-demand checks adding latency to page loads | Medium | Cooldown prevents repeated work; background job via cron endpoint handles bulk |
| CRON_SECRET not configured in production | High | Add to .env.example with clear setup instructions |
| Half-yearly cycle boundary logic errors | Medium | Reuse existing `currentHalfYearlyPeriod()` from savings.jobs.js |

## Open Questions
- Should we also add a daily cleanup job for very old dues?
- Do we need to handle edge cases like leap years for monthly due date?