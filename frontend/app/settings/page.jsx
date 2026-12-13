'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuthStore } from '@/lib/auth';
import { useLang } from '@/lib/useLang';
import { useApi, apiPost, apiPatch, apiGet } from '@/lib/useApi';
import AppShell from '@/components/layout/AppShell';
import {
  Icon,
  Button,
  PageHeader,
  EmptyState,
  LoadingSpinner,
  formatDate,
  Tab,
  Tabs,
  Table,
  TableHeader,
  TableRow,
  TableCell,
  TableBody,
  Pagination,
  Input,
  Alert,
  Select,
  Badge,
} from '@/components/ui/common';
import { FormSection, FormActions } from '@/components/ui/form';
import { toast } from 'react-toastify';
import { ManualEntryModal } from '@/components/savings/ManualEntryModal';

export default function SettingsPage() {
  const router = useRouter();
  const { tr, lang, setLang } = useLang();
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const logout = useAuthStore((state) => state.logout);
  const hasRole = useAuthStore((state) => state.hasRole);
  const hasPermission = useAuthStore((state) => state.hasPermission);

  const [mounted, setMounted] = useState(false);
  const [checking, setChecking] = useState(true);
  const [activeTab, setActiveTab] = useState('general');
  const [auditPage, setAuditPage] = useState(1);
  const [isPasswordModalOpen, setIsPasswordModalOpen] = useState(false);

  const emptySavingsForm = {
    monthlyPrincipal: '',
    halfYearlyPrincipal: '',
    monthlyDueDay: '20',
    lateFeePercent: '5',
    savingsStartPeriod: '',
  };

  function toSavingsForm(settings) {
    if (!settings) return emptySavingsForm;
    return {
      monthlyPrincipal: String((settings.monthlyPrincipalPaisa || 0) / 100),
      halfYearlyPrincipal: String((settings.halfYearlyPrincipalPaisa || 0) / 100),
      monthlyDueDay: String(settings.monthlyDueDay ?? 20),
      lateFeePercent: String(settings.lateFeePercent ?? 5),
      savingsStartPeriod: settings.savingsStartPeriod || '',
    };
  }

  const { data: auditData, loading: auditLoading, error: auditError } = useApi(
    '/audit',
    { page: auditPage, limit: 20 },
    { enabled: isAuthenticated && activeTab === 'audit' }
  );

  const canManageSavings = hasPermission('savings.configure') || hasPermission('savings.manual_entry_all') || hasRole('super_admin', 'admin');
  const canConfigureRates = hasPermission('savings.configure');
  const { data: savingsData, loading: savingsLoading, error: savingsError, reload: reloadSavings } = useApi(
    '/savings/settings',
    undefined,
    { enabled: isAuthenticated && canManageSavings && activeTab === 'savings' }
  );

  // Current period in Dhaka timezone (YYYY-MM)
  const currentPeriod = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka', year: 'numeric', month: '2-digit' }).format(new Date()).replace('/', '-');

  const [savingsForm, setSavingsForm] = useState(emptySavingsForm);
  const [savingsSubmitting, setSavingsSubmitting] = useState(false);
  const [savingsFormError, setSavingsFormError] = useState('');

  // Historical dues table state
  const [historicalPage, setHistoricalPage] = useState(1);
  const [historicalSearch, setHistoricalSearch] = useState('');
  const [historicalPeriodFilter, setHistoricalPeriodFilter] = useState('');
  const [historicalLoading, setHistoricalLoading] = useState(false);
  const [historicalData, setHistoricalData] = useState(null);

  // Manual entry modal state (shared with savings page)
  const [manualEntryOpen, setManualEntryOpen] = useState(false);
  const [manualEntryLoading, setManualEntryLoading] = useState(false);
  const [manualEntryForm, setManualEntryForm] = useState({
    memberId: '',
    memberSearch: '',
    savingsType: 'monthly',
    period: '',
    amount: '',
    method: 'cash',
    paidAt: '',
    providerRef: '',
    senderNumber: '',
    bankName: '',
    note: '',
    isCustomAmount: false,
  });
  const [memberSearchResults, setMemberSearchResults] = useState([]);
  const [memberSearchLoading, setMemberSearchLoading] = useState(false);
  const [monthlySelection, setMonthlySelection] = useState([]);
  const [waiveLateFee, setWaiveLateFee] = useState(false);
  const [manualEntryError, setManualEntryError] = useState('');
  const [prefilledMember, setPrefilledMember] = useState(null);

  useEffect(() => {
    if (savingsData) setSavingsForm(toSavingsForm(savingsData.settings || savingsData));
  }, [savingsData]);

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

  const handleLogout = async () => {
    await logout();
  };

  // Historical dues table handlers
  const fetchHistoricalDues = async (pageNum = 1) => {
    setHistoricalLoading(true);
    try {
      const params = new URLSearchParams({
        page: String(pageNum),
        limit: '20',
      });
      if (historicalSearch.trim()) params.set('search', historicalSearch.trim());
      if (historicalPeriodFilter) params.set('period', historicalPeriodFilter);
      if (savingsForm.savingsStartPeriod) params.set('startPeriod', savingsForm.savingsStartPeriod);

      const response = await apiGet(`/savings/historical-dues?${params.toString()}`);
      setHistoricalData(response.data);
      setHistoricalPage(pageNum);
    } catch (error) {
      console.error('Failed to fetch historical dues:', error);
      setHistoricalData({ items: [], meta: { total: 0, pages: 1 } });
    } finally {
      setHistoricalLoading(false);
    }
  };

  // Fetch historical dues when savings tab is active and form changes
  useEffect(() => {
    if (activeTab === 'savings' && canManageSavings) {
      fetchHistoricalDues(1);
    }
  }, [activeTab, canManageSavings, savingsForm.savingsStartPeriod, historicalSearch, historicalPeriodFilter]);

  const handleMemberSearch = async (query) => {
    if (!query.trim()) {
      setMemberSearchResults([]);
      return;
    }
    setMemberSearchLoading(true);
    try {
      const response = await apiGet(`/members?search=${encodeURIComponent(query)}&limit=10`);
      setMemberSearchResults(response.data?.items || []);
    } catch (error) {
      console.error('Member search failed:', error);
      setMemberSearchResults([]);
    } finally {
      setMemberSearchLoading(false);
    }
  };

  const handleSelectMember = (member) => {
    setManualEntryForm((prev) => ({
      ...prev,
      memberId: member._id,
      memberSearch: `${member.fullNameBn || member.fullName} (${member.code})`,
    }));
    setMemberSearchResults([]);
  };

  const handleManualEntryChange = (key, value) => {
    setManualEntryForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleSelectionChange = (period, checked) => {
    setMonthlySelection((prev) => (checked ? [...prev, period] : prev.filter((p) => p !== period)));
  };

  const handleWaiveChange = (checked) => {
    setWaiveLateFee(checked);
  };

  const handleRecordEntry = (item) => {
    // Pre-fill the modal with member and their unpaid periods
    const periods = item.unpaidMonths.map((m) => m.period);
    setPrefilledMember(item.member);
    setMonthlySelection(periods);
    setManualEntryForm((prev) => ({
      ...prev,
      memberId: item.member._id,
      memberSearch: `${item.member.fullNameBn || item.member.fullName} (${item.member.code})`,
      savingsType: 'monthly',
      period: periods[0] || '',
      method: 'cash',
      paidAt: '',
      providerRef: '',
      senderNumber: '',
      bankName: '',
      note: '',
      isCustomAmount: false,
    }));
    setWaiveLateFee(false);
    setManualEntryError('');
    setManualEntryOpen(true);
  };

  const handleManualEntrySubmit = async (event) => {
    event.preventDefault();
    setManualEntryError('');

    const isMonthly = manualEntryForm.savingsType === 'monthly';
    const periods = isMonthly ? monthlySelection : [manualEntryForm.period];
    if (isMonthly && periods.length === 0) {
      setManualEntryError(tr('savings.selectMonthRequired') || 'Please select at least one month');
      return;
    }

    setManualEntryLoading(true);
    const failures = [];
    let success = 0;

    for (const period of periods) {
      try {
        const payload = {
          memberId: manualEntryForm.memberId,
          savingsType: manualEntryForm.savingsType,
          period,
          method: manualEntryForm.method,
          paidAt: manualEntryForm.paidAt || undefined,
          providerRef: manualEntryForm.providerRef || undefined,
          senderNumber: manualEntryForm.senderNumber || undefined,
          bankName: manualEntryForm.bankName || undefined,
          note: manualEntryForm.note || undefined,
        };
        if (isMonthly) {
          payload.waiveLateFee = waiveLateFee;
        } else {
          payload.amount = Number(manualEntryForm.amount);
          payload.isCustomAmount = manualEntryForm.isCustomAmount;
        }
        await apiPost('/savings/manual-entry', payload);
        success += 1;
      } catch (error) {
        failures.push({ period, message: error?.message || tr('savings.manualEntryFailed') || 'Manual entry failed' });
      }
    }

    if (success > 0) {
      reloadSavings({ quiet: true });
      fetchHistoricalDues(historicalPage);
    }

    if (failures.length === 0) {
      toast.success(tr('savings.manualEntryCreated') || 'Manual savings entry created successfully');
      setManualEntryOpen(false);
      setMonthlySelection([]);
      setWaiveLateFee(false);
      setPrefilledMember(null);
      setManualEntryForm({
        memberId: '',
        memberSearch: '',
        savingsType: 'monthly',
        period: '',
        amount: '',
        method: 'cash',
        paidAt: '',
        providerRef: '',
        senderNumber: '',
        bankName: '',
        note: '',
        isCustomAmount: false,
      });
    } else {
      toast.error(tr('savings.manualEntryPartial', { success, failed: failures.length }) || `${success} succeeded, ${failures.length} failed`);
      setMonthlySelection(failures.map((row) => row.period));
    }

    setManualEntryLoading(false);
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

  const auditLogs = auditData?.items || [];
  const auditMeta = auditData?.meta || { total: 0, pages: 1 };

  const tabs = [
    { value: 'general', label: tr('settings.general') || 'General' },
    ...(canManageSavings ? [{ value: 'savings', label: tr('settings.savingsRules') || 'Savings & Payment Rules' }] : []),
    ...(hasRole('super_admin') ? [{ value: 'audit', label: tr('settings.audit') || 'Audit Trail' }] : []),
  ];

  return (
    <AppShell>
      <div className="max-w-6xl mx-auto space-y-6 pb-12">
        <PageHeader
          title={tr('settings.general') || 'Settings'}
          subtitle={tr('settings.subtitle') || 'Manage your account security, personal preferences, and platform audit records.'}
        />

        <div className="border-b border-brand-200">
          <Tabs value={activeTab} onChange={setActiveTab}>
            {tabs.map((tab) => (
              <Tab key={tab.value} value={tab.value}>
                {tab.label}
              </Tab>
            ))}
          </Tabs>
        </div>

        {activeTab === 'general' && (
          <GeneralSettingsView
            onOpenPasswordModal={() => setIsPasswordModalOpen(true)}
            onLogout={handleLogout}
            currentLang={lang}
            onSelectLang={setLang}
          />
        )}

        {activeTab === 'audit' && (
          <AuditLogView
            logs={auditLogs}
            meta={auditMeta}
            loading={auditLoading}
            error={auditError}
            page={auditPage}
            setPage={setAuditPage}
          />
        )}

        {activeTab === 'savings' && (
          <div className="space-y-6">
            <SavingsConfigSection
              form={savingsForm}
              setForm={setSavingsForm}
              submitting={savingsSubmitting}
              formError={savingsFormError}
              setFormError={setSavingsFormError}
              loading={savingsLoading}
              error={savingsError}
              reload={reloadSavings}
              canManage={canManageSavings}
              canConfigureRates={canConfigureRates}
            />
            <HistoricalDuesTable
              data={historicalData}
              loading={historicalLoading}
              page={historicalPage}
              setPage={setHistoricalPage}
              search={historicalSearch}
              setSearch={setHistoricalSearch}
              periodFilter={historicalPeriodFilter}
              setPeriodFilter={setHistoricalPeriodFilter}
              onRecordEntry={handleRecordEntry}
              tr={tr}
              lang={lang}
              startPeriod={savingsForm.savingsStartPeriod}
              currentPeriod={currentPeriod}
              monthlyPrincipalPaisa={savingsData?.settings?.monthlyPrincipalPaisa || savingsData?.monthlyPrincipalPaisa || 0}
            />
          </div>
        )}

        {isPasswordModalOpen && (
          <ChangePasswordModal onClose={() => setIsPasswordModalOpen(false)} />
        )}

        {manualEntryOpen && (
          <ManualEntryModal
            open={manualEntryOpen}
            onClose={() => {
              setManualEntryOpen(false);
              setPrefilledMember(null);
              setMonthlySelection([]);
            }}
            form={manualEntryForm}
            onChange={handleManualEntryChange}
            onSubmit={handleManualEntrySubmit}
            loading={manualEntryLoading}
            memberSearch={manualEntryForm.memberSearch}
            onMemberSearch={handleMemberSearch}
            memberSearchResults={memberSearchResults}
            memberSearchLoading={memberSearchLoading}
            onSelectMember={handleSelectMember}
            monthlyState={null}
            monthlyLoading={false}
            selectedPeriods={monthlySelection}
            onSelectionChange={handleSelectionChange}
            waiveLateFee={waiveLateFee}
            onWaiveChange={handleWaiveChange}
            error={manualEntryError}
            prefilledPeriods={monthlySelection}
            prefilledMember={prefilledMember}
          />
        )}
      </div>
    </AppShell>
  );
}

function GeneralSettingsView({ onOpenPasswordModal, onLogout, currentLang, onSelectLang }) {
  const { tr } = useLang();
  const user = useAuthStore((state) => state.user);

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
      {/* বাম পাশের প্রোফাইল সামারি কার্ড */}
      <div className="lg:col-span-1">
        <div className="card p-6 text-center space-y-4">
          <div className="relative mx-auto flex h-24 w-24 items-center justify-center rounded-2xl bg-brand-700 text-white shadow-md text-3xl font-bold ring-4 ring-brand-100">
            {user?.name ? user.name.slice(0, 2).toUpperCase() : 'SH'}
          </div>

          <div>
            <h3 className="text-xl font-bold text-brand-900">{user?.name}</h3>
            <p className="text-xs text-brand-500 font-mono mt-0.5">{user?.email || 'No email registered'}</p>
            <span className="inline-flex mt-2.5 items-center px-3 py-1 rounded-full text-xs font-semibold bg-brand-100 text-brand-800 uppercase tracking-wider">
              {user?.role ? tr(`role.${user.role}`) || user.role : 'Member'}
            </span>
          </div>

          <div className="pt-4 border-t border-brand-100 flex items-center justify-between text-xs text-brand-600">
            <span>Account Status</span>
            <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-600">
              <span className="h-2 w-2 rounded-full bg-emerald-500"></span> Active
            </span>
          </div>
        </div>
      </div>

      {/* ডান পাশের ইনফরমেশন, সিকিউরিটি ও প্রেফারেন্স */}
      <div className="lg:col-span-2 space-y-6">
        {/* একাউন্ট তথ্য */}
        <div className="card p-6">
          <div className="flex items-center justify-between pb-4 border-b border-brand-100">
            <h4 className="text-base font-semibold text-brand-900 flex items-center gap-2">
              <Icon name="user" className="h-5 w-5 text-brand-600" />
              {tr('settings.account') || 'Personal Information'}
            </h4>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 pt-5">
            <div className="p-3 bg-brand-50/50 rounded-xl border border-brand-100/60">
              <span className="text-[11px] font-bold uppercase tracking-wider text-brand-500">{tr('members.name') || 'Full Name'}</span>
              <p className="mt-1 font-semibold text-brand-900">{user?.name || '-'}</p>
            </div>
            <div className="p-3 bg-brand-50/50 rounded-xl border border-brand-100/60">
              <span className="text-[11px] font-bold uppercase tracking-wider text-brand-500">{tr('members.email') || 'Email Address'}</span>
              <p className="mt-1 font-semibold text-brand-900">{user?.email || '-'}</p>
            </div>
            <div className="p-3 bg-brand-50/50 rounded-xl border border-brand-100/60">
              <span className="text-[11px] font-bold uppercase tracking-wider text-brand-500">{tr('members.phone') || 'Contact Number'}</span>
              <p className="mt-1 font-semibold text-brand-900">{user?.phone || '-'}</p>
            </div>
            <div className="p-3 bg-brand-50/50 rounded-xl border border-brand-100/60">
              <span className="text-[11px] font-bold uppercase tracking-wider text-brand-500">System Role</span>
              <p className="mt-1 font-semibold text-brand-900">{user?.role || 'Member'}</p>
            </div>
          </div>
        </div>

        {/* প্রিফারেন্স (ভাষা টগল) */}
        <div className="card p-6">
          <div className="flex items-center justify-between pb-4 border-b border-brand-100">
            <h4 className="text-base font-semibold text-brand-900 flex items-center gap-2">
              <Icon name="globe" className="h-5 w-5 text-brand-600" />
              {tr('settings.preferences') || 'Preferences'}
            </h4>
          </div>

          <div className="pt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <p className="text-sm font-medium text-brand-900">Interface Language</p>
              <p className="text-xs text-brand-500">Choose your preferred language for the system interface.</p>
            </div>
            <div className="flex items-center gap-1.5 p-1 bg-brand-100 rounded-xl w-fit">
              <button
                type="button"
                onClick={() => onSelectLang && onSelectLang('bn')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all ${
                  currentLang === 'bn'
                    ? 'bg-brand-700 text-white shadow-sm'
                    : 'text-brand-700 hover:text-brand-900'
                }`}
              >
                বাংলা
              </button>
              <button
                type="button"
                onClick={() => onSelectLang && onSelectLang('en')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all ${
                  currentLang === 'en'
                    ? 'bg-brand-700 text-white shadow-sm'
                    : 'text-brand-700 hover:text-brand-900'
                }`}
              >
                English
              </button>
            </div>
          </div>
        </div>

        {/* নিরাপত্তা ও লগআউট */}
        <div className="card p-6">
          <div className="flex items-center justify-between pb-4 border-b border-brand-100">
            <h4 className="text-base font-semibold text-brand-900 flex items-center gap-2">
              <Icon name="lock" className="h-5 w-5 text-brand-600" />
              {tr('settings.security') || 'Security & Session'}
            </h4>
          </div>

          <div className="pt-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div>
              <p className="text-sm font-medium text-brand-900">Account Credentials</p>
              <p className="text-xs text-brand-500">Update your account password regularly to keep your session protected.</p>
            </div>
            <div className="flex flex-wrap gap-2.5">
              <Button variant="secondary" onClick={onOpenPasswordModal} className="text-xs px-4 py-2">
                <Icon name="lock" className="h-4 w-4 mr-1.5" />
                Change Password
              </Button>
              <Button variant="danger" onClick={onLogout} className="text-xs px-4 py-2">
                <Icon name="logout" className="h-4 w-4 mr-1.5" />
                Sign Out
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function ChangePasswordModal({ onClose }) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (!currentPassword || !newPassword || !confirmPassword) {
      toast.error('All fields are required.');
      return;
    }

    if (newPassword.length < 6) {
      toast.error('New password must be at least 6 characters.');
      return;
    }

    if (newPassword !== confirmPassword) {
      toast.error('New password and confirmation do not match.');
      return;
    }

    try {
      setLoading(true);
      await apiPost('/auth/change-password', {
        currentPassword,
        newPassword,
      });
      toast.success('Password changed successfully.');
      onClose();
    } catch (err) {
      toast.error(err?.response?.data?.message || err?.message || 'Failed to update password.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
      <div className="card w-full max-w-md p-6 bg-white shadow-2xl relative animate-in fade-in zoom-in-95 duration-150">
        <div className="flex items-center justify-between pb-4 border-b border-brand-100">
          <h3 className="text-lg font-bold text-brand-900 flex items-center gap-2">
            <Icon name="lock" className="h-5 w-5 text-brand-600" />
            Change Password
          </h3>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-brand-400 hover:bg-brand-100 hover:text-brand-700 transition"
          >
            <Icon name="close" className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 pt-4">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-brand-700 mb-1">
              Current Password
            </label>
            <input
              type={showPassword ? 'text' : 'password'}
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full px-3 py-2 border border-brand-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-600 transition"
              placeholder="Enter current password"
              required
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-brand-700 mb-1">
              New Password
            </label>
            <input
              type={showPassword ? 'text' : 'password'}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full px-3 py-2 border border-brand-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-600 transition"
              placeholder="Enter new password (min. 6 chars)"
              required
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-brand-700 mb-1">
              Confirm New Password
            </label>
            <input
              type={showPassword ? 'text' : 'password'}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="w-full px-3 py-2 border border-brand-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-600 transition"
              placeholder="Re-type new password"
              required
            />
          </div>

          <div className="flex items-center gap-2 pt-1">
            <input
              type="checkbox"
              id="show-pass"
              checked={showPassword}
              onChange={(e) => setShowPassword(e.target.checked)}
              className="rounded border-brand-300 text-brand-700 focus:ring-brand-500"
            />
            <label htmlFor="show-pass" className="text-xs text-brand-600 select-none cursor-pointer">
              Show passwords
            </label>
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-4 border-t border-brand-100">
            <Button variant="secondary" type="button" onClick={onClose} disabled={loading} className="text-xs">
              Cancel
            </Button>
            <Button variant="primary" type="submit" disabled={loading} className="text-xs">
              {loading ? 'Updating...' : 'Update Password'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

function SavingsConfigSection({
  form,
  setForm,
  submitting,
  formError,
  setFormError,
  loading,
  error,
  reload,
  canManage,
  canConfigureRates,
}) {
  const { tr, lang } = useLang();

  if (!canManage) return null;

  const currentYear = Number(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dhaka', year: 'numeric',
  }).format(new Date()));
  const currentMonth = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dhaka', month: '2-digit',
  }).format(new Date());
  const [formYear, formMonth] = String(form.savingsStartPeriod || '').split('-');
  const startYear = formYear || String(currentYear);
  const startMonth = formMonth || currentMonth;

  const years = Array.from({ length: currentYear - 2000 + 1 }, (_, i) => String(2000 + i));

  const monthFormatter = new Intl.DateTimeFormat(lang === 'bn' ? 'bn-BD' : 'en-US', { month: 'long' });
  const MONTH_OPTIONS = Array.from({ length: 12 }, (_, index) => ({
    value: String(index + 1).padStart(2, '0'),
    label: monthFormatter.format(new Date(2024, index, 1)),
  }));

  const update = (key) => (event) => setForm((prev) => ({ ...prev, [key]: event.target.value }));

  const updateStartPeriod = (year, month) => {
    setForm((prev) => ({ ...prev, savingsStartPeriod: `${year}-${month}` }));
  };

  const clearStartPeriod = () => {
    setForm((prev) => ({ ...prev, savingsStartPeriod: '' }));
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setFormError('');

    const monthly = Number(form.monthlyPrincipal);
    const halfYearly = Number(form.halfYearlyPrincipal);
    const dueDay = Number(form.monthlyDueDay);
    const lateFee = Number(form.lateFeePercent);

    if (canConfigureRates) {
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
    }

    setSubmitting(true);
    try {
      const payload = {
        savingsStartPeriod: form.savingsStartPeriod || null,
      };
      if (canConfigureRates) {
        payload.monthlyPrincipalPaisa = Math.round(monthly * 100);
        payload.halfYearlyPrincipalPaisa = Math.round(halfYearly * 100);
        payload.monthlyDueDay = dueDay;
        payload.lateFeePercent = lateFee;
      }
      await apiPatch('/savings/settings', payload);
      toast.success(tr('savings.configSaved'));
      reload({ quiet: true });
    } catch (submitError) {
      setFormError(submitError?.response?.data?.message || submitError?.message || tr('error.generic'));
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <LoadingSpinner size="lg" />
      </div>
    );
  }

  if (error) {
    return (
      <Alert variant="danger" title={tr('common.error')}>
        <div className="flex flex-wrap items-center gap-3">
          <span>{error}</span>
          <Button type="button" variant="secondary" onClick={() => reload()}>
            {tr('common.retry')}
          </Button>
        </div>
      </Alert>
    );
  }

  return (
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
            disabled={!canConfigureRates}
            required={canConfigureRates}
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
            disabled={!canConfigureRates}
            required={canConfigureRates}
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
            disabled={!canConfigureRates}
            required={canConfigureRates}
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
            disabled={!canConfigureRates}
            required={canConfigureRates}
          />
        </div>
        {formError && (
          <p className="mt-4 text-sm font-medium text-red-600" role="alert">
            {formError}
          </p>
        )}
      </FormSection>

      {canConfigureRates ? (
        <div className="sm:col-span-2 rounded-xl border border-brand-200 bg-brand-50/40 p-4">
          <h5 className="text-sm font-semibold text-brand-900 mb-3">{tr('savings.historicalStartMonthTitle') || 'Historical Savings Start Month'}</h5>
          <div className="grid gap-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <Select
              label={tr('savings.startPeriodYear')}
              value={startYear}
              onChange={(event) => updateStartPeriod(event.target.value, startMonth)}
              disabled={!canManage}
            >
              {years.map((year) => (
                <option key={year} value={year}>{year}</option>
              ))}
            </Select>
            <Select
              label={tr('savings.startPeriodMonth')}
              value={startMonth}
              onChange={(event) => updateStartPeriod(startYear, event.target.value)}
              disabled={!canManage}
            >
              {MONTH_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </Select>
            <Button type="button" variant="secondary" onClick={clearStartPeriod} disabled={!form.savingsStartPeriod}>
              {tr('savings.startPeriodClear')}
            </Button>
          </div>
          <p className="mt-2 text-xs text-brand-600">{tr('savings.startPeriodHint')}</p>
        </div>
      ) : (
        <p className="mt-2 text-xs text-brand-600">{tr('savings.startPeriodReadOnly')}</p>
      )}

      <FormActions>
        <Button type="submit" loading={submitting} loadingLabel={tr('common.saving')}>
          {tr('common.save')}
        </Button>
      </FormActions>
    </form>
  );
}

// Historical Dues Table Functions
function formatMonthLabel(period) {
  const [year, month] = period.split('-').map(Number);
  const date = new Date(year, month - 1, 1);
  return date.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
}

function formatMonthLabelBn(period) {
  const [year, month] = period.split('-').map(Number);
  const date = new Date(year, month - 1, 1);
  return date.toLocaleDateString('bn-BD', { month: 'short', year: 'numeric' });
}

function HistoricalDuesTable({
  data,
  loading,
  page,
  setPage,
  search,
  setSearch,
  periodFilter,
  setPeriodFilter,
  onRecordEntry,
  tr,
  lang,
  startPeriod,
  currentPeriod,
  monthlyPrincipalPaisa,
}) {
  const items = data?.items || [];
  const meta = data?.meta || { total: 0, pages: 1 };

  if (loading) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <LoadingSpinner size="lg" />
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <EmptyState
        icon="file"
        title={tr('savings.noHistoricalDues') || 'No Historical Dues Found'}
        description={tr('savings.noHistoricalDuesDesc') || 'All members are up to date with their savings payments from the configured start period.'}
        className="p-12"
      />
    );
  }

  const monthFormatter = lang === 'bn' ? formatMonthLabelBn : formatMonthLabel;

  return (
    <div className="card overflow-hidden">
      <div className="p-4 border-b border-brand-100 bg-brand-50/40 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h4 className="text-sm font-bold text-brand-900">{tr('savings.historicalDuesTitle') || 'Historical Member Dues (Backdated Months)'}</h4>
          <p className="text-xs text-brand-500">{tr('savings.historicalDuesSubtitle') || 'Members with unpaid monthly savings from the configured start period'}</p>
        </div>
        <div className="flex flex-wrap gap-3">
          <Input
            label={tr('common.search') || 'Search'}
            type="text"
            placeholder={tr('savings.memberSearchPlaceholder') || 'Search by name, code, phone...'}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-64"
            size="sm"
          />
          <Select
            label={tr('savings.filterPeriod') || 'Filter Period'}
            value={periodFilter}
            onChange={(e) => setPeriodFilter(e.target.value)}
            options={[
              { value: '', label: tr('common.all') || 'All Periods' },
              ...Array.from({ length: 12 }, (_, i) => {
                const month = String(i + 1).padStart(2, '0');
                const year = currentPeriod.split('-')[0];
                return { value: `${year}-${month}`, label: monthFormatter(`${year}-${month}`) };
              }),
            ]}
            className="w-48"
            size="sm"
          />
        </div>
      </div>

      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableCell className="text-xs font-bold uppercase text-brand-500">{tr('savings.member') || 'Member'}</TableCell>
              <TableCell className="text-xs font-bold uppercase text-brand-500">{tr('savings.unpaidMonths') || 'Unpaid Months'}</TableCell>
              <TableCell className="text-xs font-bold uppercase text-brand-500">{tr('savings.totalUnpaidCount') || 'Total Unpaid'}</TableCell>
              <TableCell className="text-xs font-bold uppercase text-brand-500">{tr('savings.totalPrincipalDue') || 'Total Principal Due'}</TableCell>
              <TableCell className="text-xs font-bold uppercase text-brand-500">{tr('savings.action') || 'Action'}</TableCell>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((item) => (
              <TableRow key={item.member._id} className="tr-hover transition-colors">
                <TableCell className="text-brand-800 font-medium text-xs">
                  <div>
                    <p className="font-medium text-brand-900">{item.member.fullNameBn || item.member.fullName}</p>
                    <p className="text-xs text-brand-500 font-mono">
                      {tr('members.code')}: {item.member.code} · {tr('members.phone')}: {item.member.phone}
                    </p>
                  </div>
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1.5">
                    {item.unpaidMonths.slice(0, 6).map((month) => (
                      <Badge
                        key={month.period}
                        variant={month.status === 'overdue' ? 'danger' : 'warning'}
                        className="text-[10px] px-2 py-0.5"
                      >
                        {monthFormatter(month.period)}
                        {month.lateFeeWaived && <span className="ml-1">✓</span>}
                      </Badge>
                    ))}
                    {item.unpaidMonths.length > 6 && (
                      <Badge variant="neutral" className="text-[10px] px-2 py-0.5">
                        +{item.unpaidMonths.length - 6} {tr('common.more') || 'more'}
                      </Badge>
                    )}
                  </div>
                </TableCell>
                <TableCell className="text-brand-700 font-medium text-sm font-mono">
                  {item.summary.unpaidCount}
                </TableCell>
                <TableCell className="text-brand-700 font-medium text-sm font-mono">
                  {(item.summary.principalPaisa / 100).toLocaleString('en-BD', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </TableCell>
                <TableCell>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => onRecordEntry(item)}
                    className="w-full"
                  >
                    {tr('savings.recordEntry') || 'Record / Entry'}
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <div className="p-4 border-t border-brand-100 bg-white">
        <Pagination meta={meta} onPage={setPage} />
      </div>
    </div>
  );
}

function AuditLogView({ logs, meta, loading, error, page, setPage }) {
  const { tr } = useLang();

  if (loading) {
    return (
      <div className="card p-12 text-center">
        <LoadingSpinner size="md" />
        <p className="mt-3 text-xs text-brand-500 font-medium tracking-wide">Loading audit trail...</p>
      </div>
    );
  }

  if (error) {
    return <EmptyState icon="alert" title={tr('common.error') || 'Error'} description={error} className="p-8" />;
  }

  if (logs.length === 0) {
    return (
      <EmptyState
        icon="file"
        title={tr('settings.noAuditLogs') || 'No Audit Logs Recorded'}
        description={tr('common.noData') || 'System changes will automatically log here.'}
        className="p-12"
      />
    );
  }

  return (
    <div className="card overflow-hidden">
      <div className="p-4 border-b border-brand-100 bg-brand-50/40 flex items-center justify-between">
        <div>
          <h4 className="text-sm font-bold text-brand-900">Activity Log</h4>
          <p className="text-xs text-brand-500">Security history and administrative changes</p>
        </div>
        <span className="text-xs font-semibold px-2.5 py-1 bg-brand-100 text-brand-800 rounded-full font-mono">
          Total: {meta.total || logs.length}
        </span>
      </div>

      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableCell className="text-xs font-bold uppercase text-brand-500">Action</TableCell>
              <TableCell className="text-xs font-bold uppercase text-brand-500">Entity</TableCell>
              <TableCell className="text-xs font-bold uppercase text-brand-500">Actor</TableCell>
              <TableCell className="text-xs font-bold uppercase text-brand-500">Timestamp</TableCell>
              <TableCell className="text-xs font-bold uppercase text-brand-500">IP Address</TableCell>
            </TableRow>
          </TableHeader>
          <TableBody>
            {logs.map((log) => (
              <TableRow key={log._id} className="tr-hover transition-colors">
                <TableCell>
                  <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-brand-100 text-brand-800">
                    {log.action}
                  </span>
                </TableCell>
                <TableCell className="text-brand-700 text-xs">
                  <span className="font-semibold">{log.entityType}</span>{' '}
                  {log.entityId && (
                    <span className="text-brand-400 font-mono text-[11px]">#{String(log.entityId).slice(0, 8)}</span>
                  )}
                </TableCell>
                <TableCell className="text-brand-800 font-medium text-xs">{log.actor?.name || '-'}</TableCell>
                <TableCell className="text-brand-600 font-mono text-xs whitespace-nowrap">
                  {formatDate(log.at, { time: true })}
                </TableCell>
                <TableCell className="text-brand-400 font-mono text-[11px] whitespace-nowrap">
                  {log.ip || '-'}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <div className="p-4 border-t border-brand-100 bg-white">
        <Pagination meta={meta} onPage={setPage} />
      </div>
    </div>
  );
}