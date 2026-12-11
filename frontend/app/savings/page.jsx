'use client';

import React, { useEffect, useState, useCallback, useMemo } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuthStore } from '@/lib/auth';
import { useLang } from '@/lib/useLang';
import { useApi, apiPost, apiGet } from '@/lib/useApi';
import AppShell from '@/components/layout/AppShell';
import SearchParamSync from '@/components/layout/SearchParamSync';
import ManualEntryParamSync from '@/components/layout/ManualEntryParamSync';
import {
  Icon,
  Input,
  Select,
  PageHeader,
  EmptyState,
  LoadingSpinner,
  formatMoney,
  formatDate,
  StatusBadge,
  Pagination,
  SearchInput,
  Button,
  Modal,
} from '@/components/ui/common';
import { FormSection, FormActions } from '@/components/ui/form';
import { toast } from 'react-toastify';

const TRANSACTION_TYPES = [
  { value: '', label: 'All Types' },
  { value: 'deposit', label: 'Deposit (জমা)' },
  { value: 'withdrawal', label: 'Withdrawal (উত্তোলন)' },
  { value: 'adjustment', label: 'Adjustment (সমন্বয়)' },
];

const METHODS = [
  { value: '', label: 'All Methods' },
  { value: 'cash', label: 'Cash' },
  { value: 'bkash', label: 'bKash' },
  { value: 'nagad', label: 'Nagad' },
  { value: 'rocket', label: 'Rocket' },
  { value: 'bank_transfer', label: 'Bank Transfer' },
];

const STATUSES = [
  { value: '', label: 'All Status' },
  { value: 'posted', label: 'Posted' },
  { value: 'pending_approval', label: 'Pending Approval' },
  { value: 'pending_verification', label: 'Pending Verification' },
];

export default function SavingsPage() {
  const router = useRouter();
  const { tr, lang } = useLang();
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const hasPermission = useAuthStore((state) => state.hasPermission);
  const canManualEntry = hasPermission('savings.manual_entry_all');

  const [mounted, setMounted] = useState(false);
  const [checking, setChecking] = useState(true);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [methodFilter, setMethodFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  // Manual entry modal state
  const [manualEntryOpen, setManualEntryOpen] = useState(false);
  const [manualEntryLoading, setManualEntryLoading] = useState(false);
  const [manualEntryForm, setManualEntryForm] = useState({
    memberId: '',
    memberSearch: '',
    savingsType: 'monthly',
    period: '',
    amount: '',
    method: 'cash',
    paidAt: '',
    providerRef: '',
    senderNumber: '',
    bankName: '',
    note: '',
    isCustomAmount: false,
  });
  const [memberSearchResults, setMemberSearchResults] = useState([]);
  const [memberSearchLoading, setMemberSearchLoading] = useState(false);

  // Monthly selection & waiver state
  const [monthlySelection, setMonthlySelection] = useState([]);
  const [waiveLateFee, setWaiveLateFee] = useState(false);
  const [manualEntryError, setManualEntryError] = useState('');

  // Memoize query params to prevent unnecessary re-fetches
  const queryParams = useMemo(() => ({
    page,
    limit: 15,
    search: search.trim() || undefined,
    type: typeFilter || undefined,
    method: methodFilter || undefined,
    status: statusFilter || undefined,
    from: fromDate || undefined,
    to: toDate || undefined,
  }), [page, search, typeFilter, methodFilter, statusFilter, fromDate, toDate]);

  const { data, loading, error, reload } = useApi('/savings/transactions', queryParams, {
    enabled: isAuthenticated,
  });

  useEffect(() => {
    setMounted(true);
    let active = true;
    Promise.resolve().then(() => {
      if (active) setChecking(false);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (mounted && !checking && !isAuthenticated) {
      router.replace('/login');
    }
  }, [mounted, checking, isAuthenticated, router]);

  // Fetch monthly unpaid months for the manual entry modal
  const { data: monthlyData, loading: monthlyLoading, reload: reloadMonthly } = useApi(
    `/savings/members/${manualEntryForm.memberId}/monthly`,
    undefined,
    {
      enabled: manualEntryOpen && Boolean(manualEntryForm.memberId) && manualEntryForm.savingsType === 'monthly',
    },
  );
  const monthlyState = monthlyData?.monthly || null;

  // Reset monthly selection and waiver when member or type changes
  useEffect(() => {
    setMonthlySelection([]);
    setWaiveLateFee(false);
  }, [manualEntryForm.memberId, manualEntryForm.savingsType]);

  const handleSearch = useCallback((e) => {
    e?.preventDefault();
    setPage(1);
    reload();
  }, [reload]);

  const applyUrlSearch = useCallback((value) => {
    setSearch(value);
    setPage(1);
  }, []);

  const openManualEntryFromUrl = useCallback(() => {
    const params = new URLSearchParams(window.location.search);
    const manual = params.get('manual');
    if (manual !== '1') return;
    const memberId = params.get('memberId');
    if (!memberId) return;
    const memberName = params.get('memberName') || '';
    const period = params.get('period') || '';
    setManualEntryForm({
      memberId,
      memberSearch: memberName,
      savingsType: 'monthly',
      period,
      amount: '',
      method: 'cash',
      paidAt: '',
      providerRef: '',
      senderNumber: '',
      bankName: '',
      note: '',
      isCustomAmount: false,
    });
    setMonthlySelection(period ? [period] : []);
    setWaiveLateFee(false);
    setManualEntryOpen(true);
  }, []);

  const resetFilters = () => {
    setSearch('');
    setTypeFilter('');
    setMethodFilter('');
    setStatusFilter('');
    setFromDate('');
    setToDate('');
    setPage(1);
  };

  const hasActiveFilters = Boolean(search || typeFilter || methodFilter || statusFilter || fromDate || toDate);

  // Member search for manual entry modal
  const searchMembers = useCallback(async (query) => {
    if (!query.trim() || query.length < 2) {
      setMemberSearchResults([]);
      return;
    }
    setMemberSearchLoading(true);
    try {
      const res = await apiGet('/members', { search: query, limit: 10, page: 1 });
      setMemberSearchResults(res?.items || []);
    } catch (err) {
      setMemberSearchResults([]);
    } finally {
      setMemberSearchLoading(false);
    }
  }, []);

  // Handle manual entry form changes
  const handleManualEntryChange = (field, value) => {
    setManualEntryForm((prev) => ({ ...prev, [field]: value }));
  };

  // Handle member selection from search results
  const selectMember = (member) => {
    handleManualEntryChange('memberId', member._id);
    handleManualEntryChange('memberSearch', member.fullName || member.fullNameBn || member.code);
    setMemberSearchResults([]);
  };

  // Submit manual entry
  const handleManualEntrySubmit = async (event, options = {}) => {
    event.preventDefault();
    setManualEntryError('');

    const isMonthly = manualEntryForm.savingsType === 'monthly';
    const periods = isMonthly ? (options.periods || []) : [manualEntryForm.period];
    if (isMonthly && periods.length === 0) {
      setManualEntryError(tr('savings.selectMonthRequired'));
      return;
    }

    setManualEntryLoading(true);
    const failures = [];
    let success = 0;

    for (const period of periods) {
      try {
        const payload = {
          memberId: manualEntryForm.memberId,
          savingsType: manualEntryForm.savingsType,
          period,
          method: manualEntryForm.method,
          paidAt: manualEntryForm.paidAt || undefined,
          providerRef: manualEntryForm.providerRef || undefined,
          senderNumber: manualEntryForm.senderNumber || undefined,
          bankName: manualEntryForm.bankName || undefined,
          note: manualEntryForm.note || undefined,
        };
        if (isMonthly) {
          payload.waiveLateFee = Boolean(options.waiveLateFee);
        } else {
          payload.amount = Number(manualEntryForm.amount);
          payload.isCustomAmount = manualEntryForm.isCustomAmount;
        }
        await apiPost('/savings/manual-entry', payload);
        success += 1;
      } catch (error) {
        failures.push({ period, message: error?.message || tr('savings.manualEntryFailed') });
      }
    }

    if (success > 0) reload();
    if (isMonthly) reloadMonthly({ quiet: true });

    if (failures.length === 0) {
      toast.success(tr('savings.manualEntryCreated'));
      setManualEntryOpen(false);
      setMonthlySelection([]);
      setWaiveLateFee(false);
      setManualEntryForm({
        memberId: '',
        memberSearch: '',
        savingsType: 'monthly',
        period: '',
        amount: '',
        method: 'cash',
        paidAt: '',
        providerRef: '',
        senderNumber: '',
        bankName: '',
        note: '',
        isCustomAmount: false,
      });
    } else {
      toast.error(tr('savings.manualEntryPartial', { success, failed: failures.length }));
      setMonthlySelection(failures.map((row) => row.period));
    }

    setManualEntryLoading(false);
  };

  if (!mounted || checking) {
    return (
      <AppShell>
        <div className="flex min-h-[60vh] items-center justify-center">
          <LoadingSpinner size="lg" />
        </div>
      </AppShell>
    );
  }

  if (!isAuthenticated) return null;

  const transactions = data?.items || [];
  const meta = data?.meta || { total: 0, pages: 1 };

  return (
    <AppShell>
      <SearchParamSync onChange={applyUrlSearch} />
      <ManualEntryParamSync onOpen={openManualEntryFromUrl} />

      {/* Header Area */}
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <PageHeader
          title={tr('savings.transactions')}
          subtitle={tr('savings.subtitle') || 'সঞ্চয় হিসাবের সকল লেনদেন ও স্টেটমেন্ট হিস্ট্রি'}
        />
        <div className="flex shrink-0 items-center gap-2">
          <Link
            href="/savings/dues"
            className="inline-flex items-center gap-2 rounded-xl bg-brand-700 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-800"
          >
            <Icon name="target" className="h-4 w-4" />
            {tr('savings.recordPayment')}
          </Link>
          {canManualEntry && (
            <Button
              variant="primary"
              onClick={() => setManualEntryOpen(true)}
              className="inline-flex items-center gap-2"
            >
              <Icon name="plus" className="h-4 w-4" />
              {tr('savings.manualEntry')}
            </Button>
          )}
        </div>
      </div>

      {/* Comprehensive Filter Control Panel */}
      <div className="mb-6 rounded-2xl border border-brand-200/80 bg-white p-4 sm:p-5 shadow-xs">
        <form onSubmit={handleSearch} className="space-y-3.5">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex-1 max-w-xl">
              <SearchInput
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={tr('savings.searchPlaceholder') || 'Search by receipt, member code, phone...'}
                className="w-full"
              />
            </div>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-600 hover:text-rose-700 transition"
              >
                <Icon name="x" className="h-3.5 w-3.5" />
                Clear Filters
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5 pt-1 border-t border-brand-100">
            <Select
              value={typeFilter}
              onChange={(e) => { setTypeFilter(e.target.value); setPage(1); }}
              options={TRANSACTION_TYPES}
              className="text-xs"
            />
            <Select
              value={methodFilter}
              onChange={(e) => { setMethodFilter(e.target.value); setPage(1); }}
              options={METHODS}
              className="text-xs"
            />
            <Select
              value={statusFilter}
              onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}
              options={STATUSES}
              className="text-xs"
            />
            <Input
              type="date"
              value={fromDate}
              onChange={(e) => { setFromDate(e.target.value); setPage(1); }}
              title="From Date"
              className="text-xs"
            />
            <Input
              type="date"
              value={toDate}
              onChange={(e) => { setToDate(e.target.value); setPage(1); }}
              title="To Date"
              className="text-xs"
            />
          </div>
        </form>
      </div>

      {/* Transactions Data Table */}
      <div className="overflow-hidden rounded-2xl border border-brand-200/80 bg-white shadow-xs">
        {loading ? (
          <div className="flex flex-col items-center justify-center p-16">
            <LoadingSpinner size="lg" />
            <p className="mt-3 text-xs font-medium text-brand-500">{tr('common.loading')}</p>
          </div>
        ) : error ? (
          <EmptyState
            icon="alert"
            title={tr('common.error')}
            description={error}
            className="p-12"
          />
        ) : transactions.length === 0 ? (
          <EmptyState
            icon="file"
            title={tr('savings.empty')}
            description={tr('common.noData')}
            className="p-16"
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-brand-200/70 text-left text-sm">
                <thead className="bg-[#FAF7F2] text-[11px] font-bold uppercase tracking-wider text-brand-600">
                  <tr>
                    <th scope="col" className="px-5 py-3.5">{tr('savings.receipt')}</th>
                    <th scope="col" className="px-4 py-3.5">{tr('savings.date')}</th>
                    <th scope="col" className="px-5 py-3.5">{tr('members.name')}</th>
                    <th scope="col" className="px-4 py-3.5">{tr('savings.type')}</th>
                    <th scope="col" className="px-5 py-3.5 text-right">{tr('savings.amount')}</th>
                    <th scope="col" className="px-4 py-3.5">{tr('savings.method')}</th>
                    <th scope="col" className="px-4 py-3.5">{tr('savings.status')}</th>
                    <th scope="col" className="px-4 py-3.5">{tr('savings.by')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-brand-100/80 bg-white">
                  {transactions.map((txn) => {
                    const isCredit = txn.type === 'deposit';
                    const memberName = lang === 'bn' && txn.member?.fullNameBn ? txn.member.fullNameBn : txn.member?.fullName || '-';

                    return (
                      <tr key={txn._id} className="transition-colors hover:bg-brand-50/40">
                        {/* Receipt */}
                        <td className="whitespace-nowrap px-5 py-3.5">
                          <span className="font-mono text-xs font-semibold text-brand-900 bg-brand-50 px-2 py-1 rounded-md border border-brand-200/50">
                            {txn.receiptNo || '—'}
                          </span>
                        </td>

                        {/* Date */}
                        <td className="whitespace-nowrap px-4 py-3.5 text-xs text-brand-700">
                          {formatDate(txn.createdAt)}
                        </td>

                        {/* Member Information */}
                        <td className="px-5 py-3.5">
                          <div className="flex flex-col">
                            <span className="font-medium text-brand-900 line-clamp-1">{memberName}</span>
                            <span className="font-mono text-[11px] font-semibold text-brand-500">
                              #{txn.member?.code || 'N/A'}
                            </span>
                          </div>
                        </td>

                        {/* Transaction Type */}
                        <td className="whitespace-nowrap px-4 py-3.5">
                          <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold capitalize ${
                            isCredit
                              ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                              : 'bg-rose-50 text-rose-700 ring-1 ring-rose-200'
                          }`}>
                            <span className={`h-1.5 w-1.5 rounded-full ${isCredit ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                            {tr(`txn.${txn.type}`)}
                          </span>
                        </td>

                        {/* Amount */}
                        <td className="whitespace-nowrap px-5 py-3.5 text-right font-mono text-sm font-bold">
                          <span className={isCredit ? 'text-emerald-700' : 'text-rose-700'}>
                            {isCredit ? '+' : '-'}{formatMoney(txn.amountPaisa || 0)}
                          </span>
                        </td>

                        {/* Payment Method */}
                        <td className="whitespace-nowrap px-4 py-3.5">
                          <MethodBadge method={txn.method} />
                        </td>

                        {/* Status */}
                        <td className="whitespace-nowrap px-4 py-3.5">
                          <StatusBadge status={txn.status} />
                        </td>

                        {/* Created By */}
                        <td className="whitespace-nowrap px-4 py-3.5 text-xs text-brand-600">
                          {txn.createdBy?.name || 'System'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Pagination Controls */}
            <div className="border-t border-brand-200/70 p-4">
              <Pagination meta={meta} onPage={setPage} />
            </div>
          </>
        )}
      </div>

      {/* Manual Savings Entry Modal */}
      <ManualEntryModal
        open={manualEntryOpen}
        onClose={() => setManualEntryOpen(false)}
        form={manualEntryForm}
        onChange={handleManualEntryChange}
        onSubmit={handleManualEntrySubmit}
        loading={manualEntryLoading}
        memberSearch={manualEntryForm.memberSearch}
        onMemberSearch={searchMembers}
        memberSearchResults={memberSearchResults}
        memberSearchLoading={memberSearchLoading}
        onSelectMember={selectMember}
        monthlyState={monthlyState}
        monthlyLoading={monthlyLoading}
        selectedPeriods={monthlySelection}
        onSelectionChange={setMonthlySelection}
        waiveLateFee={waiveLateFee}
        onWaiveChange={setWaiveLateFee}
        error={manualEntryError}
        tr={tr}
      />
    </AppShell>
  );
}

function MethodBadge({ method }) {
  const metaMap = {
    bkash: { label: 'bKash', bg: 'bg-pink-50 text-pink-700 border-pink-200' },
    nagad: { label: 'Nagad', bg: 'bg-orange-50 text-orange-700 border-orange-200' },
    rocket: { label: 'Rocket', bg: 'bg-purple-50 text-purple-700 border-purple-200' },
    bank_transfer: { label: 'Bank', bg: 'bg-blue-50 text-blue-700 border-blue-200' },
    cash: { label: 'Cash', bg: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  };

  const current = metaMap[method] || { label: method || 'Unknown', bg: 'bg-brand-50 text-brand-700 border-brand-200' };

  return (
    <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${current.bg}`}>
      {current.label}
    </span>
  );
}

function ManualEntryModal({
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
  monthlyState,
  monthlyLoading,
  selectedPeriods,
  onSelectionChange,
  waiveLateFee,
  onWaiveChange,
  error,
  tr,
}) {
  const SAVINGS_TYPES = [
    { value: 'monthly', label: tr('savings.monthly') },
    { value: 'half_yearly', label: tr('savings.halfYearly') },
    { value: 'one_time', label: tr('savings.oneTime') },
  ];

  const PAYMENT_METHODS = [
    { value: 'cash', label: tr('method.cash') },
    { value: 'bkash', label: tr('method.bkash') },
    { value: 'nagad', label: tr('method.nagad') },
    { value: 'rocket', label: tr('method.rocket') },
    { value: 'bank_transfer', label: tr('method.bank_transfer') },
  ];

  // Debounced member search
  useEffect(() => {
    const timer = setTimeout(() => {
      onMemberSearch(memberSearch);
    }, 300);
    return () => clearTimeout(timer);
  }, [memberSearch, onMemberSearch]);

  const handleMethodChange = (method) => {
    onChange('method', method);
  };

  const handleSavingsTypeChange = (type) => {
    onChange('savingsType', type);
    // Reset custom amount flag when switching types
    if (type !== 'one_time') {
      onChange('isCustomAmount', false);
    }
  };

  return (
    <Modal isOpen={open} onClose={onClose} title={tr('savings.manualEntry')} size="lg">
      <form onSubmit={onSubmit} className="space-y-5">
        {/* Member Search */}
        <FormSection title={tr('savings.selectMember')}>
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
          {memberSearchResults.length > 0 && (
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
          {form.memberId && (
            <div className="mt-3 p-3 bg-emerald-50 border border-emerald-200 rounded-xl flex items-center justify-between">
              <div>
                <p className="font-medium text-emerald-800">{tr('savings.memberSelected')}</p>
                <p className="text-xs text-emerald-600 font-mono">
                  {form.memberSearch}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onChange('memberId', '')}
                className="text-emerald-600 hover:text-emerald-800 text-sm font-medium"
              >
                {tr('common.change')}
              </button>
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
                    {type.label}
                  </button>
                ))}
              </div>
            </div>

            <Input
              label={tr('savings.period')}
              type="text"
              value={form.period}
              onChange={(e) => onChange('period', e.target.value)}
              placeholder={form.savingsType === 'monthly' ? 'YYYY-MM' : form.savingsType === 'half_yearly' ? 'YYYY-H1/YYYY-H2' : tr('savings.periodPlaceholder')}
              hint={form.savingsType === 'monthly' ? tr('savings.monthlyPeriodHint') : form.savingsType === 'half_yearly' ? tr('savings.halfYearlyPeriodHint') : tr('savings.oneTimePeriodHint')}
              required
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2 mt-4">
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

            {form.savingsType !== 'one_time' && (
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
              options={PAYMENT_METHODS}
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
