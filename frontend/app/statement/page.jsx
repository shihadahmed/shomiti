'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { toast } from 'react-toastify';
import { useLang } from '@/lib/useLang';
import { useAuthStore } from '@/lib/auth';
import { useApi, apiGet, describeApiError } from '@/lib/useApi';
import { downloadFile } from '@/lib/download';
import AppShell from '@/components/layout/AppShell';
import {
  PageHeader,
  Card,
  Badge,
  Icon,
  Input,
  Select,
  Button,
  EmptyState,
  Pagination,
  Alert,
  LoadingSpinner,
  formatMoney,
  formatDate,
} from '@/components/ui/common';

const TYPE_VARIANTS = {
  deposit: 'success',
  withdrawal: 'danger',
  adjustment: 'info',
  interest: 'warning',
  fee: 'default',
};

const STATUS_VARIANTS = {
  posted: 'success',
  pending_approval: 'warning',
  rejected: 'danger',
  cancelled: 'default',
};

export default function StatementPage() {
  const { tr } = useLang();
  const user = useAuthStore((state) => state.user);
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const memberId = user?.memberId;

  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState({ from: '', to: '', type: '', account: '' });
  const [exporting, setExporting] = useState('');

  const params = useMemo(
    () => ({
      page,
      limit: 20,
      from: filter.from || undefined,
      to: filter.to || undefined,
      type: filter.type || undefined,
      account: filter.account || undefined,
    }),
    [page, filter],
  );

  const { data, loading, error } = useApi('/savings/statement', params, {
    enabled: isAuthenticated && Boolean(memberId),
  });

  const { data: dashboard } = useApi('/savings/my', undefined, {
    enabled: isAuthenticated && Boolean(memberId),
  });

  useEffect(() => {
    setPage(1);
  }, [filter.from, filter.to, filter.type, filter.account]);

  const transactions = data?.items || [];
  const summary = data?.summary || { totalCredit: 0, totalDebit: 0, balance: 0 };
  const accounts = dashboard?.accounts || [];

  const handleExport = async (format) => {
    if (!memberId || exporting) return;
    setExporting(format);
    try {
      if (format === 'pdf') {
        const query = new URLSearchParams();
        if (filter.from) query.set('from', filter.from);
        if (filter.to) query.set('to', filter.to);
        if (filter.type) query.set('type', filter.type);
        if (filter.account) query.set('account', filter.account);
        await downloadFile(`/api/savings/statement/pdf?${query.toString()}`, 'savings-statement.pdf');
      } else {
        const exported = await apiGet('/savings/statement/export', { ...params, page: 1, limit: 10000 });
        const rows = exported?.items || [];
        const header = ['Date', 'Transaction No', 'Type', 'Account', 'Amount (Paisa)', 'Status', 'Receipt No'];
        const escape = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
        const lines = [
          header.map(escape).join(','),
          ...rows.map((txn) =>
            [
              new Date(txn.createdAt).toISOString(),
              txn.txnNo,
              txn.type,
              txn.account?.accountNo,
              txn.amountPaisa,
              txn.status,
              txn.receiptNo,
            ]
              .map(escape)
              .join(','),
          ),
        ];
        const blob = new Blob([`\uFEFF${lines.join('\n')}`], { type: 'text/csv;charset=utf-8;' });
        const url = window.URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = 'savings-statement.csv';
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
        window.URL.revokeObjectURL(url);
      }
    } catch (exportError) {
      toast.error(describeApiError(exportError) || tr('payments.downloadFailed'));
    } finally {
      setExporting('');
    }
  };

  if (!memberId) {
    return (
      <AppShell>
        <PageHeader title={tr('statement.title')} subtitle={tr('statement.credit')} />
        <Alert variant="warning">
          <Icon name="alertTriangle" className="h-5 w-5" />
          <div>
            <p className="font-medium">{tr('profile.noMember')}</p>
            <p className="mt-1 text-sm">{tr('profile.noMemberDesc')}</p>
          </div>
        </Alert>
      </AppShell>
    );
  }

  return (
    <AppShell>
      <PageHeader
        title={tr('statement.title')}
        subtitle={`${tr('statement.credit')} / ${tr('statement.debit')}`}
        actions={
          <div className="flex gap-2">
            <Button
              variant="secondary"
              onClick={() => handleExport('csv')}
              loading={exporting === 'csv'}
              loadingLabel={tr('common.loading')}
            >
              {tr('statement.downloadCsv')}
            </Button>
            <Button
              onClick={() => handleExport('pdf')}
              loading={exporting === 'pdf'}
              loadingLabel={tr('common.loading')}
            >
              {tr('statement.downloadPdf')}
            </Button>
          </div>
        }
      />

      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Card className="border-l-4 border-green-500 p-4">
          <p className="text-sm text-brand-500">{tr('statement.credit')}</p>
          <p className="text-2xl font-bold text-green-600">{formatMoney(summary.totalCredit || 0)}</p>
        </Card>
        <Card className="border-l-4 border-red-500 p-4">
          <p className="text-sm text-brand-500">{tr('statement.debit')}</p>
          <p className="text-2xl font-bold text-red-600">{formatMoney(summary.totalDebit || 0)}</p>
        </Card>
        <Card className="border-l-4 border-brand-500 p-4">
          <p className="text-sm text-brand-500">{tr('savings.balanceAfter')}</p>
          <p className="text-2xl font-bold text-brand-900">{formatMoney(summary.balance || 0)}</p>
        </Card>
      </div>

      <Card className="mb-6 p-4">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
          <div className="flex-1">
            <Input
              label={tr('statement.dateFrom')}
              type="date"
              value={filter.from}
              onChange={(event) => setFilter((prev) => ({ ...prev, from: event.target.value }))}
            />
          </div>
          <div className="flex-1">
            <Input
              label={tr('statement.dateTo')}
              type="date"
              value={filter.to}
              onChange={(event) => setFilter((prev) => ({ ...prev, to: event.target.value }))}
            />
          </div>
          <div className="flex-1">
            <Select
              label={tr('savings.type')}
              value={filter.type}
              onChange={(event) => setFilter((prev) => ({ ...prev, type: event.target.value }))}
              options={[
                { value: '', label: tr('common.all') },
                { value: 'deposit', label: tr('txn.deposit') },
                { value: 'withdrawal', label: tr('txn.withdrawal') },
                { value: 'adjustment', label: tr('txn.adjustment') },
                { value: 'interest', label: tr('txn.interest') },
                { value: 'fee', label: tr('txn.fee') },
              ]}
            />
          </div>
          <div className="flex-1">
            <Select
              label={tr('savings.account')}
              value={filter.account}
              onChange={(event) => setFilter((prev) => ({ ...prev, account: event.target.value }))}
              options={[
                { value: '', label: tr('common.all') },
                ...accounts.map((account) => ({
                  value: account._id,
                  label: `${account.accountNo} (${tr(`savings.${account.type}`)})`,
                })),
              ]}
            />
          </div>
        </div>
      </Card>

      <Card className="p-4">
        {loading && transactions.length === 0 ? (
          <div className="flex justify-center py-12">
            <LoadingSpinner size="lg" />
          </div>
        ) : error ? (
          <EmptyState icon="alert" title={tr('common.error')} description={error} />
        ) : transactions.length === 0 ? (
          <EmptyState
            icon="file"
            title={tr('statement.noTransactions')}
            description={filter.from || filter.to ? tr('statement.noTransactions') : tr('common.noData')}
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="table w-full">
                <thead>
                  <tr>
                    <th>{tr('savings.date')}</th>
                    <th>{tr('savings.type')}</th>
                    <th>{tr('savings.account')}</th>
                    <th>{tr('statement.credit')}</th>
                    <th>{tr('statement.debit')}</th>
                    <th>{tr('savings.balanceAfter')}</th>
                    <th>{tr('savings.status')}</th>
                    <th>{tr('savings.receipt')}</th>
                  </tr>
                </thead>
                <tbody>
                  {transactions.map((txn) => (
                    <tr key={txn._id}>
                      <td className="text-sm text-brand-600">{formatDate(txn.postedAt || txn.createdAt)}</td>
                      <td>
                        <Badge variant={TYPE_VARIANTS[txn.type] || 'default'}>
                          {tr(`txn.${txn.type}`) || txn.type}
                        </Badge>
                      </td>
                      <td className="text-sm text-brand-600">
                        {txn.account?.accountNo || '—'}
                        {txn.account?.type && (
                          <span className="ml-1 text-xs text-brand-400">({tr(`savings.${txn.account.type}`)})</span>
                        )}
                      </td>
                      <td className="font-medium text-green-600">
                        {['deposit', 'interest'].includes(txn.type) || (txn.type === 'adjustment' && txn.amountPaisa > 0)
                          ? formatMoney(txn.amountPaisa || 0)
                          : '—'}
                      </td>
                      <td className="font-medium text-red-600">
                        {['withdrawal', 'fee'].includes(txn.type) || (txn.type === 'adjustment' && txn.amountPaisa < 0)
                          ? formatMoney(Math.abs(txn.amountPaisa || 0))
                          : '—'}
                      </td>
                      <td className="text-sm font-medium text-brand-900">
                        {formatMoney(txn.balanceAfterPaisa || 0)}
                      </td>
                      <td>
                        <Badge variant={STATUS_VARIANTS[txn.status] || 'default'}>
                          {tr(`status.${txn.status}`) || txn.status}
                        </Badge>
                      </td>
                      <td className="font-mono text-sm text-brand-500">{txn.receiptNo || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <Pagination meta={data?.meta} onPage={setPage} />
          </>
        )}
      </Card>
    </AppShell>
  );
}
