'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { toast } from 'react-toastify';
import { useLang } from '@/lib/useLang';
import { apiPatch } from '@/lib/useApi';
import {
  Button,
  LoadingSpinner,
  Input,
  Alert,
  Select,
  Badge,
  Icon,
  Table,
  TableHeader,
  TableRow,
  TableCell,
  TableBody,
  formatDate,
} from '@/components/ui/common';

export function SavingsConfigSection({
  form,
  setForm,
  submitting,
  setSubmitting,
  formError,
  setFormError,
  loading,
  error,
  reload,
  canManage,
  canConfigureRates,
  configHistory = [],
  historyLoading = false,
  fetchConfigHistory,
}) {
  const { tr } = useLang();
  const [isModalOpen, setIsModalOpen] = useState(false);

  const currentYear = new Date().getFullYear();

  const safeHistory = useMemo(
    () => (Array.isArray(configHistory) ? configHistory : []),
    [configHistory]
  );

  const existingYears = useMemo(
    () => new Set(safeHistory.map((item) => Number(item.year)).filter(Boolean)),
    [safeHistory]
  );

  const sortedHistory = useMemo(
    () => [...safeHistory].sort((a, b) => Number(b.year) - Number(a.year)),
    [safeHistory]
  );

  const activeConfig = useMemo(
    () => sortedHistory.find((item) => item.status === 'active') || sortedHistory[0] || null,
    [sortedHistory]
  );

  const availableYears = useMemo(() => {
    const historyYears = Array.from(existingYears);
    const startYear =
      historyYears.length > 0 ? Math.min(...historyYears, currentYear) : currentYear;
    const endYear =
      historyYears.length > 0 ? Math.max(...historyYears, currentYear) + 2 : currentYear + 2;

    const list = [];
    for (let y = startYear; y <= endYear; y += 1) {
      if (!existingYears.has(y)) {
        list.push(String(y));
      }
    }
    return list;
  }, [existingYears, currentYear]);

  useEffect(() => {
    if (!isModalOpen) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !submitting) {
        setFormError('');
        setIsModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isModalOpen, submitting, setFormError]);

  if (!canManage) return null;

  const openAddModal = () => {
    if (!canConfigureRates) return;
    setFormError('');

    const maxExistingYear =
      sortedHistory.length > 0 ? Number(sortedHistory[0].year) : currentYear - 1;
    const defaultNextYear =
      availableYears.find((y) => Number(y) > maxExistingYear) ||
      availableYears[0] ||
      String(currentYear);

    setForm((prev) => ({
      ...prev,
      year: defaultNextYear,
      monthlyPrincipal: activeConfig
        ? String(Number(activeConfig.monthlyPrincipalPaisa || 0) / 100)
        : '',
      halfYearlyPrincipal: activeConfig
        ? String(Number(activeConfig.halfYearlyPrincipalPaisa || 0) / 100)
        : '',
      monthlyDueDay: activeConfig ? String(activeConfig.monthlyDueDay ?? '') : '',
      lateFeePercent: activeConfig ? String(activeConfig.lateFeePercent ?? '') : '',
    }));

    setIsModalOpen(true);
  };

  const closeAddModal = () => {
    if (submitting) return;
    setFormError('');
    setIsModalOpen(false);
  };

  const update = (key) => (event) => {
    setFormError('');
    setForm((prev) => ({ ...prev, [key]: event.target.value }));
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (submitting || !canConfigureRates) return;
    setFormError('');

    const year = Number(form.year);
    const monthly = Number(form.monthlyPrincipal);
    const halfYearly = Number(form.halfYearlyPrincipal);
    const dueDay = Number(form.monthlyDueDay);
    const lateFee = Number(form.lateFeePercent);

    if (!Number.isInteger(year) || year < 2000 || year > currentYear + 10) {
      setFormError(tr('savings.configYearHint') || 'Please select a valid year.');
      return;
    }

    if (existingYears.has(year)) {
      setFormError(
        tr('savings.configYearExists') ||
          `Rules for ${year} already exist and cannot be overwritten. Add rules for a new year instead.`
      );
      return;
    }

    if (
      !Number.isFinite(monthly) ||
      monthly <= 0 ||
      !Number.isFinite(halfYearly) ||
      halfYearly <= 0
    ) {
      setFormError(tr('error.validation'));
      return;
    }

    if (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 28) {
      setFormError(tr('savings.dueDayHint'));
      return;
    }

    if (!Number.isFinite(lateFee) || lateFee < 0 || lateFee > 100) {
      setFormError(tr('error.validation'));
      return;
    }

    setSubmitting(true);
    try {
      await apiPatch('/savings/settings', {
        year,
        monthlyPrincipalPaisa: Math.round(monthly * 100),
        halfYearlyPrincipalPaisa: Math.round(halfYearly * 100),
        monthlyDueDay: dueDay,
        lateFeePercent: lateFee,
      });

      toast.success(tr('savings.configSaved'));
      setIsModalOpen(false);

      if (typeof reload === 'function') {
        await reload({ quiet: true });
      }
      if (typeof fetchConfigHistory === 'function') {
        await fetchConfigHistory();
      }
    } catch (submitError) {
      if (submitError?.response?.status === 409) {
        setFormError(
          tr('savings.configYearExists') ||
            `Rules for ${year} already exist and cannot be overwritten. Add rules for a new year instead.`
        );
      } else {
        setFormError(
          submitError?.response?.data?.message || submitError?.message || tr('error.generic')
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  const formatTaka = (paisa) =>
    `৳ ${(Number(paisa || 0) / 100).toLocaleString('en-BD', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    })}`;

  if (loading) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <LoadingSpinner size="lg" />
      </div>
    );
  }

  if (error) {
    return (
      <Alert variant="danger" title={tr('common.error')}>
        <div className="flex flex-wrap items-center gap-3">
          <span>{error}</span>
          {typeof reload === 'function' && (
            <Button type="button" variant="secondary" onClick={() => reload()}>
              {tr('common.retry')}
            </Button>
          )}
        </div>
      </Alert>
    );
  }

  return (
    <div className="space-y-6">
      {/* Currently Active Rule Highlight Summary */}
      {activeConfig && (
        <div className="overflow-hidden rounded-2xl border border-brand-200/90 bg-gradient-to-br from-white via-brand-50/30 to-emerald-50/30 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-brand-100/80 px-6 py-4">
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-brand-700 text-white shadow-xs">
                <Icon name="settings" className="h-4 w-4" />
              </span>
              <div>
                <div className="flex items-center gap-2">
                  <h4 className="text-sm font-bold text-brand-950">
                    {tr('savings.accounts.activeConfig') || 'Active Savings Rules'}
                  </h4>
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 font-mono text-xs font-bold text-emerald-700">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                    {activeConfig.year}
                  </span>
                </div>
                <p className="text-xs text-brand-500">
                  {tr('savings.configHistorySubtitle')}
                </p>
              </div>
            </div>

            {canConfigureRates && (
              <Button
                type="button"
                onClick={openAddModal}
                disabled={availableYears.length === 0}
                className="shadow-xs"
              >
                + {tr('savings.addNewRules') || 'Add New Rules'}
              </Button>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3.5 p-5 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-brand-200/70 bg-white/90 p-4 shadow-2xs transition hover:border-brand-300">
              <p className="text-[11px] font-bold uppercase tracking-wider text-brand-500">
                {tr('savings.configMonthlyPrincipal')}
              </p>
              <p className="mt-1.5 font-mono text-xl font-extrabold text-brand-950">
                {formatTaka(activeConfig.monthlyPrincipalPaisa)}
              </p>
              <p className="mt-0.5 text-[11px] text-brand-400">{tr('savings.monthly')}</p>
            </div>

            <div className="rounded-xl border border-brand-200/70 bg-white/90 p-4 shadow-2xs transition hover:border-brand-300">
              <p className="text-[11px] font-bold uppercase tracking-wider text-brand-500">
                {tr('savings.configHalfYearlyPrincipal')}
              </p>
              <p className="mt-1.5 font-mono text-xl font-extrabold text-brand-950">
                {formatTaka(activeConfig.halfYearlyPrincipalPaisa)}
              </p>
              <p className="mt-0.5 text-[11px] text-brand-400">{tr('savings.halfYearly')}</p>
            </div>

            <div className="rounded-xl border border-brand-200/70 bg-white/90 p-4 shadow-2xs transition hover:border-brand-300">
              <p className="text-[11px] font-bold uppercase tracking-wider text-brand-500">
                {tr('savings.configDueDay')}
              </p>
              <p className="mt-1.5 font-mono text-xl font-extrabold text-brand-950">
                {activeConfig.monthlyDueDay}
              </p>
              <p className="mt-0.5 text-[11px] text-brand-400">{tr('savings.dueDayHint')}</p>
            </div>

            <div className="rounded-xl border border-brand-200/70 bg-white/90 p-4 shadow-2xs transition hover:border-brand-300">
              <p className="text-[11px] font-bold uppercase tracking-wider text-brand-500">
                {tr('savings.configLateFee')}
              </p>
              <p className="mt-1.5 font-mono text-xl font-extrabold text-amber-700">
                {activeConfig.lateFeePercent}%
              </p>
              <p className="mt-0.5 text-[11px] text-brand-400">{tr('savings.lateFeeHint')}</p>
            </div>
          </div>
        </div>
      )}

      {/* Rules History Table Card */}
      <div className="overflow-hidden rounded-2xl border border-brand-200/90 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-brand-100 bg-brand-50/40 px-6 py-4">
          <div>
            <h3 className="text-base font-bold text-brand-950">{tr('savings.configTitle')}</h3>
            <p className="mt-0.5 text-xs text-brand-500">{tr('savings.configHistorySubtitle')}</p>
          </div>

          {!activeConfig && canConfigureRates && (
            <Button
              type="button"
              onClick={openAddModal}
              disabled={availableYears.length === 0}
            >
              + {tr('savings.addNewRules') || 'Add New Rules'}
            </Button>
          )}
        </div>

        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow className="border-b border-brand-200/70 bg-brand-50/50">
                <TableCell className="py-3.5 text-[11px] font-bold uppercase tracking-wider text-brand-600">
                  {tr('savings.configYear')}
                </TableCell>
                <TableCell className="py-3.5 text-[11px] font-bold uppercase tracking-wider text-brand-600">
                  {tr('savings.configMonthlyPrincipal')}
                </TableCell>
                <TableCell className="py-3.5 text-[11px] font-bold uppercase tracking-wider text-brand-600">
                  {tr('savings.configHalfYearlyPrincipal')}
                </TableCell>
                <TableCell className="py-3.5 text-[11px] font-bold uppercase tracking-wider text-brand-600">
                  {tr('savings.configDueDay')}
                </TableCell>
                <TableCell className="py-3.5 text-[11px] font-bold uppercase tracking-wider text-brand-600">
                  {tr('savings.configLateFee')}
                </TableCell>
                <TableCell className="py-3.5 text-[11px] font-bold uppercase tracking-wider text-brand-600">
                  {tr('savings.configStatus')}
                </TableCell>
                <TableCell className="py-3.5 text-[11px] font-bold uppercase tracking-wider text-brand-600">
                  {tr('savings.configEffectiveDate')}
                </TableCell>
                <TableCell className="py-3.5 text-[11px] font-bold uppercase tracking-wider text-brand-600">
                  {tr('savings.configDeactivatedAt')}
                </TableCell>
              </TableRow>
            </TableHeader>
            <TableBody>
              {historyLoading ? (
                <TableRow>
                  <TableCell colSpan={8} className="py-12 text-center">
                    <div className="inline-flex items-center gap-2.5 text-xs font-medium text-brand-500">
                      <LoadingSpinner size="sm" />
                      <span>{tr('common.loading')}</span>
                    </div>
                  </TableCell>
                </TableRow>
              ) : sortedHistory.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="py-12 text-center">
                    <p className="text-sm font-medium text-brand-600">
                      {tr('common.noData') || 'No savings rules configured yet'}
                    </p>
                  </TableCell>
                </TableRow>
              ) : (
                sortedHistory.map((config) => {
                  const isActive = config.status === 'active';
                  return (
                    <TableRow
                      key={config._id || config.year}
                      className={`border-b border-brand-100/80 transition-colors last:border-0 hover:bg-brand-50/50 ${
                        isActive ? 'bg-emerald-50/35' : ''
                      }`}
                    >
                      <TableCell className="py-3.5">
                        <div className="flex items-center gap-2">
                          <span
                            className={`h-2 w-2 rounded-full ${
                              isActive ? 'bg-emerald-500' : 'bg-brand-300'
                            }`}
                          />
                          <span className="font-mono text-sm font-bold text-brand-950">
                            {config.year}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell className="py-3.5 font-mono text-sm font-semibold text-brand-900">
                        {formatTaka(config.monthlyPrincipalPaisa)}
                      </TableCell>
                      <TableCell className="py-3.5 font-mono text-sm font-semibold text-brand-900">
                        {formatTaka(config.halfYearlyPrincipalPaisa)}
                      </TableCell>
                      <TableCell className="py-3.5 font-mono text-sm text-brand-700">
                        {config.monthlyDueDay}
                      </TableCell>
                      <TableCell className="py-3.5 font-mono text-sm text-brand-700">
                        {config.lateFeePercent}%
                      </TableCell>
                      <TableCell className="py-3.5">
                        <Badge variant={isActive ? 'success' : 'neutral'}>
                          {isActive ? tr('savings.active') : tr('savings.inactive')}
                        </Badge>
                      </TableCell>
                      <TableCell className="py-3.5 font-mono text-xs text-brand-600">
                        {config.createdAt ? formatDate(config.createdAt) : '—'}
                      </TableCell>
                      <TableCell className="py-3.5 font-mono text-xs text-brand-600">
                        {config.deactivatedAt ? formatDate(config.deactivatedAt) : '—'}
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
      </div>

      {/* Add New Rules Modal */}
      {isModalOpen && canConfigureRates && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-brand-950/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeAddModal();
          }}
        >
          <div className="w-full max-w-xl overflow-hidden rounded-2xl border border-brand-200 bg-white shadow-2xl">
            <div className="flex items-start justify-between gap-4 border-b border-brand-100 bg-gradient-to-r from-brand-50/80 to-white px-6 py-4">
              <div className="flex items-start gap-3">
                <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-700 text-white shadow-xs">
                  <Icon name="plus" className="h-4 w-4" />
                </span>
                <div>
                  <h4 className="text-base font-bold text-brand-950">
                    {tr('savings.addNewRules') || 'Add New Rules'}
                  </h4>
                  <p className="mt-0.5 text-xs text-brand-500">
                    {tr('savings.addNewRulesSubtitle') ||
                      'Create rules for a new year. Previous active rules will automatically be deactivated.'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeAddModal}
                disabled={submitting}
                className="rounded-lg p-1.5 text-brand-400 transition hover:bg-brand-100 hover:text-brand-800"
                aria-label="Close"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-5 p-6">
              <div className="flex items-start gap-2.5 rounded-xl border border-amber-200/90 bg-amber-50/80 px-4 py-3 text-xs leading-relaxed text-amber-900">
                <span className="mt-0.5 font-bold text-amber-600">!</span>
                <span>
                  {tr('savings.newRuleLockNotice') ||
                    'Once saved, rules for this year cannot be modified, and previous active rules will automatically become inactive.'}
                </span>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2 rounded-xl border border-brand-100 bg-brand-50/40 p-3.5">
                  <label
                    htmlFor="modal-config-year"
                    className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-brand-700"
                  >
                    {tr('savings.configYear')}
                  </label>
                  <Select
                    id="modal-config-year"
                    value={String(form.year || '')}
                    onChange={update('year')}
                    options={availableYears.map((y) => ({ value: y, label: y }))}
                    disabled={submitting}
                  />
                </div>

                <Input
                  label={tr('savings.monthlyPrincipal')}
                  type="number"
                  min="1"
                  step="0.01"
                  inputMode="decimal"
                  value={form.monthlyPrincipal}
                  onChange={update('monthlyPrincipal')}
                  hint={tr('savings.principalHint')}
                  disabled={submitting}
                  required
                />
                <Input
                  label={tr('savings.halfYearlyPrincipal')}
                  type="number"
                  min="1"
                  step="0.01"
                  inputMode="decimal"
                  value={form.halfYearlyPrincipal}
                  onChange={update('halfYearlyPrincipal')}
                  hint={tr('savings.principalHint')}
                  disabled={submitting}
                  required
                />
                <Input
                  label={tr('savings.monthlyDueDay')}
                  type="number"
                  min="1"
                  max="28"
                  step="1"
                  inputMode="numeric"
                  value={form.monthlyDueDay}
                  onChange={update('monthlyDueDay')}
                  hint={tr('savings.dueDayHint')}
                  disabled={submitting}
                  required
                />
                <Input
                  label={tr('savings.lateFeePercent')}
                  type="number"
                  min="0"
                  max="100"
                  step="0.01"
                  inputMode="decimal"
                  value={form.lateFeePercent}
                  onChange={update('lateFeePercent')}
                  hint={tr('savings.lateFeeHint')}
                  disabled={submitting}
                  required
                />
              </div>

              {formError && (
                <div
                  className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700"
                  role="alert"
                >
                  {formError}
                </div>
              )}

              <div className="flex items-center justify-end gap-3 border-t border-brand-100 pt-4">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={closeAddModal}
                  disabled={submitting}
                >
                  {tr('common.cancel') || 'Cancel'}
                </Button>
                <Button type="submit" loading={submitting} loadingLabel={tr('common.saving')}>
                  {tr('common.save')}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export default SavingsConfigSection;