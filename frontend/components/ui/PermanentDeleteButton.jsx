'use client';

import React, { useState } from 'react';
import { toast } from 'react-toastify';
import { useAuthStore } from '@/lib/auth';
import { apiDelete, describeApiError } from '@/lib/useApi';
import { Modal, Button, Icon, Input } from './common';

export const PERMANENT_DELETE_WARNING =
  'This will permanently delete this record and all linked data from the database. This cannot be undone.';

export default function PermanentDeleteButton({
  entity,
  id,
  label,
  endpoint,
  onDeleted,
  variant = 'icon',
  className = '',
  buttonLabel,
  title = 'Permanent Delete',
  recordType,
  successMessage = 'Record permanently deleted.',
  disabled = false,
}) {
  const hasRole = useAuthStore((state) => state.hasRole);
  const isSuperAdmin = hasRole('super_admin');

  const [open, setOpen] = useState(false);
  const [step, setStep] = useState('warning');
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);

  if (!isSuperAdmin) return null;

  const requiresTyping = entity === 'members';
  const expected = String(label || '').trim();
  const canConfirm = !requiresTyping
    || step === 'warning'
    || !expected
    || typed.trim().toLowerCase() === expected.toLowerCase();

  const openModal = () => {
    setStep('warning');
    setTyped('');
    setBusy(false);
    setOpen(true);
  };

  const closeModal = () => {
    if (busy) return;
    setOpen(false);
    setStep('warning');
    setTyped('');
  };

  const handleConfirm = async () => {
    if (!canConfirm || busy) return;
    setBusy(true);
    try {
      const result = await apiDelete(endpoint || `/admin/permanent/${entity}/${id}`);
      toast.success(successMessage);
      setOpen(false);
      setStep('warning');
      setTyped('');
      onDeleted?.(result);
    } catch (error) {
      toast.error(describeApiError(error));
    } finally {
      setBusy(false);
    }
  };

  const footer = (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <Button variant="secondary" size="sm" onClick={closeModal} disabled={busy}>
        Cancel
      </Button>
      {requiresTyping && step === 'warning' ? (
        <Button variant="danger" size="sm" onClick={() => setStep('confirm')}>
          Continue
        </Button>
      ) : (
        <Button
          variant="danger"
          size="sm"
          onClick={handleConfirm}
          loading={busy}
          loadingLabel="Deleting..."
          disabled={!canConfirm || disabled}
        >
          Permanently Delete
        </Button>
      )}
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
          aria-label={buttonLabel || title}
        >
          <Icon name="trash" className="h-4 w-4" />
          {buttonLabel || 'Permanent Delete'}
        </Button>
      ) : (
        <button
          type="button"
          className={`btn-icon h-8 w-8 text-red-500 hover:bg-red-100 ${className}`}
          onClick={openModal}
          disabled={disabled}
          aria-label={buttonLabel || title}
          title={title}
        >
          <Icon name="trash" className="h-4 w-4" />
        </button>
      )}

      <Modal isOpen={open} onClose={closeModal} title={title} size="sm" footer={footer}>
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-red-50 text-red-600">
            <Icon name="alert" className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1 space-y-3">
            <p className="text-sm font-medium leading-relaxed text-brand-900">
              {PERMANENT_DELETE_WARNING}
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
            {requiresTyping && step === 'confirm' && (
              <div className="space-y-2 rounded-lg border border-red-200 bg-red-50/60 p-3">
                <p className="text-xs font-medium text-red-800">
                  Final confirmation: type the member code
                  {expected ? (
                    <>
                      {' '}
                      <span className="font-mono font-bold">{expected}</span>
                    </>
                  ) : null}{' '}
                  to unlock permanent deletion.
                </p>
                <Input
                  value={typed}
                  onChange={(event) => setTyped(event.target.value)}
                  placeholder={expected || 'Member code'}
                  autoComplete="off"
                  aria-label="Member code confirmation"
                />
              </div>
            )}
          </div>
        </div>
      </Modal>
    </>
  );
}
