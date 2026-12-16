'use client';

import React, { useEffect, useState } from 'react';
import { useApi, apiPost } from '@/lib/useApi';
import { useLang } from '@/lib/useLang';
import { toast } from 'react-toastify';
import { Icon, Button, Input, Modal, Checkbox, LoadingSpinner, formatMoney, formatDate } from '@/components/ui/common';

export function MonthlyPeriodSelector({ memberId, memberName, memberCode, canManualEntry, onClose, onSuccess }) {
  const { tr, lang } = useLang();
  const [periods, setPeriods] = useState([]);
  const [selected, setSelected] = useState(new Set());
  const [waiveLateFee, setWaiveLateFee] = useState(false);
  const [paidAt, setPaidAt] = useState('');
  const [method, setMethod] = useState('cash');
  const [submitting, setSubmitting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Initialize paidAt to today
  useEffect(() => {
    const today = new Date().toISOString().split('T')[0];
    setPaidAt(today);
  }, []);

  useEffect(() => {
    if (!memberId) return;
    fetchUnpaidMonths();
  }, [memberId, canManualEntry]);

  const fetchUnpaidMonths = async () => {
    setLoading(true);
    setError(null);
    try {
      const includePaid = canManualEntry === true;
      const res = await fetch(`/api/savings/historical-dues?memberId=${memberId}&limit=100${includePaid ? '&includePaid=true' : ''}`);
      const data = await res.json();
      if (data.success && data.data.items.length > 0) {
        const member = data.data.items[0];
        setPeriods(member.unpaidMonths || []);
      } else {
        setPeriods([]);
      }
    } catch (err) {
      setError(tr('error.generic'));
    } finally {
      setLoading(false);
    }
  };

  const toggleSelectAll = () => {
    if (selected.size === periods.length) {
      setSelected(new Set());
    } else {
      setSelected(new Set(periods.map(p => p.period)));
    }
  };

  const togglePeriod = (period) => {
    const newSelected = new Set(selected);
    if (newSelected.has(period)) {
      newSelected.delete(period);
    } else {
      newSelected.add(period);
    }
    setSelected(newSelected);
  };

  const getSelectedPeriods = () => {
    return periods.filter(p => selected.has(p.period));
  };

  const calculateSelectedTotal = () => {
    const selectedPeriods = getSelectedPeriods();
    let total = 0;
    let waivedTotal = 0;
    selectedPeriods.forEach(p => {
      total += p.totalPaisa || 0;
      if (waiveLateFee) {
        waivedTotal += p.principalPaisa || 0;
      } else {
        waivedTotal += p.totalPaisa || 0;
      }
    });
    return { total, waivedTotal };
  };

  const handleSubmit = async () => {
    const selectedPeriods = getSelectedPeriods();
    if (selectedPeriods.length === 0) {
      toast.error(tr('savings.selectMonthRequired'));
      return;
    }
    if (!paidAt) {
      toast.error(tr('savings.paymentDateRequired') || 'Payment date is required');
      return;
    }

    // Check if any selected periods are already paid (for correction entries)
    const hasPaidPeriods = selectedPeriods.some(p => p.isPaid === true);
    const allowPaidOverride = canManualEntry && hasPaidPeriods;

    setSubmitting(true);
    let success = 0;
    let failed = 0;

    for (const period of selectedPeriods) {
      try {
        await apiPost('/savings/manual-entry', {
          memberId,
          savingsType: 'monthly',
          period: period.period,
          method,
          paidAt,
          waiveLateFee,
          allowPaidOverride: period.isPaid ? allowPaidOverride : false,
          note: period.isPaid ? 'Correction entry for paid month' : 'Manual multi-month entry',
        });
        success++;
      } catch (err) {
        failed++;
        console.error(`Failed to record ${period.period}:`, err);
      }
    }

    if (success > 0) {
      toast.success(tr('savings.manualEntryMultiSuccess', { success, failed }));
      onSuccess();
      onClose();
    } else {
      toast.error(tr('savings.manualEntryFailed') || 'Failed to record entries');
    }
    setSubmitting(false);
  };

  const { total, waivedTotal } = calculateSelectedTotal();

  if (loading) {
    return (
      <Modal isOpen onClose={onClose} title={tr('savings.manualEntryMultiTitle')} size="xl">
        <div className="flex items-center justify-center p-8">
          <LoadingSpinner size="md" />
        </div>
      </Modal>
    );
  }

  if (error) {
    return (
      <Modal isOpen onClose={onClose} title={tr('savings.manualEntryMultiTitle')} size="xl">
        <div className="p-8 text-center text-red-600">{error}</div>
      </Modal>
    );
  }

  if (periods.length === 0) {
    return (
      <Modal isOpen onClose={onClose} title={tr('savings.manualEntryMultiTitle')} size="xl">
        <div className="p-8 text-center text-brand-500">
          <p>{tr('savings.unpaidMonthsEmpty') || 'No unpaid monthly savings for this member.'}</p>
        </div>
      </Modal>
    );
  }

  return (
    <Modal isOpen onClose={onClose} title={tr('savings.manualEntryMultiTitle')} size="xl">
      <div className="space-y-4">
        {/* Member Info */}
        <div className="rounded-xl border border-brand-200 bg-brand-50 p-4">
          <div className="grid grid-cols-2 gap-4 text-sm">
            <div>
              <p className="text-brand-500">{tr('members.name')}</p>
              <p className="font-semibold text-brand-900">{lang === 'bn' && memberName?.includes('বাংলা') ? memberName : memberName}</p>
            </div>
            <div>
              <p className="text-brand-500">{tr('members.code')}</p>
              <p className="font-mono font-semibold text-brand-900">{memberCode}</p>
            </div>
          </div>
        </div>

        {/* Select All / Clear */}
        <div className="flex items-center justify-between">
          <p className="text-sm text-brand-600">
            {tr('savings.selectedMonthsCount', { count: selected.size })}
            {' '}
            {waiveLateFee && (
              <span className="text-amber-600">({tr('savings.waiveLateFeeHistorical')})</span>
            )}
          </p>
          <div className="flex gap-2">
            <Button variant="ghost" size="sm" onClick={toggleSelectAll}>
              {selected.size === periods.length ? tr('savings.clearSelection') : tr('savings.selectAllMonths')}
            </Button>
          </div>
        </div>

        {/* Periods List */}
        <div className="max-h-96 overflow-y-auto border border-brand-200 rounded-xl">
          <table className="min-w-full divide-y divide-brand-200 text-sm">
            <thead className="bg-brand-50/80 sticky top-0">
              <tr>
                <th className="th w-12 text-center">{tr('common.actions')}</th>
                <th className="th">{tr('savings.period')}</th>
                <th className="th">{tr('savings.principal')}</th>
                <th className="th">{tr('savings.lateFee')}</th>
                <th className="th">{tr('savings.totalDue')}</th>
                <th className="th">{tr('savings.dueDate')}</th>
                <th className="th">{tr('savings.status')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-brand-200">
              {periods.map((p) => (
                <tr key={p.period} className={`tr-hover ${p.isPaid ? 'bg-green-50/50' : ''} ${p.isCancelled ? 'bg-red-50/50' : ''}`}>
                  <td className="td text-center">
                    <Checkbox
                      checked={selected.has(p.period)}
                      onChange={() => togglePeriod(p.period)}
                    />
                  </td>
                  <td className="td font-mono text-brand-900">
                    {p.period}
                    {p.isPaid && <span className="ml-2 text-xs text-green-700 font-medium">(Paid)</span>}
                    {p.isCancelled && <span className="ml-2 text-xs text-red-700 font-medium">(Cancelled)</span>}
                  </td>
                  <td className="td font-mono text-brand-900">{formatMoney(p.principalPaisa || 0)}</td>
                  <td className="td font-mono text-amber-700">{formatMoney(p.lateFeePaisa || 0)}</td>
                  <td className="td font-mono font-semibold text-brand-900">{formatMoney(p.totalPaisa || 0)}</td>
                  <td className="td text-brand-700">{formatDate(p.dueDate)}</td>
                  <td className="td">
                    <span className={`badge ${p.isPaid ? 'badge-green' : p.isCancelled ? 'badge-red' : p.status === 'overdue' ? 'badge-red' : 'badge-amber'}`}>
                      {p.isPaid ? (tr('savings.paid') || 'Paid') : p.isCancelled ? (tr('savings.cancelled') || 'Cancelled') : tr(`savings.${p.status}`)}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {canManualEntry && periods.some(p => p.isPaid) && (
            <div className="p-3 bg-green-50 border-t border-brand-200 text-xs text-green-800">
              <Icon name="info" className="inline h-3.5 w-3.5 mr-1" />
              {tr('savings.correctionEntryHint') || 'Paid months can be selected for correction entries (requires manual entry permission).'}
            </div>
          )}
        </div>

        {/* Totals */}
        <div className="rounded-xl border border-brand-200 bg-brand-50 p-4">
          <div className="grid grid-cols-2 gap-4 text-sm">
            <div>
              <p className="text-brand-500">{tr('savings.selectedTotal')}</p>
              <p className="font-mono font-semibold text-brand-900">{formatMoney(total)}</p>
            </div>
            <div>
              <p className="text-brand-500">{tr('savings.selectedWaivedTotal')}</p>
              <p className="font-mono font-semibold text-amber-700">{formatMoney(waivedTotal)}</p>
            </div>
          </div>
        </div>

        {/* Waive Late Fee */}
        <label className="flex items-center gap-2 cursor-pointer">
          <Checkbox
            checked={waiveLateFee}
            onChange={(e) => setWaiveLateFee(e.target.checked)}
          />
          <span className="text-sm text-brand-700">{tr('savings.waiveLateFeeHistorical')}</span>
        </label>
        <p className="text-xs text-brand-500 ml-6">{tr('savings.waiveLateFeeHint')}</p>

        {/* Payment Details */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
          <div>
            <label className="block text-sm font-medium text-brand-700 mb-1">
              {tr('savings.paymentDate')} <span className="text-red-500">*</span>
            </label>
            <Input
              type="date"
              value={paidAt}
              onChange={(e) => setPaidAt(e.target.value)}
              className="w-full"
            />
            <p className="text-xs text-brand-500 mt-1">{tr('savings.paymentDateHint')}</p>
          </div>
          <div>
            <label className="block text-sm font-medium text-brand-700 mb-1">
              {tr('savings.method')} <span className="text-red-500">*</span>
            </label>
            <select
              value={method}
              onChange={(e) => setMethod(e.target.value)}
              className="w-full px-3 py-2 border border-brand-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500"
            >
              <option value="cash">{tr('method.cash')}</option>
              <option value="bkash">{tr('method.bkash')}</option>
              <option value="nagad">{tr('method.nagad')}</option>
              <option value="rocket">{tr('method.rocket')}</option>
              <option value="bank_transfer">{tr('method.bank_transfer')}</option>
            </select>
          </div>
        </div>

        {/* Actions */}
        <div className="flex justify-end gap-3 pt-4 border-t border-brand-200">
          <Button variant="secondary" onClick={onClose} disabled={submitting}>
            {tr('common.cancel')}
          </Button>
          <Button variant="primary" onClick={handleSubmit} loading={submitting} loadingLabel={tr('common.saving')}>
            {tr('savings.recordPayment')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}