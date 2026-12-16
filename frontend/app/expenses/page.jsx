'use client';

import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { useAuthStore } from '@/lib/auth';
import { useLang } from '@/lib/useLang';
import { useApi, apiPost, apiPatch, apiUpload } from '@/lib/useApi';
import AppShell from '@/components/layout/AppShell';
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
  Pagination,
  Modal,
} from '@/components/ui/common';
import { FormSection, FormActions } from '@/components/ui/form';

const EXPENSE_STATUSES = [
  { value: '', label: 'All Statuses' },
  { value: 'draft', label: 'Draft' },
  { value: 'pending_treasurer', label: 'Pending Treasurer' },
  { value: 'pending_gs', label: 'Pending General Secretary' },
  { value: 'pending_president', label: 'Pending President' },
  { value: 'approved', label: 'Approved' },
  { value: 'rejected', label: 'Rejected' },
];

export default function ExpensesPage() {
  const router = useRouter();
  const { tr } = useLang();
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);

  const [mounted, setMounted] = useState(false);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [expenseDateFrom, setExpenseDateFrom] = useState('');
  const [expenseDateTo, setExpenseDateTo] = useState('');
  const [paymentSourceFilter, setPaymentSourceFilter] = useState('');

  const [showModal, setShowModal] = useState(false);
  const [editingExpense, setEditingExpense] = useState(null);
  const [form, setForm] = useState(initialForm());
  const [formErrors, setFormErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [categories, setCategories] = useState([]);

  const queryParams = useMemo(
    () => ({
      page,
      limit: 15,
      search: search || undefined,
      status: statusFilter || undefined,
      category: categoryFilter || undefined,
      expenseDateFrom: expenseDateFrom || undefined,
      expenseDateTo: expenseDateTo || undefined,
      paymentSource: paymentSourceFilter || undefined,
    }),
    [
      page,
      search,
      statusFilter,
      categoryFilter,
      expenseDateFrom,
      expenseDateTo,
      paymentSourceFilter,
    ]
  );

  const { data, loading, error, reload } = useApi('/expenses', queryParams, {
    enabled: Boolean(mounted && isAuthenticated),
  });

  const { data: catData } = useApi(
    '/expenses/categories',
    {},
    {
      enabled: Boolean(mounted && isAuthenticated),
    }
  );

  useEffect(() => {
    if (catData?.items) setCategories(catData.items);
  }, [catData]);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (mounted && !isAuthenticated) {
      router.replace('/login');
    }
  }, [mounted, isAuthenticated, router]);

  const handleSearch = useCallback(
    (e) => {
      e.preventDefault();
      setPage(1);
      reload?.();
    },
    [reload]
  );

  const hasActiveFilters = Boolean(
    search ||
      statusFilter ||
      categoryFilter ||
      expenseDateFrom ||
      expenseDateTo ||
      paymentSourceFilter
  );

  const resetFilters = () => {
    setSearch('');
    setStatusFilter('');
    setCategoryFilter('');
    setExpenseDateFrom('');
    setExpenseDateTo('');
    setPaymentSourceFilter('');
    setPage(1);
  };

  const openAdd = () => {
    setEditingExpense(null);
    setForm(initialForm());
    setFormErrors({});
    setShowModal(true);
  };

  const openEdit = (expense) => {
    setEditingExpense(expense);
    setForm({
      title: expense.title || '',
      category: expense.category || '',
      amount:
        expense.amount ??
        (Number.isFinite(Number(expense.amountPaisa))
          ? String(Number(expense.amountPaisa) / 100)
          : ''),
      paymentMethod: expense.paymentMethod || 'cash',
      paymentSource: expense.paymentSource || expense.paymentMethod || 'cash',
      payee: expense.payee || '',
      expenseDate: expense.expenseDate
        ? new Date(expense.expenseDate).toISOString().split('T')[0]
        : new Date().toISOString().split('T')[0],
      voucherNo: expense.voucherNo || '',
      description: expense.description || '',
      attachment: null,
    });
    setFormErrors({});
    setShowModal(true);
  };

  const closeModal = () => {
    if (submitting) return;
    setShowModal(false);
    setEditingExpense(null);
    setForm(initialForm());
    setFormErrors({});
  };

  const submitExpense = async (expenseId) => {
    try {
      await apiPost(`/expenses/${expenseId}/submit`, {});
      toast.success(tr('expenses.submitted'));
      reload?.();
    } catch (requestError) {
      toast.error(requestError?.response?.data?.message || requestError?.message || tr('error.generic'));
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setFormErrors({});

    if (!form.title?.trim() || !form.category || !form.amount) {
      setFormErrors({ submit: tr('error.validation') });
      return;
    }

    const amountPaisa = Math.round(Number(form.amount) * 100);
    if (!Number.isFinite(amountPaisa) || amountPaisa <= 0) {
      setFormErrors({ amount: tr('validation.amount') });
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        title: form.title.trim(),
        category: form.category,
        amount: form.amount,
        paymentMethod: form.paymentMethod,
        paymentSource: form.paymentSource,
        payee: form.payee,
        expenseDate: form.expenseDate,
        voucherNo: form.voucherNo,
        description: form.description,
      };

      if (editingExpense) {
        await apiPatch(`/expenses/${editingExpense._id}`, payload);
      } else if (form.attachment) {
        const formData = new FormData();
        Object.entries(payload).forEach(([key, value]) => {
          if (value !== undefined && value !== null) {
            formData.append(key, value);
          }
        });
        formData.append('attachment', form.attachment);
        await apiUpload('/expenses', formData);
      } else {
        await apiPost('/expenses', payload);
      }

      toast.success(editingExpense ? tr('toast.updated') : tr('toast.created'));
      setShowModal(false);
      setEditingExpense(null);
      setForm(initialForm());
      setFormErrors({});
      reload?.();
    } catch (requestError) {
      setFormErrors({
        submit: requestError?.response?.data?.message || requestError?.message || tr('error.generic'),
      });
    } finally {
      setSubmitting(false);
    }
  };

  if (!mounted) {
    return (
      <AppShell>
        <div className="flex min-h-[60vh] items-center justify-center">
          <LoadingSpinner size="lg" />
        </div>
      </AppShell>
    );
  }

  if (!isAuthenticated) return null;

  const expenses = data?.items || [];
  const meta = data?.meta || { total: 0, pages: 1 };

  const pageTotalPaisa = expenses.reduce(
    (sum, item) => sum + Number(item.amountPaisa || 0),
    0
  );

  return (
    <AppShell>
      <PageHeader
        title={tr('expenses.title')}
        subtitle={tr('expenses.subtitle')}
        actions={
          <Button variant="primary" onClick={openAdd}>
            <Icon name="plus" className="h-4 w-4" />
            {tr('expenses.create')}
          </Button>
        }
      />

      {/* Quick Overview Strip */}
      <div className="mb-5 grid grid-cols-1 gap-3.5 sm:grid-cols-3">
        <div className="rounded-2xl border border-brand-200/80 bg-white px-5 py-3.5 shadow-2xs">
          <p className="text-[11px] font-bold uppercase tracking-wider text-brand-500">
            {tr('expenses.title')}
          </p>
          <p className="mt-1 font-mono text-xl font-extrabold text-brand-950">
            {meta.total || 0}
          </p>
        </div>

        <div className="rounded-2xl border border-brand-200/80 bg-white px-5 py-3.5 shadow-2xs">
          <p className="text-[11px] font-bold uppercase tracking-wider text-brand-500">
            {tr('expenses.amount')} ({tr('common.page') || 'Page'})
          </p>
          <p className="mt-1 font-mono text-xl font-extrabold text-brand-950">
            {formatMoney(pageTotalPaisa)}
          </p>
        </div>

        <div className="rounded-2xl border border-brand-200/80 bg-white px-5 py-3.5 shadow-2xs">
          <p className="text-[11px] font-bold uppercase tracking-wider text-brand-500">
            {tr('expenses.category')}
          </p>
          <p className="mt-1 font-mono text-xl font-extrabold text-brand-950">
            {categories.length}
          </p>
        </div>
      </div>

      {/* Aligned Multi-Filter Toolbar */}
      <form
        onSubmit={handleSearch}
        className="mb-5 rounded-2xl border border-brand-200/80 bg-white p-4 shadow-2xs"
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12 lg:items-center">
          {/* Search Input */}
          <div className="relative sm:col-span-2 lg:col-span-4">
            <span className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-brand-400">
              <Icon name="search" className="h-4 w-4" />
            </span>
            <input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder={tr('expenses.searchPlaceholder')}
              className="h-10 w-full rounded-xl border border-brand-200 bg-brand-50/30 pl-10 pr-3.5 text-sm text-brand-900 placeholder:text-brand-400 transition focus:border-brand-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20"
            />
          </div>

          {/* Status Select */}
          <div className="lg:col-span-2">
            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              className="h-10 w-full rounded-xl border border-brand-200 bg-white px-3 text-sm font-medium text-brand-800 transition focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
            >
              {EXPENSE_STATUSES.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {/* Category Select */}
          <div className="lg:col-span-2">
            <select
              value={categoryFilter}
              onChange={(e) => {
                setCategoryFilter(e.target.value);
                setPage(1);
              }}
              className="h-10 w-full rounded-xl border border-brand-200 bg-white px-3 text-sm font-medium text-brand-800 transition focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
            >
              <option value="">All Categories</option>
              {categories.map((c) => (
                <option key={c.category} value={c.category}>
                  {c.category}
                </option>
              ))}
            </select>
          </div>

          {/* Payment Source Select */}
          <div className="lg:col-span-2">
            <select
              value={paymentSourceFilter}
              onChange={(e) => {
                setPaymentSourceFilter(e.target.value);
                setPage(1);
              }}
              className="h-10 w-full rounded-xl border border-brand-200 bg-white px-3 text-sm font-medium text-brand-800 transition focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
            >
              <option value="">{tr('common.all') || 'All Sources'}</option>
              <option value="cash">{tr('expenses.paymentSource.cash')}</option>
              <option value="bank_transfer">{tr('expenses.paymentSource.bank')}</option>
              <option value="bkash">{tr('expenses.paymentSource.mobile')} (bKash)</option>
              <option value="nagad">{tr('expenses.paymentSource.mobile')} (Nagad)</option>
            </select>
          </div>

          {/* Date Range Inputs */}
          <div className="sm:col-span-2 lg:col-span-2 flex items-center gap-2">
            <input
              type="date"
              value={expenseDateFrom}
              onChange={(e) => {
                setExpenseDateFrom(e.target.value);
                setPage(1);
              }}
              title={tr('expenses.filter.expenseDateFrom')}
              className="h-10 w-full min-w-0 rounded-xl border border-brand-200 bg-white px-2.5 text-xs font-medium text-brand-800 transition focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
            />
            <input
              type="date"
              value={expenseDateTo}
              onChange={(e) => {
                setExpenseDateTo(e.target.value);
                setPage(1);
              }}
              title={tr('expenses.filter.expenseDateTo')}
              className="h-10 w-full min-w-0 rounded-xl border border-brand-200 bg-white px-2.5 text-xs font-medium text-brand-800 transition focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
            />
          </div>
        </div>

        {hasActiveFilters && (
          <div className="mt-3 flex items-center justify-end border-t border-brand-100 pt-2.5">
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold text-brand-600 transition hover:bg-brand-50 hover:text-brand-900"
            >
              <span>✕</span>
              <span>{tr('common.reset') || 'Reset Filters'}</span>
            </button>
          </div>
        )}
      </form>

      {/* Expenses Table Card */}
      <div className="overflow-hidden rounded-2xl border border-brand-200/90 bg-white shadow-sm">
        {loading ? (
          <div className="flex min-h-[260px] items-center justify-center p-8">
            <LoadingSpinner size="md" />
          </div>
        ) : error ? (
          <EmptyState icon="alert" title={tr('common.error')} description={error} className="p-10" />
        ) : expenses.length === 0 ? (
          <EmptyState
            icon="calendar"
            title={tr('expenses.noExpenses')}
            description={tr('common.noData')}
            className="p-12"
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-brand-200/80 text-sm">
                <thead className="bg-brand-50/70">
                  <tr>
                    <th className="th py-3.5 text-[11px] uppercase tracking-wider">
                      {tr('expenses.expenseNo')}
                    </th>
                    <th className="th py-3.5 text-[11px] uppercase tracking-wider">
                      {tr('expenses.title')}
                    </th>
                    <th className="th py-3.5 text-[11px] uppercase tracking-wider">
                      {tr('expenses.category')}
                    </th>
                    <th className="th py-3.5 text-[11px] uppercase tracking-wider">
                      {tr('expenses.amount')}
                    </th>
                    <th className="th py-3.5 text-[11px] uppercase tracking-wider">
                      {tr('expenses.payee')}
                    </th>
                    <th className="th py-3.5 text-[11px] uppercase tracking-wider">
                      {tr('expenses.status')}
                    </th>
                    <th className="th py-3.5 text-[11px] uppercase tracking-wider">
                      {tr('expenses.stage')}
                    </th>
                    <th className="th py-3.5 text-right text-[11px] uppercase tracking-wider">
                      {tr('members.actions')}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-brand-100">
                  {expenses.map((expense) => (
                    <tr key={expense._id} className="tr-hover transition-colors hover:bg-brand-50/40">
                      <td className="td py-3.5 font-mono text-xs font-bold text-brand-900">
                        {expense.expenseNo}
                      </td>
                      <td className="td py-3.5">
                        <p className="font-semibold text-brand-950">{expense.title}</p>
                        {expense.expenseDate && (
                          <p className="mt-0.5 text-xs text-brand-500">
                            {formatDate(expense.expenseDate)}
                          </p>
                        )}
                      </td>
                      <td className="td py-3.5">
                        <span className="inline-flex rounded-lg border border-brand-200/80 bg-brand-50/60 px-2.5 py-0.5 text-xs font-medium text-brand-800">
                          {expense.category}
                        </span>
                      </td>
                      <td className="td py-3.5 font-mono text-sm font-bold text-brand-950">
                        {formatMoney(expense.amountPaisa || 0)}
                      </td>
                      <td className="td py-3.5 text-brand-700">{expense.payee || '-'}</td>
                      <td className="td py-3.5">
                        <StatusBadge status={expense.status} />
                      </td>
                      <td className="td py-3.5">
                        {expense.currentApproverRole ? (
                          <span className="inline-flex rounded-full border border-sky-200 bg-sky-50 px-2.5 py-0.5 text-xs font-semibold text-sky-800">
                            {tr(`role.${expense.currentApproverRole.toLowerCase()}`)}
                          </span>
                        ) : (
                          <span className="text-xs text-brand-400">—</span>
                        )}
                      </td>
                      <td className="td py-3.5 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            className="btn-icon h-8 w-8 rounded-lg text-brand-600 transition hover:bg-brand-100 hover:text-brand-900"
                            onClick={() => openEdit(expense)}
                            aria-label={tr('common.edit')}
                            title={tr('common.edit')}
                          >
                            <Icon name="edit" className="h-4 w-4" />
                          </button>

                          {expense.status === 'draft' && (
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => submitExpense(expense._id)}
                              aria-label={tr('expenses.submit')}
                            >
                              {tr('expenses.submit')}
                            </Button>
                          )}

                          {['pending_treasurer', 'pending_gs', 'pending_president'].includes(
                            expense.status
                          ) && (
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              onClick={() => openEdit(expense)}
                              aria-label={tr('approvals.review')}
                            >
                              {tr('approvals.review')}
                            </Button>
                          )}

                          {expense.status === 'approved' && (
                            <a
                              href={`/api/expenses/${expense._id}/voucher`}
                              className="btn-icon inline-flex h-8 w-8 items-center justify-center rounded-lg text-emerald-700 transition hover:bg-emerald-50"
                              aria-label={tr('expenses.voucherTitle') || 'Download Voucher'}
                              title={tr('expenses.voucherTitle') || 'Download Voucher'}
                            >
                              <Icon name="download" className="h-4 w-4" />
                            </a>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination meta={meta} onPage={setPage} />
          </>
        )}
      </div>

      <ExpenseModal
        open={showModal}
        onClose={closeModal}
        title={editingExpense ? tr('expenses.editTitle') : tr('expenses.create')}
        isEditing={Boolean(editingExpense)}
        form={form}
        errors={formErrors}
        onChange={setForm}
        categories={categories.map((c) => c.category)}
        submitting={submitting}
        onSubmit={handleSubmit}
      />
    </AppShell>
  );
}

function initialForm() {
  return {
    title: '',
    category: '',
    amount: '',
    paymentMethod: 'cash',
    paymentSource: 'cash',
    payee: '',
    expenseDate: new Date().toISOString().split('T')[0],
    voucherNo: '',
    description: '',
    attachment: null,
  };
}

function ExpenseModal({
  open,
  onClose,
  title,
  isEditing,
  form,
  errors,
  onChange,
  categories,
  submitting,
  onSubmit,
}) {
  const { tr } = useLang();

  if (!open) return null;

  return (
    <Modal isOpen={open} onClose={onClose} title={title} size="lg">
      <form onSubmit={onSubmit} className="space-y-5">
        {errors.submit && (
          <div
            className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700"
            role="alert"
          >
            {errors.submit}
          </div>
        )}

        <FormSection title={tr('expenses.details')}>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              label={tr('expenses.titleField')}
              value={form.title}
              onChange={(e) => onChange({ ...form, title: e.target.value })}
              error={errors.title}
              required
            />
            <Select
              label={tr('expenses.category')}
              value={form.category}
              onChange={(e) => onChange({ ...form, category: e.target.value })}
              error={errors.category}
              required
              options={categories.map((c) => ({ value: c, label: c }))}
              placeholder={tr('expenses.selectCategory')}
            />
            <Input
              label={tr('expenses.expenseDate')}
              type="date"
              value={form.expenseDate}
              onChange={(e) => onChange({ ...form, expenseDate: e.target.value })}
              required
            />
            <Select
              label={tr('expenses.paymentSource')}
              value={form.paymentSource}
              onChange={(e) =>
                onChange({
                  ...form,
                  paymentSource: e.target.value,
                  paymentMethod: e.target.value,
                })
              }
              required
              options={[
                { value: 'cash', label: tr('expenses.paymentSource.cash') },
                { value: 'bank_transfer', label: tr('expenses.paymentSource.bank') },
                { value: 'bkash', label: tr('expenses.paymentSource.mobile') },
                { value: 'nagad', label: tr('expenses.paymentSource.mobile') },
              ]}
            />
            <Input
              label={tr('expenses.amount')}
              type="number"
              step="0.01"
              min="0.01"
              value={form.amount}
              onChange={(e) => onChange({ ...form, amount: e.target.value })}
              error={errors.amount}
              required
            />
            <Input
              label={tr('expenses.voucherNo')}
              value={form.voucherNo}
              onChange={(e) => onChange({ ...form, voucherNo: e.target.value })}
              placeholder={tr('expenses.voucherNoPlaceholder')}
            />
            <Input
              label={tr('expenses.paidTo')}
              value={form.payee}
              onChange={(e) => onChange({ ...form, payee: e.target.value })}
            />
            {!isEditing && (
              <div>
                <Input
                  label={tr('expenses.attachment')}
                  type="file"
                  accept=".jpg,.jpeg,.png,.pdf"
                  onChange={(e) =>
                    onChange({ ...form, attachment: e.target.files?.[0] || null })
                  }
                />
                <p className="mt-1 text-xs text-brand-500">{tr('expenses.attachmentHint')}</p>
              </div>
            )}
            <Input
              label={tr('expenses.description')}
              value={form.description}
              onChange={(e) => onChange({ ...form, description: e.target.value })}
              className="sm:col-span-2"
              multiline
              rows={3}
            />
          </div>
        </FormSection>

        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose} disabled={submitting}>
            {tr('common.cancel')}
          </Button>
          <Button
            type="submit"
            variant="primary"
            loading={submitting}
            loadingLabel={tr('common.saving')}
          >
            {isEditing ? tr('common.save') : tr('expenses.create')}
          </Button>
        </FormActions>
      </form>
    </Modal>
  );
}