'use client';

import React, { useMemo, useState } from 'react';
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
  historyLoading,
  fetchConfigHistory,
}) {
  const { tr } = useLang();
  const [isModalOpen, setIsModalOpen] = useState(false);

  if (!canManage) return null;

  const currentYear = new Date().getFullYear();

  const existingYears = useMemo(
    () => new Set(configHistory.map((item) => Number(item.year))),
    [configHistory]
  );

  // Dynamically build selectable years from existing history & current system year (no hardcoded start year)
  const availableYears = useMemo(() => {
    const historyYears = configHistory.map((item) => Number(item.year)).filter(Boolean);
    const minYear = historyYears.length > 0 ? Math.min(...historyYears, currentYear) : currentYear;
    const maxYear = historyYears.length > 0 ? Math.max(...historyYears, currentYear) + 3 : currentYear + 3;

    const list = [];
    for (let y = minYear; y <= maxYear; y += 1) {
      if (!existingYears.has(y)) {
        list.push(String(y));
      }
    }
    return list;
  }, [configHistory, currentYear, existingYears]);

  const sortedHistory = useMemo(
    () => [...configHistory].sort((a, b) => Number(b.year) - Number(a.year)),
    [configHistory]
  );

  const openAddModal = () => {
    setFormError('');
    const maxExistingYear =
      sortedHistory.length > 0 ? Number(sortedHistory[0].year) : currentYear - 1;
    const defaultNextYear =
      availableYears.find((y) => Number(y) > maxExistingYear) ||
      availableYears[0] ||
      String(currentYear);

    const activeConfig = sortedHistory.find((item) => item.status === 'active') || sortedHistory[0];

    setForm((prev) => ({
      ...prev,
      year: defaultNextYear,
      monthlyPrincipal: activeConfig ? String((activeConfig.monthlyPrincipalPaisa || 0) / 100) : '',
      halfYearlyPrincipal: activeConfig ? String((activeConfig.halfYearlyPrincipalPaisa || 0) / 100) : '',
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
    setFormError('');

    const year = Number(form.year);
    const monthly = Number(form.monthlyPrincipal);
    const halfYearly = Number(form.halfYearlyPrincipal);
    const dueDay = Number(form.monthlyDueDay);
    const lateFee = Number(form.lateFeePercent);

    if (!Number.isInteger(year) || year < 1900 || year > currentYear + 10) {
      setFormError(tr('savings.configYearHint') || 'Please select a valid year.');
      return;
    }

    if (existingYears.has(year)) {
      setFormError(
        tr('savings.configYearExists') ||
          `Rules for ${year} already exist and cannot be overwritten.`
      );
      return;
    }

    if (!Number.isFinite(monthly) || monthly <= 0 || !Number.isFinite(halfYearly) || halfYearly <= 0) {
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
      await reload({ quiet: true });
      if (typeof fetchConfigHistory === 'function') {
        await fetchConfigHistory();
      }
    } catch (submitError) {
      // Handle 409 Conflict for year already existing
      if (submitError?.response?.status === 409) {
        setFormError(tr('savings.configYearExists') || `Rules for ${year} already exist and cannot be overwritten.`);
      } else {
        setFormError(submitError?.response?.data?.message || submitError?.message || tr('error.generic'));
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
          <Button type="button" variant="secondary" onClick={() => reload()}>
            {tr('common.retry')}
          </Button>
        </div>
      </Alert>
    );
  }

  return (
    <div className="space-y-6">
      {/* Main Rules Table Card */}
      <div className="overflow-hidden rounded-xl border border-brand-200/80 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-brand-100 bg-brand-50/50 px-5 py-4">
          <div>
            <h3 className="text-base font-bold text-brand-900">{tr('savings.configTitle')}</h3>
            <p className="mt-0.5 text-xs text-brand-500">{tr('savings.configHistorySubtitle')}</p>
          </div>

          {canConfigureRates && (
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
              <TableRow className="bg-brand-50/30">
                <TableCell className="text-xs font-bold uppercase tracking-wider text-brand-600">
                  {tr('savings.configYear')}
                </TableCell>
                <TableCell className="text-xs font-bold uppercase tracking-wider text-brand-600">
                  {tr('savings.configMonthlyPrincipal')}
                </TableCell>
                <TableCell className="text-xs font-bold uppercase tracking-wider text-brand-600">
                  {tr('savings.configHalfYearlyPrincipal')}
                </TableCell>
                <TableCell className="text-xs font-bold uppercase tracking-wider text-brand-600">
                  {tr('savings.configDueDay')}
                </TableCell>
                <TableCell className="text-xs font-bold uppercase tracking-wider text-brand-600">
                  {tr('savings.configLateFee')}
                </TableCell>
                <TableCell className="text-xs font-bold uppercase tracking-wider text-brand-600">
                  {tr('savings.configStatus')}
                </TableCell>
                <TableCell className="text-xs font-bold uppercase tracking-wider text-brand-600">
                  {tr('savings.configEffectiveDate')}
                </TableCell>
                <TableCell className="text-xs font-bold uppercase tracking-wider text-brand-600">
                  {tr('savings.configDeactivatedAt')}
                </TableCell>
              </TableRow>
            </TableHeader>
            <TableBody>
              {historyLoading ? (
                <TableRow>
                  <TableCell colSpan={8} className="py-10 text-center">
                    <div className="inline-flex items-center gap-2 text-xs text-brand-500">
                      <LoadingSpinner size="sm" />
                      <span>{tr('common.loading')}</span>
                    </div>
                  </TableCell>
                </TableRow>
              ) : sortedHistory.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="py-10 text-center text-sm text-brand-500">
                    {tr('common.noData') || 'No savings rules configured yet'}
                  </TableCell>
                </TableRow>
              ) : (
                sortedHistory.map((config) => (
                  <TableRow
                    key={config._id}
                    className={`transition-colors hover:bg-brand-50/40 ${
                      config.status === 'active' ? 'bg-emerald-50/25' : ''
                    }`}
                  >
                    <TableCell className="font-mono text-sm font-bold text-brand-900">
                      {config.year}
                    </TableCell>
                    <TableCell className="font-mono text-sm font-medium text-brand-800">
                      {formatTaka(config.monthlyPrincipalPaisa)}
                    </TableCell>
                    <TableCell className="font-mono text-sm font-medium text-brand-800">
                      {formatTaka(config.halfYearlyPrincipalPaisa)}
                    </TableCell>
                    <TableCell className="font-mono text-sm text-brand-700">
                      {config.monthlyDueDay}
                    </TableCell>
                    <TableCell className="font-mono text-sm text-brand-700">
                      {config.lateFeePercent}%
                    </TableCell>
                    <TableCell>
                      <Badge variant={config.status === 'active' ? 'success' : 'neutral'}>
                        {config.status === 'active' ? tr('savings.active') : tr('savings.inactive')}
                      </Badge>
                    </TableCell>
                    <TableCell className="font-mono text-xs text-brand-600">
                      {config.createdAt ? formatDate(config.createdAt) : '—'}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-brand-600">
                      {config.deactivatedAt ? formatDate(config.deactivatedAt) : '—'}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </div>

      {/* Add New Rules Modal */}
      {isModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-xl overflow-hidden rounded-2xl border border-brand-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-brand-100 bg-brand-50/60 px-6 py-4">
              <div>
                <h4 className="text-base font-bold text-brand-900">
                  {tr('savings.addNewRules') || 'Add New Rules'}
                </h4>
                <p className="mt-0.5 text-xs text-brand-500">
                  {tr('savings.addNewRulesSubtitle') ||
                    'Create rules for a new year. Previous active rules will automatically be deactivated.'}
                </p>
              </div>
              <button
                type="button"
                onClick={closeAddModal}
                disabled={submitting}
                className="rounded-lg p-1.5 text-brand-500 hover:bg-brand-100 hover:text-brand-800"
                aria-label="Close"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-5 p-6">
              <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-800">
                {tr('savings.newRuleLockNotice') ||
                  'Once saved, rules for this year cannot be modified, and previous active rules will automatically become inactive.'}
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label
                    htmlFor="modal-config-year"
                    className="mb-1.5 block text-sm font-medium text-brand-800"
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
                  className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-700"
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