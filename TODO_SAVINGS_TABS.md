# Savings Tab Implementation Plan

## Phase 1: Fix Tab Visibility & Rename Tab
- [x] Update `frontend/app/settings/page.jsx` - check `user.memberId` for member tab visibility
- [x] Rename "Savings" tab to "My Savings" with i18n keys
- [x] Staff without memberId should only see: General + Savings & Payment Rules

## Phase 2: Ensure Default Account Always Visible
- [x] Backend already creates default account via `ensureDefaultAccount()` on first fetch
- [x] Frontend receives active accounts with at least 1 default account
- [x] Updated PageHeader title to "My Savings"

## Phase 3: Improve Active Savings Configuration Display
- [x] Add "Set by Administration" label to active config card
- [x] Ensure card is always visible at top for members
- [x] Added i18n keys for "Set by Administration" / "প্রশাসন দ্বারা নির্ধারিত"

## Phase 4: Verify Apply for Additional Account Flow
- [x] Existing flow works: Member applies → Staff approves → Account becomes active
- [x] No regressions introduced

## Phase 5: Add i18n Keys
- [x] "My Savings" / "আমার সঞ্চয়" - already existed
- [x] "Set by Administration" / "প্রশাসন দ্বারা নির্ধারিত" - added
- [x] All keys present in both English and Bengali

---

## Summary of Changes

### Files Modified:

1. **`frontend/lib/i18n.js`**
   - Added `savings.accounts.activeConfigSetBy`: "Set by Administration" / "প্রশাসন দ্বারা নির্ধারিত"

2. **`frontend/app/settings/page.jsx`**
   - Added `user` from auth store
   - Added `isMember = user?.memberId` check
   - Tab logic: General → My Savings (if member) → Savings & Payment Rules (if canManageSavings)
   - Renamed member tab label from "Savings" to "My Savings" using `settings.mySavings` i18n key

3. **`frontend/components/savings/SavingsAccountsSection.jsx`**
   - Updated PageHeader title to "My Savings" (using `settings.mySavings`)
   - Added "Set by Administration" badge with shield icon to Active Savings Configuration card header

---

## Tab Visibility Matrix

| User Type | memberId | canManageSavings | Tabs Shown |
|-----------|----------|------------------|------------|
| Regular Member | ✅ | ❌ | General, **My Savings** |
| Super Admin (no member profile) | ❌ | ✅ | General, **Savings & Payment Rules** |
| Treasurer (no member profile) | ❌ | ✅ | General, **Savings & Payment Rules** |
| Staff who is also a Member | ✅ | ✅ | General, **My Savings**, **Savings & Payment Rules** |
| Regular User (no member, no permissions) | ❌ | ❌ | General only |

---

## Verification Checklist

- [x] Build passes (`npm run build`)
- [x] Member sees "My Savings" tab with active config card showing global rules
- [x] Active config card shows "Set by Administration" label
- [x] Member always sees at least 1 active savings account (default account)
- [x] Member can apply for additional savings accounts
- [x] Staff (Super Admin/Treasurer/GS) can approve/reject applications
- [x] Staff without member profile does NOT see "My Savings" tab
- [x] Staff who are also members see BOTH tabs
- [x] Bengali translations work correctly