'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuthStore } from '@/lib/auth';
import { useLang } from '@/lib/useLang';
import { apiGet, apiPost } from '@/lib/useApi';
import { useApi } from '@/lib/useApi';
import {
  PageHeader,
  Tabs,
  Tab,
  Card,
  Badge,
  Button,
  Icon,
  LoadingSpinner,
  EmptyState,
  Modal,
  Select,
  Textarea,
  Alert,
  formatMoney,
} from '@/components/ui/common';
import PermanentDeleteButton from '@/components/ui/PermanentDeleteButton';
import { toast } from 'react-toastify';

export function SavingsAccountsSection() {
  const { tr, lang } = useLang();
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const user = useAuthStore((state) => state.user);

  const [mounted, setMounted] = useState(false);
  const [checking, setChecking] = useState(true);
  const [activeTab, setActiveTab] = useState('accounts');
  const [applyModalOpen, setApplyModalOpen] = useState(false);
  const [applyLoading, setApplyLoading] = useState(false);
  const [applyForm, setApplyForm] = useState({
    startPeriod: '',
    note: '',
  });

  // Generate period options from member's join date to current month
  const [periodOptions, setPeriodOptions] = useState([]);

  // Fetch member's savings accounts
  const { data: accountsData, loading: accountsLoading, error: accountsError, reload: reloadAccounts } = useApi(
    '/savings/my/accounts',
    undefined,
    { enabled: isAuthenticated }
  );

  // Fetch pending applications for admin (if staff)
  const { data: pendingApplications, loading: pendingLoading } = useApi(
    '/savings/account-requests',
    undefined,
    { enabled: isAuthenticated && user?.role !== 'member' }
  );

  useEffect(() => {
    setMounted(true);
    let active = true;
    Promise.resolve().then(() => {
      if (active) setChecking(false);
    });
    return () => { active = false; };
  }, []);

  // Generate period options when accounts data loads
  useEffect(() => {
    if (accountsData?.items && accountsData.items.length > 0) {
      // Use the earliest start period from existing accounts or join date
      const joinDate = user?.joinDate || user?.createdAt || new Date();
      const joinPeriod = new Date(joinDate);
      const currentDate = new Date();
      
      const options = [];
      let year = joinPeriod.getFullYear();
      let month = joinPeriod.getMonth() + 1;
      const currentYear = currentDate.getFullYear();
      const currentMonth = currentDate.getMonth() + 1;
      
      while (year < currentYear || (year === currentYear && month <= currentMonth)) {
        const period = `${year}-${String(month).padStart(2, '0')}`;
        const date = new Date(year, month - 1, 1);
        const label = date.toLocaleString(lang === 'bn' ? 'bn-BD' : 'en-US', { 
          month: 'long', 
          year: 'numeric', 
          timeZone: 'UTC' 
        });
        options.push({ value: period, label });
        month++;
        if (month > 12) {
          month = 1;
          year++;
        }
      }
      setPeriodOptions(options);
    }
  }, [accountsData, lang, user]);

  const handleApplyChange = (key, value) => {
    setApplyForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleApplySubmit = async (e) => {
    e.preventDefault();
    if (!applyForm.startPeriod) {
      toast.error(tr('savings.accounts.startPeriod') + ' ' + tr('validation.required'));
      return;
    }

    setApplyLoading(true);
    try {
      await apiPost('/savings/my/accounts', {
        startPeriod: applyForm.startPeriod,
        note: applyForm.note,
      });
      toast.success(tr('toast.accountApplied'));
      setApplyModalOpen(false);
      setApplyForm({ startPeriod: '', note: '' });
      reloadAccounts();
    } catch (err) {
      if (err?.code === 'PENDING_APPLICATION_EXISTS') {
        toast.error(tr('toast.pendingExists'));
      } else {
        toast.error(tr('toast.accountApplicationFailed'));
      }
    } finally {
      setApplyLoading(false);
    }
  };

  const getStatusBadge = (status) => {
    const statusMap = {
      approved: { variant: 'success', label: tr('savings.accounts.active') },
      pending: { variant: 'warning', label: tr('savings.accounts.pending') },
      rejected: { variant: 'danger', label: tr('savings.accounts.rejected') },
    };
    const config = statusMap[status] || { variant: 'default', label: status };
    return <Badge variant={config.variant}>{config.label}</Badge>;
  };

  if (!mounted || checking) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <LoadingSpinner size="lg" />
      </div>
    );
  }

  if (!isAuthenticated) return null;

  const accounts = accountsData?.items || [];
  const activeAccounts = accountsData?.activeAccounts || accounts.filter(a => a.status === 'approved');
  const activeSettings = accountsData?.activeSettings;
  const noMemberProfile = accountsData?.noMemberProfile;
  const pendingApp = accounts.find(a => a.status === 'pending');
  const applicationHistory = accounts.filter(a => a.status !== 'approved').sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

  return (
    <div className="space-y-6">
      <PageHeader
        title={tr('settings.mySavings') || 'My Savings'}
        subtitle={tr('savings.accounts.subtitle') || 'Manage your savings accounts and apply for additional accounts'}
      />

      {/* Active Savings Configuration Card - Always Visible */}
      {activeSettings && (
        <Card className="bg-brand-50 border-brand-200">
          <div className="p-5 border-b border-brand-200">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <h3 className="text-lg font-semibold text-brand-900 flex items-center gap-2">
                <Icon name="settings" className="h-5 w-5 text-brand-600" />
                {tr('savings.accounts.activeConfig') || 'Active Savings Configuration'}
              </h3>
              <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium bg-brand-100 text-brand-700">
                <Icon name="shield" className="h-3 w-3 mr-1.5" />
                {tr('savings.accounts.activeConfigSetBy') || 'Set by Administration'}
              </span>
            </div>
          </div>
          <div className="p-5">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
              <div className="p-3 bg-white rounded-lg border border-brand-100">
                <p className="text-xs font-semibold text-brand-500 uppercase tracking-wider mb-1">
                  {tr('savings.monthlyPrincipal')}
                </p>
                <p className="font-bold text-brand-900 text-lg">
                  {formatMoney(activeSettings.monthlyPrincipalPaisa || 0)}
                </p>
              </div>
              <div className="p-3 bg-white rounded-lg border border-brand-100">
                <p className="text-xs font-semibold text-brand-500 uppercase tracking-wider mb-1">
                  {tr('savings.halfYearlyPrincipal')}
                </p>
                <p className="font-bold text-brand-900 text-lg">
                  {formatMoney(activeSettings.halfYearlyPrincipalPaisa || 0)}
                </p>
              </div>
              <div className="p-3 bg-white rounded-lg border border-brand-100">
                <p className="text-xs font-semibold text-brand-500 uppercase tracking-wider mb-1">
                  {tr('savings.monthlyDueDay')}
                </p>
                <p className="font-bold text-brand-900 text-lg">
                  {activeSettings.monthlyDueDay}
                </p>
              </div>
              <div className="p-3 bg-white rounded-lg border border-brand-100">
                <p className="text-xs font-semibold text-brand-500 uppercase tracking-wider mb-1">
                  {tr('savings.lateFeePercent')}
                </p>
                <p className="font-bold text-brand-900 text-lg">
                  {activeSettings.lateFeePercent}%
                </p>
              </div>
            </div>
            {activeSettings.savingsStartPeriod && (
              <div className="mt-4 text-sm text-brand-600">
                <span className="font-medium text-brand-700">{tr('savings.startPeriod')}: </span>
                <span className="font-medium text-brand-900">{activeSettings.savingsStartPeriod}</span>
              </div>
            )}
          </div>
        </Card>
      )}

      <Tabs value={activeTab} onChange={setActiveTab}>
        <Tab value="accounts">{tr('savings.accounts.activeTab') || 'Active Savings'}</Tab>
        <Tab value="history">{tr('savings.accounts.history')}</Tab>
      </Tabs>

      {/* Active Accounts Tab */}
      {activeTab === 'accounts' && (
        <div className="space-y-6">
          {/* No Member Profile Warning */}
          {noMemberProfile && (
            <Alert variant="info" className="text-sm">
              <Icon name="info" className="h-4 w-4 mr-2" />
              {tr('savings.accounts.noMemberProfile') || 'Your user account is not linked to a member profile. Savings accounts are created for registered members. Please contact administration to link your account.'}
            </Alert>
          )}

          {/* Active Savings List */}
          <Card>
            <div className="p-5 border-b border-brand-200">
              <h3 className="text-lg font-semibold text-brand-900 flex items-center gap-2">
                <Icon name="creditCard" className="h-5 w-5 text-brand-600" />
                {tr('savings.accounts.active')} ({activeAccounts.length})
              </h3>
            </div>
            <div className="divide-y divide-brand-200">
              {activeAccounts.length === 0 && !noMemberProfile ? (
                <EmptyState
                  icon="creditCard"
                  title={tr('savings.noAccounts')}
                  description={tr('savings.noAccountsDesc')}
                  className="py-12"
                />
              ) : (
                activeAccounts.map((account) => (
                  <div key={account._id} className="p-5 hover:bg-brand-50/50 transition">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                      <div className="flex items-center gap-4">
                        <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-brand-100">
                          <Icon name="creditCard" className="h-6 w-6 text-brand-600" />
                        </div>
                        <div>
                          <p className="font-semibold text-brand-900">
                            {tr('savings.accounts.accountNumber')} {account.accountNumber}
                          </p>
                          <p className="text-sm text-brand-500">
                            {tr('savings.accounts.startPeriod')}: {account.startPeriod}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        {getStatusBadge(account.status)}
                        <PermanentDeleteButton
                          entity="member-savings-accounts"
                          id={account._id}
                          label={`#${account.accountNumber}`}
                          recordType="Monthly Savings Account"
                          onDeleted={() => reloadAccounts?.({ quiet: true })}
                        />
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </Card>

          {/* Apply for Additional Savings - Always visible for members with profile */}
          {!noMemberProfile && (
            <Card>
              <div className="p-5 border-b border-brand-200">
                <h3 className="text-lg font-semibold text-brand-900 flex items-center gap-2">
                  <Icon name="plus" className="h-5 w-5 text-emerald-600" />
                  {tr('savings.accounts.apply')}
                </h3>
              </div>
              <div className="p-5">
                <p className="text-sm text-brand-600 mb-4">
                  {tr('savings.accounts.applySubtitle')}
                </p>
                <Button
                  variant="primary"
                  onClick={() => setApplyModalOpen(true)}
                  disabled={!!pendingApp}
                  className="w-full sm:w-auto"
                >
                  <Icon name="plus" className="h-4 w-4 mr-2" />
                  {tr('savings.accounts.apply')}
                </Button>
                {pendingApp && (
                  <p className="mt-3 text-sm text-amber-600 flex items-center gap-1.5">
                    <Icon name="alert" className="h-4 w-4" />
                    {tr('savings.accounts.alreadyPending')}
                  </p>
                )}
              </div>
            </Card>
          )}
        </div>
      )}

      {/* Application History Tab */}
      {activeTab === 'history' && (
        <Card>
          <div className="p-5 border-b border-brand-200">
            <h3 className="text-lg font-semibold text-brand-900 flex items-center gap-2">
              <Icon name="history" className="h-5 w-5 text-brand-600" />
              {tr('savings.accounts.history')}
            </h3>
          </div>
          <div className="divide-y divide-brand-200">
            {applicationHistory.length === 0 ? (
              <EmptyState
                icon="history"
                title={tr('savings.accounts.noApplications')}
                description={tr('savings.accounts.noApplications')}
                className="py-12"
              />
            ) : (
              applicationHistory.map((app) => (
                <div key={app._id} className="p-5 hover:bg-brand-50/50 transition">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                    <div className="flex items-center gap-4">
                      <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-purple-100">
                        <Icon name="target" className="h-6 w-6 text-purple-700" />
                      </div>
                      <div>
                        <p className="font-semibold text-brand-900">
                          {tr('savings.accounts.accountNumber')} {app.accountNumber}
                        </p>
                        <p className="text-sm text-brand-500">
                          {tr('savings.accounts.startPeriod')}: {app.startPeriod}
                        </p>
                        {app.note && (
                          <p className="text-sm text-brand-500 mt-1">
                            {tr('savings.accountRequests.note')}: {app.note}
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                      {getStatusBadge(app.status)}
                      {app.status === 'rejected' && app.rejectionReason && (
                        <span className="text-sm text-rose-600">
                          {tr('savings.accounts.rejectionReason')}: {app.rejectionReason}
                        </span>
                      )}
                      {app.status === 'approved' && app.reviewedAt && (
                        <span className="text-sm text-emerald-600">
                          {tr('savings.accounts.approvedOn')}: {formatDate(app.reviewedAt)}
                        </span>
                      )}
                      {app.status === 'rejected' && app.reviewedAt && (
                        <span className="text-sm text-rose-600">
                          {tr('savings.accounts.rejectedOn')}: {formatDate(app.reviewedAt)}
                        </span>
                      )}
                      <PermanentDeleteButton
                        entity="member-savings-accounts"
                        id={app._id}
                        label={`#${app.accountNumber}`}
                        recordType="Monthly Savings Account"
                        onDeleted={() => reloadAccounts?.({ quiet: true })}
                      />
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </Card>
      )}

      {/* Apply Modal */}
      {applyModalOpen && (
        <Modal
          open={applyModalOpen}
          onClose={() => setApplyModalOpen(false)}
          title={tr('savings.accounts.applyTitle')}
        >
          <form onSubmit={handleApplySubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-brand-700 mb-1">
                {tr('savings.accounts.startPeriodLabel')}
              </label>
              <Select
                value={applyForm.startPeriod}
                onChange={(v) => handleApplyChange('startPeriod', v)}
                options={periodOptions}
                placeholder={tr('savings.accounts.startPeriodPlaceholder')}
                required
                className="w-full"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-brand-700 mb-1">
                {tr('savings.accounts.note')}
              </label>
              <Textarea
                value={applyForm.note}
                onChange={(v) => handleApplyChange('note', v)}
                placeholder={tr('savings.accounts.notePlaceholder')}
                rows={3}
                className="w-full"
              />
            </div>
            <div className="flex justify-end gap-2 pt-4 border-t border-brand-200">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setApplyModalOpen(false)}
              >
                {tr('savings.accounts.cancel')}
              </Button>
              <Button
                type="submit"
                variant="primary"
                loading={applyLoading}
              >
                {tr('savings.accounts.submit')}
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

function formatDate(dateString) {
  const date = new Date(dateString);
  return date.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}