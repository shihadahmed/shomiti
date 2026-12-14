'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useLang } from '@/lib/useLang';
import { useApi, apiGet } from '@/lib/useApi';
import { Modal, Input, Select, Button, Icon } from '@/components/ui/common';
import { FormSection, FormActions } from '@/components/ui/form';

const SAVINGS_TYPES = [
  { value: 'monthly', label: 'savings.monthly' },
  { value: 'half_yearly', label: 'savings.halfYearly' },
  { value: 'one_time', label: 'savings.oneTime' },
];

const PAYMENT_METHODS = [
  { value: 'cash', label: 'method.cash' },
  { value: 'bkash', label: 'method.bkash' },
  { value: 'nagad', label: 'method.nagad' },
  { value: 'rocket', label: 'method.rocket' },
  { value: 'bank_transfer', label: 'method.bank_transfer' },
];

export function ManualEntryModal({
  open,
  onClose,
  form,
  onChange,
  onSubmit,
  loading,
  memberSearch,
  onMemberSearch,
  memberSearchResults,
  memberSearchLoading,
  onSelectMember,
  selectedPeriods,
  onSelectionChange,
  waiveLateFee,
  onWaiveChange,
  error,
  prefilledPeriods = [],
  prefilledMember = null,
  savingsAccounts = [],
}) {
  const { tr } = useLang();
  const [yearlyPolicies, setYearlyPolicies] = useState([]);
  const [activePolicy, setActivePolicy] = useState(null);

  const currentYear = new Date().getFullYear();
  const currentMonth = String(new Date().getMonth() + 1).padStart(2, '0');

  // Fetch member's active savings accounts when member is selected
  const { data: accountsData, loading: accountsLoading } = useApi(
    `/savings/my/accounts`,
    undefined,
    { enabled: open && !!form.memberId }
  );

  // Use passed accounts or fetched accounts
  const activeAccounts = savingsAccounts.length > 0 
    ? savingsAccounts 
    : (accountsData?.activeAccounts || []);

  // Load configured yearly savings rules from database when modal opens
  useEffect(() => {
    if (!open) return undefined;
    let active = true;

    Promise.all([
      apiGet('/savings/settings').catch(() => null),
      apiGet('/savings/settings/history').catch(() => null),
    ]).then(([activeRes, historyRes]) => {
      if (!active) return;
      const currentSettings =
        activeRes?.data?.settings || activeRes?.settings || activeRes?.data || null;
      const historyList =
        historyRes?.data?.items ||
        historyRes?.data?.history ||
        historyRes?.items ||
        historyRes?.history ||
        (Array.isArray(historyRes?.data) ? historyRes.data : []);

      setActivePolicy(currentSettings);
      setYearlyPolicies(Array.isArray(historyList) ? historyList : []);
    });

    return () => {
      active = false;
    };
  }, [open]);

  // Build year options strictly from database-configured policies (no hardcoded years or arbitrary offsets)
  const yearOptions = useMemo(() => {
    const dbYears = yearlyPolicies
      .map((item) => Number(item.year))
      .filter((yr) => Number.isInteger(yr) && yr > 0);

    if (activePolicy?.year && !dbYears.includes(Number(activePolicy.year))) {
      dbYears.push(Number(activePolicy.year));
    }

    const uniqueSortedYears =
      dbYears.length > 0
        ? Array.from(new Set(dbYears)).sort((a, b) => b - a)
        : [currentYear];

    return uniqueSortedYears.map((yr) => ({
      value: String(yr),
      label: String(yr),
    }));
  }, [yearlyPolicies, activePolicy, currentYear]);

  // Parse YYYY-H1 / YYYY-H2 for Half-Yearly selectors
  const parsedHalfYearly = useMemo(() => {
    const defaultYear =
      yearOptions[0]?.value || String(activePolicy?.year || currentYear);
    const defaultHalf = Number(currentMonth) <= 6 ? 'H1' : 'H2';

    const match = String(form.period || '').match(/^(\d{4})-(H[12])$/i);
    if (match) {
      return { year: match[1], half: match[2].toUpperCase() };
    }
    return { year: defaultYear, half: defaultHalf };
  }, [form.period, yearOptions, activePolicy, currentYear, currentMonth]);

  // Set default period format when modal opens or savingsType changes
  useEffect(() => {
    if (!open) return;
    if (form.savingsType === 'monthly' && !/^\d{4}-\d{2}$/.test(String(form.period || ''))) {
      onChange('period', `${currentYear}-${currentMonth}`);
    } else if (
      form.savingsType === 'half_yearly' &&
      !/^\d{4}-H[12]$/i.test(String(form.period || ''))
    ) {
      onChange('period', `${parsedHalfYearly.year}-${parsedHalfYearly.half}`);
    }
  }, [open, form.savingsType]);

  // Automatically resolve & populate amount based on selected year & savingsType from DB rules
  useEffect(() => {
    if (!open) return;
    if (form.savingsType === 'one_time' || form.isCustomAmount) return;

    const yearMatch = String(form.period || '').match(/^(\d{4})/);
    const targetYear = yearMatch ? Number(yearMatch[1]) : currentYear;

    const matchedPolicy =
      yearlyPolicies.find((p) => Number(p.year) === targetYear) || activePolicy;

    if (!matchedPolicy) return;

    const paisa =
      form.savingsType === 'half_yearly'
        ? matchedPolicy.halfYearlyPrincipalPaisa
        : matchedPolicy.monthlyPrincipalPaisa;

    if (Number.isFinite(Number(paisa)) && Number(paisa) > 0) {
      const takaString = String(Number(paisa) / 100);
      if (String(form.amount || '') !== takaString) {
        onChange('amount', takaString);
      }
    }
  }, [
    open,
    form.savingsType,
    form.period,
    form.isCustomAmount,
    yearlyPolicies,
    activePolicy,
    currentYear,
  ]);

  // Debounced member search
  useEffect(() => {
    if (prefilledMember) return undefined;
    const timer = setTimeout(() => {
      onMemberSearch(memberSearch);
    }, 300);
    return () => clearTimeout(timer);
  }, [memberSearch, onMemberSearch, prefilledMember]);

  const handleSavingsTypeChange = (type) => {
    onChange('savingsType', type);
    if (type !== 'one_time') {
      onChange('isCustomAmount', false);
    }
    if (type === 'monthly') {
      onChange('period', `${currentYear}-${currentMonth}`);
    } else if (type === 'half_yearly') {
      onChange('period', `${parsedHalfYearly.year}-${parsedHalfYearly.half}`);
    } else if (type === 'one_time') {
      onChange('period', new Date().toISOString().slice(0, 10));
      onChange('amount', '');
    }
  };

  const handleHalfYearlyYearChange = (newYear) => {
    onChange('period', `${newYear}-${parsedHalfYearly.half}`);
  };

  const handleHalfYearlyTermChange = (newHalf) => {
    onChange('period', `${parsedHalfYearly.year}-${newHalf}`);
  };

  const showMultiSelect = form.savingsType === 'monthly' && prefilledPeriods.length > 0;
  const isMobileWallet = ['bkash', 'nagad', 'rocket'].includes(form.method);
  const isAmountLocked = form.savingsType !== 'one_time' && !form.isCustomAmount;

  return (
    <Modal isOpen={open} onClose={onClose} title={tr('savings.manualEntry')} size="lg">
      <form onSubmit={onSubmit} className="space-y-6">
        {/* Step 1: Member Selection */}
        <FormSection title={tr('savings.selectMember')}>
          {!prefilledMember && (
            <div className="relative">
              <Input
                label={tr('savings.memberSearch')}
                type="text"
                value={memberSearch}
                onChange={(e) => onChange('memberSearch', e.target.value)}
                placeholder={tr('savings.memberSearchPlaceholder')}
                required={!form.memberId}
              />
              {memberSearchLoading && (
                <div className="absolute right-3 top-[38px] flex items-center gap-1.5 text-xs text-brand-500">
                  <span className="animate-spin">⟳</span>
                  <span>{tr('common.searching')}</span>
                </div>
              )}
            </div>
          )}

          {!prefilledMember && !form.memberId && memberSearchResults.length > 0 && (
            <div className="mt-2.5 max-h-48 overflow-y-auto rounded-xl border border-brand-200 bg-white shadow-sm">
              {memberSearchResults.map((member) => (
                <button
                  type="button"
                  key={member._id}
                  onClick={() => onSelectMember(member)}
                  className="flex w-full items-center gap-3 border-b border-brand-100 px-4 py-2.5 text-left transition last:border-0 hover:bg-brand-50"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-brand-900">
                      {member.fullNameBn || member.fullName}
                    </p>
                    <p className="font-mono text-xs text-brand-500">
                      {tr('members.code')}: {member.code} · {tr('members.phone')}: {member.phone}
                    </p>
                  </div>
                  <Icon name="check" className="h-4 w-4 text-brand-600" />
                </button>
              ))}
            </div>
          )}

          {(form.memberId || prefilledMember) && (
            <div className="mt-2.5 flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50/80 px-4 py-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-emerald-700">
                  {tr('savings.memberSelected')}
                </p>
                <p className="mt-0.5 text-sm font-medium text-emerald-950">
                  {prefilledMember
                    ? `${prefilledMember.fullNameBn || prefilledMember.fullName} (${prefilledMember.code})`
                    : form.memberSearch}
                </p>
              </div>
              {!prefilledMember && (
                <button
                  type="button"
                  onClick={() => onChange('memberId', '')}
                  className="rounded-lg border border-emerald-300 bg-white px-2.5 py-1 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100"
                >
                  {tr('common.change')}
                </button>
              )}
            </div>
          )}
        </FormSection>

        {/* Savings Account Selector (if member has multiple accounts) */}
        {activeAccounts.length > 1 && (
          <FormSection title={tr('savings.accounts.title') || 'Savings Account'}>
            <Select
              label={tr('savings.accounts.accountNumber') || 'Account #'}
              value={form.accountId || ''}
              onChange={(e) => onChange('accountId', e.target.value)}
              options={activeAccounts.map(acc => ({
                value: acc._id,
                label: `#${acc.accountNumber} - ${tr('savings.accounts.startPeriod')}: ${acc.startPeriod}`,
              }))}
              placeholder={tr('savings.accounts.startPeriodPlaceholder') || 'Select account'}
              required
            />
          </FormSection>
        )}

        {/* Step 2: Savings Type & Period */}
        <FormSection title={tr('savings.entryDetails')}>
          <div className="space-y-4">
            {/* Savings Type Segmented Buttons */}
            <div>
              <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-brand-700">
                {tr('savings.savingsType')}
              </label>
              <div className="grid grid-cols-3 gap-2">
                {SAVINGS_TYPES.map((type) => {
                  const active = form.savingsType === type.value;
                  return (
                    <button
                      type="button"
                      key={type.value}
                      onClick={() => handleSavingsTypeChange(type.value)}
                      className={`rounded-xl px-3 py-2.5 text-center text-sm font-semibold transition ${
                        active
                          ? 'bg-brand-700 text-white shadow-sm'
                          : 'border border-brand-200 bg-brand-50/60 text-brand-700 hover:bg-brand-100'
                      }`}
                    >
                      {tr(type.label)}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Period Input by Type */}
            {showMultiSelect ? (
              <div>
                <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-brand-700">
                  {tr('savings.periods')}
                </label>
                <div className="grid max-h-44 grid-cols-2 gap-1.5 overflow-y-auto rounded-xl border border-brand-200 bg-white p-2.5 sm:grid-cols-3">
                  {prefilledPeriods.map((period) => (
                    <label
                      key={period}
                      className="flex cursor-pointer items-center gap-2 rounded-lg border border-brand-100 px-2.5 py-2 hover:bg-brand-50"
                    >
                      <input
                        type="checkbox"
                        checked={selectedPeriods.includes(period)}
                        onChange={(e) => onSelectionChange(period, e.target.checked)}
                        className="rounded border-brand-300 text-brand-700 focus:ring-brand-500"
                      />
                      <span className="font-mono text-xs font-semibold text-brand-800">{period}</span>
                    </label>
                  ))}
                </div>
                <p className="mt-1 text-xs text-brand-500">{tr('savings.selectMonthsHint')}</p>
              </div>
            ) : form.savingsType === 'monthly' ? (
              <Input
                label={tr('savings.period')}
                type="month"
                value={form.period || ''}
                onChange={(e) => onChange('period', e.target.value)}
                hint={tr('savings.monthlyPeriodHint')}
                required
              />
            ) : form.savingsType === 'half_yearly' ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <Select
                  label={tr('savings.configYear') || 'Year'}
                  value={parsedHalfYearly.year}
                  onChange={(e) => handleHalfYearlyYearChange(e.target.value)}
                  options={yearOptions}
                  required
                />
                <Select
                  label={tr('savings.halfPeriod') || 'Half-Year Term'}
                  value={parsedHalfYearly.half}
                  onChange={(e) => handleHalfYearlyTermChange(e.target.value)}
                  options={[
                    { value: 'H1', label: 'H1 (January – June)' },
                    { value: 'H2', label: 'H2 (July – December)' },
                  ]}
                  required
                />
              </div>
            ) : (
              <Input
                label={tr('savings.period')}
                type="date"
                value={form.period || ''}
                onChange={(e) => onChange('period', e.target.value)}
                hint={tr('savings.oneTimePeriodHint')}
                required
              />
            )}

            {/* Amount & Payment Date */}
            <div className="grid gap-4 sm:grid-cols-2">
              {!showMultiSelect && (
                <Input
                  label={tr('savings.amount')}
                  type="number"
                  min="0.01"
                  step="0.01"
                  inputMode="decimal"
                  value={form.amount}
                  onChange={(e) => onChange('amount', e.target.value)}
                  readOnly={isAmountLocked}
                  hint={
                    form.savingsType === 'one_time' || form.isCustomAmount
                      ? tr('savings.customAmountHint')
                      : tr('savings.fixedAmountHint')
                  }
                  required
                />
              )}

              <Input
                label={tr('savings.paidAt')}
                type="date"
                value={form.paidAt}
                onChange={(e) => onChange('paidAt', e.target.value)}
                hint={tr('savings.paidAtHint')}
              />
            </div>

            {/* Logical Toggle Checkboxes */}
            {(form.savingsType !== 'one_time' && !showMultiSelect) || form.savingsType === 'monthly' ? (
              <div className="grid gap-3 sm:grid-cols-2">
                {form.savingsType !== 'one_time' && !showMultiSelect && (
                  <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-brand-200/80 bg-brand-50/40 p-3 transition hover:bg-brand-50">
                    <input
                      type="checkbox"
                      checked={Boolean(form.isCustomAmount)}
                      onChange={(e) => onChange('isCustomAmount', e.target.checked)}
                      className="mt-0.5 rounded border-brand-300 text-brand-700 focus:ring-brand-500"
                    />
                    <span className="text-xs font-medium text-brand-800">
                      {tr('savings.customAmountLabel')}
                    </span>
                  </label>
                )}

                {form.savingsType === 'monthly' && (
                  <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-brand-200/80 bg-brand-50/40 p-3 transition hover:bg-brand-50">
                    <input
                      type="checkbox"
                      checked={Boolean(waiveLateFee)}
                      onChange={(e) => onWaiveChange(e.target.checked)}
                      className="mt-0.5 rounded border-brand-300 text-brand-700 focus:ring-brand-500"
                    />
                    <span>
                      <span className="block text-xs font-semibold text-brand-800">
                        {tr('savings.waiveLateFee')}
                      </span>
                      <span className="block text-[11px] text-brand-500">
                        {tr('savings.waiveLateFeeHint')}
                      </span>
                    </span>
                  </label>
                )}
              </div>
            ) : null}

            {/* Payment Method Selector */}
            <div>
              <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-brand-700">
                {tr('savings.method')}
              </label>
              <div className="flex flex-wrap gap-2">
                {PAYMENT_METHODS.map((m) => {
                  const active = form.method === m.value;
                  return (
                    <button
                      type="button"
                      key={m.value}
                      onClick={() => onChange('method', m.value)}
                      className={`rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                        active
                          ? 'bg-brand-700 text-white shadow-sm'
                          : 'border border-brand-200 bg-white text-brand-700 hover:bg-brand-50'
                      }`}
                    >
                      {tr(m.label)}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </FormSection>

        {/* Step 3: Conditional Payment Details */}
        {isMobileWallet && (
          <FormSection title={tr('savings.mobilePaymentDetails')}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                label={tr('savings.senderNumber')}
                type="tel"
                value={form.senderNumber}
                onChange={(e) => onChange('senderNumber', e.target.value)}
                placeholder="017XXXXXXXX"
                hint={tr('savings.senderNumberHint')}
              />
              <Input
                label={tr('savings.providerRef')}
                type="text"
                value={form.providerRef}
                onChange={(e) => onChange('providerRef', e.target.value)}
                placeholder={tr('savings.providerRefPlaceholder')}
                hint={tr('savings.providerRefHint')}
              />
            </div>
          </FormSection>
        )}

        {form.method === 'bank_transfer' && (
          <FormSection title={tr('savings.bankTransferDetails')}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                label={tr('savings.bankName')}
                type="text"
                value={form.bankName}
                onChange={(e) => onChange('bankName', e.target.value)}
                placeholder={tr('savings.bankNamePlaceholder')}
                hint={tr('savings.bankNameHint')}
              />
              <Input
                label={tr('savings.providerRef')}
                type="text"
                value={form.providerRef}
                onChange={(e) => onChange('providerRef', e.target.value)}
                placeholder={tr('savings.providerRefPlaceholder')}
                hint={tr('savings.providerRefHint')}
              />
            </div>
          </FormSection>
        )}

        {/* Step 4: Remarks */}
        <FormSection title={tr('savings.remarks')}>
          <textarea
            value={form.note}
            onChange={(e) => onChange('note', e.target.value)}
            placeholder={tr('savings.notePlaceholder')}
            rows={2}
            className="w-full rounded-xl border border-brand-200 px-3.5 py-2.5 text-sm transition focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
          />
        </FormSection>

        {error && (
          <div
            className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-700"
            role="alert"
          >
            {error}
          </div>
        )}

        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose} disabled={loading}>
            {tr('common.cancel')}
          </Button>
          <Button type="submit" loading={loading} loadingLabel={tr('common.saving')}>
            {tr('savings.createManualEntry')}
          </Button>
        </FormActions>
      </form>
    </Modal>
  );
}

export default ManualEntryModal;