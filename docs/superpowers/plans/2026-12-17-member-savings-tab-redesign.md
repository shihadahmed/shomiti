# Member Profile Savings Tab Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Redesign the Member Profile → Savings tab into a clean, modern bKash-style Deposit Plan Timeline UI while keeping the existing `+ Manual Savings Entry` button and fixing the raw `MEMBERS.TOTALBALANCE` translation key.

**Architecture:** The redesign will replace the existing `renderSavings` function in `frontend/app/members/[id]/page.jsx` with a new component-based approach. We'll create a new `SavingsTimelineTab` component that encapsulates all the new UI elements: Account & Plan Summary Card, Month/Year Range Filter, and the Vertical Deposit Plan Timeline. The existing API data structures (`monthlyData.monthly.periods`, `memberResponse.accounts`, `activeSettings`) will be leveraged with minimal changes.

**Tech Stack:** React 18, Next.js 14 App Router, Tailwind CSS, existing UI components (Icon, Button, Badge, formatMoney, formatDate, LoadingSpinner, EmptyState), react-toastify.

**Spec:** User requirements as stated in the task description.

---

## Global Constraints

- Must keep the existing `+ Manual Savings Entry` button at top right of Savings tab
- Must fix the `tr('members.totalBalance')` raw key — use existing `savings.totalBalance` or `dashboard.totalBalance` key
- Must use existing translation keys where possible; add new keys to i18n if needed
- Must follow existing code patterns: `useApi` hook, `useMemo`, `useState`, `AppShell` layout
- Must maintain bilingual support (English/Bengali) via `useLang` hook
- Timeline data comes from `/savings/members/{memberId}/monthly` API (monthlyDues array with period, status, totalPaisa, paidAt)
- Savings config (due day, principal, late fee) comes from `memberResponse.accounts` and `activeSettings` from savings API
- Default filter range: member's start period through next few upcoming months
- Timeline statuses: Completed/Paid (green), Current/Next Due/Overdue (amber/red ring), Upcoming (gray)

---

## Review Focus

1. **Missing translation keys** — New UI labels (e.g., "Deposit Plan Timeline", "From Month", "To Month", "Record payment", status subtitles) need i18n entries; verify all `tr()` calls resolve
2. **Date parsing/formatting** — Period strings like "2026-11" must parse to due dates using `activeSettings.monthlyDueDay`; handle invalid/missing due day gracefully
3. **Timeline status logic** — Correctly classify each period as paid, current/overdue, or upcoming based on `status`, `paidAt`, and current date; edge cases: same-day payments, missing `paidAt`
4. **Filter range persistence** — From/To month-year selectors must update timeline without full reload; default range should cover member's start period to +6 months
5. **Empty/loading/error states** — Timeline must show appropriate states when `monthlyLoading`, `monthlyError`, or empty `monthlyDues`; "No deposits scheduled" fallback

---

## File Structure

- **Modify:** `frontend/app/members/[id]/page.jsx` — Replace `renderSavings` function with new `SavingsTimelineTab` component (inline or extracted)
- **Modify:** `frontend/lib/i18n.js` — Add new translation keys for timeline UI (English + Bengali)

---

## Task Breakdown

### Task 1: Add Translation Keys

**Files:**
- Modify: `frontend/lib/i18n.js` (English section ~line 600-760, Bengali section ~line 2200-2400)

**Interfaces:**
- Produces: New translation keys consumed by SavingsTimelineTab component

- [ ] **Step 1: Add English translation keys for new Savings Timeline UI**

```javascript
// Add to English dictionary (around line 760, after savings.manualEntryMultiSuccess)
'savings.depositPlanTimeline': 'Deposit Plan Timeline',
'savings.accountSummary': 'Account & Plan Summary',
'savings.savingsAccountNo': 'Savings Account No.',
'savings.schemeType': 'Scheme Type',
'savings.currentBalance': 'Current Balance',
'savings.totalBalance': 'Total Balance',
'savings.monthlyDepositAmount': 'Monthly Deposit Amount',
'savings.monthlyDueDay': 'Monthly Due Day',
'savings.dueDayFormat': '{day}{suffix} Every Month',
'savings.depositPolicyInfo': 'Monthly deposit of ৳{amount} is due on the {day}{suffix} of each month. Late fee of {lateFee}% applies after the due date.',
'savings.filterRange': 'Filter Range',
'savings.fromMonthYear': 'From (Month & Year)',
'savings.toMonthYear': 'To (Month & Year)',
'savings.timeline.status.paid': 'Deposit Completed on {date}',
'savings.timeline.status.overdue': 'Overdue — Due on {date}',
'savings.timeline.status.nextDue': 'Next Deposit Due on {date}',
'savings.timeline.status.upcoming': 'Upcoming',
'savings.timeline.recordPayment': 'Record Payment',
'savings.timeline.lateFeeNote': 'Late fee: ৳{amount}',
'savings.noDepositsScheduled': 'No deposits scheduled for this period.',
'savings.selectMonth': 'Select Month',
'savings.selectYear': 'Select Year',
```

- [ ] **Step 2: Add Bengali translation keys for new Savings Timeline UI**

```javascript
// Add to Bengali dictionary (around line 2400, after savings.manualEntryMultiSuccess)
'savings.depositPlanTimeline': 'জমা পরিকল্পনা টাইমলাইন',
'savings.accountSummary': 'অ্যাকাউন্ট ও পরিকল্পনা সারসংক্ষেপ',
'savings.savingsAccountNo': 'সঞ্চয় অ্যাকাউন্ট নং',
'savings.schemeType': 'স্কিমের ধরন',
'savings.currentBalance': 'বর্তমান ব্যালেন্স',
'savings.totalBalance': 'মোট ব্যালেন্স',
'savings.monthlyDepositAmount': 'মাসিক জমার পরিমাণ',
'savings.monthlyDueDay': 'মাসিক বকেয়ার দিন',
'savings.dueDayFormat': 'প্রতিমাস {day}{suffix} তারিখ',
'savings.depositPolicyInfo': 'প্রতিমাস ৳{amount} জমা দিতে হবে প্রতি মাসের {day}{suffix} তারিখে। বকেয়া থাকলে {lateFee}% বিলম্ব ফি প্রযোজ্য।',
'savings.filterRange': 'ফিল্টার রেঞ্জ',
'savings.fromMonthYear': 'থেকে (মাস ও বছর)',
'savings.toMonthYear': 'থেকে (মাস ও বছর)',
'savings.timeline.status.paid': '{date} তারিখে জমা সম্পন্ন',
'savings.timeline.status.overdue': 'বকেয়া — {date} তারিখে দেয় ছিল',
'savings.timeline.status.nextDue': 'পরের জমা {date} তারিখে',
'savings.timeline.status.upcoming': 'আগামী',
'savings.timeline.recordPayment': 'জমা রেকর্ড করুন',
'savings.timeline.lateFeeNote': 'বিলম্ব ফি: ৳{amount}',
'savings.noDepositsScheduled': 'এই अवধিতে কোনো জমা নির্ধারিত নেই।',
'savings.selectMonth': 'মাস নির্বাচন করুন',
'savings.selectYear': 'বছর নির্বাচন করুন',
```

- [ ] **Step 3: Verify keys resolve** — Run dev server, navigate to member savings tab, confirm no raw keys appear

---

### Task 2: Create SavingsTimelineTab Component (Main Logic)

**Files:**
- Modify: `frontend/app/members/[id]/page.jsx` — Replace `renderSavings` function (lines 203-291) with new component

**Interfaces:**
- Consumes: `member`, `memberResponse`, `monthlyDues`, `monthlyLoading`, `monthlyError`, `canManualEntry`, `openMemberManualEntry`, `tr`, `formatMoney`, `formatDate`, `reloadMonthly`, `activeSettings` (from savings config)
- Produces: Complete Savings tab UI with Summary Card, Filter, Timeline

- [ ] **Step 1: Extract activeSettings from memberResponse or fetch savings config**

```javascript
// Inside MemberProfilePage, after line 107 (ledgerData fetch), add:
const { data: savingsConfigData } = useApi(
  `/savings/config/active`,
  undefined,
  { enabled: isAuthenticated && activeTab === 'savings' }
);
const activeSettings = savingsConfigData?.activeConfig || savingsConfigData?.settings || null;
```

- [ ] **Step 2: Add filter state and helper functions**

```javascript
// Inside MemberProfilePage, after manualEntryForm state (line 82)
const [filterFrom, setFilterFrom] = useState(() => {
  // Default: member's first savings account startPeriod or current year-month
  const firstAccount = memberResponse?.accounts?.[0];
  return firstAccount?.startPeriod || new Date().toISOString().slice(0, 7);
});
const [filterTo, setFilterTo] = useState(() => {
  // Default: 6 months ahead
  const date = new Date();
  date.setMonth(date.getMonth() + 6);
  return date.toISOString().slice(0, 7);
});

// Helper: Parse period "YYYY-MM" to Date (due date using monthlyDueDay)
const getDueDate = (period, dueDay) => {
  if (!period || !dueDay) return null;
  const [year, month] = period.split('-').map(Number);
  return new Date(year, month - 1, dueDay);
};

// Helper: Get ordinal suffix (1st, 2nd, 3rd, 4th...)
const getOrdinalSuffix = (day) => {
  if (day >= 11 && day <= 13) return 'th';
  switch (day % 10) {
    case 1: return 'st';
    case 2: return 'nd';
    case 3: return 'rd';
    default: return 'th';
  }
};

// Helper: Determine timeline status for a period entry
const getTimelineStatus = (entry, dueDate, now) => {
  if (entry.status === 'paid' || entry.paidAt) return 'paid';
  if (!dueDate) return 'upcoming';
  const dueTime = dueDate.getTime();
  const nowTime = now.getTime();
  const oneDay = 24 * 60 * 60 * 1000;
  if (dueTime < nowTime - oneDay) return 'overdue';
  if (dueTime <= nowTime + oneDay) return 'nextDue'; // today or tomorrow
  return 'upcoming';
};

// Helper: Filter monthlyDues by From/To range
const filteredDues = useMemo(() => {
  if (!monthlyDues?.length) return [];
  const fromDate = filterFrom ? new Date(filterFrom + '-01') : null;
  const toDate = filterTo ? new Date(filterTo + '-01') : null;
  toDate?.setMonth(toDate.getMonth() + 1); // inclusive end of month
  return monthlyDues.filter(entry => {
    const entryDate = new Date(entry.period + '-01');
    if (fromDate && entryDate < fromDate) return false;
    if (toDate && entryDate >= toDate) return false;
    return true;
  });
}, [monthlyDues, filterFrom, filterTo]);
```

- [ ] **Step 3: Build Summary Card component (inline in renderSavings)**

```javascript
// Replace renderSavings function entirely with new implementation
const renderSavings = () => {
  const accounts = memberResponse?.accounts || [];
  const primaryAccount = accounts[0]; // First savings account
  const totalBalancePaisa = accounts.reduce((sum, acc) => sum + (acc.balancePaisa || 0), 0);
  const monthlyPrincipal = activeSettings?.monthlyPrincipalPaisa 
    ? activeSettings.monthlyPrincipalPaisa / 100 
    : (primaryAccount?.scheme?.monthlyPrincipalPaisa || 0) / 100;
  const dueDay = activeSettings?.monthlyDueDay || primaryAccount?.scheme?.monthlyDueDay || 20;
  const lateFeePercent = activeSettings?.lateFeePercent || primaryAccount?.scheme?.lateFeePercent || 5;
  const dueDayLabel = `${dueDay}${getOrdinalSuffix(dueDay)} Every Month`;
  
  const now = new Date();
  
  return (
    <div className="space-y-6">
      {/* Manual Savings Entry Button - KEEP EXISTING */}
      {canManualEntry && (
        <div className="flex justify-end mb-4">
          <Button variant="primary" onClick={openMemberManualEntry} className="inline-flex items-center gap-2">
            <Icon name="plus" className="h-4 w-4" />
            {tr('savings.manualEntry')}
          </Button>
        </div>
      )}

      {/* 1. TOP ACCOUNT & PLAN SUMMARY CARD */}
      <div className="rounded-2xl border border-brand-200/80 bg-gradient-to-br from-white to-brand-50/30 p-5 shadow-xs">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 mb-5">
          <h3 className="text-lg font-semibold text-brand-900 flex items-center gap-2">
            <Icon name="wallet" className="h-5 w-5 text-brand-600" />
            {tr('savings.accountSummary')}
          </h3>
          {primaryAccount && (
            <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-medium bg-brand-100 text-brand-700 shrink-0">
              {tr('savings.savingsAccountNo')} {primaryAccount.accountNo || 'SAV-2026-0010'}
            </span>
          )}
        </div>
        
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-5">
          <div className="p-3 bg-white rounded-xl border border-brand-100">
            <p className="text-xs font-semibold uppercase tracking-wider text-brand-500">{tr('savings.schemeType')}</p>
            <p className="mt-1 font-medium text-brand-900">{primaryAccount?.scheme?.name || primaryAccount?.type || 'Standard Monthly'}</p>
          </div>
          <div className="p-3 bg-white rounded-xl border border-brand-100">
            <p className="text-xs font-semibold uppercase tracking-wider text-brand-500">{tr('savings.currentBalance')}</p>
            <p className="mt-1 font-mono text-lg font-bold text-emerald-700">{formatMoney(primaryAccount?.balancePaisa || 0)}</p>
          </div>
          <div className="p-3 bg-white rounded-xl border border-brand-100">
            <p className="text-xs font-semibold uppercase tracking-wider text-brand-500">{tr('savings.monthlyDepositAmount')}</p>
            <p className="mt-1 font-mono text-lg font-bold text-brand-900">৳{monthlyPrincipal.toLocaleString()}</p>
          </div>
          <div className="p-3 bg-white rounded-xl border border-brand-100">
            <p className="text-xs font-semibold uppercase tracking-wider text-brand-500">{tr('savings.monthlyDueDay')}</p>
            <p className="mt-1 font-mono text-lg font-bold text-brand-900">{dueDayLabel}</p>
          </div>
        </div>
        
        {/* Total Balance */}
        <div className="pt-4 border-t border-brand-100">
          <p className="text-xs font-semibold uppercase tracking-wider text-brand-500">{tr('savings.totalBalance')}</p>
          <p className="mt-1 font-mono text-2xl font-bold text-brand-900">{formatMoney(totalBalancePaisa)}</p>
        </div>
        
        {/* Policy Info Banner */}
        <div className="mt-4 p-3 rounded-xl bg-amber-50 border border-amber-100">
          <div className="flex items-start gap-2">
            <Icon name="info" className="h-4 w-4 text-amber-600 mt-0.5 shrink-0" />
            <p className="text-sm text-amber-800">
              {tr('savings.depositPolicyInfo', { 
                amount: monthlyPrincipal.toLocaleString(), 
                day: dueDay, 
                suffix: getOrdinalSuffix(dueDay),
                lateFee: lateFeePercent 
              })}
            </p>
          </div>
        </div>
      </div>

      {/* 2. MONTH & YEAR RANGE FILTER */}
      <div className="rounded-2xl border border-brand-200/80 bg-white p-5 shadow-xs">
        <h4 className="text-sm font-semibold text-brand-900 mb-4 flex items-center gap-2">
          <Icon name="filter" className="h-4 w-4 text-brand-600" />
          {tr('savings.filterRange')}
        </h4>
        <div className="flex flex-col sm:flex-row gap-4 items-end">
          <div className="flex-1">
            <label className="block text-xs font-medium text-brand-600 mb-1.5">{tr('savings.fromMonthYear')}</label>
            <div className="flex gap-2">
              <select
                value={filterFrom?.split('-')[1] || ''}
                onChange={(e) => setFilterFrom(`${filterFrom?.split('-')[0] || new Date().getFullYear()}-${e.target.value.padStart(2, '0')}`)}
                className="flex-1 input"
              >
                {Array.from({length: 12}, (_, i) => i + 1).map(m => (
                  <option key={m} value={String(m).padStart(2, '0')}>
                    {new Date(2000, m - 1).toLocaleString(tr.lang === 'bn' ? 'bn-BD' : 'en-GB', { month: 'long' })}
                  </option>
                ))}
              </select>
              <select
                value={filterFrom?.split('-')[0] || new Date().getFullYear()}
                onChange={(e) => setFilterFrom(`${e.target.value}-${filterFrom?.split('-')[1] || '01'}`)}
                className="w-28 input"
              >
                {Array.from({length: 5}, (_, i) => new Date().getFullYear() - 2 + i).map(y => (
                  <option key={y} value={y}>{y}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="flex-1">
            <label className="block text-xs font-medium text-brand-600 mb-1.5">{tr('savings.toMonthYear')}</label>
            <div className="flex gap-2">
              <select
                value={filterTo?.split('-')[1] || ''}
                onChange={(e) => setFilterTo(`${filterTo?.split('-')[0] || new Date().getFullYear()}-${e.target.value.padStart(2, '0')}`)}
                className="flex-1 input"
              >
                {Array.from({length: 12}, (_, i) => i + 1).map(m => (
                  <option key={m} value={String(m).padStart(2, '0')}>
                    {new Date(2000, m - 1).toLocaleString(tr.lang === 'bn' ? 'bn-BD' : 'en-GB', { month: 'long' })}
                  </option>
                ))}
              </select>
              <select
                value={filterTo?.split('-')[0] || new Date().getFullYear()}
                onChange={(e) => setFilterTo(`${e.target.value}-${filterTo?.split('-')[1] || '12'}`)}
                className="w-28 input"
              >
                {Array.from({length: 5}, (_, i) => new Date().getFullYear() - 2 + i).map(y => (
                  <option key={y} value={y}>{y}</option>
                ))}
              </select>
            </div>
          </div>
        </div>
      </div>

      {/* 3. VERTICAL DEPOSIT PLAN TIMELINE */}
      <div className="rounded-2xl border border-brand-200/80 bg-white shadow-xs overflow-hidden">
        <div className="p-4 border-b border-brand-100">
          <h4 className="text-lg font-semibold text-brand-900 flex items-center gap-2">
            <Icon name="calendar" className="h-5 w-5 text-brand-600" />
            {tr('savings.depositPlanTimeline')}
          </h4>
        </div>
        
        {monthlyLoading && (
          <div className="p-8 text-center">
            <LoadingSpinner size="lg" />
            <p className="mt-3 text-sm text-brand-500">{tr('common.loading')}</p>
          </div>
        )}
        
        {monthlyError && !monthlyLoading && (
          <div className="p-8 text-center text-rose-600">
            <Icon name="alert" className="h-8 w-8 mx-auto text-rose-400" />
            <p className="mt-2">{monthlyError}</p>
          </div>
        )}
        
        {!monthlyLoading && !monthlyError && filteredDues.length === 0 && (
          <div className="p-8 text-center">
            <Icon name="calendar" className="h-12 w-12 mx-auto text-brand-300" />
            <p className="mt-3 text-brand-500">{tr('savings.noDepositsScheduled')}</p>
          </div>
        )}
        
        {!monthlyLoading && !monthlyError && filteredDues.length > 0 && (
          <div className="divide-y divide-brand-100">
            {filteredDues.map((entry, index) => {
              const dueDate = getDueDate(entry.period, dueDay);
              const status = getTimelineStatus(entry, dueDate, now);
              const isFirst = index === 0;
              const isLast = index === filteredDues.length - 1;
              const paidDate = entry.paidAt ? new Date(entry.paidAt) : null;
              
              // Status config
              const statusConfig = {
                paid: { 
                  dotColor: 'bg-emerald-500', 
                  lineColor: 'bg-emerald-500', 
                  ringColor: 'ring-emerald-500',
                  subtitle: tr('savings.timeline.status.paid', { date: paidDate ? formatDate(paidDate) : '—' }),
                  button: null
                },
                overdue: { 
                  dotColor: 'bg-rose-500', 
                  lineColor: 'bg-rose-500', 
                  ringColor: 'ring-rose-500 ring-2 ring-offset-2',
                  subtitle: tr('savings.timeline.status.overdue', { date: dueDate ? formatDate(dueDate) : '—' }),
                  button: <Button variant="danger" size="xs" onClick={() => openMemberManualEntry(entry.period)}>{tr('savings.timeline.recordPayment')}</Button>
                },
                nextDue: { 
                  dotColor: 'bg-amber-500', 
                  lineColor: 'bg-amber-500', 
                  ringColor: 'ring-amber-500 ring-2 ring-offset-2',
                  subtitle: tr('savings.timeline.status.nextDue', { date: dueDate ? formatDate(dueDate) : '—' }),
                  button: <Button variant="primary" size="xs" onClick={() => openMemberManualEntry(entry.period)}>{tr('savings.timeline.recordPayment')}</Button>
                },
                upcoming: { 
                  dotColor: 'bg-brand-300', 
                  lineColor: 'bg-brand-200', 
                  ringColor: '',
                  subtitle: tr('savings.timeline.status.upcoming'),
                  button: <Button variant="ghost" size="xs" onClick={() => openMemberManualEntry(entry.period)}>{tr('savings.timeline.recordPayment')}</Button>
                },
              };
              
              const cfg = statusConfig[status];
              const lateFeeAmount = entry.lateFeePaisa ? formatMoney(entry.lateFeePaisa) : null;
              
              return (
                <div key={entry.period} className="relative px-4 py-4">
                  {/* Timeline Track & Dot */}
                  <div className="flex items-start gap-4">
                    {/* Vertical Line Track */}
                    <div className="relative flex-shrink-0 w-6 flex flex-col items-center">
                      {/* Top connector line (except first) */}
                      {!isFirst && (
                        <div className="w-0.5 h-full {cfg.lineColor} flex-1" style={{flex: '1 1 0%'}} />
                      )}
                      
                      {/* Status Dot */}
                      <div className="relative z-10 flex-shrink-0 w-4 h-4 rounded-full {cfg.dotColor} {cfg.ringColor} border-2 border-white shadow-sm transition-all duration-300" 
                           style={{ 
                             boxShadow: status === 'nextDue' ? '0 0 0 2px rgba(245, 158, 11, 0.4), 0 0 0 4px rgba(245, 158, 11, 0.2)' : 
                                        status === 'overdue' ? '0 0 0 2px rgba(244, 63, 94, 0.4), 0 0 0 4px rgba(244, 63, 94, 0.2)' :
                                        status === 'paid' ? '0 0 0 2px rgba(16, 185, 129, 0.3)' : 'none'
                           }} />
                      
                      {/* Bottom connector line (except last) */}
                      {!isLast && (
                        <div className="w-0.5 h-full {cfg.lineColor} flex-1" style={{flex: '1 1 0%'}} />
                      )}
                    </div>
                    
                    {/* Content: Left Date, Center Amount, Right Action */}
                    <div className="flex-1 flex flex-col sm:flex-row sm:items-center gap-3 min-w-0">
                      {/* Left: Due Date */}
                      <div className="flex-shrink-0 w-32 sm:w-40 text-center sm:text-left">
                        {dueDate ? (
                          <>
                            <p className="font-mono text-lg font-bold text-brand-900">{dueDate.getDate()}</p>
                            <p className="text-xs text-brand-500 uppercase tracking-wider">
                              {dueDate.toLocaleString(tr.lang === 'bn' ? 'bn-BD' : 'en-GB', { month: 'short' })}
                            </p>
                            <p className="text-xs font-mono text-brand-400">{dueDate.getFullYear()}</p>
                          </>
                        ) : (
                          <p className="text-xs text-brand-400">{entry.period}</p>
                        )}
                      </div>
                      
                      {/* Center: Amount & Status */}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-lg font-bold text-brand-900">{formatMoney(entry.totalPaisa || 0)}</span>
                          {lateFeeAmount && (
                            <span className="text-xs text-rose-600 bg-rose-50 px-2 py-0.5 rounded">
                              {tr('savings.timeline.lateFeeNote', { amount: lateFeeAmount })}
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-sm text-brand-600">{cfg.subtitle}</p>
                      </div>
                      
                      {/* Right: Record Payment Button */}
                      <div className="flex-shrink-0">
                        {cfg.button}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
```

- [ ] **Step 4: Verify the component renders correctly** — Run dev server, navigate to a member's savings tab, check all three sections render

---

### Task 3: Fix the Translation Key Issue

**Files:**
- Modify: `frontend/app/members/[id]/page.jsx` — Line 285

**Interfaces:**
- Consumes: Existing `tr` function
- Produces: Fixed translation key usage

- [ ] **Step 1: Change `tr('members.totalBalance')` to `tr('savings.totalBalance')`**

```javascript
// Line 285 in the Total Balance Card section
// OLD: <p className="text-xs font-semibold uppercase tracking-wider text-brand-500">{tr('members.totalBalance')}</p>
// NEW: <p className="text-xs font-semibold uppercase tracking-wider text-brand-500">{tr('savings.totalBalance')}</p>
```

- [ ] **Step 2: Verify the fix** — Reload member profile savings tab, confirm "Total Balance" label shows correctly in both English and Bengali

---

### Task 4: Add Missing getOrdinalSuffix Utility (if not exists)

**Files:**
- Check: `frontend/components/ui/common.jsx` for existing utility
- If missing, add to common.jsx or inline in page.jsx

**Interfaces:**
- Produces: `getOrdinalSuffix(day: number): string` function

- [ ] **Step 1: Check if utility exists** — Search codebase for `getOrdinalSuffix` or similar

- [ ] **Step 2: Add if missing** — Add to `common.jsx` exports or define inline in page.jsx (as shown in Task 2)

---

### Task 5: Testing & Verification

**Files:**
- Test: Manual verification in browser

**Interfaces:**
- Consumes: All implemented changes

- [ ] **Step 1: Test English UI** — Set language to English, verify all labels, timeline statuses, filter works
- [ ] **Step 2: Test Bengali UI** — Switch to Bengali, verify all labels translate correctly
- [ ] **Step 3: Test Timeline Status Logic** — Verify paid entries show green dot + "Deposit Completed", overdue show red + "Overdue", next due show amber pulse + "Next Deposit", upcoming show gray
- [ ] **Step 4: Test Filter Range** — Change From/To selectors, verify timeline filters correctly
- [ ] **Step 5: Test Manual Entry Button** — Click "+ Manual Savings Entry", verify modal opens
- [ ] **Step 6: Test Record Payment Buttons** — Click on unpaid/overdue entries, verify navigation to savings page with period pre-filled
- [ ] **Step 7: Test Edge Cases** — No accounts, no monthly dues, loading state, error state
- [ ] **Step 8: Test Responsive** — Verify layout works on mobile, tablet, desktop

---

## Summary

This plan replaces the existing `renderSavings` function with a comprehensive `SavingsTimelineTab` implementation featuring:
1. **Account & Plan Summary Card** — Shows account no, scheme, current/total balance, monthly deposit, due day, policy banner
2. **Month/Year Range Filter** — Dual select dropdowns for From/To month-year filtering
3. **Vertical Timeline** — bKash-style with connected dots, status colors, inline "Record Payment" buttons

The plan adds ~30 new translation keys (English + Bengali), fixes the `members.totalBalance` key bug, and leverages existing API data structures with minimal backend changes.