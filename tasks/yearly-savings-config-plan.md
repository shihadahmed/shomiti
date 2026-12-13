# Implementation Plan: Year-Based Versioned Savings Configuration System

## Overview
Transform the Savings Settings from a single overwritten record into a year-based versioned configuration system. Each year (2025, 2026, 2027, etc.) gets its own configuration record. When a new year's config is saved, previous active configs are automatically deactivated. Historical paid/unpaid calculations strictly use the year-matched configuration.

## Architecture Decisions
- **Backend**: Add `year` (Number) and `status` ('active' | 'inactive') + `deactivatedAt` fields to SavingsSettings model. Remove unique `key` constraint. Allow multiple configs per year.
- **API**: `GET /api/savings/settings?year=2027` returns active config for that year (or latest active if no year specified). `POST /api/savings/settings` creates/updates config for a specific year, auto-deactivates previous active configs.
- **Protection**: Past `inactive` configs cannot be edited/deleted (403). Only active config for current/future years can be modified.
- **Computation**: `buildMonthlyState` and half-yearly dues look up config by period's year first, fallback to active config.
- **Frontend**: Settings tab shows Year selector + form fields. Below form, "Configuration History" table shows all past inactive configs.
- **i18n**: All new labels in EN/BN in `frontend/lib/i18n.js`.

## Task List

### Phase 1: Backend - Model & Database
- [ ] Task 1: Update `backend/src/models/SavingsSettings.js` - Add `year`, `status`, `deactivatedAt` fields; remove unique `key` constraint; add compound index on `year` + `status`
- [ ] Task 2: Create database migration script (or handle via schema changes) to add fields to existing document

### Phase 2: Backend - Service Layer
- [ ] Task 3: Update `getSavingsSettings(year?)` to accept optional year param; return active config for year, or latest active if no year
- [ ] Task 4: Update `updateSavingsSettings(payload, actor, req)` - validate year, auto-deactivate previous active configs when saving new year config, prevent editing inactive configs
- [ ] Task 5: Add `getSavingsSettingsHistory()` service to fetch all configs (for history table)
- [ ] Task 6: Update `settingsRules()` to include `year` and `status`

### Phase 3: Backend - Validators
- [ ] Task 7: Update `updateSavingsSettingsRules` in `backend/src/validators/savings.validator.js` - add `year` field validation (required, integer, >= 2020, <= currentYear+1)

### Phase 4: Backend - Controller & Routes
- [ ] Task 8: Update `settingsController.getSettings` to accept `year` query param
- [ ] Task 9: Update `settingsController.updateSettings` to handle year-based save with auto-deactivation
- [ ] Task 10: Add new route `GET /api/savings/settings/history` for configuration history

### Phase 5: Backend - Computation Integration
- [ ] Task 11: Update `getMonthlySavingsState` and `buildMonthlyState` to accept year/context and fetch year-matched config
- [ ] Task 12: Update half-yearly dues computation (`ensureSavingsDue`, `createManualHalfYearlyEntry`) to use year-matched config
- [ ] Task 13: Update `savings-reminder.service.js` to use year-matched config

### Phase 6: Frontend - i18n Translations
- [ ] Task 14: Add EN translations for: `savings.configYear`, `savings.active`, `savings.inactive`, `savings.configHistory`, `savings.configHistoryTitle`, `savings.configYearLabel`, `savings.configEffectiveDate`, `savings.configMonthlyPrincipal`, `savings.configHalfYearlyPrincipal`, `savings.configDueDay`, `savings.configLateFee`, `savings.configStatus`, `savings.configCannotEditPast`, `savings.configDeactivatedAt`
- [ ] Task 15: Add BN translations for all above keys

### Phase 7: Frontend - Settings UI
- [ ] Task 16: Update `SavingsConfigSection` in `frontend/app/settings/page.jsx` - add Year selector (number input), fetch config for selected year, show "Active"/"Inactive" badge
- [ ] Task 17: Add "Configuration History" table below form showing all past configs (Year, Monthly Principal, Half-Yearly Principal, Due Day, Late Fee %, Status badge, Effective Date)
- [ ] Task 18: Handle form submission for specific year - call API with year in payload
- [ ] Task 19: Disable form fields when viewing inactive (past) configs; show warning message
- [ ] Task 20: Fetch and display history table data on component mount

### Phase 8: Frontend - Savings Page Integration
- [ ] Task 21: Update `frontend/app/savings/page.jsx` ManualEntryModal to fetch config for selected period's year
- [ ] Task 22: Update `frontend/app/savings/manual-entry/half-yearly/page.jsx` to use year-matched config

### Phase 9: Testing & Verification
- [ ] Task 23: Run backend tests - ensure all savings settings tests pass
- [ ] Task 24: Build frontend - verify no TypeScript/ESLint errors
- [ ] Task 25: Manual verification: Create 2026 config, then 2027 config - verify 2026 becomes inactive, 2026 unpaid calculations still use 2026 rates

## Acceptance Criteria
- [ ] Multiple SavingsSettings documents can exist (one per year)
- [ ] Saving a new year's config automatically deactivates previous active config(s)
- [ ] Past inactive configs cannot be edited/deleted (403 error)
- [ ] `GET /api/savings/settings?year=2026` returns 2026 config
- [ ] `GET /api/savings/settings` (no year) returns latest active config
- [ ] Unpaid dues for 2026 periods calculate using 2026 config even after 2027 config exists
- [ ] Settings UI shows Year selector and Configuration History table
- [ ] All text works in English and Bengali with zero raw keys
- [ ] Build succeeds

## Risks and Mitigations
| Risk | Impact | Mitigation |
|------|--------|------------|
| Breaking existing single-config logic | High | Thoroughly test all callers of `getSavingsSettings()` and `settingsRules()` |
| Migration of existing data | Medium | Ensure backward compatibility - existing document gets year=currentYear, status=active |
| Performance of year-based lookups | Low | Add compound index on `{ year: 1, status: 1 }` |
| Half-yearly period year extraction | Medium | Helper function to extract year from `YYYY-H1`/`YYYY-H2` format |