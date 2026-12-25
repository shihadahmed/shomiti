'use client';

import React, { useEffect, useState, useMemo } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuthStore } from '@/lib/auth';
import { useLang } from '@/lib/useLang';
import { useApi } from '@/lib/useApi';
import AppShell from '@/components/layout/AppShell';
import MemberDashboard from '@/components/dashboard/MemberDashboard';
import SiteStatementCard from '@/components/dashboard/SiteStatementCard';
import {
  Icon,
  StatCard,
  PageHeader,
  EmptyState,
  Avatar,
  formatMoney,
  formatDate,
  amountWithTitle,
} from '@/components/ui/common';

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Role-based Dashboard Configuration
function getRoleConfig(role) {
  const normalized = String(role || '').toLowerCase();

  if (normalized === 'super_admin') {
    return {
      key: 'super_admin',
      showMetrics: ['totalMembers', 'totalSavings', 'todayCollection', 'monthCollection', 'totalDue', 'totalOverdue', 'totalExpenses', 'availableFund'],
      showPending: ['pendingPaymentSlips', 'pendingExpenseApprovals', 'pendingApprovalRequests'],
      showChart: true,
      quickActions: ['addMember', 'newDeposit', 'approvals', 'newExpense'],
    };
  }

  if (normalized === 'treasurer') {
    return {
      key: 'treasurer',
      showMetrics: ['totalSavings', 'todayCollection', 'monthCollection', 'totalDue', 'totalOverdue', 'totalExpenses', 'availableFund'],
      showPending: ['pendingPaymentSlips', 'pendingExpenseApprovals'],
      showChart: true,
      quickActions: ['newDeposit', 'approvals', 'newExpense'],
    };
  }

  // admin, president, general_secretary or other staff roles
  return {
    key: 'staff',
    showMetrics: ['totalMembers', 'totalSavings', 'monthCollection', 'totalDue', 'totalExpenses', 'availableFund'],
    showPending: ['pendingPaymentSlips', 'pendingExpenseApprovals', 'pendingApprovalRequests'],
    showChart: true,
    quickActions: ['addMember', 'approvals', 'newExpense'],
  };
}

export default function DashboardPage() {
  const router = useRouter();
  const { tr, lang } = useLang();
  const user = useAuthStore((state) => state.user);
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);

  const [mounted, setMounted] = useState(false);
  const [checking, setChecking] = useState(true);

  const { data: metrics } = useApi('/dashboard', undefined, {
    enabled: isAuthenticated && user?.role !== 'member',
  });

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
  }, [mounted, checking, isAuthenticated, router]);

  if (!mounted || checking) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-brand-50">
        <span className="flex h-14 w-14 animate-pulse items-center justify-center overflow-hidden rounded-xl bg-brand-700 shadow-sm ring-4 ring-brand-100">
          <img src="/logo.png" alt="" className="h-full w-full object-cover" aria-hidden="true" />
        </span>
        <p className="text-sm text-brand-500">{tr('common.loading')}</p>
      </div>
    );
  }

  if (!isAuthenticated || !user) return null;

  if (user.role === 'member') {
    return <MemberDashboard />;
  }

  const roleConfig = getRoleConfig(user.role);
  const displayName = lang === 'bn' && user.nameBn ? user.nameBn : user.name;
  const roleLabel = tr(`role.${user.role}`);
  const normalizedRole = String(user.role || '').trim().toLowerCase();
  const canAccessSiteStatement = normalizedRole === 'super_admin' || normalizedRole === 'admin';
  const lastLogin = user.lastLoginAt
    ? formatDate(user.lastLoginAt, { time: true })
    : tr('common.na');

  const allStatCards = metrics ? {
    totalMembers: { label: tr('dashboard.totalMembers'), value: (metrics.totalMembers || 0).toLocaleString(), icon: 'users', tone: 'brand', href: '/members' },
    totalSavings: { label: tr('dashboard.totalSavings'), ...amountWithTitle(metrics.totalSavingsBalance || 0), icon: 'wallet', tone: 'gold', href: '/savings' },
    todayCollection: { label: tr('dashboard.todayCollection'), ...amountWithTitle(metrics.todayCollection || 0), icon: 'trendingUp', tone: 'sky', href: '/savings/transactions' },
    monthCollection: { label: tr('dashboard.monthCollection'), ...amountWithTitle(metrics.monthCollection || 0), icon: 'calendar', tone: 'sky', href: '/savings/transactions' },
    totalDue: { label: tr('dashboard.totalDue'), ...amountWithTitle(metrics.totalDue || 0), icon: 'target', tone: 'rose', href: '/savings/dues' },
    totalOverdue: { label: tr('dashboard.totalOverdue'), ...amountWithTitle(metrics.totalOverdue || 0), icon: 'alert', tone: 'rose', href: '/savings/dues' },
    totalExpenses: { label: tr('dashboard.totalExpenses'), ...amountWithTitle(metrics.totalExpenses || 0), icon: 'calendar', tone: 'rose', href: '/expenses' },
    availableFund: { label: tr('dashboard.availableFund'), ...amountWithTitle(metrics.availableFund || 0), icon: 'wallet', tone: 'gold', href: '/savings/transactions' },
  } : {};

  const statCards = roleConfig.showMetrics
    .map((key) => allStatCards[key])
    .filter(Boolean);

  const allPendingItems = metrics ? {
    pendingPaymentSlips: { label: tr('dashboard.pendingPaymentSlips'), value: metrics.pendingPaymentSlips || 0, icon: 'file', href: '/approvals/slips' },
    pendingExpenseApprovals: { label: tr('dashboard.pendingExpenseApprovals'), value: metrics.pendingExpenseApprovals || 0, icon: 'shield', href: '/expenses' },
    pendingApprovalRequests: { label: tr('dashboard.pendingApprovalRequests'), value: metrics.pendingApprovalRequests || 0, icon: 'clock', href: '/approvals' },
  } : {};

  const pendingItems = roleConfig.showPending
    .map((key) => allPendingItems[key])
    .filter(Boolean);

  const allQuickActions = {
    addMember: { icon: 'plus', title: tr('dashboard.addMember'), desc: tr('dashboard.addMemberDesc'), href: '/members/add' },
    newDeposit: { icon: 'wallet', title: tr('dashboard.newDeposit'), desc: tr('dashboard.newDepositDesc'), href: '/savings/transactions?type=deposit' },
    approvals: { icon: 'shield', title: tr('dashboard.approvals'), desc: tr('dashboard.approvalsDesc'), href: '/approvals' },
    newExpense: { icon: 'calendar', title: tr('expenses.create'), desc: tr('dashboard.newExpenseDesc'), href: '/expenses/create' },
  };

  const quickActions = roleConfig.quickActions
    .map((key) => allQuickActions[key])
    .filter(Boolean);

  return (
    <AppShell>
      {/* ── Clean Editorial Welcome Header (No Date Range here) ── */}
      <section className="relative overflow-hidden rounded-2xl border border-brand-800 bg-brand-900 p-6 text-white sm:p-8">
        <div className="relative z-10 flex flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-md border border-emerald-400/30 bg-emerald-400/10 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-widest text-emerald-300">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                {tr('login.secure')}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-md border border-gold-300/30 bg-gold-300/10 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-widest text-gold-200">
                <Icon name="shield" className="h-3 w-3" />
                {roleLabel}
              </span>
            </div>
            <h1 className="text-balance text-2xl font-bold tracking-tight sm:text-3xl">
              {tr('dashboard.welcome', { name: displayName })}
            </h1>
            <p className="mt-1.5 max-w-xl text-sm text-brand-100/75">
              {tr('dashboard.subtitle')}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-3 rounded-xl border border-white/10 bg-white/5 px-4 py-3">
            <Avatar name={displayName} src={user?.photo} size="lg" />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-white">{displayName}</p>
              <p className="text-[11px] text-brand-100/65">{user.email || user.phone}</p>
              <p className="mt-0.5 text-[10px] text-gold-200/80">{lastLogin}</p>
            </div>
          </div>
        </div>
      </section>

      {/* ── Key Metrics Grid ── */}
      <section className="mt-8" aria-labelledby="metrics-title">
        <PageHeader
          title={tr('dashboard.funds')}
          subtitle={tr('dashboard.subtitle')}
        />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {statCards.map((card, index) => (
            <StatCard
              key={card.label}
              label={card.label}
              value={card.value}
              icon={card.icon}
              tone={card.tone}
              href={card.href}
              style={{ animationDelay: `${index * 45}ms` }}
            />
          ))}
        </div>
      </section>

      {/* ── Full-Site Financial Statement Download (Super Admin / Admin only) ── */}
      {canAccessSiteStatement && <SiteStatementCard />}

      {/* ── 3 Separate Charts (Savings, Due, Expense) with their own Date Range & Monthly/Yearly toggle ── */}
      {roleConfig.showChart && (
        <section className="mt-8 space-y-6">
          <SubjectChartCard
            title={lang === 'bn' ? 'সেভিংস চার্ট' : 'Savings Overview'}
            subtitle={lang === 'bn' ? 'তারিখ অনুযায়ী মাসিক ও বাৎসরিক সেভিংস' : 'Monthly & yearly savings by date range'}
            barClass="bg-emerald-600"
            badgeClass="border-emerald-200 bg-emerald-50 text-emerald-900"
            dotClass="bg-emerald-600"
            rawRows={metrics?.monthlyCollection || []}
            lang={lang}
            tr={tr}
          />

          <SubjectChartCard
            title={lang === 'bn' ? 'ডিউ চার্ট' : 'Due Overview'}
            subtitle={lang === 'bn' ? 'তারিখ অনুযায়ী মাসিক ও বাৎসরিক ডিউ' : 'Monthly & yearly dues by date range'}
            barClass="bg-amber-500"
            badgeClass="border-amber-200 bg-amber-50 text-amber-900"
            dotClass="bg-amber-500"
            rawRows={metrics?.monthlyDue || metrics?.monthlyDues || []}
            lang={lang}
            tr={tr}
          />

          <SubjectChartCard
            title={lang === 'bn' ? 'খরচের চার্ট' : 'Expense Overview'}
            subtitle={lang === 'bn' ? 'তারিখ অনুযায়ী মাসিক ও বাৎসরিক খরচ' : 'Monthly & yearly expenses by date range'}
            barClass="bg-rose-600"
            badgeClass="border-rose-200 bg-rose-50 text-rose-900"
            dotClass="bg-rose-600"
            rawRows={metrics?.monthlyExpense || metrics?.monthlyExpenses || []}
            lang={lang}
            tr={tr}
          />
        </section>
      )}

      {/* ── Pending Actions & Account Details Split ── */}
      <div className="mt-8 grid grid-cols-1 gap-6 xl:grid-cols-12">
        <section className="xl:col-span-5" aria-labelledby="pending-title">
          <div className="mb-3">
            <h2 id="pending-title" className="text-base font-semibold tracking-tight text-brand-900">
              {tr('dashboard.pendingApprovals')}
            </h2>
            <p className="text-xs text-brand-500">{tr('dashboard.pendingActionsSubtitle')}</p>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 xl:grid-cols-1">
            {pendingItems.map((item, index) => (
              <StatCard
                key={item.label}
                label={item.label}
                value={item.value.toString()}
                icon={item.icon}
                tone="rose"
                href={item.href}
                style={{ animationDelay: `${index * 60}ms` }}
              />
            ))}
          </div>
        </section>

        <section className="xl:col-span-7" aria-labelledby="account-title">
          <div className="mb-3">
            <h2 id="account-title" className="text-base font-semibold tracking-tight text-brand-900">
              {tr('members.account')}
            </h2>
            <p className="text-xs text-brand-500">{tr('dashboard.accountDetailsSubtitle')}</p>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <DetailCard label={tr('shell.signedInAs')} value={roleLabel} icon="shield" />
            <DetailCard label={tr('members.email')} value={user.email || tr('common.na')} icon="globe" mono />
            <DetailCard label={tr('members.phone')} value={user.phone || tr('common.na')} icon="phone" mono />
            <DetailCard label={tr('dashboard.memberSince')} value={lastLogin} icon="clock" />
          </div>

          <div className="mt-6">
            <h2 id="quick-title" className="mb-3 text-base font-semibold tracking-tight text-brand-900">
              {tr('dashboard.quickActions')}
            </h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {quickActions.map((action) => (
                <QuickAction
                  key={action.href}
                  icon={action.icon}
                  title={action.title}
                  desc={action.desc}
                  href={action.href}
                />
              ))}
            </div>
          </div>
        </section>
      </div>
    </AppShell>
  );
}

/* ── Reusable Chart Card (Independent Date Range + Monthly/Yearly Toggle) ── */
function SubjectChartCard({
  title,
  subtitle,
  barClass,
  badgeClass,
  dotClass,
  rawRows,
  lang,
  tr,
}) {
  const [period, setPeriod] = useState('monthly'); // 'monthly' | 'yearly'
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const { rows, total } = useMemo(() => {
    const fromMonth = fromDate ? fromDate.slice(0, 7) : '';
    const toMonth = toDate ? toDate.slice(0, 7) : '';

    // Filter rows by the chart's own date range
    const filtered = (rawRows || []).filter((row) => {
      const key = `${row.year}-${String(row.month || 1).padStart(2, '0')}`;
      if (fromMonth && key < fromMonth) return false;
      if (toMonth && key > toMonth) return false;
      return true;
    });

    const map = new Map();
    let sum = 0;

    filtered.forEach((row) => {
      const value = row.totalPaisa || 0;
      sum += value;

      if (period === 'monthly') {
        const key = `${row.year}-${String(row.month || 1).padStart(2, '0')}`;
        const label = `${MONTH_NAMES[(row.month || 1) - 1]} ${String(row.year).slice(-2)}`;
        const prev = map.get(key) || { key, label, value: 0 };
        prev.value += value;
        map.set(key, prev);
      } else {
        const key = String(row.year);
        const prev = map.get(key) || { key, label: key, value: 0 };
        prev.value += value;
        map.set(key, prev);
      }
    });

    const sorted = Array.from(map.values()).sort((a, b) => a.key.localeCompare(b.key));
    return {
      rows: period === 'monthly' && !fromDate && !toDate ? sorted.slice(-12) : sorted,
      total: sum,
    };
  }, [rawRows, period, fromDate, toDate]);

  const maxValue = rows.reduce((max, r) => Math.max(max, r.value), 0) || 1;
  const hasFilter = Boolean(fromDate || toDate);

  return (
    <div className="rounded-2xl border border-brand-200 bg-white p-5 shadow-sm sm:p-6">
      {/* Header + Controls */}
      <div className="flex flex-col gap-4 border-b border-brand-100 pb-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <span className={`h-2.5 w-2.5 rounded-sm ${dotClass}`} />
            <h2 className="text-base font-semibold tracking-tight text-brand-900">{title}</h2>
            <span className={`rounded-md border px-2.5 py-0.5 font-mono text-xs font-bold ${badgeClass}`}>
              {formatMoney(total)}
            </span>
          </div>
          <p className="mt-1 text-xs text-brand-500">{subtitle}</p>
        </div>

        {/* Independent Date Range + Monthly/Yearly Toggle */}
        <div className="flex flex-wrap items-end gap-2.5">
          <div>
            <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-brand-400">
              {lang === 'bn' ? 'শুরু' : 'From'}
            </label>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="rounded-lg border border-brand-200 bg-brand-50/60 px-2.5 py-1.5 text-xs text-brand-900 outline-none focus:border-brand-500"
            />
          </div>
          <div>
            <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-brand-400">
              {lang === 'bn' ? 'শেষ' : 'To'}
            </label>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="rounded-lg border border-brand-200 bg-brand-50/60 px-2.5 py-1.5 text-xs text-brand-900 outline-none focus:border-brand-500"
            />
          </div>
          {hasFilter && (
            <button
              type="button"
              onClick={() => {
                setFromDate('');
                setToDate('');
              }}
              className="rounded-lg border border-brand-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-brand-700 hover:bg-brand-50"
            >
              {lang === 'bn' ? 'রিসেট' : 'Reset'}
            </button>
          )}
          <div className="inline-flex rounded-lg border border-brand-200 bg-brand-50 p-0.5">
            <button
              type="button"
              onClick={() => setPeriod('monthly')}
              className={`rounded-md px-3 py-1 text-xs font-semibold transition ${
                period === 'monthly' ? 'bg-brand-900 text-white' : 'text-brand-600 hover:text-brand-900'
              }`}
            >
              {lang === 'bn' ? 'মাসিক' : 'Monthly'}
            </button>
            <button
              type="button"
              onClick={() => setPeriod('yearly')}
              className={`rounded-md px-3 py-1 text-xs font-semibold transition ${
                period === 'yearly' ? 'bg-brand-900 text-white' : 'text-brand-600 hover:text-brand-900'
              }`}
            >
              {lang === 'bn' ? 'বাৎসরিক' : 'Yearly'}
            </button>
          </div>
        </div>
      </div>

      {/* Chart Area */}
      <div className="mt-5">
        {rows.length === 0 ? (
          <EmptyState
            icon="trendingUp"
            title={tr('dashboard.noTrendData')}
            description={tr('dashboard.trendEmptyDesc')}
            className="py-10"
          />
        ) : (
          <div className="overflow-x-auto pb-2">
            <div className="flex min-w-[420px] items-end justify-between gap-3 pt-6" style={{ height: '220px' }}>
              {rows.map((row) => {
                const heightPct = Math.max((row.value / maxValue) * 100, row.value > 0 ? 4 : 0);
                return (
                  <div key={row.key} className="group flex h-full flex-1 flex-col items-center justify-end gap-2">
                    <div className="flex h-full w-full items-end justify-center border-b border-brand-200 px-1 pb-1">
                      <div
                        title={`${row.label}: ${formatMoney(row.value)}`}
                        className={`w-full max-w-[36px] rounded-t-md transition-all duration-300 group-hover:opacity-85 ${barClass}`}
                        style={{ height: `${heightPct}%` }}
                      />
                    </div>
                    <span className="whitespace-nowrap text-[11px] font-medium text-brand-500">
                      {row.label}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function DetailCard({ label, value, icon, mono = false }) {
  return (
    <div className="flex items-start gap-3 rounded-xl border border-brand-200 bg-white p-4">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-700 ring-1 ring-inset ring-brand-200/70">
        <Icon name={icon} className="h-4 w-4" />
      </span>
      <div className="min-w-0">
        <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-brand-400">{label}</p>
        <p className={`mt-1 truncate text-[13px] font-semibold text-brand-900 ${mono ? 'font-mono' : ''}`} title={String(value)}>
          {value}
        </p>
      </div>
    </div>
  );
}

function QuickAction({ icon, title, desc, href }) {
  return (
    <Link
      href={href}
      className="group relative flex items-start gap-3.5 overflow-hidden rounded-xl border border-brand-200 bg-white p-4 transition hover:border-brand-400 hover:bg-brand-50/40"
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-brand-100 text-brand-700 transition group-hover:bg-brand-900 group-hover:text-gold-300">
        <Icon name={icon} className="h-5 w-5" />
      </span>
      <div className="min-w-0">
        <p className="text-sm font-semibold text-brand-900">{title}</p>
        <p className="mt-0.5 text-xs text-brand-500">{desc}</p>
      </div>
    </Link>
  );
}