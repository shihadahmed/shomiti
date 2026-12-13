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
    year: new Date().getFullYear().toString(),
    monthlyPrincipal: '',
    halfYearlyPrincipal: '',
    monthlyDueDay: '20',
    lateFeePercent: '5',
  };

  function toSavingsForm(settings) {
    if (!settings) return emptySavingsForm;
    return {
      year: String(settings.year || new Date().getFullYear()),
      monthlyPrincipal: String((settings.monthlyPrincipalPaisa || 0) / 100),
      halfYearlyPrincipal: String((settings.halfYearlyPrincipalPaisa || 0) / 100),
      monthlyDueDay: String(settings.monthlyDueDay ?? 20),
      lateFeePercent: String(settings.lateFeePercent ?? 5),
    };
  }

  const { data: auditData, loading: auditLoading, error: auditError } = useApi(
    '/audit',
    { page: auditPage, limit: 20 },
    { enabled: isAuthenticated && activeTab === 'audit' }
  );

  const canManageSavings = hasPermission('savings.configure') || hasPermission('savings.manual_entry_all') || hasRole('super_admin', 'admin');
  const canConfigureRates = hasPermission('savings.configure');

  // Savings settings for selected year
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear().toString());
  const [savingsForm, setSavingsForm] = useState(emptySavingsForm);
  const [savingsSubmitting, setSavingsSubmitting] = useState(false);
  const [savingsFormError, setSavingsFormError] = useState('');
  const [configStatus, setConfigStatus] = useState('active'); // 'active' | 'inactive'
  const [configHistory, setConfigHistory] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);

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

  // Fetch config for selected year
  const { data: savingsData, loading: savingsLoading, error: savingsError, reload: reloadSavings } = useApi(
    `/savings/settings?year=${selectedYear}`,
    undefined,
    { enabled: isAuthenticated && canManageSavings && activeTab === 'savings' }
  );

  // Fetch config history
  const fetchConfigHistory = async () => {
    setHistoryLoading(true);
    try {
      const response = await apiGet('/savings/settings/history');
      setConfigHistory(response.data?.history || []);
    } catch (error) {
      console.error('Failed to fetch config history:', error);
      setConfigHistory([]);
    } finally {
      setHistoryLoading(false);
    }
  };

  useEffect(() => {
    if (savingsData) {
      const settings = savingsData.settings || savingsData;
      setSavingsForm(toSavingsForm(settings));
      setConfigStatus(settings.status || 'active');
    }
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

  // Fetch history when savings tab becomes active
  useEffect(() => {
    if (activeTab === 'savings' && canManageSavings) {
      fetchConfigHistory();
    }
  }, [activeTab, canManageSavings]);

  const handleLogout = async () => {
    await logout();
  };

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
              setSubmitting={setSavingsSubmitting}
              formError={savingsFormError}
              setFormError={setSavingsFormError}
              loading={savingsLoading}
              error={savingsError}
              reload={reloadSavings}
              canManage={canManageSavings}
              canConfigureRates={canConfigureRates}
              selectedYear={selectedYear}
              setSelectedYear={setSelectedYear}
              configStatus={configStatus}
              configHistory={configHistory}
              historyLoading={historyLoading}
              fetchConfigHistory={fetchConfigHistory}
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

// ... (keep GeneralSettingsView, ChangePasswordModal, AuditLogView as they are)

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
  setSubmitting,
  formError,
  setFormError,
  loading,
  error,
  reload,
  canManage,
  canConfigureRates,
  selectedYear,
  setSelectedYear,
  configStatus,
  configHistory,
  historyLoading,
  fetchConfigHistory,
}) {
  const { tr } = useLang();

  if (!canManage) return null;

  const currentYear = new Date().getFullYear();
  const isCurrentYear = Number(selectedYear) === currentYear;
  const isFutureYear = Number(selectedYear) > currentYear;
  const isPastYear = Number(selectedYear) < currentYear;
  const isViewingInactive = configStatus === 'inactive';

  const update = (key) => (event) => setForm((prev) => ({ ...prev, [key]: event.target.value }));

  const handleYearChange = async (event) => {
    const year = event.target.value;
    setForm((prev) => ({ ...prev, year }));
    setSelectedYear(year);
    // The useApi hook will automatically refetch with the new year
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

    // Validate year
    const year = Number(form.year);
    if (!year || !Number.isInteger(year) || year < 2020 || year > currentYear + 1) {
      setFormError(tr('savings.configYearHint') || 'Valid year is required (2020 - ' + (currentYear + 1) + ')');
      return;
    }

    // Prevent editing inactive (past) configurations
    if (isViewingInactive && !isFutureYear) {
      setFormError(tr('savings.configCannotEditPast'));
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        year,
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
      fetchConfigHistory();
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

  const years = Array.from({ length: currentYear - 2020 + 2 }, (_, i) => String(2020 + i));

  return (
    <div className="space-y-6">
      {/* Configuration Form */}
      <form onSubmit={handleSubmit} className="max-w-3xl space-y-6">
        <FormSection title={tr('savings.configTitle')} description={tr('savings.configHint')}>
          {/* Year Selector & Status Badge */}
          <div className="mb-4 flex flex-col sm:flex-row sm:items-center gap-4">
            <div className="flex items-center gap-3">
              <label className="text-sm font-medium text-brand-700 whitespace-nowrap">{tr('savings.configYearLabel')}</label>
              <Select
                value={selectedYear}
                onChange={handleYearChange}
                options={years.map(y => ({ value: y, label: y }))}
                className="w-36"
                disabled={submitting}
              />
            </div>
            <div className="flex items-center gap-2">
              <Badge variant={configStatus === 'active' ? 'success' : 'neutral'} className="text-sm">
                {configStatus === 'active' ? tr('savings.active') : tr('savings.inactive')}
              </Badge>
              {isViewingInactive && !isFutureYear && (
                <span className="text-xs text-brand-500">{tr('savings.configCannotEditPast')}</span>
              )}
            </div>
          </div>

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
              disabled={!canConfigureRates || isViewingInactive}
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
              disabled={!canConfigureRates || isViewingInactive}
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
              disabled={!canConfigureRates || isViewingInactive}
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
              disabled={!canConfigureRates || isViewingInactive}
              required={canConfigureRates}
            />
          </div>
          {formError && (
            <p className="mt-4 text-sm font-medium text-red-600" role="alert">
              {formError}
            </p>
          )}
        </FormSection>

        <FormActions>
          <Button type="submit" loading={submitting} loadingLabel={tr('common.saving')} disabled={isViewingInactive && !isFutureYear}>
            {tr('common.save')}
          </Button>
        </FormActions>
      </form>

      {/* Configuration History Table */}
      <div className="card">
        <div className="p-4 border-b border-brand-100 bg-brand-50/40">
          <h4 className="text-sm font-bold text-brand-900">{tr('savings.configHistoryTitle')}</h4>
          <p className="text-xs text-brand-500 mt-1">{tr('savings.configHistorySubtitle')}</p>
        </div>

        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableCell className="text-xs font-bold uppercase text-brand-500">{tr('savings.configYear')}</TableCell>
                <TableCell className="text-xs font-bold uppercase text-brand-500">{tr('savings.configMonthlyPrincipal')}</TableCell>
                <TableCell className="text-xs font-bold uppercase text-brand-500">{tr('savings.configHalfYearlyPrincipal')}</TableCell>
                <TableCell className="text-xs font-bold uppercase text-brand-500">{tr('savings.configDueDay')}</TableCell>
                <TableCell className="text-xs font-bold uppercase text-brand-500">{tr('savings.configLateFee')}</TableCell>
                <TableCell className="text-xs font-bold uppercase text-brand-500">{tr('savings.configStatus')}</TableCell>
                <TableCell className="text-xs font-bold uppercase text-brand-500">{tr('savings.configEffectiveDate')}</TableCell>
                <TableCell className="text-xs font-bold uppercase text-brand-500">{tr('savings.configDeactivatedAt')}</TableCell>
              </TableRow>
            </TableHeader>
            <TableBody>
              {historyLoading ? (
                <TableRow>
                  <TableCell colSpan={8} className="text-center py-8">
                    <LoadingSpinner size="sm" />
                    <span className="ml-2 text-xs text-brand-500">{tr('common.loading')}</span>
                  </TableCell>
                </TableRow>
              ) : configHistory.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="text-center py-8 text-xs text-brand-500">
                    {tr('common.noData') || 'No configuration history found'}
                  </TableCell>
                </TableRow>
              ) : (
                configHistory.map((config) => (
                  <TableRow key={config._id} className="tr-hover transition-colors">
                    <TableCell className="font-mono text-brand-900 font-medium">{config.year}</TableCell>
                    <TableCell className="font-mono text-brand-700">{(config.monthlyPrincipalPaisa / 100).toLocaleString('en-BD', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</TableCell>
                    <TableCell className="font-mono text-brand-700">{(config.halfYearlyPrincipalPaisa / 100).toLocaleString('en-BD', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</TableCell>
                    <TableCell className="font-mono text-brand-700">{config.monthlyDueDay}</TableCell>
                    <TableCell className="font-mono text-brand-700">{config.lateFeePercent}%</TableCell>
                    <TableCell>
                      <Badge variant={config.status === 'active' ? 'success' : 'neutral'} className="text-xs">
                        {config.status === 'active' ? tr('savings.active') : tr('savings.inactive')}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs text-brand-600 font-mono">
                      {config.createdAt ? formatDate(config.createdAt) : '-'}
                    </TableCell>
                    <TableCell className="text-xs text-brand-600 font-mono">
                      {config.deactivatedAt ? formatDate(config.deactivatedAt) : (config.status === 'active' ? '—' : '-')}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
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