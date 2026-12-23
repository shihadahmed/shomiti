'use client';

import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { useAuthStore } from '@/lib/auth';
import { useLang } from '@/lib/useLang';
import { useApi, apiPost } from '@/lib/useApi';
import AppShell, { decrementApprovalsTotal } from '@/components/layout/AppShell';
import PermanentDeleteButton from '@/components/ui/PermanentDeleteButton';
import {
  Icon,
  Button,
  Input,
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

const SLIP_STATUSES = [
  { value: '', label: 'All Statuses' },
  { value: 'pending', label: 'Pending' },
  { value: 'confirmed', label: 'Confirmed' },
  { value: 'failed', label: 'Failed' },
];

const METHODS = [
  { value: '', label: 'All Methods' },
  { value: 'cash', label: 'Cash' },
  { value: 'bkash', label: 'bKash' },
  { value: 'nagad', label: 'Nagad' },
  { value: 'rocket', label: 'Rocket' },
  { value: 'bank_transfer', label: 'Bank Transfer' },
];

const REQUEST_STATUSES = [
  { value: '', label: 'All Statuses' },
  { value: 'pending', label: 'Pending' },
  { value: 'approved', label: 'Approved' },
  { value: 'rejected', label: 'Rejected' },
];

export default function ApprovalsPage() {
  const router = useRouter();
  const { tr, lang } = useLang();
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);

  const [mounted, setMounted] = useState(false);
  const [activeTab, setActiveTab] = useState('slips');

  const [slipPage, setSlipPage] = useState(1);
  const [requestPage, setRequestPage] = useState(1);
  const [kycPage, setKycPage] = useState(1);

  const [slipSearch, setSlipSearch] = useState('');
  const [slipStatusFilter, setSlipStatusFilter] = useState('');
  const [slipMethodFilter, setSlipMethodFilter] = useState('');

  const [requestSearch, setRequestSearch] = useState('');
  const [requestStatusFilter, setRequestStatusFilter] = useState('');

  const [kycSearch, setKycSearch] = useState('');
  const [kycStatusFilter, setKycStatusFilter] = useState('');

  const [showSlipModal, setShowSlipModal] = useState(false);
  const [showRequestModal, setShowRequestModal] = useState(false);
  const [showKycModal, setShowKycModal] = useState(false);

  const [reviewingSlip, setReviewingSlip] = useState(null);
  const [reviewingRequest, setReviewingRequest] = useState(null);
  const [reviewingKyc, setReviewingKyc] = useState(null);

  const [slipDecision, setSlipDecision] = useState({ approved: true, reason: '' });
  const [requestDecision, setRequestDecision] = useState({ decision: 'approved', note: '' });
  const [kycDecision, setKycDecision] = useState({ decision: 'approved', reason: '' });

  const [modalError, setModalError] = useState('');
  const [reviewSubmitting, setReviewSubmitting] = useState(false);

  const slipParams = useMemo(
    () => ({
      page: slipPage,
      limit: 15,
      search: slipSearch || undefined,
      status: slipStatusFilter || undefined,
      method: slipMethodFilter || undefined,
    }),
    [slipPage, slipSearch, slipStatusFilter, slipMethodFilter]
  );

  const requestParams = useMemo(
    () => ({
      page: requestPage,
      limit: 15,
      search: requestSearch || undefined,
      status: requestStatusFilter || undefined,
    }),
    [requestPage, requestSearch, requestStatusFilter]
  );

  const kycParams = useMemo(
    () => ({
      page: kycPage,
      limit: 15,
      search: kycSearch || undefined,
      status: kycStatusFilter || undefined,
    }),
    [kycPage, kycSearch, kycStatusFilter]
  );

  const {
    data: slipData,
    loading: slipLoading,
    error: slipError,
    reload: reloadSlips,
  } = useApi('/approvals/slips', slipParams, {
    enabled: Boolean(mounted && isAuthenticated && activeTab === 'slips'),
  });

  const {
    data: requestData,
    loading: requestLoading,
    error: requestError,
    reload: reloadRequests,
  } = useApi('/approvals', requestParams, {
    enabled: Boolean(mounted && isAuthenticated && activeTab === 'requests'),
  });

  const {
    data: kycData,
    loading: kycLoading,
    error: kycError,
    reload: reloadKyc,
  } = useApi('/auth/users/kyc-pending', kycParams, {
    enabled: Boolean(mounted && isAuthenticated && activeTab === 'kyc'),
  });

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (mounted && !isAuthenticated) {
      router.replace('/login');
    }
  }, [mounted, isAuthenticated, router]);

  const handleSlipSearch = useCallback(
    (e) => {
      e.preventDefault();
      setSlipPage(1);
      reloadSlips?.();
    },
    [reloadSlips]
  );

  const handleRequestSearch = useCallback(
    (e) => {
      e.preventDefault();
      setRequestPage(1);
      reloadRequests?.();
    },
    [reloadRequests]
  );

  const openSlipReview = (slip) => {
    setModalError('');
    setReviewingSlip(slip);
    setSlipDecision({ approved: true, reason: '' });
    setShowSlipModal(true);
  };

  const openRequestReview = (request) => {
    setModalError('');
    setReviewingRequest(request);
    setRequestDecision({ decision: 'approved', note: '' });
    setShowRequestModal(true);
  };

  const openKycReview = (targetUser) => {
    setModalError('');
    setReviewingKyc(targetUser);
    setKycDecision({ decision: 'approved', reason: '' });
    setShowKycModal(true);
  };

  const closeSlipModal = () => {
    if (reviewSubmitting) return;
    setModalError('');
    setShowSlipModal(false);
    setReviewingSlip(null);
    setSlipDecision({ approved: true, reason: '' });
  };

  const closeRequestModal = () => {
    if (reviewSubmitting) return;
    setModalError('');
    setShowRequestModal(false);
    setReviewingRequest(null);
    setRequestDecision({ decision: 'approved', note: '' });
  };

  const closeKycModal = () => {
    if (reviewSubmitting) return;
    setModalError('');
    setShowKycModal(false);
    setReviewingKyc(null);
    setKycDecision({ decision: 'approved', reason: '' });
  };

  const submitKycDecision = async (decision) => {
    if (!reviewingKyc || reviewSubmitting) return;
    setModalError('');

    if (decision === 'rejected' && !kycDecision.reason.trim()) {
      setModalError(tr('approvals.rejectionReasonRequired'));
      return;
    }

    setReviewSubmitting(true);
    try {
      await apiPost(`/auth/users/${reviewingKyc._id}/kyc-decision`, {
        decision,
        reason: kycDecision.reason,
      });
      closeKycModal();
      reloadKyc?.();
    } catch (err) {
      setModalError(err?.response?.data?.message || err?.message || tr('error.generic'));
    } finally {
      setReviewSubmitting(false);
    }
  };

  const handleKycDecision = async (e) => {
    e.preventDefault();
    await submitKycDecision(kycDecision.decision);
  };

  const handleSlipDecision = async (e) => {
    e.preventDefault();
    if (!reviewingSlip || reviewSubmitting) return;
    setModalError('');

    if (!slipDecision.approved && !slipDecision.reason.trim()) {
      setModalError(tr('approvals.rejectionReasonRequired'));
      return;
    }

    setReviewSubmitting(true);
    try {
      await apiPost(`/approvals/slips/${reviewingSlip._id}/decision`, {
        decision: slipDecision.approved ? 'approved' : 'rejected',
        reason: slipDecision.reason,
      });
      if (reviewingSlip.status === 'pending') decrementApprovalsTotal();
      closeSlipModal();
      reloadSlips?.();
    } catch (err) {
      setModalError(err?.response?.data?.message || err?.message || tr('error.generic'));
    } finally {
      setReviewSubmitting(false);
    }
  };

  const handleRequestDecision = async (e) => {
    e.preventDefault();
    if (!reviewingRequest || reviewSubmitting) return;
    setModalError('');

    if (requestDecision.decision === 'rejected' && !requestDecision.note.trim()) {
      setModalError(tr('approvals.rejectionReasonRequired'));
      return;
    }

    setReviewSubmitting(true);
    try {
      await apiPost(`/approvals/${reviewingRequest._id}/decision`, requestDecision);
      const closesRequest =
        requestDecision.decision === 'rejected' ||
        (reviewingRequest.approvalCount || 0) + 1 >= (reviewingRequest.requiredApprovals || 1);
      if (reviewingRequest.status === 'pending' && closesRequest) decrementApprovalsTotal();
      closeRequestModal();
      reloadRequests?.();
    } catch (err) {
      setModalError(err?.response?.data?.message || err?.message || tr('error.generic'));
    } finally {
      setReviewSubmitting(false);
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

  const rawTitle = tr('approvals.title');
  const pageTitle =
    !rawTitle || rawTitle === 'approvals.title'
      ? lang === 'bn'
        ? 'অনুমোদন কেন্দ্র'
        : 'Approvals'
      : rawTitle;

  const slips = slipData?.items || [];
  const slipMeta = slipData?.meta || { total: 0, pages: 1 };
  const requests = requestData?.items || [];
  const requestMeta = requestData?.meta || { total: 0, pages: 1 };
  const kycItems = kycData?.items || [];
  const kycMeta = kycData?.meta || { total: 0, pages: 1 };

  const tabs = [
    {
      id: 'slips',
      label: tr('approvals.paymentSlips'),
      count: slipMeta.total || 0,
      icon: 'fileText',
    },
    {
      id: 'requests',
      label: tr('approvals.approvalRequests'),
      count: requestMeta.total || 0,
      icon: 'shield',
    },
    {
      id: 'kyc',
      label: tr('approvals.kycProfiles'),
      count: kycMeta.total || 0,
      icon: 'user',
    },
  ];

  return (
    <AppShell>
      <PageHeader title={pageTitle} subtitle={tr('approvals.subtitle')} />

      {/* Segmented Tab Bar */}
      <div className="mb-5 overflow-x-auto">
        <nav
          className="inline-flex min-w-full sm:min-w-0 gap-1.5 rounded-2xl border border-brand-200/80 bg-white p-1.5 shadow-2xs"
          aria-label="Approval Categories"
        >
          {tabs.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`flex flex-1 sm:flex-initial items-center justify-center gap-2 whitespace-nowrap rounded-xl px-4 py-2.5 text-sm font-semibold transition-all ${
                  isActive
                    ? 'bg-brand-700 text-white shadow-sm'
                    : 'text-brand-700 hover:bg-brand-50 hover:text-brand-950'
                }`}
              >
                <Icon
                  name={tab.icon}
                  className={`h-4 w-4 ${isActive ? 'text-white' : 'text-brand-500'}`}
                />
                <span>{tab.label}</span>
                <span
                  className={`rounded-full px-2 py-0.5 font-mono text-xs font-bold ${
                    isActive
                      ? 'bg-white/20 text-white'
                      : 'border border-brand-200 bg-brand-50 text-brand-700'
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Tab 1: Payment Slips */}
      {activeTab === 'slips' && (
        <>
          <form
            onSubmit={handleSlipSearch}
            className="mb-5 rounded-2xl border border-brand-200/80 bg-white p-3.5 shadow-2xs"
          >
            <div className="grid grid-cols-1 gap-3 md:grid-cols-12 md:items-center">
              <div className="relative md:col-span-6">
                <span className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-brand-400">
                  <Icon name="search" className="h-4 w-4" />
                </span>
                <input
                  type="search"
                  value={slipSearch}
                  onChange={(e) => {
                    setSlipSearch(e.target.value);
                    setSlipPage(1);
                  }}
                  placeholder={tr('savings.searchPlaceholder')}
                  className="h-10 w-full rounded-xl border border-brand-200 bg-brand-50/30 pl-10 pr-3.5 text-sm text-brand-900 placeholder:text-brand-400 transition focus:border-brand-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20"
                />
              </div>

              <div className="md:col-span-3">
                <select
                  value={slipStatusFilter}
                  onChange={(e) => {
                    setSlipStatusFilter(e.target.value);
                    setSlipPage(1);
                  }}
                  className="h-10 w-full rounded-xl border border-brand-200 bg-white px-3.5 text-sm font-medium text-brand-800 transition focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
                >
                  {SLIP_STATUSES.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-3">
                <select
                  value={slipMethodFilter}
                  onChange={(e) => {
                    setSlipMethodFilter(e.target.value);
                    setSlipPage(1);
                  }}
                  className="h-10 w-full rounded-xl border border-brand-200 bg-white px-3.5 text-sm font-medium text-brand-800 transition focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
                >
                  {METHODS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </form>

          <div className="overflow-hidden rounded-2xl border border-brand-200/90 bg-white shadow-sm">
            {slipLoading ? (
              <div className="flex min-h-[260px] items-center justify-center p-8">
                <LoadingSpinner size="md" />
              </div>
            ) : slipError ? (
              <EmptyState icon="alert" title={tr('common.error')} description={slipError} className="p-10" />
            ) : slips.length === 0 ? (
              <EmptyState icon="file" title={tr('approvals.noSlips')} description={tr('common.noData')} className="p-12" />
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-brand-200/80 text-sm">
                    <thead className="bg-brand-50/70">
                      <tr>
                        <th className="th py-3.5 text-[11px] uppercase tracking-wider">{tr('approvals.paymentNo')}</th>
                        <th className="th py-3.5 text-[11px] uppercase tracking-wider">{tr('approvals.date')}</th>
                        <th className="th py-3.5 text-[11px] uppercase tracking-wider">{tr('members.name')}</th>
                        <th className="th py-3.5 text-[11px] uppercase tracking-wider">{tr('savings.type')}</th>
                        <th className="th py-3.5 text-[11px] uppercase tracking-wider">{tr('savings.amount')}</th>
                        <th className="th py-3.5 text-[11px] uppercase tracking-wider">{tr('savings.method')}</th>
                        <th className="th py-3.5 text-[11px] uppercase tracking-wider">{tr('savings.status')}</th>
                        <th className="th py-3.5 text-[11px] uppercase tracking-wider">{tr('approvals.submittedBy')}</th>
                        <th className="th py-3.5 text-right text-[11px] uppercase tracking-wider">{tr('members.actions')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-brand-100">
                      {slips.map((slip) => (
                        <tr key={slip._id} className="tr-hover transition-colors hover:bg-brand-50/40">
                          <td className="td py-3.5 font-mono text-xs font-bold text-brand-900">
                            {slip.paymentNo}
                          </td>
                          <td className="td py-3.5 whitespace-nowrap text-xs text-brand-600">
                            {formatDate(slip.paidAt || slip.createdAt)}
                          </td>
                          <td className="td py-3.5">
                            <p className="font-semibold text-brand-950">
                              {lang === 'bn' && slip.member?.fullNameBn
                                ? slip.member.fullNameBn
                                : slip.member?.fullName || '-'}
                            </p>
                            {slip.member?.code && (
                              <span className="mt-0.5 inline-block rounded bg-brand-100/80 px-1.5 py-0.5 font-mono text-[11px] font-medium text-brand-700">
                                {slip.member.code}
                              </span>
                            )}
                          </td>
                          <td className="td py-3.5 capitalize text-brand-800">
                            {slip.savingsDue?.savingsType ? tr(`savings.${slip.savingsDue.savingsType}`) : '-'}
                          </td>
                          <td className="td py-3.5 font-mono text-sm font-bold text-brand-950">
                            {formatMoney(slip.amountPaisa || 0)}
                          </td>
                          <td className="td py-3.5 capitalize text-brand-700">
                            {tr(`method.${slip.method}`)}
                          </td>
                          <td className="td py-3.5">
                            <StatusBadge status={slip.status} />
                          </td>
                          <td className="td py-3.5 text-xs text-brand-700">
                            {slip.createdBy?.name || '-'}
                          </td>
                          <td className="td py-3.5 text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              <Button
                                type="button"
                                size="sm"
                                onClick={() => openSlipReview(slip)}
                                aria-label={tr('approvals.review')}
                              >
                                {tr('approvals.review')}
                              </Button>
                              <PermanentDeleteButton
                                entity="payments"
                                id={slip._id}
                                label={slip.paymentNo}
                                recordType="Payment"
                                onDeleted={() => reloadSlips?.()}
                              />
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <Pagination meta={slipMeta} onPage={setSlipPage} />
              </>
            )}
          </div>
        </>
      )}

      {/* Tab 2: Approval Requests */}
      {activeTab === 'requests' && (
        <>
          <form
            onSubmit={handleRequestSearch}
            className="mb-5 rounded-2xl border border-brand-200/80 bg-white p-3.5 shadow-2xs"
          >
            <div className="grid grid-cols-1 gap-3 md:grid-cols-12 md:items-center">
              <div className="relative md:col-span-9">
                <span className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-brand-400">
                  <Icon name="search" className="h-4 w-4" />
                </span>
                <input
                  type="search"
                  value={requestSearch}
                  onChange={(e) => {
                    setRequestSearch(e.target.value);
                    setRequestPage(1);
                  }}
                  placeholder={tr('savings.searchPlaceholder')}
                  className="h-10 w-full rounded-xl border border-brand-200 bg-brand-50/30 pl-10 pr-3.5 text-sm text-brand-900 placeholder:text-brand-400 transition focus:border-brand-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20"
                />
              </div>

              <div className="md:col-span-3">
                <select
                  value={requestStatusFilter}
                  onChange={(e) => {
                    setRequestStatusFilter(e.target.value);
                    setRequestPage(1);
                  }}
                  className="h-10 w-full rounded-xl border border-brand-200 bg-white px-3.5 text-sm font-medium text-brand-800 transition focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
                >
                  {REQUEST_STATUSES.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </form>

          <div className="overflow-hidden rounded-2xl border border-brand-200/90 bg-white shadow-sm">
            {requestLoading ? (
              <div className="flex min-h-[260px] items-center justify-center p-8">
                <LoadingSpinner size="md" />
              </div>
            ) : requestError ? (
              <EmptyState icon="alert" title={tr('common.error')} description={requestError} className="p-10" />
            ) : requests.length === 0 ? (
              <EmptyState icon="shield" title={tr('approvals.noRequests')} description={tr('common.noData')} className="p-12" />
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-brand-200/80 text-sm">
                    <thead className="bg-brand-50/70">
                      <tr>
                        <th className="th py-3.5 text-[11px] uppercase tracking-wider">{tr('approvals.requestNo')}</th>
                        <th className="th py-3.5 text-[11px] uppercase tracking-wider">{tr('approvals.date')}</th>
                        <th className="th py-3.5 text-[11px] uppercase tracking-wider">{tr('approvals.requestedBy')}</th>
                        <th className="th py-3.5 text-[11px] uppercase tracking-wider">{tr('approvals.entity')}</th>
                        <th className="th py-3.5 text-[11px] uppercase tracking-wider">{tr('approvals.amount')}</th>
                        <th className="th py-3.5 text-[11px] uppercase tracking-wider">{tr('approvals.status')}</th>
                        <th className="th py-3.5 text-[11px] uppercase tracking-wider">{tr('approvals.progress')}</th>
                        <th className="th py-3.5 text-right text-[11px] uppercase tracking-wider">{tr('members.actions')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-brand-100">
                      {requests.map((request) => (
                        <tr key={request._id} className="tr-hover transition-colors hover:bg-brand-50/40">
                          <td className="td py-3.5 font-mono text-xs font-bold text-brand-900">
                            {request.requestNo}
                          </td>
                          <td className="td py-3.5 whitespace-nowrap text-xs text-brand-600">
                            {formatDate(request.createdAt)}
                          </td>
                          <td className="td py-3.5">
                            <p className="font-semibold text-brand-950">
                              {lang === 'bn' && request.requestedBy?.nameBn
                                ? request.requestedBy.nameBn
                                : request.requestedBy?.name || '-'}
                            </p>
                            {request.requestedBy?.role && (
                              <span className="mt-0.5 inline-block text-xs text-brand-500">
                                {tr(`role.${request.requestedBy.role}`)}
                              </span>
                            )}
                          </td>
                          <td className="td py-3.5 capitalize text-brand-800">
                            {tr(`approvals.entity.${request.entityType}`) || request.entityType}
                          </td>
                          <td className="td py-3.5 font-mono text-sm font-bold text-brand-950">
                            {formatMoney(request.amountPaisa || 0)}
                          </td>
                          <td className="td py-3.5">
                            <StatusBadge status={request.status} />
                          </td>
                          <td className="td py-3.5">
                            <span className="inline-flex items-center rounded-lg border border-brand-200 bg-brand-50 px-2.5 py-0.5 font-mono text-xs font-semibold text-brand-800">
                              {request.approvalCount || 0} / {request.requiredApprovals || 1}
                            </span>
                          </td>
                          <td className="td py-3.5 text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              <Button
                                type="button"
                                size="sm"
                                onClick={() => openRequestReview(request)}
                                aria-label={tr('approvals.review')}
                              >
                                {tr('approvals.review')}
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <Pagination meta={requestMeta} onPage={setRequestPage} />
              </>
            )}
          </div>
        </>
      )}

      {/* Tab 3: KYC Profiles */}
      {activeTab === 'kyc' && (
        <>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setKycPage(1);
              reloadKyc?.();
            }}
            className="mb-5 rounded-2xl border border-brand-200/80 bg-white p-3.5 shadow-2xs"
          >
            <div className="grid grid-cols-1 gap-3 md:grid-cols-12 md:items-center">
              <div className="relative md:col-span-9">
                <span className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-brand-400">
                  <Icon name="search" className="h-4 w-4" />
                </span>
                <input
                  type="search"
                  value={kycSearch}
                  onChange={(e) => {
                    setKycSearch(e.target.value);
                    setKycPage(1);
                  }}
                  placeholder={tr('savings.searchPlaceholder')}
                  className="h-10 w-full rounded-xl border border-brand-200 bg-brand-50/30 pl-10 pr-3.5 text-sm text-brand-900 placeholder:text-brand-400 transition focus:border-brand-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20"
                />
              </div>

              <div className="md:col-span-3">
                <select
                  value={kycStatusFilter}
                  onChange={(e) => {
                    setKycStatusFilter(e.target.value);
                    setKycPage(1);
                  }}
                  className="h-10 w-full rounded-xl border border-brand-200 bg-white px-3.5 text-sm font-medium text-brand-800 transition focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
                >
                  <option value="">{tr('approvals.all') || 'All Statuses'}</option>
                  <option value="under_review">{tr('status.under_review')}</option>
                  <option value="rejected">{tr('status.rejected')}</option>
                  <option value="active">{tr('approvals.pendingUpdates')}</option>
                </select>
              </div>
            </div>
          </form>

          <div className="overflow-hidden rounded-2xl border border-brand-200/90 bg-white shadow-sm">
            {kycLoading ? (
              <div className="flex min-h-[260px] items-center justify-center p-8">
                <LoadingSpinner size="md" />
              </div>
            ) : kycError ? (
              <EmptyState icon="alert" title={tr('common.error')} description={kycError} className="p-10" />
            ) : kycItems.length === 0 ? (
              <EmptyState icon="user" title={tr('approvals.noKyc')} description={tr('common.noData')} className="p-12" />
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-brand-200/80 text-sm">
                    <thead className="bg-brand-50/70">
                      <tr>
                        <th className="th py-3.5 text-[11px] uppercase tracking-wider">{tr('members.name')}</th>
                        <th className="th py-3.5 text-[11px] uppercase tracking-wider">{tr('approvals.email')}</th>
                        <th className="th py-3.5 text-[11px] uppercase tracking-wider">{tr('approvals.phone')}</th>
                        <th className="th py-3.5 text-[11px] uppercase tracking-wider">{tr('approvals.submittedAt')}</th>
                        <th className="th py-3.5 text-[11px] uppercase tracking-wider">{tr('approvals.status')}</th>
                        <th className="th py-3.5 text-right text-[11px] uppercase tracking-wider">{tr('members.actions')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-brand-100">
                      {kycItems.map((kycUser) => (
                        <tr key={kycUser._id} className="tr-hover transition-colors hover:bg-brand-50/40">
                          <td className="td py-3.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-brand-950">
                                {lang === 'bn' && kycUser.profileData?.fullNameBn
                                  ? kycUser.profileData.fullNameBn
                                  : kycUser.name || kycUser.profileData?.fullName || '-'}
                              </span>
                              {kycUser.requestType === 'update' && (
                                <span className="inline-flex rounded-full border border-amber-200 bg-amber-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-800">
                                  {tr('approvals.pendingUpdate')}
                                </span>
                              )}
                            </div>
                            <p className="mt-0.5 font-mono text-xs text-brand-500">{kycUser.email}</p>
                          </td>
                          <td className="td py-3.5 text-brand-700">{kycUser.email || '-'}</td>
                          <td className="td py-3.5 font-mono text-xs text-brand-700">{kycUser.phone || '-'}</td>
                          <td className="td py-3.5 whitespace-nowrap text-xs text-brand-600">
                            {kycUser.requestType === 'update'
                              ? kycUser.kycUpdateSubmittedAt
                                ? formatDate(kycUser.kycUpdateSubmittedAt)
                                : '-'
                              : kycUser.kycSubmittedAt
                                ? formatDate(kycUser.kycSubmittedAt)
                                : '-'}
                          </td>
                          <td className="td py-3.5">
                            <StatusBadge status={kycUser.status} />
                          </td>
                          <td className="td py-3.5 text-right">
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => openKycReview(kycUser)}
                              aria-label={tr('approvals.review')}
                            >
                              {tr('approvals.review')}
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <Pagination meta={kycMeta} onPage={setKycPage} />
              </>
            )}
          </div>
        </>
      )}

      <SlipReviewModal
        open={showSlipModal}
        onClose={closeSlipModal}
        slip={reviewingSlip}
        decision={slipDecision}
        onDecisionChange={setSlipDecision}
        submitting={reviewSubmitting}
        error={modalError}
        onSubmit={handleSlipDecision}
      />

      <RequestReviewModal
        open={showRequestModal}
        onClose={closeRequestModal}
        request={reviewingRequest}
        decision={requestDecision}
        onDecisionChange={setRequestDecision}
        submitting={reviewSubmitting}
        error={modalError}
        onSubmit={handleRequestDecision}
      />

      <KycReviewModal
        open={showKycModal}
        onClose={closeKycModal}
        user={reviewingKyc}
        decision={kycDecision}
        onDecisionChange={setKycDecision}
        onDecision={submitKycDecision}
        submitting={reviewSubmitting}
        error={modalError}
        onSubmit={handleKycDecision}
      />
    </AppShell>
  );
}

function DecisionSelector({ isApprove, onApprove, onReject, approveLabel, rejectLabel, name }) {
  return (
    <div className="grid grid-cols-2 gap-3 mb-4">
      <label
        className={`flex cursor-pointer items-center gap-2.5 rounded-xl border p-3.5 transition ${
          isApprove
            ? 'border-emerald-500 bg-emerald-50/70 text-emerald-950 shadow-2xs'
            : 'border-brand-200 bg-white text-brand-700 hover:bg-brand-50'
        }`}
      >
        <input
          type="radio"
          name={name}
          checked={isApprove}
          onChange={onApprove}
          className="h-4 w-4 text-emerald-600 focus:ring-emerald-500"
        />
        <span className="text-sm font-semibold">{approveLabel}</span>
      </label>

      <label
        className={`flex cursor-pointer items-center gap-2.5 rounded-xl border p-3.5 transition ${
          !isApprove
            ? 'border-red-500 bg-red-50/70 text-red-950 shadow-2xs'
            : 'border-brand-200 bg-white text-brand-700 hover:bg-brand-50'
        }`}
      >
        <input
          type="radio"
          name={name}
          checked={!isApprove}
          onChange={onReject}
          className="h-4 w-4 text-red-600 focus:ring-red-500"
        />
        <span className="text-sm font-semibold">{rejectLabel}</span>
      </label>
    </div>
  );
}

function SlipReviewModal({
  open,
  onClose,
  slip,
  decision,
  onDecisionChange,
  submitting,
  error,
  onSubmit,
}) {
  const { tr } = useLang();

  if (!open || !slip) return null;

  return (
    <Modal isOpen={open} onClose={onClose} title={tr('approvals.reviewSlip')} size="lg">
      <form onSubmit={onSubmit} className="space-y-5">
        <div className="rounded-2xl border border-brand-200/80 bg-gradient-to-br from-brand-50/80 to-white p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-brand-200/70 pb-3.5">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-brand-500">
                {tr('savings.amount')}
              </p>
              <p className="mt-0.5 font-mono text-2xl font-extrabold text-brand-950">
                {formatMoney(slip.amountPaisa || 0)}
              </p>
            </div>
            <StatusBadge status={slip.status} />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
            <div>
              <p className="text-xs text-brand-500">{tr('approvals.paymentNo')}</p>
              <p className="mt-0.5 font-mono font-semibold text-brand-900">{slip.paymentNo}</p>
            </div>
            <div>
              <p className="text-xs text-brand-500">{tr('approvals.date')}</p>
              <p className="mt-0.5 font-semibold text-brand-900">{formatDate(slip.paidAt || slip.createdAt)}</p>
            </div>
            <div>
              <p className="text-xs text-brand-500">{tr('members.name')}</p>
              <p className="mt-0.5 font-semibold text-brand-900">{slip.member?.fullName || '-'}</p>
            </div>
            <div>
              <p className="text-xs text-brand-500">{tr('savings.type')}</p>
              <p className="mt-0.5 font-semibold capitalize text-brand-900">
                {slip.savingsDue?.savingsType ? tr(`savings.${slip.savingsDue.savingsType}`) : '-'}
              </p>
            </div>
            <div>
              <p className="text-xs text-brand-500">{tr('savings.method')}</p>
              <p className="mt-0.5 font-semibold capitalize text-brand-900">{tr(`method.${slip.method}`)}</p>
            </div>
            {slip.providerRef && (
              <div>
                <p className="text-xs text-brand-500">{tr('savings.reference')}</p>
                <p className="mt-0.5 font-mono text-brand-900">{slip.providerRef}</p>
              </div>
            )}
            {slip.senderNumber && (
              <div>
                <p className="text-xs text-brand-500">{tr('savings.sender')}</p>
                <p className="mt-0.5 font-mono text-brand-900">{slip.senderNumber}</p>
              </div>
            )}
            {slip.bankName && (
              <div>
                <p className="text-xs text-brand-500">{tr('savings.bank')}</p>
                <p className="mt-0.5 font-mono text-brand-900">{slip.bankName}</p>
              </div>
            )}
            {slip.note && (
              <div className="sm:col-span-2 rounded-xl border border-brand-100 bg-white p-3">
                <p className="text-xs text-brand-500">{tr('savings.note')}</p>
                <p className="mt-0.5 text-brand-900">{slip.note}</p>
              </div>
            )}
          </div>
        </div>

        {slip.slipUrl && (
          <div className="rounded-2xl border border-brand-200 bg-white p-4">
            <p className="mb-2.5 text-xs font-bold uppercase tracking-wider text-brand-500">
              {tr('payments.slipFile')}
            </p>
            {String(slip.slipMimeType || '').startsWith('image/') ? (
              <img
                src={`/api/savings/payments/${slip._id}/slip`}
                alt={tr('payments.slipFile')}
                className="max-h-80 w-full rounded-xl border border-brand-100 bg-brand-50/40 object-contain"
              />
            ) : (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-brand-100 bg-brand-50 p-3.5">
                <span className="flex items-center gap-2 text-sm font-medium text-brand-800">
                  <Icon name="fileText" className="h-5 w-5 text-brand-500" />
                  {tr('payments.slipFile')}
                </span>
                <a
                  href={`/api/savings/payments/${slip._id}/slip`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn-secondary text-xs"
                >
                  {tr('payments.viewSlip')}
                </a>
              </div>
            )}
          </div>
        )}

        <FormSection title={tr('approvals.decision')}>
          <DecisionSelector
            name="slip-decision"
            isApprove={decision.approved}
            onApprove={() => onDecisionChange({ ...decision, approved: true })}
            onReject={() => onDecisionChange({ ...decision, approved: false })}
            approveLabel={tr('approvals.approve')}
            rejectLabel={tr('approvals.reject')}
          />
          {!decision.approved && (
            <Input
              label={tr('approvals.rejectionReason')}
              value={decision.reason}
              onChange={(e) => onDecisionChange({ ...decision, reason: e.target.value })}
              required
              multiline
              rows={3}
            />
          )}
        </FormSection>

        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700" role="alert">
            {error}
          </div>
        )}

        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose} disabled={submitting}>
            {tr('common.cancel')}
          </Button>
          <Button
            type="submit"
            variant={decision.approved ? 'primary' : 'danger'}
            loading={submitting}
            loadingLabel={tr('common.saving')}
          >
            {decision.approved ? tr('approvals.approve') : tr('approvals.reject')}
          </Button>
        </FormActions>
      </form>
    </Modal>
  );
}

const KYC_RELATIONSHIP_KEYS = new Set(['spouse', 'child', 'parent', 'sibling', 'other']);

function isPdfUrl(url) {
  return /\.pdf($|\?)/i.test(url) || /\/raw\/upload\//i.test(url);
}

function KycDocumentPreview({ url, alt }) {
  const { tr } = useLang();

  if (!url) {
    return <span className="text-brand-400">{tr('approvals.noDocument')}</span>;
  }

  if (isPdfUrl(url)) {
    return (
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1.5 font-semibold text-brand-700 underline hover:text-brand-900"
      >
        <Icon name="fileText" className="h-4 w-4" />
        {tr('approvals.viewDocument')}
      </a>
    );
  }

  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-block"
      title={tr('approvals.viewDocument')}
    >
      <img
        src={url}
        alt={alt || ''}
        className="h-20 w-20 rounded-xl border border-brand-200 bg-white object-cover transition hover:scale-105"
      />
    </a>
  );
}

const KYC_COMPARISON_FIELDS = [
  { key: 'fullName', labelKey: 'members.fullName' },
  { key: 'fullNameBn', labelKey: 'members.fullNameBn' },
  { key: 'fatherHusbandName', labelKey: 'members.fatherHusbandName' },
  { key: 'motherName', labelKey: 'approvals.motherName' },
  { key: 'dateOfBirth', labelKey: 'approvals.dob', type: 'date' },
  { key: 'nid', labelKey: 'approvals.nid' },
  { key: 'occupation', labelKey: 'approvals.occupation' },
  { key: 'phone', labelKey: 'approvals.phone' },
  { key: 'email', labelKey: 'approvals.email' },
  { key: 'presentAddress', labelKey: 'approvals.presentAddress' },
  { key: 'permanentAddress', labelKey: 'approvals.permanentAddress' },
  { key: 'shareCount', labelKey: 'approvals.shareCount' },
  { key: 'notes', labelKey: 'approvals.notes' },
  { key: 'photo', labelKey: 'members.applicantPhoto', type: 'document' },
  { key: 'nidDocument', labelKey: 'members.nidDocument', type: 'document' },
];

const NOMINEE_CHANGE_STYLES = {
  added: 'border-emerald-200 bg-emerald-50/40',
  removed: 'border-rose-200 bg-rose-50/40',
  modified: 'border-amber-300 bg-amber-50/60',
  unchanged: 'border-brand-200 bg-white',
};

const NOMINEE_CHANGE_LABELS = {
  added: 'approvals.nomineeAdded',
  removed: 'approvals.nomineeRemoved',
  modified: 'approvals.nomineeModified',
  unchanged: 'approvals.nomineeUnchanged',
};

function comparableValue(value, type) {
  if (!value) return '';
  if (type === 'date') {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10);
  }
  return String(value).trim();
}

function nomineeComparisonKey(nominee) {
  if (!nominee) return '';
  if (nominee._id) return `id:${nominee._id}`;
  if (nominee.nid) return `nid:${nominee.nid}`;
  return `name:${nominee.name || ''}`;
}

function nomineeComparable(nominee) {
  return {
    name: nominee?.name || '',
    relation: nominee?.relation || '',
    nid: nominee?.nid || '',
    phone: nominee?.phone || '',
    percentage: Number(nominee?.percentage) || 0,
    photo: nominee?.photo || '',
    nidDocument: nominee?.nidDocument || '',
  };
}

function nomineesEqual(left, right) {
  return JSON.stringify(nomineeComparable(left)) === JSON.stringify(nomineeComparable(right));
}

function compareNominees(liveNominees, requestedNominees) {
  const live = Array.isArray(liveNominees) ? liveNominees : [];
  const requested = Array.isArray(requestedNominees) ? requestedNominees : [];
  const liveByKey = new Map(live.map((nominee) => [nomineeComparisonKey(nominee), nominee]));
  const requestedByKey = new Map(
    requested.map((nominee) => [nomineeComparisonKey(nominee), nominee])
  );
  const changes = [];

  requested.forEach((nominee) => {
    const key = nomineeComparisonKey(nominee);
    const previous = liveByKey.get(key);
    if (!previous) {
      changes.push({ key: `added-${key}`, type: 'added', live: null, requested: nominee });
    } else if (nomineesEqual(previous, nominee)) {
      changes.push({ key, type: 'unchanged', live: previous, requested: nominee });
    } else {
      changes.push({ key, type: 'modified', live: previous, requested: nominee });
    }
  });

  live.forEach((nominee) => {
    const key = nomineeComparisonKey(nominee);
    if (!requestedByKey.has(key)) {
      changes.push({
        key: `removed-${key}`,
        type: 'removed',
        live: nominee,
        requested: null,
      });
    }
  });

  return changes;
}

function ProfileComparisonValue({ value, type }) {
  if (type === 'document') {
    return <KycDocumentPreview url={value} alt="" />;
  }

  if (value === null || value === undefined || String(value).trim() === '') {
    return <span className="text-brand-400">—</span>;
  }

  if (type === 'date') {
    return <span>{formatDate(value)}</span>;
  }

  return <span>{String(value)}</span>;
}

function NomineeComparisonSide({ title, nominee }) {
  const { tr } = useLang();

  if (!nominee) {
    return (
      <div className="rounded-xl border border-dashed border-brand-200 bg-brand-50/50 p-3">
        <p className="text-[11px] font-bold uppercase tracking-wide text-brand-400">{title}</p>
        <p className="mt-2 text-sm text-brand-400">{tr('approvals.noNominee')}</p>
      </div>
    );
  }

  const relation = nominee.relation
    ? KYC_RELATIONSHIP_KEYS.has(nominee.relation)
      ? tr(`relationship.${nominee.relation}`)
      : nominee.relation
    : '-';

  return (
    <div className="rounded-xl border border-brand-200 bg-white p-3">
      <p className="text-[11px] font-bold uppercase tracking-wide text-brand-400">{title}</p>
      <dl className="mt-2 space-y-1 text-sm">
        <div className="flex items-start justify-between gap-2">
          <dt className="text-brand-500">{tr('members.nomineeRelation')}</dt>
          <dd className="text-right font-medium text-brand-900">{relation}</dd>
        </div>
        <div className="flex items-start justify-between gap-2">
          <dt className="text-brand-500">{tr('approvals.nomineeNid')}</dt>
          <dd className="text-right font-mono text-brand-900">{nominee.nid || '-'}</dd>
        </div>
        <div className="flex items-start justify-between gap-2">
          <dt className="text-brand-500">{tr('approvals.nomineePhone')}</dt>
          <dd className="text-right text-brand-900">{nominee.phone || '-'}</dd>
        </div>
        <div className="flex items-start justify-between gap-2">
          <dt className="text-brand-500">{tr('approvals.nomineeShare')}</dt>
          <dd className="text-right font-semibold text-brand-900">{Number(nominee.percentage) || 0}%</dd>
        </div>
      </dl>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <div>
          <p className="mb-1 text-[11px] text-brand-500">{tr('members.nomineePhoto')}</p>
          <KycDocumentPreview url={nominee.photo} alt={nominee.name || ''} />
        </div>
        <div>
          <p className="mb-1 text-[11px] text-brand-500">{tr('members.nomineeNidDocument')}</p>
          <KycDocumentPreview url={nominee.nidDocument} alt={nominee.name || ''} />
        </div>
      </div>
    </div>
  );
}

function ProfileUpdateComparison({ live, requested }) {
  const { tr } = useLang();

  const fields = KYC_COMPARISON_FIELDS.map((field) => {
    const liveValue = comparableValue(live?.[field.key], field.type);
    const requestedValue = comparableValue(requested?.[field.key], field.type);
    return { ...field, liveValue, requestedValue, changed: liveValue !== requestedValue };
  });
  const changedCount = fields.filter((field) => field.changed).length;
  const nomineeChanges = compareNominees(live?.nominees, requested?.nominees);
  const changedNomineeCount = nomineeChanges.filter((change) => change.type !== 'unchanged').length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-brand-200 bg-brand-50 px-4 py-3">
        <div>
          <p className="text-sm font-bold text-brand-950">
            {requested?.fullName || live?.fullName || '-'}
          </p>
          <p className="text-xs text-brand-500">{tr('approvals.requestedChanges')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${
              changedCount
                ? 'bg-amber-100 text-amber-800'
                : 'bg-emerald-100 text-emerald-800'
            }`}
          >
            {changedCount
              ? tr('approvals.changedFields', { count: changedCount })
              : tr('approvals.noChanges')}
          </span>
          {changedNomineeCount > 0 && (
            <span className="inline-flex rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-800">
              {tr('approvals.nominees')}: {changedNomineeCount}
            </span>
          )}
        </div>
      </div>

      <FormSection title={tr('approvals.requestedChanges')}>
        <div className="overflow-x-auto rounded-2xl border border-brand-200">
          <table className="min-w-full text-sm">
            <thead className="bg-brand-50/80">
              <tr>
                <th className="th">{tr('approvals.field')}</th>
                <th className="th">{tr('approvals.currentLive')}</th>
                <th className="th">{tr('approvals.requestedChanges')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-brand-100">
              {fields.map((field) => (
                <tr key={field.key} className={field.changed ? 'bg-amber-50' : ''}>
                  <td
                    className={`td whitespace-nowrap font-medium text-brand-700 ${
                      field.changed ? 'border-l-4 border-amber-400' : ''
                    }`}
                  >
                    {tr(field.labelKey)}
                  </td>
                  <td className={`td ${field.changed ? 'text-brand-500' : 'text-brand-700'}`}>
                    <ProfileComparisonValue value={field.liveValue} type={field.type} />
                  </td>
                  <td
                    className={`td ${
                      field.changed ? 'font-semibold text-amber-900' : 'text-brand-700'
                    }`}
                  >
                    <ProfileComparisonValue value={field.requestedValue} type={field.type} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </FormSection>

      <FormSection title={tr('approvals.nominees')}>
        {nomineeChanges.length === 0 ? (
          <p className="text-sm text-brand-400">{tr('approvals.noNominee')}</p>
        ) : (
          <div className="space-y-3">
            {nomineeChanges.map((change) => (
              <div
                key={change.key}
                className={`rounded-2xl border p-4 ${NOMINEE_CHANGE_STYLES[change.type]}`}
              >
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold text-brand-900">
                    {change.requested?.name || change.live?.name || tr('approvals.nominee')}
                  </p>
                  <span className="rounded-full border border-brand-200 bg-white px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-brand-700">
                    {tr(NOMINEE_CHANGE_LABELS[change.type])}
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <NomineeComparisonSide title={tr('approvals.currentLive')} nominee={change.live} />
                  <NomineeComparisonSide
                    title={tr('approvals.requestedChanges')}
                    nominee={change.requested}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </FormSection>
    </div>
  );
}

function KycReviewModal({
  open,
  onClose,
  user,
  decision,
  onDecisionChange,
  onDecision,
  submitting,
  error,
  onSubmit,
}) {
  const { tr } = useLang();

  if (!open || !user) return null;

  const profile = user.profileData || {};
  const live = user.liveData || {};
  const requested = user.requestedData || profile;
  const isUpdate = user.requestType === 'update';
  const nominees = Array.isArray(profile.nominees) ? profile.nominees : [];
  const fullName = (isUpdate ? requested.fullName : profile.fullName) || user.name || '-';

  const relationLabel = (relation) => {
    if (!relation) return '-';
    return KYC_RELATIONSHIP_KEYS.has(relation) ? tr(`relationship.${relation}`) : relation;
  };

  const handleFormSubmit = (event) => {
    event.preventDefault();
    if (!isUpdate) onSubmit(event);
  };

  return (
    <Modal
      isOpen={open}
      onClose={onClose}
      title={isUpdate ? tr('approvals.reviewProfileUpdate') : tr('approvals.reviewKyc')}
      size="lg"
    >
      <form onSubmit={handleFormSubmit} className="space-y-5">
        {isUpdate ? (
          <ProfileUpdateComparison live={live} requested={requested} />
        ) : (
          <>
            <div className="rounded-2xl border border-brand-200/80 bg-brand-50/70 p-5">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                <div className="sm:col-span-2">
                  <p className="text-xs text-brand-500">{tr('members.name')}</p>
                  <p className="font-bold text-brand-950">{fullName}</p>
                  {profile.fullNameBn && <p className="text-brand-700">{profile.fullNameBn}</p>}
                </div>
                <div>
                  <p className="text-xs text-brand-500">{tr('approvals.email')}</p>
                  <p className="font-semibold text-brand-900">{profile.email || user.email || '-'}</p>
                </div>
                <div>
                  <p className="text-xs text-brand-500">{tr('approvals.phone')}</p>
                  <p className="font-semibold text-brand-900">{profile.phone || user.phone || '-'}</p>
                </div>
                <div>
                  <p className="text-xs text-brand-500">{tr('approvals.nid')}</p>
                  <p className="font-mono font-semibold text-brand-900">{profile.nid || '-'}</p>
                </div>
                <div>
                  <p className="text-xs text-brand-500">{tr('approvals.dob')}</p>
                  <p className="font-semibold text-brand-900">
                    {profile.dateOfBirth ? formatDate(profile.dateOfBirth) : '-'}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-brand-500">{tr('members.fatherHusbandName')}</p>
                  <p className="font-semibold text-brand-900">
                    {profile.fatherHusbandName || profile.fatherName || '-'}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-brand-500">{tr('approvals.motherName')}</p>
                  <p className="font-semibold text-brand-900">{profile.motherName || '-'}</p>
                </div>
                <div>
                  <p className="text-xs text-brand-500">{tr('approvals.spouseName')}</p>
                  <p className="font-semibold text-brand-900">{profile.spouseName || '-'}</p>
                </div>
                <div>
                  <p className="text-xs text-brand-500">{tr('approvals.occupation')}</p>
                  <p className="font-semibold text-brand-900">{profile.occupation || '-'}</p>
                </div>
                <div className="sm:col-span-2 border-t border-brand-200 pt-2.5 mt-1">
                  <p className="text-xs text-brand-500 font-medium mb-1">{tr('approvals.presentAddress')}</p>
                  <p className="whitespace-pre-line text-brand-900">{profile.presentAddress || '-'}</p>
                </div>
                <div className="sm:col-span-2">
                  <p className="text-xs text-brand-500 font-medium mb-1">{tr('approvals.permanentAddress')}</p>
                  <p className="whitespace-pre-line text-brand-900">{profile.permanentAddress || '-'}</p>
                </div>
                <div>
                  <p className="text-xs text-brand-500">{tr('approvals.shareCount')}</p>
                  <p className="font-semibold text-brand-900">{profile.shareCount || '0'}</p>
                </div>
                <div>
                  <p className="text-xs text-brand-500">{tr('approvals.submittedAt')}</p>
                  <p className="font-semibold text-brand-900">
                    {user.kycSubmittedAt ? formatDate(user.kycSubmittedAt) : '-'}
                  </p>
                </div>
                {profile.notes && (
                  <div className="sm:col-span-2">
                    <p className="text-xs text-brand-500">{tr('approvals.notes')}</p>
                    <p className="text-brand-900 italic">"{profile.notes}"</p>
                  </div>
                )}
              </div>
            </div>

            <FormSection title={tr('approvals.documents')}>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <p className="mb-1.5 text-xs font-medium text-brand-500">{tr('members.applicantPhoto')}</p>
                  <KycDocumentPreview url={profile.photo} alt={fullName} />
                </div>
                <div>
                  <p className="mb-1.5 text-xs font-medium text-brand-500">{tr('members.nidDocument')}</p>
                  <KycDocumentPreview url={profile.nidDocument} alt={tr('members.nidDocument')} />
                </div>
              </div>
            </FormSection>

            <FormSection title={tr('approvals.nominees')}>
              {nominees.length === 0 ? (
                <p className="text-sm text-brand-400">{tr('approvals.noDocument')}</p>
              ) : (
                <div className="space-y-3">
                  {nominees.map((nominee, index) => (
                    <div
                      key={nominee._id || index}
                      className="rounded-2xl border border-brand-200 bg-white p-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <p className="font-semibold text-brand-900">
                            {nominee.name || tr('members.nominee', { idx: index + 1 })}
                          </p>
                          <p className="text-xs text-brand-500">
                            {relationLabel(nominee.relation)} · {tr('approvals.nomineeShare')}:{' '}
                            {Number(nominee.percentage) || 0}%
                          </p>
                        </div>
                      </div>
                      <div className="mt-3 grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
                        <div>
                          <p className="text-xs text-brand-500">{tr('approvals.nomineeNid')}</p>
                          <p className="font-mono text-brand-900">{nominee.nid || '-'}</p>
                        </div>
                        <div>
                          <p className="text-xs text-brand-500">{tr('approvals.nomineePhone')}</p>
                          <p className="text-brand-900">{nominee.phone || '-'}</p>
                        </div>
                        <div>
                          <p className="mb-1 text-xs text-brand-500">{tr('members.nomineePhoto')}</p>
                          <KycDocumentPreview url={nominee.photo} alt={nominee.name || ''} />
                        </div>
                        <div>
                          <p className="mb-1 text-xs text-brand-500">{tr('members.nomineeNidDocument')}</p>
                          <KycDocumentPreview url={nominee.nidDocument} alt={nominee.name || ''} />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </FormSection>
          </>
        )}

        {isUpdate ? (
          <FormSection title={tr('approvals.decision')}>
            <Input
              label={tr('approvals.rejectionReason')}
              value={decision.reason}
              onChange={(e) => onDecisionChange({ ...decision, reason: e.target.value })}
              multiline
              rows={3}
            />
            <p className="mt-2 text-xs text-brand-500">{tr('approvals.updateReasonHint')}</p>
          </FormSection>
        ) : (
          <FormSection title={tr('approvals.decision')}>
            <DecisionSelector
              name="kyc-decision"
              isApprove={decision.decision === 'approved'}
              onApprove={() => onDecisionChange({ ...decision, decision: 'approved' })}
              onReject={() => onDecisionChange({ ...decision, decision: 'rejected' })}
              approveLabel={tr('approvals.approve')}
              rejectLabel={tr('approvals.reject')}
            />
            <Input
              label={decision.decision === 'rejected' ? tr('approvals.rejectionReason') : tr('approvals.note')}
              value={decision.reason}
              onChange={(e) => onDecisionChange({ ...decision, reason: e.target.value })}
              required={decision.decision === 'rejected'}
              multiline
              rows={3}
            />
          </FormSection>
        )}

        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700" role="alert">
            {error}
          </div>
        )}

        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose} disabled={submitting}>
            {tr('common.cancel')}
          </Button>
          {isUpdate ? (
            <>
              <Button
                type="button"
                variant="danger"
                loading={submitting}
                loadingLabel={tr('common.saving')}
                onClick={() => onDecision('rejected')}
              >
                {tr('approvals.rejectRequest')}
              </Button>
              <Button
                type="button"
                variant="primary"
                loading={submitting}
                loadingLabel={tr('common.saving')}
                onClick={() => onDecision('approved')}
              >
                {tr('approvals.approveUpdates')}
              </Button>
            </>
          ) : (
            <Button
              type="submit"
              variant={decision.decision === 'approved' ? 'primary' : 'danger'}
              loading={submitting}
              loadingLabel={tr('common.saving')}
            >
              {decision.decision === 'approved' ? tr('approvals.approve') : tr('approvals.reject')}
            </Button>
          )}
        </FormActions>
      </form>
    </Modal>
  );
}

function RequestReviewModal({
  open,
  onClose,
  request,
  decision,
  onDecisionChange,
  submitting,
  error,
  onSubmit,
}) {
  const { tr } = useLang();

  if (!open || !request) return null;

  return (
    <Modal isOpen={open} onClose={onClose} title={tr('approvals.reviewRequest')} size="lg">
      <form onSubmit={onSubmit} className="space-y-5">
        <div className="rounded-2xl border border-brand-200/80 bg-gradient-to-br from-brand-50/80 to-white p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-brand-200/70 pb-3.5">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-brand-500">
                {tr('approvals.amount')}
              </p>
              <p className="mt-0.5 font-mono text-2xl font-extrabold text-brand-950">
                {formatMoney(request.amountPaisa || 0)}
              </p>
            </div>
            <span className="inline-flex items-center rounded-xl border border-brand-200 bg-white px-3 py-1 font-mono text-xs font-bold text-brand-800">
              {request.approvalCount || 0} / {request.requiredApprovals || 1} {tr('approvals.approvals')}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
            <div>
              <p className="text-xs text-brand-500">{tr('approvals.requestNo')}</p>
              <p className="mt-0.5 font-mono font-semibold text-brand-900">{request.requestNo}</p>
            </div>
            <div>
              <p className="text-xs text-brand-500">{tr('approvals.date')}</p>
              <p className="mt-0.5 font-semibold text-brand-900">{formatDate(request.createdAt)}</p>
            </div>
            <div>
              <p className="text-xs text-brand-500">{tr('approvals.requestedBy')}</p>
              <p className="mt-0.5 font-semibold text-brand-900">{request.requestedBy?.name || '-'}</p>
            </div>
            <div>
              <p className="text-xs text-brand-500">{tr('approvals.entity')}</p>
              <p className="mt-0.5 font-semibold capitalize text-brand-900">
                {tr(`approvals.entity.${request.entityType}`) || request.entityType}
              </p>
            </div>
            <div className="sm:col-span-2">
              <p className="text-xs text-brand-500">{tr('approvals.action')}</p>
              <p className="mt-0.5 font-semibold text-brand-900">{request.action}</p>
            </div>
            {request.metadata && Object.keys(request.metadata).length > 0 && (
              <div className="sm:col-span-2">
                <p className="mb-1 text-xs text-brand-500">{tr('approvals.metadata')}</p>
                <pre className="max-h-40 overflow-auto rounded-xl border border-brand-200 bg-white p-3 text-xs text-brand-700">
                  {JSON.stringify(request.metadata, null, 2)}
                </pre>
              </div>
            )}
          </div>
        </div>

        <FormSection title={tr('approvals.decision')}>
          <DecisionSelector
            name="request-decision"
            isApprove={decision.decision === 'approved'}
            onApprove={() => onDecisionChange({ ...decision, decision: 'approved' })}
            onReject={() => onDecisionChange({ ...decision, decision: 'rejected' })}
            approveLabel={tr('approvals.approve')}
            rejectLabel={tr('approvals.reject')}
          />
          <Input
            label={decision.decision === 'rejected' ? tr('approvals.rejectionReason') : tr('approvals.note')}
            value={decision.note}
            onChange={(e) => onDecisionChange({ ...decision, note: e.target.value })}
            required={decision.decision === 'rejected'}
            multiline
            rows={3}
          />
        </FormSection>

        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700" role="alert">
            {error}
          </div>
        )}

        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose} disabled={submitting}>
            {tr('common.cancel')}
          </Button>
          <Button
            type="submit"
            variant={decision.decision === 'approved' ? 'primary' : 'danger'}
            loading={submitting}
            loadingLabel={tr('common.saving')}
          >
            {decision.decision === 'approved' ? tr('approvals.approve') : tr('approvals.reject')}
          </Button>
        </FormActions>
      </form>
    </Modal>
  );
}