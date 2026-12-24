'use client';

import React, { useEffect, useState, useMemo } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useLang } from '@/lib/useLang';
import { useAuthStore } from '@/lib/auth';
import { useApi, apiPost } from '@/lib/useApi';
import { translateApiError } from '@/lib/api';
import { downloadFile } from '@/lib/download';
import { toast } from 'react-toastify';
import AppShell from '@/components/layout/AppShell';
import MemberAccessModal from '@/components/members/MemberAccessModal';
import MemberProfileView from '@/components/members/MemberProfileView';
import { ManualEntryModal } from '@/components/savings/ManualEntryModal';
import PermanentDeleteButton from '@/components/ui/PermanentDeleteButton';
import {
  Icon,
  Button,
  StatusBadge,
  PageHeader,
  LoadingSpinner,
  EmptyState,
  formatMoney,
  formatDate,
} from '@/components/ui/common';

const TABS = [
  { id: 'overview', label: 'Overview', icon: 'user' },
  { id: 'savings', label: 'Savings Accounts', icon: 'wallet' },
  { id: 'payments', label: 'Payment History', icon: 'creditCard' },
  { id: 'transactions', label: 'Transactions', icon: 'list' },
  { id: 'documents', label: 'Documents & NID', icon: 'fileText' },
];

function shiftPeriod(period, offset) {
  const [year, month] = String(period).split('-').map(Number);
  let y = year;
  let m = month + offset;
  while (m > 12) {
    m -= 12;
    y += 1;
  }
  while (m <= 0) {
    m += 12;
    y -= 1;
  }
  return `${y}-${String(m).padStart(2, '0')}`;
}

export default function MemberProfilePage() {
  const router = useRouter();
  const params = useParams();
  const { tr, lang } = useLang();
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const canManageMembers = useAuthStore((state) => state.canManageMembers);
  const hasPermission = useAuthStore((state) => state.hasPermission);

  const memberId = params?.id;
  const [activeTab, setActiveTab] = useState('overview');
  const [mounted, setMounted] = useState(false);
  const [showAccessModal, setShowAccessModal] = useState(false);
  const [statementFrom, setStatementFrom] = useState('');
  const [statementTo, setStatementTo] = useState('');
  const [downloadingStatement, setDownloadingStatement] = useState(false);

  const { data: memberResponse, loading, error, reload } = useApi(
    `/members/${memberId}`,
    undefined,
    { enabled: isAuthenticated && !!memberId }
  );

  const member = useMemo(() => {
    if (!memberResponse) return null;
    return memberResponse.member || memberResponse.data || memberResponse;
  }, [memberResponse]);

  const memberUser = memberResponse?.user || member?.user || null;
  const canManualEntry = hasPermission('savings.manual_entry_all');

  // Manual Entry Modal state for Savings tab
  const [manualEntryOpen, setManualEntryOpen] = useState(false);
  const [manualEntryLoading, setManualEntryLoading] = useState(false);
  const [manualEntryError, setManualEntryError] = useState('');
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

  // Timeline Filter State
  const [filterFrom, setFilterFrom] = useState('');
  const [filterTo, setFilterTo] = useState(() => {
    const date = new Date();
    date.setMonth(date.getMonth() + 6);
    return date.toISOString().slice(0, 7);
  });

  // Fetch monthly unpaid/upcoming dues
  const {
    data: monthlyData,
    loading: monthlyLoading,
    error: monthlyError,
    reload: reloadMonthly,
  } = useApi(
    `/savings/members/${memberId}/monthly`,
    undefined,
    { enabled: isAuthenticated && !!memberId && activeTab === 'savings' }
  );

  // Fetch member payments (used both in Payments tab and to show full Paid details in Savings timeline)
  const { data: paymentsData, reload: reloadPayments } = useApi(
    `/members/${memberId}/payments`,
    { limit: 200 },
    { enabled: isAuthenticated && !!memberId && (activeTab === 'payments' || activeTab === 'savings') }
  );

  // Fetch active savings settings (/savings/settings)
  const { data: savingsSettingsData } = useApi(
    `/savings/settings`,
    undefined,
    { enabled: isAuthenticated && activeTab === 'savings' }
  );

  const activeSettings =
    savingsSettingsData?.activeConfig ||
    savingsSettingsData?.settings ||
    savingsSettingsData?.data ||
    savingsSettingsData ||
    null;

  const { data: documentsData } = useApi(
    `/members/${memberId}/documents`,
    { limit: 20 },
    { enabled: isAuthenticated && !!memberId && activeTab === 'documents' }
  );

  const { data: transactionsData, reload: reloadTransactions } = useApi(
    `/members/${memberId}/transactions`,
    { limit: 20 },
    { enabled: isAuthenticated && !!memberId && activeTab === 'transactions' }
  );

  const refreshMemberProfile = () => {
    reload?.({ quiet: true });
    reloadMonthly?.({ quiet: true });
    reloadPayments?.({ quiet: true });
    reloadTransactions?.({ quiet: true });
  };

  const getOrdinalSuffix = (day) => {
    if (day >= 11 && day <= 13) return 'th';
    switch (day % 10) {
      case 1: return 'st';
      case 2: return 'nd';
      case 3: return 'rd';
      default: return 'th';
    }
  };

  const getDueDate = (period, dueDay) => {
    if (!period || !dueDay) return null;
    const [year, month] = String(period).split('-').map(Number);
    if (!year || !month) return null;
    return new Date(year, month - 1, dueDay);
  };

  // Due day for sorting and display (memoized for use in timelineEntries and renderSavings)
  const dueDay = useMemo(() => {
    const accounts = memberResponse?.accounts || [];
    const primaryAccount = accounts[0];
    return Number(activeSettings?.monthlyDueDay || primaryAccount?.scheme?.monthlyDueDay || 20);
  }, [activeSettings, memberResponse]);

  // Merge paid payments (monthly, half_yearly, one_time) + unpaid monthly dues + upcoming 6 months
  const timelineEntries = useMemo(() => {
    const accounts = memberResponse?.accounts || [];
    const primaryAccount = accounts[0];
    const monthlyState = Array.isArray(monthlyData?.monthly)
      ? monthlyData.monthly[0]
      : monthlyData?.monthly;

    const rawUnpaidPeriods = monthlyState?.periods || [];
    const defaultPrincipalPaisa =
      Number(activeSettings?.monthlyPrincipalPaisa) ||
      Number(primaryAccount?.scheme?.monthlyPrincipalPaisa) ||
      Number(rawUnpaidPeriods[0]?.principalPaisa) ||
      0;

    const byPeriod = new Map();

    // 1. Add all confirmed payments (monthly, half_yearly, one_time) with complete payment details
    const allPayments = paymentsData?.items || [];
    for (const pmt of allPayments) {
      if (pmt.status !== 'confirmed') continue;
      const due = pmt.savingsDue;
      const period = due?.period || pmt.period;
      const savingsType = due?.savingsType || pmt.savingsType || 'monthly';
      if (!period || !['monthly', 'half_yearly', 'one_time'].includes(savingsType)) continue;

      const key = `${savingsType}-${period}`;
      byPeriod.set(key, {
        period,
        savingsType,
        status: 'paid',
        totalPaisa: Number(pmt.amountPaisa || due?.totalDuePaisa || defaultPrincipalPaisa),
        principalPaisa: Number(due?.principalPaisa || pmt.amountPaisa || defaultPrincipalPaisa),
        lateFeePaisa: Number(due?.lateFeePaisa || 0),
        paidAt: pmt.paidAt || due?.paidAt || pmt.confirmedAt || pmt.createdAt,
        paymentId: pmt._id,
        paymentNo: pmt.paymentNo,
        receiptNo: pmt.receiptNo,
        method: pmt.method,
        bankName: pmt.bankName,
        senderNumber: pmt.senderNumber,
        providerRef: pmt.providerRef,
        note: pmt.note,
        recordedBy: pmt.createdBy?.name || pmt.confirmedBy?.name || null,
        isCorrection: Boolean(pmt.isCorrection),
      });
    }

    // 2. Merge unpaid / overdue / current monthly dues
    for (const item of rawUnpaidPeriods) {
      if (!item?.period) continue;
      const key = `monthly-${item.period}`;
      const existing = byPeriod.get(key);
      if (existing && existing.status === 'paid') continue;
      byPeriod.set(key, {
        ...item,
        savingsType: 'monthly',
        totalPaisa: Number(item.totalPaisa ?? item.totalDuePaisa ?? defaultPrincipalPaisa),
        principalPaisa: Number(item.principalPaisa ?? defaultPrincipalPaisa),
        lateFeePaisa: Number(item.lateFeePaisa ?? 0),
      });
    }

    // 3. Generate upcoming months (next 6 months)
    const currentPeriod = new Date().toISOString().slice(0, 7);
    for (let i = 0; i <= 6; i += 1) {
      const futurePeriod = shiftPeriod(currentPeriod, i);
      const key = `monthly-${futurePeriod}`;
      if (!byPeriod.has(key) && defaultPrincipalPaisa > 0) {
        byPeriod.set(key, {
          period: futurePeriod,
          savingsType: 'monthly',
          status: i === 0 ? 'due' : 'upcoming',
          totalPaisa: defaultPrincipalPaisa,
          principalPaisa: defaultPrincipalPaisa,
          lateFeePaisa: 0,
          isFutureSchedule: i > 0,
        });
      }
    }

    return Array.from(byPeriod.values()).sort((a, b) => {
      // Sort by actual payment date for paid entries, due date for unpaid/upcoming
      const getSortDate = (entry) => {
        if (entry.status === 'paid' && entry.paidAt) {
          return new Date(entry.paidAt).getTime();
        }
        // For unpaid/upcoming, use due date based on period and due day
        const dueDate = getDueDate(entry.period, dueDay);
        return dueDate ? dueDate.getTime() : 0;
      };
      return getSortDate(a) - getSortDate(b);
    });
  }, [monthlyData, paymentsData, memberResponse, activeSettings, dueDay]);

  // Automatically set filterFrom to earliest timeline period once loaded
  useEffect(() => {
    if (timelineEntries.length > 0) {
      const earliest = timelineEntries[0].period;
      setFilterFrom((prev) => (!prev || earliest < prev ? earliest : prev));
    } else if (memberResponse?.accounts?.[0]?.startPeriod) {
      setFilterFrom(memberResponse.accounts[0].startPeriod);
    }
  }, [timelineEntries, memberResponse]);

  const getTimelineStatus = (entry, dueDate, now) => {
    if (entry.status === 'paid' || entry.paidAt) return 'paid';
    if (entry.status === 'overdue') return 'overdue';
    if (entry.isFutureSchedule) return 'upcoming';
    if (!dueDate) return 'upcoming';

    const currentPeriod = now.toISOString().slice(0, 7);
    if (entry.period < currentPeriod) return 'overdue';
    if (entry.period === currentPeriod) {
      return now > dueDate ? 'overdue' : 'nextDue';
    }
    return 'upcoming';
  };

  const filteredDues = useMemo(() => {
    if (!timelineEntries.length) return [];
    return timelineEntries.filter((entry) => {
      if (filterFrom && entry.period < filterFrom) return false;
      if (filterTo && entry.period > filterTo) return false;
      return true;
    });
  }, [timelineEntries, filterFrom, filterTo]);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted || loading) {
    return (
      <AppShell>
        <div className="flex min-h-[60vh] items-center justify-center">
          <LoadingSpinner size="lg" />
        </div>
      </AppShell>
    );
  }

  if (!isAuthenticated) return null;

  if (error || !member || !member._id) {
    return (
      <AppShell>
        <div className="max-w-3xl mx-auto py-12">
          <EmptyState
            icon="alert"
            title="Member Not Found"
            description="The requested member record could not be loaded."
            actionLabel="Return to Member List"
            onAction={() => router.push('/members')}
          />
        </div>
      </AppShell>
    );
  }

  const handleDownloadStatement = async () => {
    if (!memberId || downloadingStatement) return;
    setDownloadingStatement(true);
    try {
      const query = new URLSearchParams();
      if (statementFrom) query.set('from', statementFrom);
      if (statementTo) query.set('to', statementTo);
      const queryString = query.toString();
      await downloadFile(
        `/api/savings/members/${memberId}/statement/pdf${queryString ? `?${queryString}` : ''}`,
        `statement-${member.code || memberId}.pdf`,
      );
    } catch {
      toast.error(tr('payments.downloadFailed'));
    } finally {
      setDownloadingStatement(false);
    }
  };

  const openMemberManualEntry = (selectedPeriod) => {
    const validPeriod =
      typeof selectedPeriod === 'string' && /^\d{4}-\d{2}$/.test(selectedPeriod)
        ? selectedPeriod
        : new Date().toISOString().slice(0, 7);

    setManualEntryForm({
      memberId: member._id,
      memberSearch: member.fullName || member.fullNameBn || member.code,
      savingsType: 'monthly',
      period: validPeriod,
      amount: '',
      method: 'cash',
      paidAt: new Date().toISOString().slice(0, 10),
      providerRef: '',
      senderNumber: '',
      bankName: '',
      note: '',
      isCustomAmount: false,
    });
    setManualEntryOpen(true);
    setManualEntryError('');
  };

  const handleMemberManualEntryChange = (field, value) => {
    setManualEntryForm((prev) => ({ ...prev, [field]: value }));
  };

  const handleMemberManualEntrySubmit = async (event) => {
    event.preventDefault();
    setManualEntryError('');
    setManualEntryLoading(true);

    try {
      const payload = {
        memberId: manualEntryForm.memberId,
        savingsType: manualEntryForm.savingsType,
        period: manualEntryForm.period,
        method: manualEntryForm.method,
        paidAt: manualEntryForm.paidAt || undefined,
        providerRef: manualEntryForm.providerRef || undefined,
        senderNumber: manualEntryForm.senderNumber || undefined,
        bankName: manualEntryForm.bankName || undefined,
        note: manualEntryForm.note || undefined,
      };

      if (manualEntryForm.savingsType === 'monthly') {
        payload.allowPaidOverride = canManualEntry;
      } else {
        payload.amount = Number(manualEntryForm.amount);
        payload.isCustomAmount = manualEntryForm.isCustomAmount;
      }

      await apiPost('/savings/manual-entry', payload);
      toast.success(tr('savings.manualEntryCreated'));
      setManualEntryOpen(false);
      reloadMonthly?.({ quiet: true });
      reloadPayments?.({ quiet: true });
      reload?.();
    } catch (err) {
      const fieldErrors = err?.details || err?.errors || {};
      const fieldErrorMsgs = Object.entries(fieldErrors)
        .map(([field, msgs]) => `${field}: ${Array.isArray(msgs) ? msgs.join(', ') : msgs}`)
        .join('; ');
      const apiErrorMsg = err?.code ? translateApiError(err.code) : null;
      const errorMsg = fieldErrorMsgs || apiErrorMsg || err?.message || tr('savings.manualEntryFailed');
      setManualEntryError(errorMsg);
      toast.error(errorMsg);
    } finally {
      setManualEntryLoading(false);
    }
  };

  const yearOptions = (() => {
    const currentYear = new Date().getFullYear();
    const earliestYear = timelineEntries[0]
      ? Number(timelineEntries[0].period.split('-')[0])
      : currentYear - 2;
    const minYear = Math.min(earliestYear, currentYear - 2);
    const maxYear = currentYear + 2;
    const years = [];
    for (let y = minYear; y <= maxYear; y += 1) {
      years.push(y);
    }
    return years;
  })();

  const formatMethodLabel = (method) => {
    if (!method) return null;
    const translated = tr(`method.${method}`);
    if (translated && translated !== `method.${method}`) return translated;
    const fallback = {
      cash: lang === 'bn' ? 'নগদ (Cash)' : 'Cash',
      bank_transfer: lang === 'bn' ? 'ব্যাংক ট্রান্সফার' : 'Bank Transfer',
      bkash: 'bKash',
      nagad: 'Nagad',
      rocket: 'Rocket',
    };
    return fallback[method] || method;
  };

  const renderSavings = () => {
    const accounts = memberResponse?.accounts || [];
    const primaryAccount = accounts[0];
    const totalBalancePaisa = accounts.reduce((sum, acc) => sum + (acc.balancePaisa || 0), 0);

    if (!primaryAccount) {
      return (
        <div className="space-y-6">
          {canManualEntry && (
            <div className="flex justify-end mb-4">
              <Button
                variant="primary"
                onClick={() => openMemberManualEntry()}
                className="inline-flex items-center gap-2"
              >
                <Icon name="plus" className="h-4 w-4" />
                {tr('savings.manualEntry')}
              </Button>
            </div>
          )}
          <EmptyState
            icon="wallet"
            title={tr('members.noSavingsAccount')}
            description={tr('members.noSavingsAccountDesc')}
          />
        </div>
      );
    }

    const monthlyPrincipalPaisa =
      Number(activeSettings?.monthlyPrincipalPaisa) ||
      Number(primaryAccount?.scheme?.monthlyPrincipalPaisa) ||
      Number(timelineEntries[0]?.principalPaisa) ||
      0;
    const lateFeePercent = Number(activeSettings?.lateFeePercent || primaryAccount?.scheme?.lateFeePercent || 5);
    const dueDayLabel = `${dueDay}${getOrdinalSuffix(dueDay)} Every Month`;
    const now = new Date();

    return (
      <div className="space-y-6">
        {/* Manual Savings Entry Button */}
        {canManualEntry && (
          <div className="flex justify-end">
            <Button
              variant="primary"
              onClick={() => openMemberManualEntry()}
              className="inline-flex items-center gap-2"
            >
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
            <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-mono font-semibold bg-brand-100 text-brand-800 shrink-0">
              {tr('savings.savingsAccountNo')} {primaryAccount.accountNo}
            </span>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-5">
            <div className="p-3.5 bg-white rounded-xl border border-brand-100">
              <p className="text-xs font-semibold uppercase tracking-wider text-brand-500">
                {tr('savings.schemeType')}
              </p>
              <p className="mt-1 font-semibold capitalize text-brand-900">
                {primaryAccount?.scheme?.name || primaryAccount?.type || 'Standard Monthly'}
              </p>
            </div>
            <div className="p-3.5 bg-white rounded-xl border border-brand-100">
              <p className="text-xs font-semibold uppercase tracking-wider text-brand-500">
                {tr('savings.currentBalance')}
              </p>
              <p className="mt-1 font-mono text-lg font-bold text-emerald-700">
                {formatMoney(primaryAccount?.balancePaisa || 0)}
              </p>
            </div>
            <div className="p-3.5 bg-white rounded-xl border border-brand-100">
              <p className="text-xs font-semibold uppercase tracking-wider text-brand-500">
                {tr('savings.monthlyDepositAmount')}
              </p>
              <p className="mt-1 font-mono text-lg font-bold text-brand-900">
                {formatMoney(monthlyPrincipalPaisa)}
              </p>
            </div>
            <div className="p-3.5 bg-white rounded-xl border border-brand-100">
              <p className="text-xs font-semibold uppercase tracking-wider text-brand-500">
                {tr('savings.monthlyDueDay')}
              </p>
              <p className="mt-1 font-mono text-lg font-bold text-brand-900">{dueDayLabel}</p>
            </div>
          </div>

          {/* Total Balance */}
          <div className="pt-4 border-t border-brand-100">
            <p className="text-xs font-semibold uppercase tracking-wider text-brand-500">
              {tr('savings.totalBalance')}
            </p>
            <p className="mt-1 font-mono text-2xl font-bold text-brand-900">
              {formatMoney(totalBalancePaisa)}
            </p>
          </div>

          {/* Policy Info Banner */}
          <div className="mt-4 p-3.5 rounded-xl bg-amber-50 border border-amber-200/70">
            <div className="flex items-start gap-2.5">
              <Icon name="info" className="h-4 w-4 text-amber-600 mt-0.5 shrink-0" />
              <p className="text-sm text-amber-900">
                {tr('savings.depositPolicyInfo', {
                  amount: formatMoney(monthlyPrincipalPaisa),
                  day: dueDay,
                  suffix: getOrdinalSuffix(dueDay),
                  lateFee: lateFeePercent,
                })}
              </p>
            </div>
          </div>
        </div>

        {/* 1b. ALL SAVINGS (LEDGER) ACCOUNTS */}
        {accounts.length > 0 && (
          <div className="rounded-2xl border border-brand-200/80 bg-white shadow-xs overflow-hidden">
            <div className="p-4 sm:px-5 border-b border-brand-100">
              <h4 className="text-sm font-semibold text-brand-900 flex items-center gap-2">
                <Icon name="wallet" className="h-4 w-4 text-brand-600" />
                {lang === 'bn' ? 'সঞ্চয় হিসাবসমূহ' : 'Savings Accounts'} ({accounts.length})
              </h4>
            </div>
            <div className="divide-y divide-brand-100">
              {accounts.map((account) => (
                <div
                  key={account._id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-5"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-100 text-brand-700">
                      <Icon name="wallet" className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate font-mono text-sm font-semibold text-brand-900">
                        {account.accountNo}
                      </p>
                      <p className="truncate text-xs capitalize text-brand-500">
                        {account.type || 'savings'}
                        {account.status ? ` · ${account.status}` : ''}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-sm font-bold text-emerald-700">
                      {formatMoney(account.balancePaisa || 0)}
                    </span>
                    <PermanentDeleteButton
                      entity="savings-accounts"
                      id={account._id}
                      label={account.accountNo}
                      recordType="Savings Account"
                      onDeleted={refreshMemberProfile}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 2. MONTH & YEAR RANGE FILTER */}
        <div className="rounded-2xl border border-brand-200/80 bg-white p-5 shadow-xs">
          <h4 className="text-sm font-semibold text-brand-900 mb-4 flex items-center gap-2">
            <Icon name="filter" className="h-4 w-4 text-brand-600" />
            {tr('savings.filterRange')}
          </h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-brand-600 mb-1.5">
                {tr('savings.fromMonthYear')}
              </label>
              <div className="flex gap-2">
                <select
                  value={filterFrom?.split('-')[1] || '01'}
                  onChange={(e) =>
                    setFilterFrom(
                      `${filterFrom?.split('-')[0] || new Date().getFullYear()}-${e.target.value.padStart(2, '0')}`
                    )
                  }
                  className="flex-1 input h-10"
                >
                  {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                    <option key={m} value={String(m).padStart(2, '0')}>
                      {new Date(2000, m - 1).toLocaleString(lang === 'bn' ? 'bn-BD' : 'en-GB', {
                        month: 'long',
                      })}
                    </option>
                  ))}
                </select>
                <select
                  value={filterFrom?.split('-')[0] || new Date().getFullYear()}
                  onChange={(e) =>
                    setFilterFrom(`${e.target.value}-${filterFrom?.split('-')[1] || '01'}`)
                  }
                  className="w-28 input h-10"
                >
                  {yearOptions.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-brand-600 mb-1.5">
                {tr('savings.toMonthYear')}
              </label>
              <div className="flex gap-2">
                <select
                  value={filterTo?.split('-')[1] || '12'}
                  onChange={(e) =>
                    setFilterTo(
                      `${filterTo?.split('-')[0] || new Date().getFullYear()}-${e.target.value.padStart(2, '0')}`
                    )
                  }
                  className="flex-1 input h-10"
                >
                  {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                    <option key={m} value={String(m).padStart(2, '0')}>
                      {new Date(2000, m - 1).toLocaleString(lang === 'bn' ? 'bn-BD' : 'en-GB', {
                        month: 'long',
                      })}
                    </option>
                  ))}
                </select>
                <select
                  value={filterTo?.split('-')[0] || new Date().getFullYear()}
                  onChange={(e) =>
                    setFilterTo(`${e.target.value}-${filterTo?.split('-')[1] || '12'}`)
                  }
                  className="w-28 input h-10"
                >
                  {yearOptions.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>
        </div>

        {/* 3. VERTICAL DEPOSIT PLAN TIMELINE (bKash-style with Full Deposit Details) */}
        <div className="rounded-2xl border border-brand-200/80 bg-white shadow-xs overflow-hidden">
          <div className="p-4 sm:px-6 border-b border-brand-100 flex items-center justify-between">
            <h4 className="text-lg font-semibold text-brand-900 flex items-center gap-2">
              <Icon name="calendar" className="h-5 w-5 text-brand-600" />
              {tr('savings.depositPlanTimeline')}
            </h4>
            <span className="text-xs font-medium text-brand-500">
              {filteredDues.length} {lang === 'bn' ? 'মাস' : 'Months'}
            </span>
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
            <div className="px-4 sm:px-6 py-2">
              {filteredDues.map((entry, index) => {
                const dueDate = getDueDate(entry.period, dueDay);
                const status = getTimelineStatus(entry, dueDate, now);
                const isFirst = index === 0;
                const isLast = index === filteredDues.length - 1;
                const paidDate = entry.paidAt ? new Date(entry.paidAt) : null;
                const displayDate = status === 'paid' && paidDate ? paidDate : dueDate;
                const periodLabel = dueDate
                  ? dueDate.toLocaleString(lang === 'bn' ? 'bn-BD' : 'en-GB', {
                      month: 'short',
                      year: 'numeric',
                    })
                  : entry.period;

                const makeButton = (styleClass, label, onClick) =>
                  canManualEntry ? (
                    <button
                      type="button"
                      onClick={onClick}
                      className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold transition-all duration-150 cursor-pointer shrink-0 ${styleClass}`}
                    >
                      <Icon name="plus" className="h-3.5 w-3.5" />
                      <span>{label}</span>
                    </button>
                  ) : null;

                const statusConfig = {
                  paid: {
                    dotColor: 'bg-emerald-600',
                    lineColor: 'bg-emerald-400',
                    ringColor: '',
                    subtitle: tr('savings.timeline.status.paid', {
                      date: paidDate ? formatDate(paidDate) : '—',
                    }),
                    subtitleClass: 'text-emerald-700 font-medium',
                    button: (
                      <div className="flex items-center gap-2 shrink-0">
                        {entry.paymentId && (
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await downloadFile(
                                  `/api/savings/payments/${entry.paymentId}/receipt`,
                                  `receipt-${entry.receiptNo || entry.paymentNo || entry.period}.pdf`
                                );
                              } catch {
                                toast.error(tr('payments.downloadFailed'));
                              }
                            }}
                            title={tr('payments.downloadReceipt')}
                            className="inline-flex items-center gap-1 rounded-lg border border-brand-200 bg-white px-2.5 py-1 text-[11px] font-medium text-brand-700 hover:bg-brand-50 cursor-pointer"
                          >
                            <Icon name="download" className="h-3 w-3" />
                            <span>{lang === 'bn' ? 'রিসিট' : 'Receipt'}</span>
                          </button>
                        )}
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200/80 px-3 py-1 text-[11px] font-semibold text-emerald-700">
                          <Icon name="check" className="h-3 w-3" />
                          {lang === 'bn' ? 'পরিশোধিত' : 'Paid'}
                        </span>
                      </div>
                    ),
                  },
                  overdue: {
                    dotColor: 'bg-rose-600',
                    lineColor: 'bg-rose-300',
                    ringColor: 'ring-4 ring-rose-100',
                    subtitle: tr('savings.timeline.status.overdue', {
                      date: dueDate ? formatDate(dueDate) : '—',
                    }),
                    subtitleClass: 'text-rose-600 font-medium',
                    button: makeButton(
                      'bg-rose-600 text-white shadow-xs hover:bg-rose-700 active:scale-[0.98]',
                      lang === 'bn' ? 'জমা নিন' : 'Record',
                      () => openMemberManualEntry(entry.period)
                    ),
                  },
                  nextDue: {
                    dotColor: 'bg-white border-4 border-brand-700',
                    lineColor: 'bg-brand-200',
                    ringColor: 'ring-4 ring-brand-100',
                    subtitle: tr('savings.timeline.status.nextDue', {
                      date: dueDate ? formatDate(dueDate) : '—',
                    }),
                    subtitleClass: 'text-brand-800 font-medium',
                    button: makeButton(
                      'bg-brand-800 text-white shadow-xs hover:bg-brand-900 active:scale-[0.98]',
                      lang === 'bn' ? 'জমা নিন' : 'Record',
                      () => openMemberManualEntry(entry.period)
                    ),
                  },
                  upcoming: {
                    dotColor: 'bg-brand-300',
                    lineColor: 'bg-brand-200',
                    ringColor: '',
                    subtitle: tr('savings.timeline.status.upcoming'),
                    subtitleClass: 'text-brand-500',
                    button: makeButton(
                      'border border-brand-200/90 bg-brand-50/40 text-brand-700 hover:border-brand-400 hover:bg-brand-100/60 hover:text-brand-950',
                      lang === 'bn' ? 'অগ্রিম জমা' : 'Advance',
                      () => openMemberManualEntry(entry.period)
                    ),
                  },
                };

                const cfg = statusConfig[status];
                const lateFeeAmount =
                  entry.lateFeePaisa && entry.lateFeePaisa > 0
                    ? formatMoney(entry.lateFeePaisa)
                    : null;

                return (
                  <div key={entry.period} className="relative flex items-stretch gap-4">
                    {/* Left: Date & Year */}
                    <div className="w-24 sm:w-28 shrink-0 py-4 text-left">
                      {displayDate ? (
                        <>
                          <p className="font-mono text-sm font-bold text-brand-900">
                            {String(displayDate.getDate()).padStart(2, '0')}{' '}
                            {displayDate.toLocaleString(lang === 'bn' ? 'bn-BD' : 'en-GB', {
                              month: 'short',
                            })}
                          </p>
                          <p className="mt-0.5 font-mono text-xs text-brand-500">
                            {displayDate.getFullYear()}
                          </p>
                        </>
                      ) : (
                        <p className="font-mono text-xs font-semibold text-brand-600">
                          {entry.period}
                        </p>
                      )}
                    </div>

                    {/* Center: Connected Vertical Timeline Track */}
                    <div className="relative flex w-6 shrink-0 flex-col items-center">
                      <div
                        className={`w-0.5 flex-1 ${isFirst ? 'bg-transparent' : cfg.lineColor}`}
                      />
                      <div
                        className={`relative z-10 h-3.5 w-3.5 shrink-0 rounded-full ${cfg.dotColor} ${cfg.ringColor}`}
                      />
                      <div
                        className={`w-0.5 flex-1 ${isLast ? 'bg-transparent' : cfg.lineColor}`}
                      />
                    </div>

                    {/* Right: Amount, Status, Full Payment Details & Action */}
                    <div className="flex flex-1 flex-col sm:flex-row sm:items-center justify-between gap-3 py-4 border-b border-brand-100/70 last:border-b-0 min-w-0">
                      <div className="min-w-0 space-y-1.5">
                        {/* Amount + Installment Month + Late Fee */}
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-base font-bold text-brand-950">
                            {formatMoney(entry.totalPaisa || 0)}
                          </span>
                          <span className="rounded-md bg-brand-100/70 px-2 py-0.5 text-[11px] font-semibold text-brand-700">
                            {periodLabel}
                          </span>
                          {entry.savingsType === 'half_yearly' && (
                            <span className="rounded-md bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                              {tr('savings.half_yearly')}
                            </span>
                          )}
                          {lateFeeAmount && (
                            <span className="text-xs font-medium text-rose-600 bg-rose-50 px-2 py-0.5 rounded-md">
                              {tr('savings.timeline.lateFeeNote', { amount: lateFeeAmount })}
                            </span>
                          )}
                          {entry.isCorrection && (
                            <span className="text-[11px] font-medium text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md">
                              {lang === 'bn' ? 'সংশোধনী' : 'Correction'}
                            </span>
                          )}
                        </div>

                        {/* Status Subtitle */}
                        <p className={`text-xs sm:text-sm ${cfg.subtitleClass}`}>{cfg.subtitle}</p>

                        {/* Full Deposit Details (Method, Bank, Sender, Ref, Receipt, Recorded By, Note) */}
                        {status === 'paid' && (
                          <div className="pt-1 space-y-1.5">
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                              {entry.method && (
                                <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 border border-slate-200/80 px-2 py-0.5 font-semibold text-slate-700">
                                  <Icon name="creditCard" className="h-3 w-3 text-slate-500" />
                                  {formatMethodLabel(entry.method)}
                                </span>
                              )}

                              {entry.bankName && (
                                <span className="inline-flex items-center gap-1 rounded-md bg-blue-50 border border-blue-200/80 px-2 py-0.5 font-medium text-blue-800">
                                  {lang === 'bn' ? 'ব্যাংক:' : 'Bank:'} {entry.bankName}
                                </span>
                              )}

                              {entry.senderNumber && (
                                <span className="inline-flex items-center gap-1 rounded-md bg-purple-50 border border-purple-200/80 px-2 py-0.5 font-mono font-medium text-purple-800">
                                  {lang === 'bn' ? 'নম্বর:' : 'From:'} {entry.senderNumber}
                                </span>
                              )}

                              {entry.providerRef && (
                                <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 border border-amber-200/80 px-2 py-0.5 font-mono font-medium text-amber-800">
                                  Ref: {entry.providerRef}
                                </span>
                              )}

                              {entry.receiptNo && (
                                <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50/70 border border-emerald-200/70 px-2 py-0.5 font-mono text-emerald-800">
                                  #{entry.receiptNo}
                                </span>
                              )}

                              {entry.recordedBy && (
                                <span className="inline-flex items-center gap-1 rounded-md bg-brand-50 border border-brand-200/70 px-2 py-0.5 text-brand-700">
                                  {lang === 'bn' ? 'এন্ট্রি:' : 'By:'} {entry.recordedBy}
                                </span>
                              )}
                            </div>

                            {entry.note && (
                              <p className="text-xs text-brand-600 bg-[#FAF7F2] border border-brand-100 rounded-lg px-2.5 py-1.5">
                                <span className="font-semibold text-brand-700">
                                  {lang === 'bn' ? 'নোট:' : 'Note:'}
                                </span>{' '}
                                {entry.note}
                              </p>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="shrink-0">{cfg.button}</div>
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

  const renderPayments = () => {
    const payments = paymentsData?.items || [];
    if (!payments.length) {
      return (
        <EmptyState
          icon="creditCard"
          title={tr('members.noPaymentHistory')}
          description={tr('members.noPaymentHistoryDesc')}
        />
      );
    }
    return (
      <div className="overflow-x-auto rounded-2xl border border-brand-200/80 bg-white shadow-xs">
        <table className="min-w-full divide-y divide-brand-200/70 text-left text-sm">
          <thead className="bg-[#FAF7F2] text-[11px] font-bold uppercase tracking-wider text-brand-600">
            <tr>
              <th scope="col" className="px-5 py-3.5">{tr('common.date')}</th>
              <th scope="col" className="px-4 py-3.5">{tr('payments.slipNo')}</th>
              <th scope="col" className="px-4 py-3.5">{tr('savings.type')}</th>
              <th scope="col" className="px-4 py-3.5">{tr('common.amount')}</th>
              <th scope="col" className="px-4 py-3.5">{tr('members.method')}</th>
              <th scope="col" className="px-4 py-3.5">{tr('common.status')}</th>
              <th scope="col" className="px-5 py-3.5 text-right">{tr('common.actions')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-brand-100/80 bg-white">
            {payments.map((payment) => {
              const paymentDate = payment.paidAt || payment.createdAt;
              return (
                <tr key={payment._id} className="hover:bg-brand-50/40">
                  <td className="whitespace-nowrap px-5 py-3.5 text-xs text-brand-600">
                    {formatDate(paymentDate)}
                  </td>
                  <td className="px-4 py-3.5 font-mono text-xs font-semibold text-brand-900">
                    {payment.paymentNo || '—'}
                  </td>
                  <td className="px-4 py-3.5 text-sm font-medium text-brand-900">
                    {payment.savingsDue?.savingsType
                      ? tr(`savings.${payment.savingsDue.savingsType}`)
                      : '—'}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3.5 font-mono font-bold text-emerald-700">
                    {formatMoney(payment.amountPaisa)}
                  </td>
                  <td className="px-4 py-3.5 text-xs text-brand-700">
                    {tr(`method.${payment.method}`)}
                  </td>
                  <td className="px-4 py-3.5">
                    <StatusBadge status={payment.status} />
                  </td>
                  <td className="whitespace-nowrap px-5 py-3.5 text-right">
                    <div className="flex items-center justify-end gap-1">
                      {payment.slipUrl && (
                        <button
                          type="button"
                          className="btn-icon h-8 w-8 text-brand-500 hover:bg-brand-100"
                          title={tr('payments.downloadSlip')}
                          aria-label={tr('payments.downloadSlip')}
                          onClick={async () => {
                            try {
                              await downloadFile(
                                `/api/savings/payments/${payment._id}/slip`,
                                `slip-${payment.paymentNo}.pdf`
                              );
                            } catch {
                              toast.error(tr('payments.downloadFailed'));
                            }
                          }}
                        >
                          <Icon name="fileText" className="h-4 w-4" />
                        </button>
                      )}
                      {payment.status === 'confirmed' && (
                        <button
                          type="button"
                          className="btn-icon h-8 w-8 text-emerald-600 hover:bg-emerald-50"
                          title={tr('payments.downloadReceipt')}
                          aria-label={tr('payments.downloadReceipt')}
                          onClick={async () => {
                            try {
                              await downloadFile(
                                `/api/savings/payments/${payment._id}/receipt`,
                                `receipt-${payment.receiptNo || payment.paymentNo}.pdf`
                              );
                            } catch {
                              toast.error(tr('payments.downloadFailed'));
                            }
                          }}
                        >
                          <Icon name="download" className="h-4 w-4" />
                        </button>
                      )}
                      <PermanentDeleteButton
                        entity="payments"
                        id={payment._id}
                        label={payment.paymentNo || payment.receiptNo}
                        recordType="Payment"
                        onDeleted={refreshMemberProfile}
                      />
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  };

  const renderDocuments = () => {
    return (
      <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {/* Member Photo Card */}
        <div className="rounded-2xl border border-brand-200/80 bg-white p-4 shadow-xs">
          <span className="text-xs font-bold uppercase tracking-wider text-brand-800 block mb-3">
            {tr('members.applicantPhoto')}
          </span>
          <div className="h-48 w-full rounded-xl border border-brand-100 bg-brand-50 overflow-hidden flex items-center justify-center">
            {member.photo ? (
              <img src={member.photo} alt={member.fullName} className="h-full w-full object-cover" />
            ) : (
              <span className="text-xs text-brand-400">{tr('members.noPhotoUploaded')}</span>
            )}
          </div>
        </div>

        {/* Member NID Card */}
        <div className="rounded-2xl border border-brand-200/80 bg-white p-4 shadow-xs">
          <span className="text-xs font-bold uppercase tracking-wider text-brand-800 block mb-3">
            {tr('members.nidDocument')}
          </span>
          <div className="h-48 w-full rounded-xl border border-brand-100 bg-brand-50 overflow-hidden flex items-center justify-center">
            {member.nidDocument ? (
              <img src={member.nidDocument} alt="NID Card" className="h-full w-full object-cover" />
            ) : (
              <span className="text-xs text-brand-400">{tr('members.noNidDocumentUploaded')}</span>
            )}
          </div>
        </div>

        {/* Nominee Documents */}
        {member.nominees?.map((nom, idx) => (
          <div key={nom._id || idx} className="rounded-2xl border border-brand-200/80 bg-white p-4 shadow-xs">
            <span className="text-xs font-bold uppercase tracking-wider text-brand-800 block mb-3">
              {tr('members.nomineeDocument', { idx: idx + 1, name: nom.name })}
            </span>
            <div className="h-48 w-full rounded-xl border border-brand-100 bg-brand-50 overflow-hidden flex items-center justify-center">
              {nom.nidDocument || nom.photo ? (
                <img
                  src={nom.nidDocument || nom.photo}
                  alt={nom.name}
                  className="h-full w-full object-cover"
                />
              ) : (
                <span className="text-xs text-brand-400">{tr('members.noDocumentAttached')}</span>
              )}
            </div>
          </div>
        ))}
      </div>
    );
  };

  const renderTransactions = () => {
    const transactions = transactionsData?.items || [];
    if (!transactions.length) {
      return (
        <EmptyState
          icon="fileText"
          title={tr('members.noLedgerRecords')}
          description={tr('members.noLedgerRecordsDesc')}
        />
      );
    }
    return (
      <div className="overflow-x-auto rounded-2xl border border-brand-200/80 bg-white shadow-xs">
        <table className="min-w-full divide-y divide-brand-200/70 text-left text-sm">
          <thead className="bg-[#FAF7F2] text-[11px] font-bold uppercase tracking-wider text-brand-600">
            <tr>
              <th scope="col" className="px-5 py-3.5">{tr('common.date')}</th>
              <th scope="col" className="px-4 py-3.5">{tr('common.type')}</th>
              <th scope="col" className="px-4 py-3.5">{tr('common.description')}</th>
              <th scope="col" className="px-4 py-3.5">{tr('common.amount')}</th>
              <th scope="col" className="px-4 py-3.5">{tr('common.balance')}</th>
              <th scope="col" className="px-4 py-3.5">{tr('common.status')}</th>
              <th scope="col" className="px-5 py-3.5 text-right">{tr('common.actions')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-brand-100/80 bg-white">
            {transactions.map((txn) => (
              <tr key={txn._id} className="hover:bg-brand-50/40">
                <td className="whitespace-nowrap px-5 py-3.5 text-xs text-brand-600">
                  {formatDate(txn.postedAt || txn.createdAt)}
                </td>
                <td className="px-4 py-3.5 text-sm text-brand-900 capitalize">{txn.type}</td>
                <td className="px-4 py-3.5 text-sm text-brand-700">
                  {txn.txnNo || txn.receiptNo || '—'}
                </td>
                <td className="whitespace-nowrap px-4 py-3.5 font-mono text-brand-900">
                  {formatMoney(txn.amountPaisa || 0)}
                </td>
                <td className="whitespace-nowrap px-4 py-3.5 font-mono font-bold text-brand-900">
                  {txn.balanceAfterPaisa !== undefined ? formatMoney(txn.balanceAfterPaisa) : '—'}
                </td>
                <td className="whitespace-nowrap px-4 py-3.5">
                  <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${
                    txn.status === 'posted' ? 'bg-emerald-100 text-emerald-800' :
                    txn.status === 'pending' ? 'bg-amber-100 text-amber-800' :
                    'bg-rose-100 text-rose-800'
                  }`}>
                    {txn.status}
                  </span>
                </td>
                <td className="whitespace-nowrap px-5 py-3.5 text-right">
                  <div className="flex items-center justify-end">
                    <PermanentDeleteButton
                      entity="savings-transactions"
                      id={txn._id}
                      label={txn.receiptNo || txn.txnNo}
                      recordType="Savings Transaction"
                      onDeleted={refreshMemberProfile}
                    />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  };

  const renderTabContent = () => {
    switch (activeTab) {
      case 'overview':
        return (
          <MemberProfileView
            member={member}
            memberUser={memberUser}
            showPortalAccess={true}
            onEdit={() => setShowAccessModal(true)}
            tr={tr}
          />
        );
      case 'savings':
        return renderSavings();
      case 'payments':
        return renderPayments();
      case 'transactions':
        return renderTransactions();
      case 'documents':
        return renderDocuments();
      default:
        return (
          <MemberProfileView
            member={member}
            memberUser={memberUser}
            showPortalAccess={true}
            onEdit={() => setShowAccessModal(true)}
            tr={tr}
          />
        );
    }
  };

  return (
    <AppShell>
      {/* Top Action Bar */}
      <div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <PageHeader
            title={tr('members.memberProfile')}
            subtitle={tr('members.memberProfileSubtitle')}
          />
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <div className="w-40">
            <label
              htmlFor="member-statement-from"
              className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-brand-500"
            >
              {tr('statement.dateFrom')}
            </label>
            <input
              id="member-statement-from"
              type="date"
              value={statementFrom}
              onChange={(event) => setStatementFrom(event.target.value)}
              className="input h-10"
            />
          </div>
          <div className="w-40">
            <label
              htmlFor="member-statement-to"
              className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-brand-500"
            >
              {tr('statement.dateTo')}
            </label>
            <input
              id="member-statement-to"
              type="date"
              value={statementTo}
              onChange={(event) => setStatementTo(event.target.value)}
              className="input h-10"
            />
          </div>
          <Button
            variant="secondary"
            onClick={handleDownloadStatement}
            disabled={downloadingStatement}
            className="h-10 shrink-0 whitespace-nowrap"
          >
            <Icon name="download" className="h-4 w-4 mr-1.5" />
            {downloadingStatement ? tr('common.loading') : tr('statement.downloadStatementPdf')}
          </Button>
          {canManageMembers?.() && (
            <Button
              variant="secondary"
              onClick={() => router.push(`/members/${memberId}/edit`)}
              className="h-10 shrink-0 whitespace-nowrap"
            >
              <Icon name="pencilLine" className="h-4 w-4 mr-1.5" />
              {tr('common.edit')}
            </Button>
          )}
        </div>
      </div>

      {/* Modern Tabs Navigation */}
      <div className="mb-6 border-b border-brand-200/70">
        <nav className="flex gap-2 overflow-x-auto pb-1 -mb-px" role="tablist">
          {TABS.map((tab) => {
            const labelKey = `members.tabs.${tab.id}`;
            const translatedLabel = tr(labelKey);
            const label = translatedLabel === labelKey ? tab.label : translatedLabel;
            return (
              <button
                key={tab.id}
                role="tab"
                aria-selected={activeTab === tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-2 shrink-0 whitespace-nowrap rounded-t-xl px-4 py-2.5 text-xs font-bold transition-all ${
                  activeTab === tab.id
                    ? 'bg-white text-brand-900 border-b-2 border-brand-800 shadow-xs'
                    : 'text-brand-500 hover:text-brand-800 hover:bg-brand-50/60'
                }`}
              >
                <Icon name={tab.icon} className="h-4 w-4" />
                {label}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Main Container */}
      <div className="rounded-b-2xl border border-brand-200/80 bg-white p-6 shadow-xs">
        {renderTabContent()}
      </div>

      <MemberAccessModal
        isOpen={showAccessModal}
        member={{ ...member, user: memberUser }}
        onClose={() => setShowAccessModal(false)}
        onUpdated={() => {
          setShowAccessModal(false);
          reload();
        }}
      />

      {/* Manual Savings Entry Modal for Member Profile */}
      <ManualEntryModal
        open={manualEntryOpen}
        onClose={() => setManualEntryOpen(false)}
        form={manualEntryForm}
        onChange={handleMemberManualEntryChange}
        onSubmit={handleMemberManualEntrySubmit}
        loading={manualEntryLoading}
        memberSearch={manualEntryForm.memberSearch}
        onMemberSearch={() => {}}
        memberSearchResults={[]}
        memberSearchLoading={false}
        onSelectMember={() => {}}
        selectedPeriods={[]}
        onSelectionChange={() => {}}
        error={manualEntryError}
        prefilledMember={member}
        savingsAccounts={memberResponse?.accounts || []}
      />
    </AppShell>
  );
}