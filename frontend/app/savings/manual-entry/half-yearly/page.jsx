'use client';

import React, { useEffect, useState, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { useAuthStore } from '@/lib/auth';
import { useLang } from '@/lib/useLang';
import { useApi, apiPost } from '@/lib/useApi';
import { translateApiError } from '@/lib/api';
import { toast } from 'react-toastify';
import AppShell from '@/components/layout/AppShell';
import { Icon, Button, Input, Select, PageHeader, LoadingSpinner, formatMoney } from '@/components/ui/common';
import { FormSection, FormActions } from '@/components/ui/form';

export default function HalfYearlyManualEntryPage() {
  const router = useRouter();
  const { tr, lang } = useLang();
  const user = useAuthStore((state) => state.user);

  const [memberId, setMemberId] = useState('');
  const [memberName, setMemberName] = useState('');
  const [memberCode, setMemberCode] = useState('');
  const [period, setPeriod] = useState('');
  const [paidAt, setPaidAt] = useState('');
  const [method, setMethod] = useState('cash');
  const [providerRef, setProviderRef] = useState('');
  const [senderNumber, setSenderNumber] = useState('');
  const [bankName, setBankName] = useState('');
  const [voucherNo, setVoucherNo] = useState('');
  const [waiveLateFee, setWaiveLateFee] = useState(false);
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [memberSearch, setMemberSearch] = useState('');
  const [showMemberDropdown, setShowMemberDropdown] = useState(false);
  const [memberResults, setMemberResults] = useState([]);

  // Fetch configured years from SavingsSettings history
  const { data: historyData, loading: historyLoading, error: historyError } = useApi(
    '/savings/settings/history',
    undefined,
    { enabled: true }
  );

  // Initialize paidAt to today
  useEffect(() => {
    const today = new Date().toISOString().split('T')[0];
    setPaidAt(today);
  }, []);

  // Build half-yearly periods from database-configured years (fallback to current year only if no rules exist)
  const periods = useMemo(() => {
    const currentYear = new Date().getFullYear();
    const currentMonth = new Date().getMonth() + 1;
    const currentHalf = currentMonth <= 6 ? 'H1' : 'H2';

    // Extract unique years from SavingsSettings history
    const historyYears = (historyData?.history || [])
      .map((item) => Number(item.year))
      .filter((yr) => Number.isInteger(yr) && yr > 0);

    // If no configured years in database, fall back to current year only
    const availableYears = historyYears.length > 0
      ? Array.from(new Set(historyYears)).sort((a, b) => b - a)
      : [currentYear];

    const generated = [];
    for (const y of availableYears) {
      // For the current year, only include halves up to the current half
      if (y === currentYear) {
        const halves = currentHalf === 'H1' ? ['H1'] : ['H1', 'H2'];
        for (const h of halves) {
          generated.push(`${y}-${h}`);
        }
      } else {
        // For past years, include both halves
        generated.push(`${y}-H1`);
        generated.push(`${y}-H2`);
      }
    }
    return generated;
  }, [historyData?.history]);

  // Member search
  useEffect(() => {
    if (memberSearch.length < 2) {
      setMemberResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/members?search=${encodeURIComponent(memberSearch)}&limit=10`);
        const data = await res.json();
        if (data.success) {
          setMemberResults(data.data.items || []);
        }
      } catch (err) {
        setMemberResults([]);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [memberSearch]);

  const handleMemberSelect = (member) => {
    setMemberId(member._id);
    setMemberName(lang === 'bn' && member.fullNameBn ? member.fullNameBn : member.fullName);
    setMemberCode(member.code);
    setMemberSearch(`${member.code} - ${memberName}`);
    setShowMemberDropdown(false);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!memberId) {
      toast.error(tr('savings.selectMemberRequired') || 'Please select a member');
      return;
    }
    if (!period) {
      toast.error(tr('savings.selectPeriodRequired') || 'Please select a period');
      return;
    }
    if (!paidAt) {
      toast.error(tr('savings.paymentDateRequired') || 'Payment date is required');
      return;
    }

    setSubmitting(true);
    try {
      await apiPost('/savings/manual-entry/half-yearly', {
        memberId,
        period,
        paidAt,
        method,
        providerRef,
        senderNumber,
        bankName,
        voucherNo,
        waiveLateFee,
        note,
      });
      toast.success(tr('toast.created'));
      router.back();
    } catch (err) {
      const message = err?.code ? translateApiError(err.code) : (err?.message || tr('error.generic'));
      toast.error(message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AppShell>
      <PageHeader
        title={tr('savings.halfYearlyManualEntry')}
        subtitle={tr('savings.halfYearlyManualEntrySubtitle') || 'Record historical half-yearly savings for any member'}
        actions={
          <Button variant="secondary" onClick={() => router.back()}>
            <Icon name="arrow-left" className="h-4 w-4" />
            {tr('common.back')}
          </Button>
        }
      />

      <form onSubmit={handleSubmit} className="max-w-2xl space-y-6">
        <FormSection title={tr('savings.entryDetails')}>
          <div className="space-y-4">
            {/* Member Search */}
            <div>
              <label className="block text-sm font-medium text-brand-700 mb-1">
                {tr('savings.selectMember')} <span className="text-red-500">*</span>
              </label>
              <div className="relative">
                <Input
                  value={memberSearch}
                  onChange={(e) => setMemberSearch(e.target.value)}
                  placeholder={tr('savings.memberSearchPlaceholder') || 'Search by name, code, or phone...'}
                  onFocus={() => setShowMemberDropdown(memberSearch.length >= 2)}
                  onBlur={() => setTimeout(() => setShowMemberDropdown(false), 200)}
                />
                {showMemberDropdown && memberResults.length > 0 && (
                  <div className="absolute z-10 w-full mt-1 bg-white border border-brand-200 rounded-lg shadow-lg max-h-60 overflow-y-auto">
                    {memberResults.map((m) => (
                      <button
                        key={m._id}
                        type="button"
                        className="w-full px-4 py-2 text-left hover:bg-brand-50 border-b border-brand-100 last:border-0"
                        onClick={() => handleMemberSelect(m)}
                      >
                        <p className="font-medium text-brand-900">
                          {lang === 'bn' && m.fullNameBn ? m.fullNameBn : m.fullName}
                        </p>
                        <p className="text-xs text-brand-500 font-mono">
                          {m.code} · {m.phone}
                        </p>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {memberId && (
                <p className="mt-1 text-sm text-brand-600">
                  {tr('savings.memberSelected')}: {memberName} ({memberCode})
                </p>
              )}
            </div>

            {/* Period */}
            {historyLoading ? (
              <div className="space-y-1.5">
                <label className="block text-sm font-medium text-brand-700 mb-1">
                  {tr('savings.halfYearlyPeriod')} <span className="text-red-500">*</span>
                </label>
                <div className="h-10 w-full animate-pulse bg-brand-100 rounded-xl" aria-busy="true" aria-label="Loading available periods" />
                <p className="text-xs text-brand-500">{tr('common.loading')}</p>
              </div>
            ) : historyError ? (
              <div className="space-y-1.5">
                <label className="block text-sm font-medium text-brand-700 mb-1">
                  {tr('savings.halfYearlyPeriod')} <span className="text-red-500">*</span>
                </label>
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-medium text-rose-700">
                  {tr('savings.periodLoadFailed') || 'Failed to load available periods. Please refresh.'}
                </div>
              </div>
            ) : (
              <Select
                label={`${tr('savings.halfYearlyPeriod')} <span className="text-red-500">*</span>`}
                value={period}
                onChange={(e) => setPeriod(e.target.value)}
                required
                options={periods.map(p => ({ value: p, label: p }))}
                placeholder={tr('savings.halfYearlyPeriodPlaceholder')}
              />
            )}

            {/* Payment Date */}
            <Input
              label={`${tr('savings.paymentDate')} <span className="text-red-500">*</span>`}
              type="date"
              value={paidAt}
              onChange={(e) => setPaidAt(e.target.value)}
              required
            />
            <p className="text-xs text-brand-500">{tr('savings.paymentDateHint')}</p>

            {/* Payment Method */}
            <Select
              label={`${tr('savings.method')} <span className="text-red-500">*</span>`}
              value={method}
              onChange={(e) => setMethod(e.target.value)}
              required
              options={[
                { value: 'cash', label: tr('method.cash') },
                { value: 'bkash', label: tr('method.bkash') },
                { value: 'nagad', label: tr('method.nagad') },
                { value: 'rocket', label: tr('method.rocket') },
                { value: 'bank_transfer', label: tr('method.bank_transfer') },
              ]}
            />

            {/* Mobile Payment Details */}
            {(method === 'bkash' || method === 'nagad' || method === 'rocket') && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Input
                  label={tr('savings.reference')}
                  value={providerRef}
                  onChange={(e) => setProviderRef(e.target.value)}
                  placeholder={tr('savings.providerRefPlaceholder') || 'Transaction ID'}
                />
                <Input
                  label={tr('savings.sender')}
                  value={senderNumber}
                  onChange={(e) => setSenderNumber(e.target.value)}
                  placeholder={tr('savings.senderNumberPlaceholder') || 'Sender mobile number'}
                />
              </div>
            )}

            {/* Bank Transfer Details */}
            {method === 'bank_transfer' && (
              <Input
                label={tr('savings.bank')}
                value={bankName}
                onChange={(e) => setBankName(e.target.value)}
                placeholder={tr('savings.bankNamePlaceholder') || 'e.g., Dutch-Bangla Bank, BRAC Bank'}
              />
            )}

            {/* Voucher/Reference No */}
            <Input
              label={tr('savings.voucherNo')}
              value={voucherNo}
              onChange={(e) => setVoucherNo(e.target.value)}
              placeholder={tr('savings.voucherNoPlaceholder')}
            />

            {/* Waive Late Fee */}
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={waiveLateFee}
                onChange={(e) => setWaiveLateFee(e.target.checked)}
                className="w-4 h-4 text-brand-600 border-brand-300 rounded focus:ring-brand-500"
              />
              <span className="text-sm text-brand-700">{tr('savings.waiveLateFeeHistorical')}</span>
            </label>
            <p className="text-xs text-brand-500 ml-6">{tr('savings.waiveLateFeeHint')}</p>

            {/* Notes */}
            <div>
              <label className="block text-sm font-medium text-brand-700 mb-1">{tr('savings.note')}</label>
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                rows={3}
                className="w-full px-3 py-2 border border-brand-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500"
                placeholder={tr('savings.notePlaceholder') || 'Optional notes'}
              />
            </div>
          </div>
        </FormSection>

        <FormActions>
          <Button type="button" variant="secondary" onClick={() => router.back()}>
            {tr('common.cancel')}
          </Button>
          <Button type="submit" variant="primary" loading={submitting} loadingLabel={tr('common.saving')}>
            {tr('savings.createManualEntry')}
          </Button>
        </FormActions>
      </form>
    </AppShell>
  );
}