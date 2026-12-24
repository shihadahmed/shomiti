'use client';

import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuthStore } from '@/lib/auth';
import { useLang } from '@/lib/useLang';
import { useApi, apiPost, apiGet } from '@/lib/useApi';
import AppShell from '@/components/layout/AppShell';
import {
  Icon,
  Button,
  PageHeader,
  EmptyState,
  LoadingSpinner,
  Card,
  Badge,
  Table,
  TableHeader,
  TableRow,
  TableCell,
  TableBody,
  Modal,
  Textarea,
  Pagination,
  formatDate,
} from '@/components/ui/common';
import PermanentDeleteButton from '@/components/ui/PermanentDeleteButton';
import { toast } from 'react-toastify';

export default function SavingsAccountRequestsPage() {
  const router = useRouter();
  const { tr, lang } = useLang();
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const user = useAuthStore((state) => state.user);
  const hasRole = useAuthStore((state) => state.hasRole);

  const [mounted, setMounted] = useState(false);
  const [checking, setChecking] = useState(true);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [rejectModalOpen, setRejectModalOpen] = useState(false);
  const [rejectingId, setRejectingId] = useState(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectLoading, setRejectLoading] = useState(false);

  // Check if user has permission to access this page
  const canAccess = hasRole('super_admin', 'treasurer', 'general_secretary');

  const { data, loading, error, reload } = useApi(
    '/savings/account-requests',
    { page, limit: 20, search },
    { enabled: isAuthenticated && canAccess }
  );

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
    if (mounted && !checking && isAuthenticated && !canAccess) {
      router.replace('/dashboard');
    }
  }, [mounted, checking, isAuthenticated, canAccess, router]);

  const handleReject = async (id) => {
    if (!rejectReason.trim()) {
      toast.error(tr('savings.accountRequests.rejectionReasonRequired') || 'Rejection reason is required');
      return;
    }

    setRejectLoading(true);
    try {
      await apiPost(`/savings/account-requests/${id}/reject`, { rejectionReason: rejectReason });
      toast.success(tr('toast.accountRejected'));
      setRejectModalOpen(false);
      setRejectReason('');
      setRejectingId(null);
      reload();
    } catch (err) {
      toast.error(tr('toast.rejectionFailed'));
    } finally {
      setRejectLoading(false);
    }
  };

  const handleApprove = async (id) => {
    if (!window.confirm(tr('savings.accountRequests.approveConfirm'))) return;
    
    try {
      await apiPost(`/savings/account-requests/${id}/approve`, {});
      toast.success(tr('toast.accountApproved'));
      reload();
    } catch (err) {
      toast.error(tr('toast.approvalFailed'));
    }
  };

  const getStatusBadge = (status) => {
    const statusMap = {
      pending: { variant: 'warning', label: tr('savings.accounts.pending') },
      approved: { variant: 'success', label: tr('savings.accounts.active') },
      rejected: { variant: 'danger', label: tr('savings.accounts.rejected') },
    };
    const config = statusMap[status] || { variant: 'default', label: status };
    return <Badge variant={config.variant}>{config.label}</Badge>;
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

  if (!isAuthenticated || !canAccess) return null;

  const applications = data?.items || [];
  const meta = data?.meta || { page: 1, pages: 1, total: 0, limit: 20 };

  return (
    <AppShell>
      <div className="max-w-6xl mx-auto space-y-6 pb-12">
        <PageHeader
          title={tr('savings.accountRequests.title')}
          subtitle={tr('savings.accountRequests.subtitle')}
        />

        <Card>
          {applications.length === 0 ? (
            <EmptyState
              icon="check-circle"
              title={tr('savings.accountRequests.noPending')}
              description="All applications have been processed"
              className="py-16"
            />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableCell>{tr('savings.accountRequests.member')}</TableCell>
                    <TableCell>{tr('savings.accountRequests.requestedPeriod')}</TableCell>
                    <TableCell>{tr('savings.accountRequests.note')}</TableCell>
                    <TableCell>{tr('savings.accountRequests.requestedAt')}</TableCell>
                    <TableCell>{tr('savings.accountRequests.status')}</TableCell>
                    <TableCell className="text-right">{tr('members.actions')}</TableCell>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {applications.map((app) => (
                    <TableRow key={app._id}>
                      <TableCell>
                        <div>
                          <p className="font-medium text-brand-900">
                            {app.member?.fullNameBn || app.member?.fullName || 'Unknown'}
                          </p>
                          <p className="text-sm text-brand-500">
                            {app.member?.code} · {app.member?.phone}
                          </p>
                        </div>
                      </TableCell>
                      <TableCell>
                        <span className="font-mono text-brand-700">{app.startPeriod}</span>
                      </TableCell>
                      <TableCell>
                        {app.note ? (
                          <span className="text-sm text-brand-600">{app.note}</span>
                        ) : (
                          <span className="text-sm text-brand-300">—</span>
                        )}
                      </TableCell>
                      <TableCell>
                        <span className="text-sm text-brand-600">{formatDate(app.createdAt, { time: true })}</span>
                      </TableCell>
                      <TableCell>{getStatusBadge(app.status)}</TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end items-center gap-2">
                          {app.status === 'pending' && (
                            <>
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => {
                                  setRejectingId(app._id);
                                  setRejectModalOpen(true);
                                }}
                              >
                                <Icon name="x" className="h-4 w-4 mr-1.5" />
                                {tr('savings.accountRequests.reject')}
                              </Button>
                              <Button
                                variant="primary"
                                size="sm"
                                onClick={() => handleApprove(app._id)}
                              >
                                <Icon name="check" className="h-4 w-4 mr-1.5" />
                                {tr('savings.accountRequests.approve')}
                              </Button>
                            </>
                          )}
                          <PermanentDeleteButton
                            entity="member-savings-accounts"
                            id={app._id}
                            label={`#${app.accountNumber}`}
                            recordType="Monthly Savings Account"
                            onDeleted={() => reload()}
                          />
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}

          {meta.pages > 1 && (
            <Pagination
              meta={meta}
              onPage={setPage}
              className="border-t border-brand-200"
            />
          )}
        </Card>

        {/* Reject Modal */}
        {rejectModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
            <div className="card w-full max-w-md p-6 bg-white shadow-2xl relative animate-in fade-in zoom-in-95 duration-150">
              <div className="flex items-center justify-between pb-4 border-b border-brand-100">
                <h3 className="text-lg font-bold text-brand-900 flex items-center gap-2">
                  <Icon name="x-circle" className="h-5 w-5 text-rose-600" />
                  {tr('savings.accountRequests.reject')}
                </h3>
              </div>

              <form onSubmit={(e) => { e.preventDefault(); handleReject(rejectingId); }} className="space-y-4 pt-4">
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-brand-700 mb-1">
                    {tr('savings.accountRequests.rejectionReason')}
                  </label>
                  <Textarea
                    value={rejectReason}
                    onChange={(v) => setRejectReason(v)}
                    placeholder={tr('savings.accountRequests.rejectionReasonPlaceholder')}
                    rows={4}
                    required
                    className="w-full"
                  />
                </div>
                <div className="flex justify-end gap-2 pt-4 border-t border-brand-200">
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => {
                      setRejectModalOpen(false);
                      setRejectReason('');
                      setRejectingId(null);
                    }}
                  >
                    {tr('common.cancel')}
                  </Button>
                  <Button
                    type="submit"
                    variant="danger"
                    loading={rejectLoading}
                  >
                    {tr('savings.accountRequests.reject')}
                  </Button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}