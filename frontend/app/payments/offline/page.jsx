'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useAuthStore } from '@/lib/auth';
import { useLang } from '@/lib/useLang';
import { useApi, apiUpload, describeApiError } from '@/lib/useApi';
import { downloadFile } from '@/lib/download';
import AppShell from '@/components/layout/AppShell';
import PaymentSlipField, { validateSlipFile } from '@/components/payments/PaymentSlipField';
import { toast } from 'react-toastify';
import {
  Icon,
  Button,
  Input,
  Select,
  PageHeader,
  EmptyState,
  LoadingSpinner,
  formatMoney,
  formatDate,
  StatusBadge,
  Modal,
} from '@/components/ui/common';
import { FormSection, FormActions } from '@/components/ui/form';

const METHODS = [
  { value: 'cash', label: 'Cash' },
  { value: 'bank_transfer', label: 'Bank Transfer' },
];

export default function OfflinePaymentPage() {
  const { tr } = useLang();
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);

  const [mounted, setMounted] = useState(false);
  const [checking, setChecking] = useState(true);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [showSubmitModal, setShowSubmitModal] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState({ dueId: '', method: 'cash', providerRef: '', bankName: '', note: '' });
  const [slipFile, setSlipFile] = useState(null);
  const [formErrors, setFormErrors] = useState({});
  const [downloading, setDownloading] = useState('');

  const queryParams = useMemo(
    () => ({ page, limit: 15, search: search.trim() || undefined }),
    [page, search],
  );

  const { data, loading, error, reload } = useApi('/savings/my/payments', queryParams, {
    enabled: isAuthenticated,
  });

  const { data: duesData } = useApi('/savings/my/dues', { page: 1, limit: 100, status: 'due,overdue' }, {
    enabled: isAuthenticated,
  });

  useEffect(() => {
    setMounted(true);
    let active = true;
    Promise.resolve().then(() => { if (active) setChecking(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (mounted && !checking && !isAuthenticated) window.location.href = '/login';
  }, [mounted, checking, isAuthenticated]);

  const openSubmit = () => {
    setForm({ dueId: '', method: 'cash', providerRef: '', bankName: '', note: '' });
    setSlipFile(null);
    setFormErrors({});
    setShowSubmitModal(true);
  };

  const closeSubmitModal = () => {
    setShowSubmitModal(false);
    setSlipFile(null);
    setFormErrors({});
  };

  const dues = duesData?.items || [];
  const selectedDue = dues.find((due) => due._id === form.dueId) || null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormErrors({});

    if (!form.dueId || !selectedDue) {
      setFormErrors({ dueId: tr('payments.dueRequired') });
      return;
    }
    if (!form.method) {
      setFormErrors({ method: tr('payments.methodRequired') });
      return;
    }
    if (!form.providerRef?.trim()) {
      setFormErrors({ providerRef: tr('payments.referenceRequired') });
      return;
    }
    const slipError = validateSlipFile(slipFile, tr);
    if (slipError) {
      setFormErrors({ slip: slipError });
      return;
    }

    setSubmitting(true);
    try {
      const body = new FormData();
      body.append('dueId', form.dueId);
      body.append('method', form.method);
      body.append('amount', String(selectedDue.totalDuePaisa / 100));
      body.append('providerRef', form.providerRef.trim());
      if (form.bankName) body.append('bankName', form.bankName);
      if (form.note) body.append('note', form.note);
      if (slipFile) body.append('slip', slipFile);

      await apiUpload('/savings/payments/offline', body, {
        headers: { 'idempotency-key': `offline-${form.dueId}-${Date.now()}` },
      });

      toast.success(tr('payments.slipSubmitted'));
      closeSubmitModal();
      reload();
    } catch (requestError) {
      setFormErrors({ submit: describeApiError(requestError) });
    } finally {
      setSubmitting(false);
    }
  };

  const download = async (payment, kind) => {
    if (downloading) return;
    setDownloading(`${payment._id}-${kind}`);
    try {
      if (kind === 'receipt') {
        await downloadFile(`/api/savings/payments/${payment._id}/receipt`, `receipt-${payment.receiptNo || payment.paymentNo}.pdf`);
      } else {
        await downloadFile(`/api/savings/payments/${payment._id}/slip`, `slip-${payment.paymentNo}.pdf`);
      }
    } catch {
      toast.error(tr('payments.downloadFailed'));
    } finally {
      setDownloading('');
    }
  };

  if (!mounted || checking) {
    return <AppShell><div className="flex min-h-[60vh] items-center justify-center"><LoadingSpinner size="lg" /></div></AppShell>;
  }
  if (!isAuthenticated) return null;

  const slips = data?.items || [];

  return (
    <AppShell>
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <PageHeader
          title={tr('payments.offlineTitle')}
          subtitle={tr('payments.offlineSubtitle')}
        />
        <Button variant="primary" onClick={openSubmit} className="shadow-sm">
          <Icon name="plus" className="mr-1.5 h-4 w-4" />
          {tr('payments.submitSlip')}
        </Button>
      </div>

      <div className="mb-5">
        <Input
          value={search}
          onChange={(event) => { setSearch(event.target.value); setPage(1); }}
          placeholder={tr('common.search')}
          aria-label={tr('common.search')}
        />
      </div>

      {loading ? (
        <div className="flex flex-col items-center justify-center p-16">
          <LoadingSpinner size="lg" />
          <p className="mt-3 text-xs font-medium text-brand-500">{tr('common.loading')}</p>
        </div>
      ) : error ? (
        <EmptyState icon="alert" title={tr('common.error')} description={error} className="p-12" />
      ) : slips.length === 0 ? (
        <EmptyState icon="upload" title={tr('payments.noSlips')} description={tr('payments.noSlipsDesc')} className="p-16" />
      ) : (
        <div className="overflow-hidden rounded-2xl border border-brand-200/80 bg-white shadow-xs">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-brand-200/70 text-left text-sm">
              <thead className="bg-[#FAF7F2] text-[11px] font-bold uppercase tracking-wider text-brand-600">
                <tr>
                  <th className="px-5 py-3">{tr('payments.slipNo')}</th>
                  <th className="px-4 py-3">{tr('payments.due')}</th>
                  <th className="px-4 py-3">{tr('payments.method')}</th>
                  <th className="px-5 py-3 text-right">{tr('payments.amount')}</th>
                  <th className="px-4 py-3">{tr('payments.reference')}</th>
                  <th className="px-4 py-3">{tr('payments.status')}</th>
                  <th className="px-4 py-3">{tr('payments.submittedAt')}</th>
                  <th className="px-5 py-3 text-right">{tr('common.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-100/80 bg-white">
                {slips.map((slip) => (
                  <tr key={slip._id} className="transition-colors hover:bg-brand-50/40">
                    <td className="whitespace-nowrap px-5 py-3 font-mono text-xs font-semibold text-brand-900">
                      {slip.paymentNo || '—'}
                    </td>
                    <td className="px-4 py-3 text-xs text-brand-700">
                      {slip.savingsDue ? `${slip.savingsDue.dueNo} (${slip.savingsDue.period})` : '—'}
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-semibold text-brand-700">
                        {tr(`method.${slip.method}`)}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-5 py-3 text-right font-mono text-sm">{formatMoney(slip.amountPaisa)}</td>
                    <td className="px-4 py-3 font-mono text-xs text-brand-600">{slip.providerRef || '—'}</td>
                    <td className="px-4 py-3"><StatusBadge status={slip.status} /></td>
                    <td className="px-4 py-3 text-xs text-brand-700">{formatDate(slip.paidAt || slip.createdAt)}</td>
                    <td className="whitespace-nowrap px-5 py-3 text-right">
                      <div className="flex items-center justify-end gap-1">
                        {slip.slipUrl && (
                          <button
                            type="button"
                            className="btn-icon h-8 w-8 text-brand-500 hover:bg-brand-100"
                            onClick={() => download(slip, 'slip')}
                            disabled={downloading === `${slip._id}-slip`}
                            title={tr('payments.downloadSlip')}
                            aria-label={tr('payments.downloadSlip')}
                          >
                            <Icon name="fileText" className="h-4 w-4" />
                          </button>
                        )}
                        {slip.status === 'confirmed' && (
                          <button
                            type="button"
                            className="btn-icon h-8 w-8 text-emerald-600 hover:bg-emerald-50"
                            onClick={() => download(slip, 'receipt')}
                            disabled={downloading === `${slip._id}-receipt`}
                            title={tr('payments.downloadReceipt')}
                            aria-label={tr('payments.downloadReceipt')}
                          >
                            <Icon name="download" className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal isOpen={showSubmitModal} onClose={closeSubmitModal} title={tr('payments.submitSlip')} size="md">
        <form onSubmit={handleSubmit} className="space-y-4">
          {formErrors.submit && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700">
              {formErrors.submit}
            </div>
          )}

          <FormSection title={tr('payments.slipDetails')}>
            <div className="space-y-3">
              <Select
                label={tr('payments.due')}
                value={form.dueId}
                onChange={(event) => setForm({ ...form, dueId: event.target.value })}
                error={formErrors.dueId}
                required
                options={[
                  { value: '', label: tr('payments.selectDue') },
                  ...dues.map((due) => ({
                    value: due._id,
                    label: `${due.dueNo} · ${due.period} · ${formatMoney(due.totalDuePaisa)}`,
                  })),
                ]}
              />

              <Select
                label={tr('payments.method')}
                value={form.method}
                onChange={(event) => setForm({ ...form, method: event.target.value })}
                error={formErrors.method}
                required
                options={METHODS}
              />

              <Input
                label={tr('payments.amount')}
                value={selectedDue ? (selectedDue.totalDuePaisa / 100).toFixed(2) : ''}
                readOnly
              />

              <Input
                label={tr('payments.reference')}
                value={form.providerRef}
                placeholder="Deposit slip number, bank reference"
                onChange={(event) => setForm({ ...form, providerRef: event.target.value })}
                error={formErrors.providerRef}
                required
              />

              {form.method === 'bank_transfer' && (
                <Input
                  label={tr('payments.bank')}
                  value={form.bankName}
                  placeholder="e.g. Sonali Bank, Dhaka Branch"
                  onChange={(event) => setForm({ ...form, bankName: event.target.value })}
                />
              )}

              <PaymentSlipField
                file={slipFile}
                onChange={(file) => {
                  setSlipFile(file);
                  setFormErrors((prev) => ({ ...prev, slip: '' }));
                }}
                error={formErrors.slip}
              />

              <Input
                label={tr('payments.note')}
                value={form.note}
                placeholder="Optional remarks..."
                onChange={(event) => setForm({ ...form, note: event.target.value })}
                multiline
                rows={3}
              />
            </div>
          </FormSection>

          <FormActions>
            <Button type="button" variant="secondary" onClick={closeSubmitModal}>
              {tr('common.cancel')}
            </Button>
            <Button type="submit" variant="primary" loading={submitting} loadingLabel={tr('common.submitting')}>
              {tr('payments.submitSlip')}
            </Button>
          </FormActions>
        </form>
      </Modal>
    </AppShell>
  );
}
