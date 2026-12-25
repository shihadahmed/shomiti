'use client';

import React, { useState } from 'react';
import { toast } from 'react-toastify';
import { isSoftDeleteRole, useAuthStore } from '@/lib/auth';
import { useLang } from '@/lib/useLang';
import { apiDelete, apiPost, describeApiError } from '@/lib/useApi';
import PermanentDeleteButton from './PermanentDeleteButton';
import { Button, Icon, Modal } from './common';

export function recordDeleteErrorMessage(error, tr) {
  const code = error?.code;
  if (code) {
    const key = `delete.error.${code}`;
    const translated = tr(key);
    if (translated && translated !== key) return translated;
  }
  return describeApiError(error) || tr('delete.error.default');
}

export function SoftDeleteButton({
  entity,
  id,
  label,
  recordType,
  variant = 'icon',
  className = '',
  disabled = false,
  onDeleted,
}) {
  const { tr } = useLang();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const openModal = () => {
    setBusy(false);
    setOpen(true);
  };

  const closeModal = () => {
    if (busy) return;
    setOpen(false);
  };

  const handleConfirm = async () => {
    if (busy || disabled) return;
    setBusy(true);
    try {
      const data = await apiDelete(`/records/${entity}/${id}`);
      toast.success(tr('delete.softDeleteSuccess'));
      setOpen(false);
      onDeleted?.(data);
    } catch (error) {
      toast.error(recordDeleteErrorMessage(error, tr));
    } finally {
      setBusy(false);
    }
  };

  const footer = (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <Button variant="secondary" size="sm" onClick={closeModal} disabled={busy}>
        {tr('delete.cancel')}
      </Button>
      <Button
        variant="danger"
        size="sm"
        onClick={handleConfirm}
        loading={busy}
        loadingLabel={tr('delete.softDeleting')}
        disabled={disabled}
      >
        {tr('delete.softDeleteConfirm')}
      </Button>
    </div>
  );

  return (
    <>
      {variant === 'button' ? (
        <Button
          type="button"
          variant="danger"
          size="sm"
          className={className}
          onClick={openModal}
          disabled={disabled}
          aria-label={tr('delete.softDelete')}
        >
          <Icon name="trash" className="h-4 w-4" />
          {tr('delete.softDeleteButton')}
        </Button>
      ) : (
        <button
          type="button"
          className={`btn-icon h-8 w-8 text-rose-600 hover:bg-rose-50 ${className}`}
          onClick={openModal}
          disabled={disabled}
          aria-label={tr('delete.softDelete')}
          title={tr('delete.softDelete')}
        >
          <Icon name="trash" className="h-4 w-4" />
        </button>
      )}

      <Modal isOpen={open} onClose={closeModal} title={tr('delete.softDeleteTitle')} size="sm" footer={footer}>
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-rose-50 text-rose-600">
            <Icon name="alert" className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1 space-y-3">
            <p className="text-sm font-medium leading-relaxed text-brand-900">
              {tr('delete.softDeleteConfirmBody')}
            </p>
            {(recordType || label) && (
              <p className="text-sm text-brand-600">
                {recordType || 'Record'}
                {label ? (
                  <>
                    {': '}
                    <span className="font-semibold text-brand-900">{label}</span>
                  </>
                ) : null}
              </p>
            )}
          </div>
        </div>
      </Modal>
    </>
  );
}

export function RestoreButton({
  entity,
  id,
  label,
  variant = 'icon',
  className = '',
  disabled = false,
  onRestored,
}) {
  const { tr } = useLang();
  const [busy, setBusy] = useState(false);

  const ariaLabel = label ? tr('delete.restoreAria', { label }) : tr('delete.restore');

  const handleRestore = async () => {
    if (busy || disabled) return;
    setBusy(true);
    try {
      const data = await apiPost(`/records/${entity}/${id}/restore`, {});
      toast.success(tr('delete.restoreSuccess'));
      onRestored?.(data);
    } catch (error) {
      toast.error(recordDeleteErrorMessage(error, tr));
    } finally {
      setBusy(false);
    }
  };

  if (variant === 'button') {
    return (
      <Button
        type="button"
        variant="secondary"
        size="sm"
        className={className}
        onClick={handleRestore}
        loading={busy}
        loadingLabel={tr('delete.restoring')}
        disabled={disabled}
        aria-label={ariaLabel}
        title={ariaLabel}
      >
        <Icon name="restore" className="h-4 w-4" />
        {tr('delete.restore')}
      </Button>
    );
  }

  return (
    <button
      type="button"
      className={`btn-icon h-8 w-8 text-emerald-600 hover:bg-emerald-50 disabled:opacity-60 ${className}`}
      onClick={handleRestore}
      disabled={busy || disabled}
      aria-label={ariaLabel}
      title={ariaLabel}
      aria-busy={busy ? 'true' : undefined}
    >
      <Icon name="restore" className="h-4 w-4" />
    </button>
  );
}

export default function RecordDeleteActions({
  entity,
  record,
  label,
  recordType,
  onChanged,
  className = '',
}) {
  const user = useAuthStore((state) => state.user);

  if (!record?._id) return null;

  const isDeleted = Boolean(record.deletedAt);
  const isDeletedRoot = isDeleted && record.deletedAsRoot === true;
  const isActive = !isDeleted;
  const isSuperAdmin = user?.role === 'super_admin';
  const softDeleteRole = isSoftDeleteRole(user?.role);

  let content = null;

  if (isActive && isSuperAdmin) {
    content = (
      <PermanentDeleteButton
        entity={entity}
        id={record._id}
        label={label}
        recordType={recordType}
        onDeleted={onChanged}
      />
    );
  } else if (isActive && softDeleteRole) {
    content = (
      <SoftDeleteButton
        entity={entity}
        id={record._id}
        label={label}
        recordType={recordType}
        onDeleted={onChanged}
      />
    );
  } else if (isDeletedRoot && isSuperAdmin) {
    content = (
      <>
        <RestoreButton entity={entity} id={record._id} label={label} onRestored={onChanged} />
        <PermanentDeleteButton
          entity={entity}
          id={record._id}
          label={label}
          recordType={recordType}
          onDeleted={onChanged}
        />
      </>
    );
  }

  if (!content) return null;

  return <div className={`inline-flex items-center gap-1.5 ${className}`}>{content}</div>;
}
