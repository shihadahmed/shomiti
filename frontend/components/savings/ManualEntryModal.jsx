'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useLang } from '@/lib/useLang';
import { apiGet } from '@/lib/useApi';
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
}) {
  const { tr } = useLang();
  const [yearlyPolicies, setYearlyPolicies] = useState([]);
  const [activePolicy, setActivePolicy] = useState(null);

  const currentYear = new Date().getFullYear();
  const currentMonth = String(new Date().getMonth() + 1).padStart(2, '0');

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
                required
              />
              {memberSearchLoading && (
                <div className="absolute right-3 top-[38px] flex items-center gap-1.5 text-xs text-brand-500">
                  <span className="animate-spin">⟳</span>
                  {tr('common.searching')}
                </div>
              )}
            </div>
          )}
          {!prefilledMember && memberSearchResults.length > 0 && (
            <div className="mt-3 max-h-48 overflow-y-auto border border-brand-200 rounded-xl bg-white">
              {memberSearchResults.map((member) => (
                <button
                  type="button"
                  key={member._id}
                  onClick={() => onSelectMember(member)}
                  className="w-full px-4 py-3 text-left hover:bg-brand-50 transition flex items-center gap-3 border-b border-brand-100 last:border-0"
                >
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-brand-900 truncate">
                      {member.fullNameBn || member.fullName}
                    </p>
                    <p className="text-xs text-brand-500 font-mono">
                      {tr('members.code')}: {member.code} · {tr('members.phone')}: {member.phone}
                    </p>
                  </div>
                  <Icon name="check" className="h-5 w-5 text-brand-600" />
                </button>
              ))}
            </div>
          )}
          {(form.memberId || prefilledMember) && (
            <div className="mt-3 p-3 bg-emerald-50 border border-emerald-200 rounded-xl flex items-center justify-between">
              <div>
                <p className="font-medium text-emerald-800">{tr('savings.memberSelected')}</p>
                <p className="text-xs text-emerald-600 font-mono">
                  {prefilledMember ? `${prefilledMember.fullNameBn || prefilledMember.fullName} (${prefilledMember.code})` : form.memberSearch}
                </p>
              </div>
              {!prefilledMember && (
                <button
                  type="button"
                  onClick={() => onChange('memberId', '')}
                  className="text-emerald-600 hover:text-emerald-800 text-sm font-medium"
                >
                  {tr('common.change')}
                </button>
              )}
            </div>
          )}
        </FormSection>

        {/* Savings Type & Period */}
        <FormSection title={tr('savings.entryDetails')}>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-brand-700 mb-1">
                {tr('savings.savingsType')}
              </label>
              <div className="flex flex-wrap gap-2">
                {SAVINGS_TYPES.map((type) => (
                  <button
                    type="button"
                    key={type.value}
                    onClick={() => handleSavingsTypeChange(type.value)}
                    className={`px-4 py-2 rounded-xl text-sm font-medium transition ${
                      form.savingsType === type.value
                        ? 'bg-brand-700 text-white shadow-sm'
                        : 'bg-brand-50 text-brand-700 hover:bg-brand-100 border border-brand-200'
                    }`}
                  >
                    {tr(type.label)}
                  </button>
                ))}
              </div>
            </div>

            {showMultiSelect ? (
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-brand-700 mb-1">
                  {tr('savings.periods')}
                </label>
                <div className="max-h-48 overflow-y-auto border border-brand-200 rounded-xl bg-white p-2">
                  {prefilledPeriods.map((period) => (
                    <label key={period} className="flex items-center gap-2 cursor-pointer p-2 hover:bg-brand-50 rounded-lg">
                      <input
                        type="checkbox"
                        checked={selectedPeriods.includes(period)}
                        onChange={(e) => onSelectionChange(period, e.target.checked)}
                        className="rounded border-brand-300 text-brand-700 focus:ring-brand-500"
                      />
                      <span className="text-sm text-brand-700 font-medium">
                        {period}
                      </span>
                    </label>
                  ))}
                </div>
                <p className="mt-1 text-xs text-brand-500">{tr('savings.selectMonthsHint')}</p>
              </div>
            ) : (
              <Input
                label={tr('savings.period')}
                type="text"
                value={form.period}
                onChange={(e) => onChange('period', e.target.value)}
                placeholder={form.savingsType === 'monthly' ? 'YYYY-MM' : form.savingsType === 'half_yearly' ? 'YYYY-H1/YYYY-H2' : tr('savings.periodPlaceholder')}
                hint={form.savingsType === 'monthly' ? tr('savings.monthlyPeriodHint') : form.savingsType === 'half_yearly' ? tr('savings.halfYearlyPeriodHint') : tr('savings.oneTimePeriodHint')}
                required
              />
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2 mt-4">
            {!showMultiSelect && (
              <Input
                label={tr('savings.amount')}
                type="number"
                min="0.01"
                step="0.01"
                inputMode="decimal"
                value={form.amount}
                onChange={(e) => onChange('amount', e.target.value)}
                hint={form.savingsType === 'one_time' || form.isCustomAmount ? tr('savings.customAmountHint') : tr('savings.fixedAmountHint')}
                required
              />
            )}

            {form.savingsType !== 'one_time' && !showMultiSelect && (
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.isCustomAmount}
                  onChange={(e) => onChange('isCustomAmount', e.target.checked)}
                  className="rounded border-brand-300 text-brand-700 focus:ring-brand-500"
                />
                <span className="text-sm text-brand-700">{tr('savings.customAmountLabel')}</span>
              </label>
            )}

            {form.savingsType === 'monthly' && (
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={waiveLateFee}
                  onChange={(e) => onWaiveChange(e.target.checked)}
                  className="mt-1 rounded border-brand-300 text-brand-700 focus:ring-brand-500"
                />
                <span>
                  <span className="block text-sm font-medium text-brand-800">{tr('savings.waiveLateFee')}</span>
                  <span className="block text-xs text-brand-500">{tr('savings.waiveLateFeeHint')}</span>
                </span>
              </label>
            )}

            <Select
              label={tr('savings.method')}
              value={form.method}
              onChange={(e) => handleMethodChange(e.target.value)}
              options={PAYMENT_METHODS.map((m) => ({ value: m.value, label: tr(m.label) }))}
              required
            />

            <Input
              label={tr('savings.paidAt')}
              type="date"
              value={form.paidAt}
              onChange={(e) => onChange('paidAt', e.target.value)}
              hint={tr('savings.paidAtHint')}
            />
          </div>
        </FormSection>

        {/* Payment Details (conditional) */}
        {(form.method === 'bkash' || form.method === 'nagad' || form.method === 'rocket') && (
          <FormSection title={tr('savings.mobilePaymentDetails')}>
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
          </FormSection>
        )}

        {form.method === 'bank_transfer' && (
          <FormSection title={tr('savings.bankTransferDetails')}>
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
          </FormSection>
        )}

        {/* Remarks */}
        <FormSection title={tr('savings.remarks')}>
          <textarea
            value={form.note}
            onChange={(e) => onChange('note', e.target.value)}
            placeholder={tr('savings.notePlaceholder')}
            rows={3}
            className="w-full px-3 py-2 border border-brand-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-600 transition"
          />
        </FormSection>

        {error && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-red-700 text-sm" role="alert">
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