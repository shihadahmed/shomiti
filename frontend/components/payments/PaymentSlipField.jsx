'use client';

import React from 'react';
import { useLang } from '@/lib/useLang';
import { Icon } from '@/components/ui/common';

export const SLIP_ACCEPT = 'image/jpeg,image/png,application/pdf';
export const SLIP_MAX_BYTES = 5 * 1024 * 1024;
const SLIP_TYPES = ['image/jpeg', 'image/png', 'application/pdf'];

export function validateSlipFile(file, tr, { required = true } = {}) {
  if (!file) return required ? tr('payments.slipRequired') : '';
  if (!SLIP_TYPES.includes(file.type)) return tr('payments.slipTypeInvalid');
  if (file.size > SLIP_MAX_BYTES) return tr('payments.slipTooLarge');
  return '';
}

export default function PaymentSlipField({ file, onChange, error }) {
  const { tr } = useLang();
  const inputId = 'payment-slip';

  return (
    <div className="w-full">
      <label htmlFor={inputId} className="label">
        {tr('payments.slipFile')}
      </label>
      <input
        id={inputId}
        type="file"
        accept={SLIP_ACCEPT}
        className={`input py-2 ${error ? 'input-error' : ''}`}
        onChange={(event) => {
          const selected = event.target.files?.[0] || null;
          onChange(selected);
          event.target.value = '';
        }}
      />
      {file ? (
        <div className="mt-2 flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2">
          <span className="flex min-w-0 items-center gap-2 text-xs font-medium text-emerald-800">
            <Icon name="fileText" className="h-4 w-4 shrink-0" />
            <span className="truncate">{file.name}</span>
          </span>
          <button
            type="button"
            className="text-xs font-semibold text-emerald-700 hover:text-emerald-900"
            onClick={() => onChange(null)}
          >
            {tr('payments.removeSlip')}
          </button>
        </div>
      ) : (
        <p className="hint">{tr('payments.slipHint')}</p>
      )}
      {error && <p className="field-error" role="alert">{error}</p>}
    </div>
  );
}
