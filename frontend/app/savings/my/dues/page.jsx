'use client';

import React, { useEffect, useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { useAuthStore } from '@/lib/auth';
import { useLang } from '@/lib/useLang';
import { useApi, apiUpload } from '@/lib/useApi';
import AppShell from '@/components/layout/AppShell';
import SearchParamSync from '@/components/layout/SearchParamSync';
import { toast } from 'react-toastify';
import PaymentSlipField, { validateSlipFile } from '@/components/payments/PaymentSlipField';
import { Icon, Button, Input, Select, PageHeader, EmptyState, LoadingSpinner, StatusBadge, SearchInput, FilterBar, Modal } from '@/components/ui/common';
import { FormSection, FormActions } from '@/components/ui/form';

// Local formatDate to avoid regex parsing issues in webpack
const formatDate = (value, opts) => {
  if (!value) return '-';
  const date = new Date(value);
  if (isNaN(date.getTime())) return '-';
  const locale = typeof window !== 'undefined' && document.documentElement.lang === 'bn' ? 'bn-BD' : 'en-GB';
  return new Intl.DateTimeFormat(locale, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    ...(opts?.time ? { hour: '2-digit', minute: '2-digit' } : {}),
  }).format(date);
};

// Local formatMoney to avoid regex parsing issues in webpack
const formatMoney = (value) => {
  if (value === undefined || value === null) return '-';
  const locale = typeof window !== 'undefined' && document.documentElement.lang === 'bn' ? 'bn-BD' : 'en-BD';
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: 'BDT',
    maximumFractionDigits: 2,
    minimumFractionDigits: 2,
  }).format(value / 100);
};

const SAVINGS_TYPES = [
  { value: '', label: 'All' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'half_yearly', label: 'Half-Yearly' },
  { value: 'one_time', label: 'One-Time' },
];

const DUE_STATUSES = [
  { value: '', label: 'All' },
  { value: 'due', label: 'Due' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'paid', label: 'Paid' },
  { value: 'cancelled', label: 'Cancelled' },
];

export default function MyDuesPage() {
  const router = useRouter();
  const { tr, lang } = useLang();
  const user = useAuthStore((state) => state.user);
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);

  const [mounted, setMounted] = useState(false);
  const [checking, setChecking] = useState(true);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [periodFilter, setPeriodFilter] = useState('');
  const [showPayModal, setShowPayModal] = useState(false);
  const [payingDue, setPayingDue] = useState(null);
  const [payForm, setPayForm] = useState({ method: 'cash', providerRef: '', senderNumber: '', bankName: '', note: '' });
  const [slipFile, setSlipFile] = useState(null);
  const [payErrors, setPayErrors] = useState({});
  const [paySubmitting, setPaySubmitting] = useState(false);

  const queryParams = {
    page,
    limit: 15,
    search: search || undefined,
    savingsType: typeFilter,
    status: statusFilter,
    period: periodFilter || undefined,
  };

  const { data, loading, error, reload } = useApi('/savings/my/dues', queryParams, {
    enabled: isAuthenticated,
  });

  useEffect(() => {
    setMounted(true);
    let active = true;
    Promise.resolve().then(() => {
      if (active) setChecking(false);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (mounted && !checking && !isAuthenticated) {
      router.replace('/login');
    }
  }, [mounted, checking, isAuthenticated, router]);

  const handleSearch = useCallback((e) => {
    e.preventDefault();
    setPage(1);
    reload();
  }, [reload]);

  const applyUrlSearch = useCallback((value) => {
    setSearch(value);
    setPage(1);
  }, []);

  const openPay = (due) => {
    setPayingDue(due);
    setPayForm({ method: 'cash', providerRef: '', senderNumber: '', bankName: '', note: '' });
    setSlipFile(null);
    setPayErrors({});
    setShowPayModal(true);
  };

  const closePayModal = () => {
    setShowPayModal(false);
    setPayingDue(null);
    setPayForm({ method: 'cash', providerRef: '', senderNumber: '', bankName: '', note: '' });
    setSlipFile(null);
    setPayErrors({});
  };

  const handlePay = async (e) => {
    e.preventDefault();
    setPayErrors({});

    if (!payingDue) return;

    const required = payingDue.totalDuePaisa;
    if (!payForm.method) {
      setPayErrors({ method: tr('savings.methodRequired') });
      return;
    }
    const requiresSlip = ['cash', 'bank_transfer'].includes(payForm.method);
    const slipError = validateSlipFile(slipFile, tr, { required: requiresSlip });
    if (slipError) {
      setPayErrors({ slip: slipError });
      return;
    }

    setPaySubmitting(true);
    try {
      const idempotencyKey = `pay-${payingDue._id}-${Date.now()}`;
      const body = new FormData();
      body.append('method', payForm.method);
      body.append('amount', String(required / 100));
      if (payForm.providerRef) body.append('providerRef', payForm.providerRef);
      if (payForm.senderNumber) body.append('senderNumber', payForm.senderNumber);
      if (payForm.bankName) body.append('bankName', payForm.bankName);
      if (payForm.note) body.append('note', payForm.note);
      if (slipFile) body.append('slip', slipFile);

      const endpoint = payingDue.kind === 'monthly'
        ? '/savings/my/months/' + payingDue.period + '/pay'
        : '/savings/dues/' + payingDue._id + '/pay';

      await apiUpload(endpoint, body, {
        headers: { 'idempotency-key': idempotencyKey },
      });

      toast.success(tr('savings.paymentSubmitted'));
      closePayModal();
      reload();
    } catch (requestError) {
      const message = requestError?.details?.requiredAmount
        ? tr('savings.fullPaymentRequired', { amount: formatMoney(requestError.details.requiredAmount) })
        : requestError?.message || tr('error.generic');
      setPayErrors({ submit: message });
    } finally {
      setPaySubmitting(false);
    }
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

  const dues = data?.items || [];
  const meta = data?.meta || { total: 0, pages: 1 };
  const monthly = data?.monthly;
  const monthlyPeriods = monthly?.periods || [];
  const monthlySummary = monthly?.summary;

  return (
    <AppShell>
      <SearchParamSync onChange={applyUrlSearch} />

      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <PageHeader
          title={tr('savings.myDuesTitle')}
          subtitle={tr('savings.myDuesSubtitle')}
        />
      </div>

      {/* ── Computed Monthly Savings Panel ── */}
      <div className="mb-6 rounded-2xl border border-amber-200 bg-amber-50 p-4 shadow-xs">
        <div className="mb-4 grid gap-4 sm:grid-cols-4">
          <div className="sm:col-span-2">
            <p className="font-semibold text-amber-900">{tr('savings.monthlySavings')}</p>
            <p className="text-sm text-amber-700 mt-1">{tr('savings.monthlySavingsSubtitle')}</p>
          </div>
          <div className="text-right sm:text-left">
            <p className="font-semibold text-amber-900">{tr('savings.unpaidMonths')}: {monthlySummary?.unpaidCount || 0}</p>
            <p className="text-sm text-amber-700">{tr('savings.overdueMonths')}: {monthlySummary?.overdueCount || 0}</p>
          </div>
          <div className="sm:col-span-2">
            <p className="font-semibold text-amber-900">{tr('savings.payableAmount')}: {formatMoney(monthlySummary?.totalPaisa || 0)}</p>
            {monthlySummary?.deadline && (
              <p className="text-sm text-amber-700 mt-1">
                {tr('savings.payBefore', { date: formatDate(monthlySummary.deadline) })}
              </p>
            )}
            {monthlySummary?.overdueCount > 0 && monthlySummary?.lateFeePaisa > 0 && (
              <p className="text-sm text-rose-600 mt-1">
                {tr('savings.lateFeeWarning', { count: monthlySummary.overdueCount, amount: formatMoney(monthlySummary.lateFeePaisa) })}
              </p>
            )}
          </div>
        </div>

        {monthlyPeriods.length > 0 && (
          <div className="mb-6 rounded-2xl border border-amber-200 bg-amber-50 p-4 shadow-xs">
            <h3 className="font-semibold text-amber-900 mb-3">{tr('savings.unpaidMonths')}</h3>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-amber-200/50 text-sm">
                <thead className="bg-amber-100/50">
                  <tr>
                    <th className="th px-3 py-2">{tr('savings.period')}</th>
                    <th className="th px-3 py-2 text-right">{tr('savings.principal')}</th>
                    <th className="th px-3 py-2 text-right">{tr('savings.lateFee')}</th>
                    <th className="th px-3 py-2 text-right">{tr('savings.totalDue')}</th>
                    <th className="th px-3 py-2">{tr('savings.dueDate')}</th>
                    <th className="th px-3 py-2">{tr('savings.status')}</th>
                    <th className="th px-3 py-2">{tr('savings.currentMonth')}</th>
                    <th className="th px-3 py-2 text-right">{tr('members.actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-amber-200/50">
                  {monthlyPeriods.map((period) => (
                    <tr key={period.period} className="hover:bg-amber-50/50">
                      <td className="px-3 py-2 text-xs text-amber-900 font-mono">{period.period}</td>
                      <td className="px-3 py-2 text-right font-mono">{formatMoney(period.principalPaisa)}</td>
                      <td className="px-3 py-2 text-right font-mono text-rose-600">{formatMoney(period.lateFeePaisa)}</td>
                      <td className="px-3 py-2 text-right font-mono font-bold text-amber-900">{formatMoney(period.totalPaisa)}</td>
                      <td className="px-3 py-2 text-xs text-amber-700">{formatDate(period.dueDate)}</td>
                      <td className="px-3 py-2">
                        <span className={`inline-flex items-center px-2 py-1 rounded-full text-[10px] font-semibold ${
                          period.status === 'overdue' ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-700'
                        }`}>
                          {period.isCurrentPeriod && (
                            <span className="mr-1">{tr('savings.currentMonth')}</span>
                          )}
                          {tr(`savings.${period.status}`)}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right">
                        {(period.status === 'due' || period.status === 'overdue') && !period.pendingPayment && (
                          <button
                            type="button"
                            className="btn-primary text-xs px-3 py-1.5"
                            onClick={() => openPay({ ...period, kind: 'monthly', dueNo: period.period, totalDuePaisa: period.totalPaisa })}
                          >
                            {tr('savings.pay')}
                          </button>
                        )}
                        {(period.status === 'due' || period.status === 'overdue') && period.pendingPayment && (
                          <span className="text-xs text-amber-600">{tr('savings.pendingReview')}</span>
                        )}
                        {period.status === 'paid' && (
                          <span className="text-xs text-emerald-600">{tr('savings.monthlyPaid')}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {monthlyPeriods.length > 0 ? (
              <div className="mb-6 rounded-2xl border border-amber-200 bg-amber-50 p-4 shadow-xs">
                <h3 className="font-semibold text-amber-900 mb-3">{tr('savings.unpaidMonths')}</h3>
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-amber-200/50 text-sm">
                    <thead className="bg-amber-100/50">
                      <tr>
                        <th className="th px-3 py-2">{tr('savings.period')}</th>
                        <th className="th px-3 py-2 text-right">{tr('savings.principal')}</th>
                        <th className="th px-3 py-2 text-right">{tr('savings.lateFee')}</th>
                        <th className="th px-3 py-2 text-right">{tr('savings.totalDue')}</th>
                        <th className="th px-3 py-2">{tr('savings.dueDate')}</th>
                        <th className="th px-3 py-2">{tr('savings.status')}</th>
                        <th className="th px-3 py-2">{tr('savings.currentMonth')}</th>
                        <th className="th px-3 py-2 text-right">{tr('members.actions')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-amber-200/50">
                      {monthlyPeriods.map((period) => (
                        <tr key={period.period} className="hover:bg-amber-50/50">
                          <td className="px-3 py-2 text-xs text-amber-900 font-mono">{period.period}</td>
                          <td className="px-3 py-2 text-right font-mono">{formatMoney(period.principalPaisa)}</td>
                          <td className="px-3 py-2 text-right font-mono text-rose-600">{formatMoney(period.lateFeePaisa)}</td>
                          <td className="px-3 py-2 text-right font-mono font-bold text-amber-900">{formatMoney(period.totalPaisa)}</td>
                          <td className="px-3 py-2 text-xs text-amber-700">{formatDate(period.dueDate)}</td>
                          <td className="px-3 py-2">
                            <span className={`inline-flex items-center px-2 py-1 rounded-full text-[10px] font-semibold ${
                              period.status === 'overdue' ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-700'
                            }`}>
                              {period.isCurrentPeriod && (
                                <span className="mr-1">{tr('savings.currentMonth')}</span>
                              )}
                              {tr(`savings.${period.status}`)}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-right">
                            {(period.status === 'due' || period.status === 'overdue') && !period.pendingPayment && (
                              <button
                                type="button"
                                className="btn-primary text-xs px-3 py-1.5"
                                onClick={() => openPay({ ...period, kind: 'monthly', dueNo: period.period, totalDuePaisa: period.totalPaisa })}
                              >
                                {tr('savings.pay')}
                              </button>
                            )}
                            {(period.status === 'due' || period.status === 'overdue') && period.pendingPayment && (
                              <span className="text-xs text-amber-600">{tr('savings.pendingReview')}</span>
                            )}
                            {period.status === 'paid' && (
                              <span className="text-xs text-emerald-600">{tr('savings.monthlyPaid')}</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : null}

      <div className="mb-6 rounded-2xl border border-brand-200/80 bg-white p-4 shadow-xs">
        <form onSubmit={handleSearch} className="space-y-3">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex-1">
              <SearchInput
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={tr('savings.searchPlaceholder')}
                className="w-full"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <Select
              label={tr('savings.type')}
              value={typeFilter}
              onChange={(e) => { setTypeFilter(e.target.value); setPage(1); }}
              options={SAVINGS_TYPES}
            />
            <Select
              label={tr('savings.status')}
              value={statusFilter}
              onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}
              options={DUE_STATUSES}
            />
            <Input
              label={tr('savings.period')}
              placeholder="YYYY-MM"
              value={periodFilter}
              onChange={(e) => { setPeriodFilter(e.target.value); setPage(1); }}
            />
          </div>
        </form>
      </div>

      {loading ? (
        <div className="flex flex-col items-center justify-center p-16">
          <LoadingSpinner size="lg" />
          <p className="mt-3 text-xs font-medium text-brand-500">{tr('common.loading')}</p>
        </div>
      ) : error ? (
        <EmptyState icon="alert" title={tr('common.error')} description={error} className="p-12" />
      ) : dues.length === 0 && monthlyPeriods.length === 0 ? (
        <EmptyState icon="target" title={tr('savings.noMonthlyDues')} description={tr('savings.noMonthlyDuesDesc')} className="p-12" />
      ) : (
        <div>
          {dues.length > 0 && (
            <div className="overflow-hidden rounded-2xl border border-brand-200/80 bg-white shadow-xs">
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-brand-200/70 text-left text-sm">
                  <thead className="bg-[#FAF7F2] text-[11px] font-bold uppercase tracking-wider text-brand-600">
                    <tr>
                      <th className="px-5 py-3">{tr('savings.dueNo')}</th>
                      <th className="px-4 py-3">{tr('savings.period')}</th>
                      <th className="px-4 py-3">{tr('savings.type')}</th>
                      <th className="px-5 py-3 text-right">{tr('savings.principal')}</th>
                      <th className="px-5 py-3 text-right">{tr('savings.lateFee')}</th>
                      <th className="px-5 py-3 text-right">{tr('savings.totalDue')}</th>
                      <th className="px-4 py-3">{tr('savings.dueDate')}</th>
                      <th className="px-4 py-3">{tr('savings.status')}</th>
                      <th className="px-5 py-3 text-right">{tr('members.actions')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-brand-100/80 bg-white">
                    {dues.map((due) => (
                      <tr key={due._id} className="transition-colors hover:bg-brand-50/40">
                        <td className="whitespace-nowrap px-5 py-3 font-mono text-xs font-semibold text-brand-900 bg-brand-50 px-2 py-1 rounded-md border border-brand-200/50">
                          {due.dueNo || '—'}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-xs text-brand-700">{due.period}</td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold capitalize ${
                            due.savingsType === 'monthly' ? 'bg-blue-50 text-blue-700' :
                            due.savingsType === 'half_yearly' ? 'bg-purple-50 text-purple-700' :
                            'bg-amber-50 text-amber-700'
                          }`}>
                            {tr(`savings.${due.savingsType}`)}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-5 py-3 text-right font-mono text-sm">{formatMoney(due.principalPaisa)}</td>
                        <td className="whitespace-nowrap px-5 py-3 text-right font-mono text-sm text-rose-600">{formatMoney(due.lateFeePaisa)}</td>
                        <td className="whitespace-nowrap px-5 py-3 text-right font-mono text-sm font-bold text-brand-900">{formatMoney(due.totalDuePaisa)}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-xs text-brand-700">{formatDate(due.dueDate)}</td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <StatusBadge status={due.status} />
                        </td>
                        <td className="whitespace-nowrap px-5 py-3 text-right">
                          <div className="flex items-center justify-end gap-1">
                            {(due.status === 'due' || due.status === 'overdue') && (
                              <button
                                type="button"
                                className="btn-primary text-xs px-3 py-1.5"
                                onClick={() => openPay({ ...due, kind: 'due', _id: due._id, dueNo: due.dueNo, totalDuePaisa: due.totalDuePaisa })}
                                aria-label={tr('savings.pay')}
                              >
                                {tr('savings.pay')}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
               </div>
               {/* <Pagination meta={meta} onPage={setPage} /> */}
             </div>
           </div>
         </div>
       )}

      <Modal isOpen={showPayModal} onClose={closePayModal} title={payingDue?.kind === 'monthly' ? tr('savings.payMonthTitle', { period: payingDue.period }) : tr('savings.payTitle')} size="md">
        <form onSubmit={handlePay} className="space-y-4">
          {payErrors.submit && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700">
              {payErrors.submit}
            </div>
          )}

          <p className="text-sm text-brand-600">
            {(() => {
              const title = payingDue?.kind === 'monthly' ? 'savings.payMonthTitle' : 'savings.payDueDetails';
              const dueNo = payingDue?.dueNo || payingDue?.period;
              const amount = payingDue ? formatMoney(payingDue.totalDuePaisa) : '';
              return tr(title, { dueNo, amount });
            })()}
          </p>

          <FormSection title={tr('savings.paymentDetails')}>
            <div className="space-y-3">
              <Select
                label={tr('savings.method')}
                value={payForm.method}
                onChange={(e) => setPayForm({ ...payForm, method: e.target.value })}
                error={payErrors.method}
                required
                options={[
                  { value: 'cash', label: tr('method.cash') },
                  { value: 'bkash', label: tr('method.bkash') },
                  { value: 'nagad', label: tr('method.nagad') },
                  { value: 'rocket', label: tr('method.rocket') },
                  { value: 'bank_transfer', label: tr('method.bank_transfer') },
                ]}
              />

              <Input
                label={tr('savings.amount')}
                type="number"
                value={payingDue ? (payingDue.totalDuePaisa / 100).toFixed(2) : ''}
                readOnly
              />

              <PaymentSlipField
                file={slipFile}
                onChange={(file) => {
                  setSlipFile(file);
                  setPayErrors((prev) => ({ ...prev, slip: '' }));
                }}
                error={payErrors.slip}
              />

              <Input
                label={tr('savings.reference')}
                value={payForm.providerRef}
                placeholder="e.g. TR998234"
                onChange={(e) => setPayForm({ ...payForm, providerRef: e.target.value })}
              />

              {['bkash', 'nagad', 'rocket'].includes(payForm.method) && (
                <Input
                  label={tr('savings.sender')}
                  value={payForm.senderNumber}
                  placeholder="017XXXXXXXX"
                  onChange={(e) => setPayForm({ ...payForm, senderNumber: e.target.value })}
                />
              )}

              {payForm.method === 'bank_transfer' && (
                <Input
                  label={tr('savings.bank')}
                  value={payForm.bankName}
                  placeholder="e.g. Sonali Bank, Dhaka Branch"
                  onChange={(e) => setPayForm({ ...payForm, bankName: e.target.value })}
                />
              )}

              <Input
                label={tr('savings.note')}
                value={payForm.note}
                placeholder="Optional remarks..."
                onChange={(e) => setPayForm({ ...payForm, note: e.target.value })}
              />
            </div>
          </FormSection>

          <FormActions>
            <Button type="button" variant="secondary" onClick={closePayModal}>
              {tr('common.cancel')}
            </Button>
            <Button type="submit" variant="primary" loading={paySubmitting} loadingLabel={tr('common.submitting')}>
              {tr('savings.pay')}
            </Button>
          </FormActions>
        </form>
      </Modal>
    </AppShell>
  );
}