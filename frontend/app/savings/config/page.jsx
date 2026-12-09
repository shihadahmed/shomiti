'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'react-toastify';
import { useLang } from '@/lib/useLang';
import { useAuthStore } from '@/lib/auth';
import { useApi, apiPatch, describeApiError } from '@/lib/useApi';
import AppShell from '@/components/layout/AppShell';
import {
  Button,
  Input,
  LoadingSpinner,
  PageHeader,
  Alert,
} from '@/components/ui/common';
import { FormSection, FormActions } from '@/components/ui/form';

const emptyForm = {
  monthlyPrincipal: '',
  halfYearlyPrincipal: '',
  monthlyDueDay: '20',
  lateFeePercent: '5',
};

function toForm(settings) {
  if (!settings) return emptyForm;
  return {
    monthlyPrincipal: String((settings.monthlyPrincipalPaisa || 0) / 100),
    halfYearlyPrincipal: String((settings.halfYearlyPrincipalPaisa || 0) / 100),
    monthlyDueDay: String(settings.monthlyDueDay ?? 20),
    lateFeePercent: String(settings.lateFeePercent ?? 5),
  };
}

export default function SavingsConfigPage() {
  const router = useRouter();
  const { tr } = useLang();
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const hasRole = useAuthStore((state) => state.hasRole);
  const canManage = hasRole('super_admin') || hasRole('treasurer');

  const { data, loading, error, reload } = useApi('/savings/settings', undefined, {
    enabled: isAuthenticated && canManage,
  });

  const [form, setForm] = useState(emptyForm);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  useEffect(() => {
    if (isAuthenticated && !canManage) router.replace('/dashboard');
  }, [isAuthenticated, canManage, router]);

  useEffect(() => {
    if (data) setForm(toForm(data.settings || data));
  }, [data]);

  const update = (key) => (event) => setForm((prev) => ({ ...prev, [key]: event.target.value }));

  const handleSubmit = async (event) => {
    event.preventDefault();
    setFormError('');

    const monthly = Number(form.monthlyPrincipal);
    const halfYearly = Number(form.halfYearlyPrincipal);
    const dueDay = Number(form.monthlyDueDay);
    const lateFee = Number(form.lateFeePercent);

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
        monthlyPrincipalPaisa: Math.round(monthly * 100),
        halfYearlyPrincipalPaisa: Math.round(halfYearly * 100),
        monthlyDueDay: dueDay,
        lateFeePercent: lateFee,
      });
      toast.success(tr('savings.configSaved'));
      reload({ quiet: true });
    } catch (submitError) {
      setFormError(describeApiError(submitError));
    } finally {
      setSubmitting(false);
    }
  };

  if (!isAuthenticated || !canManage) return null;

  return (
    <AppShell>
      <PageHeader title={tr('savings.configTitle')} subtitle={tr('savings.configSubtitle')} />

      {loading ? (
        <div className="flex min-h-[40vh] items-center justify-center">
          <LoadingSpinner size="lg" />
        </div>
      ) : error ? (
        <Alert variant="danger" title={tr('common.error')}>
          <div className="flex flex-wrap items-center gap-3">
            <span>{error}</span>
            <Button type="button" variant="secondary" onClick={() => reload()}>
              {tr('common.retry')}
            </Button>
          </div>
        </Alert>
      ) : (
        <form onSubmit={handleSubmit} className="max-w-3xl space-y-6">
          <FormSection title={tr('savings.configTitle')} description={tr('savings.configHint')}>
            <div className="grid gap-5 sm:grid-cols-2">
              <Input
                label={tr('savings.monthlyPrincipal')}
                type="number"
                min="0"
                step="0.01"
                inputMode="decimal"
                value={form.monthlyPrincipal}
                onChange={update('monthlyPrincipal')}
                hint={tr('savings.principalHint')}
                required
              />
              <Input
                label={tr('savings.halfYearlyPrincipal')}
                type="number"
                min="0"
                step="0.01"
                inputMode="decimal"
                value={form.halfYearlyPrincipal}
                onChange={update('halfYearlyPrincipal')}
                hint={tr('savings.principalHint')}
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
                required
              />
            </div>
            {formError && (
              <p className="mt-4 text-sm font-medium text-red-600" role="alert">
                {formError}
              </p>
            )}
          </FormSection>

          <FormActions>
            <Button type="submit" loading={submitting} loadingLabel={tr('common.saving')}>
              {tr('common.save')}
            </Button>
          </FormActions>
        </form>
      )}
    </AppShell>
  );
}
