'use client';

import React, { useEffect, useId, useState } from 'react';
import { toast } from 'react-toastify';
import { useLang } from '@/lib/useLang';
import { apiGet } from '@/lib/useApi';
import { downloadFile } from '@/lib/download';
import { Button, Icon } from '@/components/ui/common';

const MIN_YEAR = 1900;
const MAX_YEAR = 2100;
const SUBJECT_OPTIONS = [
  { value: 'all', key: 'siteStatement.subjectAll' },
  { value: 'savings', key: 'siteStatement.subjectSavings' },
  { value: 'dues', key: 'siteStatement.subjectDues' },
  { value: 'expenses', key: 'siteStatement.subjectExpenses' },
  { value: 'payments', key: 'siteStatement.subjectPayments' },
];

/** Today's calendar date (YYYY-MM-DD) in Dhaka time. */
function dhakaToday() {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const pick = (type) => parts.find((part) => part.type === type)?.value || '';
  return `${pick('year')}-${pick('month')}-${pick('day')}`;
}

export default function SiteStatementCard() {
  const { tr, lang } = useLang();
  const fieldId = useId();
  const [today] = useState(dhakaToday);
  const [mode, setMode] = useState('range');
  const [from, setFrom] = useState(`${today.slice(0, 4)}-01-01`);
  const [to, setTo] = useState(today);
  const [year, setYear] = useState(today.slice(0, 4));
  const [subject, setSubject] = useState('all');
  const [memberId, setMemberId] = useState('');
  const [members, setMembers] = useState([]);
  const [downloading, setDownloading] = useState('');

  useEffect(() => {
    let cancelled = false;
    async function loadMembers() {
      try {
        const query = { limit: 100, sortBy: 'code', sortOrder: 'asc' };
        const first = await apiGet('/members', { ...query, page: 1 });
        let items = first?.items || [];
        const pages = Math.max(1, Number(first?.meta?.pages || 1));
        if (pages > 1) {
          const remaining = await Promise.all(
            Array.from({ length: pages - 1 }, (_, index) =>
              apiGet('/members', { ...query, page: index + 2 }),
            ),
          );
          for (const result of remaining) {
            items = items.concat(result?.items || []);
          }
        }
        if (!cancelled) setMembers(items.filter((member) => !member.deletedAt));
      } catch {
        if (!cancelled) setMembers([]);
      }
    }
    loadMembers();
    return () => {
      cancelled = true;
    };
  }, []);

  const memberOptionLabel = (member) => {
    const name = lang === 'bn' && member.fullNameBn
      ? member.fullNameBn
      : (member.fullName || member.fullNameBn || '');
    return member.code ? `${member.code} — ${name}` : name;
  };

  const handleDownload = async (format) => {
    if (downloading) return;

    let periodParams;
    let periodStart;
    let periodEnd;
    if (mode === 'year') {
      const selectedYear = String(year).trim();
      const numericYear = Number(selectedYear);
      if (
        !/^\d{4}$/.test(selectedYear)
        || numericYear < MIN_YEAR
        || numericYear > MAX_YEAR
      ) {
        toast.error(tr('siteStatement.errorYear'));
        return;
      }
      periodParams = { year: selectedYear };
      periodStart = `${selectedYear}-01-01`;
      periodEnd = `${selectedYear}-12-31`;
    } else {
      if (!from || !to) {
        toast.error(tr('siteStatement.errorRangeRequired'));
        return;
      }
      if (from > to) {
        toast.error(tr('siteStatement.errorRangeOrder'));
        return;
      }
      periodParams = { from, to };
      periodStart = from;
      periodEnd = to;
    }

    const query = new URLSearchParams({ ...periodParams, format, subject });
    if (memberId) query.set('memberId', memberId);

    const filenameParts = ['site-statement'];
    if (subject !== 'all') filenameParts.push(subject);
    if (memberId) {
      const selectedMember = members.find((member) => member._id === memberId);
      const code = String(selectedMember?.code || selectedMember?._id || 'member')
        .trim()
        .replace(/[^A-Za-z0-9._-]+/g, '-')
        .replace(/^-+|-+$/g, '');
      if (code) filenameParts.push(code);
    }
    filenameParts.push(`${periodStart}-to-${periodEnd}.${format}`);
    const filename = filenameParts.join('-');

    setDownloading(format);
    try {
      await downloadFile(`/api/reports/site-statement/export?${query.toString()}`, filename);
      toast.success(tr('siteStatement.success'));
    } catch {
      toast.error(tr('siteStatement.errorDownload'));
    } finally {
      setDownloading('');
    }
  };

  const modeButtonClass = (value) => `rounded-lg px-3.5 py-1.5 text-xs font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 ${
    mode === value ? 'bg-brand-900 text-white shadow-sm' : 'text-brand-700 hover:bg-brand-100/70'
  }`;

  return (
    <section className="mt-8" aria-labelledby="site-statement-title">
      <div className="overflow-hidden rounded-2xl border border-brand-200 bg-white shadow-sm">
        <div className="flex items-start gap-3.5 p-5 sm:p-6">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand-100 text-brand-700 ring-1 ring-inset ring-brand-200/70">
            <Icon name="fileText" className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="site-statement-title" className="text-base font-semibold tracking-tight text-brand-900">
                {tr('siteStatement.title')}
              </h2>
              <span className="inline-flex items-center gap-1 rounded-full border border-brand-200 bg-brand-50 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-brand-700">
                <Icon name="shield" className="h-3 w-3" />
                {tr('siteStatement.roleNote')}
              </span>
            </div>
            <p className="mt-1 max-w-2xl text-sm text-brand-500">
              {tr('siteStatement.subtitle')}
            </p>
          </div>
        </div>

        <div className="border-t border-brand-100 bg-brand-50/50 px-5 py-5 sm:px-6">
          <div className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
            <div className="flex flex-wrap items-end gap-3">
              <div className="flex flex-col gap-1.5">
                <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-brand-500">
                  {tr('siteStatement.mode')}
                </span>
                <div
                  role="group"
                  aria-label={tr('siteStatement.mode')}
                  className="inline-flex h-[42px] rounded-xl border border-brand-200 bg-white p-1 shadow-sm"
                >
                  <button
                    type="button"
                    onClick={() => setMode('range')}
                    aria-pressed={mode === 'range'}
                    disabled={Boolean(downloading)}
                    className={`${modeButtonClass('range')} disabled:cursor-not-allowed disabled:opacity-60`}
                  >
                    {tr('siteStatement.modeRange')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode('year')}
                    aria-pressed={mode === 'year'}
                    disabled={Boolean(downloading)}
                    className={`${modeButtonClass('year')} disabled:cursor-not-allowed disabled:opacity-60`}
                  >
                    {tr('siteStatement.modeYear')}
                  </button>
                </div>
              </div>

              {mode === 'range' ? (
                <>
                  <div className="w-[168px]">
                    <label
                      htmlFor={`${fieldId}-from`}
                      className="mb-1.5 block text-[10px] font-semibold uppercase tracking-[0.14em] text-brand-500"
                    >
                      {tr('siteStatement.from')}
                    </label>
                    <input
                      id={`${fieldId}-from`}
                      type="date"
                      value={from}
                      onChange={(event) => setFrom(event.target.value)}
                      disabled={Boolean(downloading)}
                      className="input"
                    />
                  </div>
                  <div className="w-[168px]">
                    <label
                      htmlFor={`${fieldId}-to`}
                      className="mb-1.5 block text-[10px] font-semibold uppercase tracking-[0.14em] text-brand-500"
                    >
                      {tr('siteStatement.to')}
                    </label>
                    <input
                      id={`${fieldId}-to`}
                      type="date"
                      value={to}
                      onChange={(event) => setTo(event.target.value)}
                      disabled={Boolean(downloading)}
                      className="input"
                    />
                  </div>
                </>
              ) : (
                <div className="w-[150px]">
                  <label
                    htmlFor={`${fieldId}-year`}
                    className="mb-1.5 block text-[10px] font-semibold uppercase tracking-[0.14em] text-brand-500"
                  >
                    {tr('siteStatement.year')}
                  </label>
                  <input
                    id={`${fieldId}-year`}
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={4}
                    placeholder={tr('siteStatement.yearPlaceholder')}
                    value={year}
                    onChange={(event) => setYear(event.target.value.replace(/\D/g, '').slice(0, 4))}
                    disabled={Boolean(downloading)}
                    className="input"
                  />
                </div>
              )}

              <div className="w-[150px]">
                <label
                  htmlFor={`${fieldId}-subject`}
                  className="mb-1.5 block text-[10px] font-semibold uppercase tracking-[0.14em] text-brand-500"
                >
                  {tr('siteStatement.subject')}
                </label>
                <select
                  id={`${fieldId}-subject`}
                  value={subject}
                  onChange={(event) => setSubject(event.target.value)}
                  disabled={Boolean(downloading)}
                  className="input"
                >
                  {SUBJECT_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {tr(option.key)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="w-[220px]">
                <label
                  htmlFor={`${fieldId}-member`}
                  className="mb-1.5 block text-[10px] font-semibold uppercase tracking-[0.14em] text-brand-500"
                >
                  {tr('siteStatement.member')}
                </label>
                <select
                  id={`${fieldId}-member`}
                  value={memberId}
                  onChange={(event) => setMemberId(event.target.value)}
                  disabled={Boolean(downloading)}
                  className="input"
                >
                  <option value="">{tr('siteStatement.allMembers')}</option>
                  {members.map((member) => (
                    <option key={member._id} value={member._id}>
                      {memberOptionLabel(member)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <Button
                type="button"
                onClick={() => handleDownload('pdf')}
                loading={downloading === 'pdf'}
                loadingLabel={tr('siteStatement.downloadingPdf')}
                disabled={Boolean(downloading)}
              >
                <Icon name="download" className="h-4 w-4" />
                {tr('siteStatement.downloadPdf')}
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={() => handleDownload('csv')}
                loading={downloading === 'csv'}
                loadingLabel={tr('siteStatement.downloadingCsv')}
                disabled={Boolean(downloading)}
              >
                <Icon name="download" className="h-4 w-4" />
                {tr('siteStatement.downloadCsv')}
              </Button>
            </div>
          </div>

          <div className="mt-4 flex items-start gap-2 rounded-xl border border-brand-100 bg-white px-3.5 py-2.5 text-[11px] leading-relaxed text-brand-500">
            <Icon name="info" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand-400" />
            <div>
              <p>{tr('siteStatement.scope')}</p>
              {memberId && (
                <p className="mt-1 font-medium text-brand-600">
                  {tr('siteStatement.memberExpenseNote')}
                </p>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
