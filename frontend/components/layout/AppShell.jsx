'use client';

import React, { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { toast } from 'react-toastify';
import { useAuthStore } from '@/lib/auth';
import { useLang } from '@/lib/useLang';
import { apiClient } from '@/lib/api';
import { Icon, Button, Modal, Input } from '@/components/ui/common';
import AppHeader from './AppHeader';
import Sidebar from './SidebarV2';

let approvalsCache = { userId: null, total: 0, promise: null };
const approvalsListeners = new Set();

function emitApprovalsChange() {
  approvalsListeners.forEach((listener) => listener());
}

export function subscribeApprovals(listener) {
  approvalsListeners.add(listener);
  return () => approvalsListeners.delete(listener);
}

export function getApprovalsTotal() {
  return approvalsCache.total;
}

export function decrementApprovalsTotal() {
  if (approvalsCache.total <= 0) return;
  approvalsCache = { ...approvalsCache, total: approvalsCache.total - 1 };
  emitApprovalsChange();
}

let notificationsCache = { userId: null, total: 0, promise: null };
const notificationsListeners = new Set();

function emitNotificationsChange() {
  notificationsListeners.forEach((listener) => listener());
}

export function subscribeNotifications(listener) {
  notificationsListeners.add(listener);
  return () => notificationsListeners.delete(listener);
}

export function getNotificationsTotal() {
  return notificationsCache.total;
}

export function incrementNotificationsTotal() {
  notificationsCache = { ...notificationsCache, total: notificationsCache.total + 1 };
  emitNotificationsChange();
}

export const KYC_BLOCKED_STATUSES = ['pending_kyc', 'under_review', 'rejected'];

const SIDEBAR_COLLAPSED_KEY = 'shomiti.sidebarCollapsed';

function readSidebarCollapsed() {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

export default function AppShell({ children }) {
  const pathname = usePathname();
  const router = useRouter();
  const { tr } = useLang();
  const user = useAuthStore((state) => state.user);
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const loadSession = useAuthStore((state) => state.loadSession);
  const logout = useAuthStore((state) => state.logout);
  const setUser = useAuthStore((state) => state.setUser);

  const [checking, setChecking] = useState(true);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const pendingApprovals = useSyncExternalStore(
    subscribeApprovals,
    getApprovalsTotal,
    () => 0,
  );
  const unreadNotifications = useSyncExternalStore(
    subscribeNotifications,
    getNotificationsTotal,
    () => 0,
  );
  const [sidebarCollapsed, setSidebarCollapsed] = useState(readSidebarCollapsed);
  const closeMobileSidebar = useCallback(() => setMobileOpen(false), []);

  useEffect(() => {
    try {
      window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, sidebarCollapsed ? '1' : '0');
    } catch {
      // Ignore storage errors (private mode, quota, etc.)
    }
  }, [sidebarCollapsed]);

  useEffect(() => {
    let active = true;
    loadSession().finally(() => {
      if (active) setChecking(false);
    });
    return () => {
      active = false;
    };
  }, [loadSession]);

  useEffect(() => {
    if (!checking && !isAuthenticated) {
      const next = encodeURIComponent(pathname || '/dashboard');
      router.replace(`/login?next=${next}`);
    }
  }, [checking, isAuthenticated, pathname, router]);

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  useEffect(() => {
    const { user: currentUser, isAuthenticated: authed } = useAuthStore.getState();
    const userId = currentUser?._id;

    if (!userId) {
      if (approvalsCache.userId !== null || approvalsCache.total !== 0) {
        approvalsCache = { userId: null, total: 0, promise: null };
        emitApprovalsChange();
      }
      return undefined;
    }

    if (!authed || currentUser.role === 'member') return undefined;

    if (approvalsCache.userId !== userId) {
      approvalsCache = { userId, total: 0, promise: null };
      approvalsCache.promise = (async () => {
        try {
          const [slips, requests] = await Promise.all([
            apiClient.get('/approvals/slips', { status: 'pending', limit: 1 }),
            apiClient.get('/approvals', { status: 'pending', limit: 1 }),
          ]);
          const totalSlips = slips.data?.data?.meta?.total || slips.data?.meta?.total || 0;
          const totalReqs = requests.data?.data?.meta?.total || requests.data?.meta?.total || 0;
          return totalSlips + totalReqs;
        } catch {
          return 0;
        }
      })();
      approvalsCache.promise.then((total) => {
        if (approvalsCache.userId !== userId) return;
        approvalsCache = { ...approvalsCache, total };
        emitApprovalsChange();
      });
    }

    return undefined;
  }, [user?._id]);

  useEffect(() => {
    const { user: currentUser, isAuthenticated: authed } = useAuthStore.getState();
    const userId = currentUser?._id;

    if (!userId) {
      if (notificationsCache.userId !== null || notificationsCache.total !== 0) {
        notificationsCache = { userId: null, total: 0, promise: null };
        emitNotificationsChange();
      }
      return undefined;
    }

    if (!authed) return undefined;

    if (notificationsCache.userId !== userId) {
      notificationsCache = { userId, total: 0, promise: null };
      notificationsCache.promise = (async () => {
        try {
          const response = await apiClient.get('/notifications/unread-count');
          return response.data?.data?.unreadTotal || 0;
        } catch {
          return 0;
        }
      })();
      notificationsCache.promise.then((total) => {
        if (notificationsCache.userId !== userId) return;
        notificationsCache = { ...notificationsCache, total };
        emitNotificationsChange();
      });
    }

    return undefined;
  }, [user?._id]);

  const KYC_BLOCKED = KYC_BLOCKED_STATUSES.includes(user?.status || '');
  const isCompleteProfile = pathname === '/complete-profile';

  if (checking) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-[#FDFBF7]">
        <div className="relative flex h-16 w-16 items-center justify-center overflow-hidden rounded-2xl bg-[#6B1D2F] shadow-xl ring-4 ring-[#D4AF37]/30">
          <img src="/logo.png" alt="" className="h-full w-full object-cover animate-pulse" aria-hidden="true" />
        </div>
        <p className="font-medium tracking-wide text-xs text-[#6B1D2F]">{tr('common.loading')}</p>
      </div>
    );
  }

  if (!isAuthenticated || !user) return null;

  /* ── KYC route guard ──
   * pending_kyc / under_review / rejected users may only reach /complete-profile.
   * Every other app route is replaced by the KYC block screen. */
  if (KYC_BLOCKED && !isCompleteProfile) {
    return (
      <div className="min-h-screen bg-[#FDFBF7] text-[#2D151B]">
        <main className="w-full flex-1 flex items-center justify-center px-4">
          <KycBlockScreen user={user} />
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-brand-50 text-brand-950">
      <AppHeader
        user={user}
        unreadNotifications={unreadNotifications}
        sidebarCollapsed={sidebarCollapsed}
        onToggleSidebar={() => setSidebarCollapsed((collapsed) => !collapsed)}
        mobileOpen={mobileOpen}
        onToggleMobile={() => setMobileOpen((open) => !open)}
        onOpenPassword={() => setPasswordOpen(true)}
        onLogout={logout}
      />

      <Sidebar
        isOpen={mobileOpen}
        onClose={closeMobileSidebar}
        isCollapsed={sidebarCollapsed}
        pendingApprovals={pendingApprovals}
      />

      <div className={`flex min-h-[calc(100vh-4rem)] min-w-0 flex-col transition-[padding-left] duration-300 ease-in-out ${sidebarCollapsed ? 'lg:pl-[68px]' : 'lg:pl-60'}`}>
        {/* Dynamic Body Content */}
        <main className="w-full min-w-0 flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {children}
        </main>

        {/* Footer */}
        <footer className="mt-auto flex w-full flex-wrap items-center justify-between gap-3 border-t border-brand-200/60 bg-white/50 px-4 py-4 text-[11px] font-medium text-stone-500 sm:px-6 lg:px-8">
          <span>{tr('login.footer', { year: new Date().getFullYear() })}</span>
          <div className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-emerald-700">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
            {tr('dashboard.sessionActive')}
          </div>
        </footer>
      </div>

      <ChangePasswordModal
        open={passwordOpen}
        onClose={() => setPasswordOpen(false)}
        onChanged={(nextUser) => setUser(nextUser)}
      />

    </div>
  );
}

function ChangePasswordModal({ open, onClose, onChanged }) {
  const { tr } = useLang();
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const submit = async (event) => {
    event.preventDefault();
    if (form.newPassword !== form.confirmPassword) {
      setError(tr('password.mismatch'));
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const response = await apiClient.post('/auth/change-password', {
        currentPassword: form.currentPassword,
        newPassword: form.newPassword,
      });
      toast.success(tr('toast.passwordChanged'));
      onChanged(response.data?.data?.user);
      setForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
      onClose();
    } catch (requestError) {
      const message = requestError?.message || tr('error.generic');
      setError(message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal isOpen={open} onClose={onClose} title={tr('password.title')} size="sm">
      <form onSubmit={submit} className="space-y-4">
        {error && <p className="rounded-xl bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700">{error}</p>}
        <Input
          label={tr('password.current')}
          type="password"
          autoComplete="current-password"
          value={form.currentPassword}
          onChange={(event) => setForm({ ...form, currentPassword: event.target.value })}
          required
        />
        <Input
          label={tr('password.new')}
          type="password"
          autoComplete="new-password"
          hint={tr('password.hint')}
          value={form.newPassword}
          onChange={(event) => setForm({ ...form, newPassword: event.target.value })}
          required
        />
        <Input
          label={tr('password.confirm')}
          type="password"
          autoComplete="new-password"
          value={form.confirmPassword}
          onChange={(event) => setForm({ ...form, confirmPassword: event.target.value })}
          required
        />
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" onClick={onClose}>{tr('common.cancel')}</Button>
          <Button type="submit" loading={loading} loadingLabel={tr('common.saving')}>{tr('password.submit')}</Button>
        </div>
      </form>
    </Modal>
  );
}

function KycBlockScreen({ user }) {
  const { tr } = useLang();

  const statusTitle = () => {
    if (user.status === 'under_review') return tr('kyc.underReviewTitle');
    if (user.status === 'rejected') return tr('kyc.rejectedTitle');
    return tr('kyc.pendingKycTitle');
  };

  const statusBody = () => {
    if (user.status === 'under_review') return tr('kyc.underReviewBody');
    if (user.status === 'rejected') return tr('kyc.rejectedBody');
    return tr('kyc.pendingKycBody');
  };

  return (
    <div className="card card-pad text-center max-w-md mx-auto py-16">
      <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-700 font-bold text-xl mx-auto mb-4">
        <Icon name="clock" className="h-6 w-6" />
      </div>
      <h3 className="text-lg font-semibold text-brand-900">{statusTitle()}</h3>
      <p className="mt-3 text-brand-500">{statusBody()}</p>
      {user.status === 'rejected' && user.rejectionReason && (
        <div className="mt-6 rounded-xl border border-red-200 bg-red-50 p-4 text-left">
          <p className="text-sm font-semibold text-red-800">{tr('kyc.rejectionReasonLabel')}</p>
          <p className="mt-1 text-sm text-red-700">{user.rejectionReason}</p>
        </div>
      )}
      <div className="mt-8">
        <Button
          type="button"
          variant="primary"
          className="w-full sm:w-auto"
          onClick={() => {
            // eslint-disable-next-line no-restricted-globals
            window.location.href = '/complete-profile';
          }}
        >
          {tr('kyc.goToProfile')}
        </Button>
      </div>
    </div>
  );
}