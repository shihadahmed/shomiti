'use client';

import React, { useEffect, useState, useCallback, useMemo } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuthStore } from '@/lib/auth';
import { useLang } from '@/lib/useLang';
import { useApi } from '@/lib/useApi';
import AppShell from '@/components/layout/AppShell';
import SearchParamSync from '@/components/layout/SearchParamSync';
import MemberAccessModal from '@/components/members/MemberAccessModal';
import RecordDeleteActions from '@/components/ui/RecordDeleteActions';
import {
  Icon,
  Button,
  Select,
  PageHeader,
  EmptyState,
  LoadingSpinner,
  Avatar,
  formatMoney,
  formatDate,
  StatusBadge,
  Badge,
  Pagination,
  SearchInput,
} from '@/components/ui/common';

// Safe translation helper so raw dot-keys never appear in the UI
function safeTr(tr, key, fallback) {
  const val = tr ? tr(key) : '';
  if (!val || val === key || /^[a-zA-Z]+\.[a-zA-Z.]+$/.test(val)) {
    return fallback;
  }
  return val;
}

const formatRole = (role) =>
  role === 'super_admin'
    ? 'Super Admin'
    : String(role || '')
        .replace(/_/g, ' ')
        .replace(/\b\w/g, (char) => char.toUpperCase());

export default function MembersPage() {
  const router = useRouter();
  const { tr, lang } = useLang();
  const isBn = lang === 'bn';

  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const canManageMembers = useAuthStore((state) => state.canManageMembers);
  const hasRole = useAuthStore((state) => state.hasRole);
  const isSuperAdmin = hasRole('super_admin');

  const [mounted, setMounted] = useState(false);
  const [checking, setChecking] = useState(true);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [sortBy, setSortBy] = useState('code');
  const [sortOrder, setSortOrder] = useState('asc');
  const [limit, setLimit] = useState(25);

  // Portal access panel (Super Admin only)
  const [accessMember, setAccessMember] = useState(null);
  const [showAccessModal, setShowAccessModal] = useState(false);

  const statusOptions = useMemo(
    () => [
      { value: 'all', label: safeTr(tr, 'members.allStatus', isBn ? 'সকল স্ট্যাটাস' : 'All Status') },
      { value: 'active', label: safeTr(tr, 'status.active', isBn ? 'সক্রিয়' : 'Active') },
      { value: 'inactive', label: safeTr(tr, 'status.inactive', isBn ? 'নিষ্ক্রিয়' : 'Inactive') },
      { value: 'suspended', label: safeTr(tr, 'status.suspended', isBn ? 'স্থগিত' : 'Suspended') },
      { value: 'resigned', label: safeTr(tr, 'status.resigned', isBn ? 'পদত্যাগী' : 'Resigned') },
    ],
    [tr, isBn]
  );

  const queryParams = useMemo(
    () => ({
      page,
      limit,
      sortBy,
      sortOrder,
      search: search.trim() || undefined,
      status: statusFilter !== 'all' ? statusFilter : undefined,
    }),
    [page, limit, sortBy, sortOrder, search, statusFilter]
  );

  const { data, loading, error, reload } = useApi('/members', queryParams, {
    enabled: isAuthenticated,
  });

  const handleMembersChanged = useCallback(() => {
    reload();
  }, [reload]);

  useEffect(() => {
    setMounted(true);
    let active = true;
    Promise.resolve().then(() => {
      if (active) setChecking(false);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (mounted && !checking && !isAuthenticated) {
      router.replace('/login');
    }
  }, [mounted, checking, isAuthenticated, router]);

  const handleSearch = useCallback(
    (e) => {
      e?.preventDefault();
      setPage(1);
      reload();
    },
    [reload]
  );

  const applyUrlSearch = useCallback((value) => {
    setSearch(value);
    setPage(1);
  }, []);

  const handleStatusChange = (value) => {
    setStatusFilter(value);
    setPage(1);
  };

  const resetFilters = () => {
    setSearch('');
    setStatusFilter('all');
    setSortBy('code');
    setSortOrder('asc');
    setLimit(25);
    setPage(1);
  };

  const handleLimitChange = (newLimit) => {
    setLimit(Number(newLimit));
    setPage(1);
  };

  const handleSortToggle = () => {
    setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    setPage(1);
  };

  const openAdd = () => {
    router.push('/members/add');
  };

  const openAccessModal = (member) => {
    setAccessMember(member);
    setShowAccessModal(true);
  };

  const closeAccessModal = () => {
    setShowAccessModal(false);
    setAccessMember(null);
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

  if (!isAuthenticated) return null;

  const members = data?.items || [];
  const meta = data?.meta || { total: 0, pages: 1, page, limit };
  const hasActiveFilters = Boolean(search || statusFilter !== 'all' || sortOrder !== 'asc');

  return (
    <AppShell>
      <SearchParamSync onChange={applyUrlSearch} />

      {/* Header */}
      <div className="mb-5 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <PageHeader
          title={safeTr(tr, 'members.title', isBn ? 'সদস্য ব্যবস্থাপনা' : 'Member management')}
          subtitle={safeTr(
            tr,
            'members.subtitle',
            isBn ? 'সদস্যদের প্রোফাইল, যোগাযোগের তথ্য এবং সঞ্চয় হিসাব' : 'Member profiles, contact details and savings accounts'
          )}
        />

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {isSuperAdmin && (
            <Link
              href="/roles"
              className="inline-flex items-center gap-2 rounded-xl border border-brand-200 bg-white px-3.5 py-2 text-xs font-semibold text-brand-800 transition hover:bg-brand-50"
              title={safeTr(tr, 'members.rolesAndPermissionsHint', 'Manage roles and permissions')}
            >
              <Icon name="shield" className="h-4 w-4" />
              {safeTr(tr, 'members.rolesAndPermissions', isBn ? 'রোল ও অনুমতি' : 'Roles & Permissions')}
            </Link>
          )}
          {canManageMembers?.() && (
            <Button variant="primary" onClick={openAdd} className="shadow-xs">
              <Icon name="plus" className="mr-1.5 h-4 w-4" />
              {safeTr(tr, 'members.add', isBn ? 'নতুন সদস্য' : 'Add member')}
            </Button>
          )}
        </div>
      </div>

      {/* Full-Width Search & Status Filter Bar */}
      <div className="mb-5 rounded-2xl border border-brand-200/80 bg-white p-3.5 shadow-xs">
        <form onSubmit={handleSearch} className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="min-w-0 flex-1">
            <SearchInput
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder={safeTr(
                tr,
                'members.search',
                isBn ? 'নাম, কোড, মোবাইল বা এনআইডি দিয়ে খুঁজুন...' : 'Search by name, code, mobile or NID'
              )}
              className="w-full"
            />
          </div>

          <div className="w-full shrink-0 sm:w-48">
            <Select
              value={statusFilter}
              onChange={(e) => handleStatusChange(e.target.value)}
              options={statusOptions}
              className="w-full text-xs"
            />
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex shrink-0 items-center gap-1 self-start text-xs font-semibold text-rose-600 transition hover:text-rose-700 sm:self-center"
            >
              <Icon name="x" className="h-3.5 w-3.5" />
              {safeTr(tr, 'members.clearFilters', isBn ? 'রিসেট' : 'Reset')}
            </button>
          )}
        </form>
      </div>

      {/* Members Table Card */}
      <div className="overflow-hidden rounded-2xl border border-brand-200/80 bg-white shadow-xs">
        {loading ? (
          <div className="flex flex-col items-center justify-center p-16">
            <LoadingSpinner size="lg" />
            <p className="mt-3 text-xs font-medium text-brand-500">
              {safeTr(tr, 'common.loading', isBn ? 'লোড হচ্ছে...' : 'Loading...')}
            </p>
          </div>
        ) : error ? (
          <EmptyState
            icon="alert"
            title={safeTr(tr, 'common.error', isBn ? 'ত্রুটি হয়েছে' : 'Error')}
            description={error}
            className="p-12"
          />
        ) : members.length === 0 ? (
          <EmptyState
            icon="users"
            title={safeTr(tr, 'members.empty', isBn ? 'কোনো সদস্য পাওয়া যায়নি' : 'No members found')}
            description={safeTr(tr, 'common.noData', isBn ? 'দেখানোর মতো কোনো তথ্য নেই' : 'Nothing to show yet')}
            className="p-16"
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-brand-200/70 text-left text-sm">
                <thead className="bg-[#FAF7F2] text-[11px] font-bold uppercase tracking-wider text-brand-600">
                  <tr>
                    <th
                      scope="col"
                      onClick={handleSortToggle}
                      aria-sort={sortBy === 'code' ? (sortOrder === 'asc' ? 'ascending' : 'descending') : 'none'}
                      title={isBn ? 'সিরিয়াল পরিবর্তন করতে ক্লিক করুন' : 'Click to toggle serial order'}
                      className="cursor-pointer select-none px-5 py-3 transition hover:text-brand-900"
                    >
                      <div className="inline-flex items-center gap-1.5">
                        <span>{safeTr(tr, 'members.code', isBn ? 'সদস্য কোড' : 'MEMBER CODE')}</span>
                        <Icon
                          name={sortOrder === 'asc' ? 'chevronUp' : 'chevronDown'}
                          className="h-3.5 w-3.5 text-brand-700"
                          aria-hidden="true"
                        />
                      </div>
                    </th>
                    <th scope="col" className="px-5 py-3">
                      {safeTr(tr, 'members.name', isBn ? 'নাম' : 'NAME')}
                    </th>
                    <th scope="col" className="px-4 py-3">
                      {safeTr(tr, 'members.phone', isBn ? 'মোবাইল নম্বর' : 'PRIMARY MOBILE')}
                    </th>
                    <th scope="col" className="px-4 py-3">
                      {safeTr(tr, 'members.joinDate', isBn ? 'যোগদান' : 'JOINED')}
                    </th>
                    <th scope="col" className="px-5 py-3 text-right">
                      {safeTr(tr, 'members.savings', isBn ? 'সঞ্চয়' : 'SAVINGS')}
                    </th>
                    <th scope="col" className="px-4 py-3">
                      {safeTr(tr, 'members.status', isBn ? 'স্ট্যাটাস' : 'STATUS')}
                    </th>
                    <th scope="col" className="px-4 py-3">
                      {safeTr(tr, 'members.access.role', isBn ? 'রোল' : 'ROLE')}
                    </th>
                    <th scope="col" className="px-5 py-3 text-right">
                      {safeTr(tr, 'members.actions', isBn ? 'অ্যাকশন' : 'ACTIONS')}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-brand-100/80 bg-white">
                  {members.map((member) => {
                    const memberName = isBn && member.fullNameBn ? member.fullNameBn : member.fullName;
                    const isDeleted = Boolean(member.deletedAt);

                    return (
                      <tr
                        key={member._id}
                        className={`transition-colors ${isDeleted ? 'record-row-deleted' : 'hover:bg-brand-50/40'}`}
                      >
                        <td className="whitespace-nowrap px-5 py-3">
                          <span className="rounded-md border border-brand-200/70 bg-brand-50/80 px-2 py-0.5 font-mono text-xs font-semibold text-brand-900">
                            {member.code || '—'}
                          </span>
                        </td>

                        <td className="px-5 py-3">
                          <div className="flex items-center gap-3">
                            <Avatar name={memberName} src={member.photo} size="sm" />
                            <div className="flex min-w-0 flex-col">
                              <div className="flex min-w-0 items-center gap-2">
                                {isDeleted ? (
                                  <span
                                    className="truncate font-semibold"
                                    title={safeTr(tr, 'delete.deletedRowLabel', isBn ? 'মুছে ফেলা রেকর্ড' : 'Deleted record')}
                                  >
                                    {memberName}
                                  </span>
                                ) : (
                                  <Link
                                    href={`/members/${member._id}`}
                                    className="truncate font-semibold text-brand-900 transition hover:text-brand-600"
                                  >
                                    {memberName}
                                  </Link>
                                )}
                                {isDeleted && (
                                  <span className="shrink-0 rounded-full border border-brand-200 bg-brand-50 px-1.5 py-0.5 text-[10px] font-semibold">
                                    {safeTr(tr, 'delete.deleted', isBn ? 'মুছে ফেলা হয়েছে' : 'Deleted')}
                                  </span>
                                )}
                              </div>
                              {(member.email || member.nid) && (
                                <span className="truncate font-mono text-[11px] text-brand-500">
                                  {member.email || member.nid}
                                </span>
                              )}
                            </div>
                          </div>
                        </td>

                        <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-brand-700">
                          {member.phone || '—'}
                        </td>

                        <td className="whitespace-nowrap px-4 py-3 text-xs text-brand-600">
                          {member.joinDate ? formatDate(member.joinDate) : safeTr(tr, 'common.na', 'N/A')}
                        </td>

                        <td className="whitespace-nowrap px-5 py-3 text-right font-mono text-sm font-bold text-emerald-700">
                          {formatMoney(member.savingsBalancePaisa || 0)}
                        </td>

                        <td className="whitespace-nowrap px-4 py-3">
                          <StatusBadge status={member.status} />
                        </td>

                        <td className="whitespace-nowrap px-4 py-3">
                          {member.user ? (
                            <div className="flex items-center gap-1.5">
                              <span className="text-[11px] font-bold uppercase tracking-wide text-brand-800">
                                {formatRole(member.user.role)}
                              </span>
                              <Badge variant={member.user.isActive ? 'badge-green' : 'badge-red'}>
                                {member.user.isActive
                                  ? safeTr(tr, 'members.access.enabled', isBn ? 'সক্রিয়' : 'Active')
                                  : safeTr(tr, 'members.access.disabled', isBn ? 'নিষ্ক্রিয়' : 'Disabled')}
                              </Badge>
                            </div>
                          ) : (
                            <Badge variant="warning">
                              {safeTr(tr, 'members.access.accountMissing', isBn ? 'লগইন অ্যাকাউন্ট নেই' : 'No login account')}
                            </Badge>
                          )}
                        </td>

                        <td
                          className={`whitespace-nowrap px-5 py-3 text-right ${
                            isDeleted ? 'record-actions-cell' : ''
                          }`}
                        >
                          <div className="flex items-center justify-end gap-1.5">
                            {!isDeleted && canManageMembers?.() && isSuperAdmin && (
                              <button
                                type="button"
                                onClick={() => openAccessModal(member)}
                                className="flex h-8 w-8 items-center justify-center rounded-lg border border-brand-200 bg-white text-brand-600 transition hover:bg-brand-50 hover:text-brand-900"
                                title={safeTr(tr, 'members.access.manage', isBn ? 'অ্যাক্সেস নিয়ন্ত্রণ' : 'Manage Access')}
                              >
                                <Icon name="userCog" className="h-3.5 w-3.5" />
                              </button>
                            )}
                            <RecordDeleteActions
                              entity="members"
                              record={member}
                              label={member.code || member.fullName}
                              recordType="Member"
                              onChanged={handleMembersChanged}
                            />
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Footer with 25 / 50 / 100 Rows Selector & Pagination */}
            <div className="flex flex-col gap-3 border-t border-brand-200/70 bg-[#FAF7F2]/60 px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2 text-xs font-medium text-brand-600">
                <span>{isBn ? 'প্রতি পেজে:' : 'Show:'}</span>
                <div className="inline-flex items-center gap-1 rounded-xl border border-brand-200/80 bg-white p-0.5">
                  {[25, 50, 100].map((size) => (
                    <button
                      key={size}
                      type="button"
                      onClick={() => handleLimitChange(size)}
                      className={`rounded-lg px-2.5 py-1 font-mono text-xs font-semibold transition ${
                        limit === size
                          ? 'bg-brand-800 text-white shadow-xs'
                          : 'text-brand-700 hover:bg-brand-50'
                      }`}
                    >
                      {size}
                    </button>
                  ))}
                </div>
              </div>

              <Pagination meta={meta} onPage={setPage} />
            </div>
          </>
        )}
      </div>

      {/* Portal access & role management (Super Admin only) */}
      <MemberAccessModal
        isOpen={showAccessModal}
        member={accessMember}
        onClose={closeAccessModal}
        onUpdated={() => {
          closeAccessModal();
          reload();
        }}
      />
    </AppShell>
  );
}