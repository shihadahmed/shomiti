'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useLang } from '@/lib/useLang';
import { apiGet } from '@/lib/useApi';
import AppShell from '@/components/layout/AppShell';
import {
  PageHeader,
  Card,
  Select,
  Input,
  Pagination,
  EmptyState,
  LoadingSpinner,
  Alert,
  Button,
} from '@/components/ui/common';

const ACTION_LABELS = {
  'auth.login': 'Logged in',
  'auth.logout': 'Logged out',
  'savings_settings.created': 'Created savings settings',
  'savings_settings.updated': 'Updated savings settings',
  'notification.due_generated': 'Generated due notification',
  'payment.created': 'Recorded payment',
  'payment.approved': 'Approved payment',
  'payment.rejected': 'Rejected payment',
  'member.created': 'Added member',
  'member.updated': 'Updated member',
};

const formatHumanAction = (action = '') => {
  if (ACTION_LABELS[action]) return ACTION_LABELS[action];
  const cleaned = action.replace(/[._]/g, ' ').trim();
  return cleaned ? cleaned.charAt(0).toUpperCase() + cleaned.slice(1) : '—';
};

const getDotColor = (action = '') => {
  const lower = action.toLowerCase();
  if (lower.includes('create') || lower.includes('approve') || lower.includes('confirm') || lower.includes('generate')) {
    return 'bg-emerald-500';
  }
  if (lower.includes('delete') || lower.includes('reject') || lower.includes('cancel')) {
    return 'bg-red-500';
  }
  if (lower.includes('update') || lower.includes('edit') || lower.includes('login')) {
    return 'bg-sky-500';
  }
  return 'bg-brand-400';
};

const formatRoleLabel = (role) => {
  if (!role) return '';
  return String(role)
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
};

const formatIpAddress = (ip) => {
  if (!ip) return '—';
  if (ip === '::1' || ip === '::ffff:127.0.0.1') return '127.0.0.1 (Local)';
  return String(ip).replace(/^::ffff:/, '');
};

export default function AuditPage() {
  const { tr } = useLang();

  const [user, setUser] = useState(null);
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [pagination, setPagination] = useState({ page: 1, limit: 25, total: 0, pages: 0 });
  const [filter, setFilter] = useState({ action: '', entityType: '', actor: '' });
  const [knownEntityTypes, setKnownEntityTypes] = useState([]);

  useEffect(() => {
    let active = true;
    apiGet('/auth/me')
      .then((res) => {
        if (!active) return;
        setUser(res?.data?.user || res?.user || res?.data || null);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const canViewAll = useMemo(() => {
    if (!user) return true;
    const role = user?.role?.slug || user?.role;
    const perms = Array.isArray(user?.permissions) ? user.permissions : [];
    return (
      ['super_admin', 'admin'].includes(role) ||
      perms.includes('*') ||
      perms.includes('audit.view') ||
      perms.includes('activity.viewAll')
    );
  }, [user]);

  const fetchLogs = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({
        page: String(pagination.page),
        limit: String(pagination.limit),
      });

      if (filter.action.trim()) params.append('action', filter.action.trim());
      if (filter.entityType) params.append('entityType', filter.entityType);
      if (canViewAll && filter.actor.trim()) {
        params.append('actor', filter.actor.trim());
      } else if (!canViewAll && user?._id) {
        params.append('actorId', String(user._id));
      }

      const res = await apiGet(`/audit?${params.toString()}`);
      const items = res?.data?.items || res?.items || [];
      const meta = res?.data?.meta || res?.meta || {};

      setLogs(items);
      setPagination((prev) => ({
        ...prev,
        total: meta.total ?? prev.total,
        pages: meta.pages ?? prev.pages,
      }));

      setKnownEntityTypes((prev) => {
        const merged = new Set([...prev, ...items.map((i) => i.entityType).filter(Boolean)]);
        return Array.from(merged).sort();
      });
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || 'Error loading audit logs');
    } finally {
      setLoading(false);
    }
  }, [pagination.page, pagination.limit, filter.action, filter.entityType, filter.actor, canViewAll, user]);

  useEffect(() => {
    fetchLogs();
  }, [fetchLogs]);

  const formatDateTime = (dateString) => {
    if (!dateString) return '—';
    const date = new Date(dateString);
    return date.toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  const handleFilterChange = (key, value) => {
    setFilter((prev) => ({ ...prev, [key]: value }));
    setPagination((prev) => ({ ...prev, page: 1 }));
  };

  const handleResetFilters = () => {
    setFilter({ action: '', entityType: '', actor: '' });
    setPagination((prev) => ({ ...prev, page: 1 }));
  };

  const hasActiveFilters = Boolean(filter.action || filter.entityType || filter.actor);

  return (
    <AppShell>
      <PageHeader
        title={canViewAll ? tr('nav.audit') : tr('nav.myActivity') || 'My Activity'}
        subtitle={
          canViewAll
            ? tr('admin.auditTrail') || 'System audit trail and user activity logs'
            : tr('admin.myActivitySubtitle') || 'History of your recent actions and account activity'
        }
      />

      {/* Filter Bar */}
      <Card className="mb-6 p-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-brand-600">
              {tr('settings.auditAction') || 'Action'}
            </label>
            <Input
              type="text"
              placeholder={tr('settings.auditActionPlaceholder') || 'e.g. login, savings, payment...'}
              value={filter.action}
              onChange={(e) => handleFilterChange('action', e.target.value)}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-brand-600">
              {tr('settings.auditEntity') || 'Module'}
            </label>
            <Select
              value={filter.entityType}
              onChange={(e) => handleFilterChange('entityType', e.target.value)}
              options={[
                { value: '', label: tr('common.all') || 'All Modules' },
                ...knownEntityTypes.map((t) => ({ value: t, label: t })),
              ]}
            />
          </div>

          {canViewAll && (
            <div>
              <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-brand-600">
                {tr('settings.auditActor') || 'User'}
              </label>
              <Input
                type="text"
                placeholder={tr('settings.auditActorPlaceholder') || 'Name or email...'}
                value={filter.actor}
                onChange={(e) => handleFilterChange('actor', e.target.value)}
              />
            </div>
          )}

          <div className="flex items-end">
            {hasActiveFilters && (
              <Button
                type="button"
                variant="secondary"
                onClick={handleResetFilters}
                className="w-full sm:w-auto"
              >
                {tr('common.clear') || 'Reset'}
              </Button>
            )}
          </div>
        </div>
      </Card>

      {/* Clean Minimal Table with Proper Column Padding */}
      <Card className="overflow-hidden">
        {error ? (
          <div className="p-6">
            <Alert variant="danger" title={tr('common.error')}>
              <div className="flex flex-wrap items-center gap-3">
                <span>{error}</span>
                <Button type="button" variant="secondary" onClick={fetchLogs}>
                  {tr('common.retry')}
                </Button>
              </div>
            </Alert>
          </div>
        ) : loading && logs.length === 0 ? (
          <div className="flex min-h-[35vh] flex-col items-center justify-center gap-2 py-12">
            <LoadingSpinner size="lg" />
            <p className="text-sm text-brand-500">{tr('common.loading')}</p>
          </div>
        ) : logs.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon="file"
              title={tr('settings.noAuditLogs') || 'No activity logs found'}
              description={
                hasActiveFilters
                  ? tr('settings.noMatchingLogs') || 'Try clearing or adjusting your active filters.'
                  : tr('settings.noAuditLogs') || 'No activity has been recorded yet.'
              }
            />
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b border-brand-200 bg-brand-50/60 text-xs font-bold uppercase tracking-wider text-brand-700">
                    <th className="whitespace-nowrap py-3.5 pl-6 pr-4">
                      {tr('settings.auditDate') || 'Date & Time'}
                    </th>
                    <th className="whitespace-nowrap px-4 py-3.5">
                      {tr('settings.auditAction') || 'Activity'}
                    </th>
                    <th className="whitespace-nowrap px-4 py-3.5">
                      {tr('settings.auditEntity') || 'Module'}
                    </th>
                    {canViewAll && (
                      <th className="whitespace-nowrap px-4 py-3.5">
                        {tr('settings.auditActor') || 'User'}
                      </th>
                    )}
                    <th className="whitespace-nowrap py-3.5 pl-4 pr-6 text-left">
                      {tr('settings.auditIp') || 'IP Address'}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-brand-100/80">
                  {logs.map((log) => {
                    const actorName = log.actor?.name || log.actor?.email || 'System';
                    const rawRole = log.actor?.role?.name || log.actor?.role;
                    const roleText = typeof rawRole === 'string' ? formatRoleLabel(rawRole) : '';

                    return (
                      <tr key={log._id} className="transition-colors hover:bg-brand-50/40">
                        <td className="whitespace-nowrap py-3.5 pl-6 pr-4 font-mono text-xs text-brand-600">
                          {formatDateTime(log.at || log.createdAt)}
                        </td>

                        <td className="px-4 py-3.5">
                          <div className="flex items-center gap-2.5">
                            <span
                              className={`h-2 w-2 shrink-0 rounded-full ${getDotColor(log.action)}`}
                            />
                            <span className="text-sm font-medium text-brand-900">
                              {log.summary || formatHumanAction(log.action)}
                            </span>
                          </div>
                        </td>

                        <td className="whitespace-nowrap px-4 py-3.5 text-sm text-brand-700">
                          <span>{log.entityType || '—'}</span>
                          {log.entityId && (
                            <span className="ml-1.5 font-mono text-xs text-brand-400">
                              #{String(log.entityId).slice(-6)}
                            </span>
                          )}
                        </td>

                        {canViewAll && (
                          <td className="whitespace-nowrap px-4 py-3.5 text-sm">
                            <span className="font-medium text-brand-800">{actorName}</span>
                            {roleText && (
                              <span className="ml-1.5 text-xs text-brand-400">({roleText})</span>
                            )}
                          </td>
                        )}

                        <td className="whitespace-nowrap py-3.5 pl-4 pr-6 text-left font-mono text-xs text-brand-500">
                          {formatIpAddress(log.ip)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {pagination.pages > 1 && (
              <div className="border-t border-brand-100 px-6 py-3.5">
                <Pagination
                  current={pagination.page}
                  total={pagination.pages}
                  onChange={(page) => setPagination((p) => ({ ...p, page }))}
                />
              </div>
            )}
          </>
        )}
      </Card>
    </AppShell>
  );
}