'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiClient, ApiError } from './api';
import { t } from './i18n';

const RECORD_ERROR_KEYS = {
  RECORD_NOT_DELETED: 'delete.error.RECORD_NOT_DELETED',
  NOT_A_DELETION_ROOT: 'delete.error.NOT_A_DELETION_ROOT',
  DELETION_BATCH_UNAVAILABLE: 'delete.error.DELETION_BATCH_UNAVAILABLE',
  RESTORE_PARENT_DELETED: 'delete.error.RESTORE_PARENT_DELETED',
  RESTORE_DUE_CONFLICT: 'delete.error.RESTORE_DUE_CONFLICT',
  RESTORE_BATCH_INCOMPLETE: 'delete.error.RESTORE_BATCH_INCOMPLETE',
  KYC_MEMBER_DELETED: 'delete.error.KYC_MEMBER_DELETED',
  SELF_DELETION_FORBIDDEN: 'delete.error.SELF_DELETION_FORBIDDEN',
  SUPER_ADMIN_DELETE_FORBIDDEN: 'delete.error.SUPER_ADMIN_DELETE_FORBIDDEN',
  CONCURRENT_MODIFICATION: 'delete.error.CONCURRENT_MODIFICATION',
  ROLE_NOT_ALLOWED: 'delete.error.ROLE_NOT_ALLOWED',
};

export function describeApiError(error) {
  if (error instanceof ApiError) {
    if (error.status === 0) return t('error.network');
    if (error.status === 401) return t('error.sessionExpired');
    const recordKey = error.code && RECORD_ERROR_KEYS[error.code];
    if (recordKey) return t(recordKey);
    if (error.status === 403) return t('error.forbidden');
    if (error.status === 404) return t('error.notFound');
    if (error.status === 409) {
      // Handle duplicate entry errors
      if (error.code === 'DUPLICATE_MONTHLY_ENTRY') return t('validation.duplicateMonthlyEntry');
      if (error.code === 'DUPLICATE_HALF_YEARLY_ENTRY') return t('validation.duplicateHalfYearlyEntry');
      if (error.code === 'MAX_HALF_YEARLY_ENTRIES_REACHED') return t('validation.maxHalfYearlyEntriesReached');
      if (error.code === 'DUPLICATE_ONE_TIME_ENTRY') return t('validation.duplicateOneTimeEntry');
    }
    if (error.status === 422) {
      const first = error.details?.[0]?.message;
      if (first) return t(first);
      return t('error.validation');
    }
    return error.message || t('error.generic');
  }
  return error?.message || t('error.generic');
}

/**
 * Small data-fetching hook for the admin pages. Returns the `data` object from
 * the API envelope, plus loading/error state and a manual reload function.
 */
export function useApi(path, params, { enabled = true } = {}) {
  const paramsKey = useMemo(() => JSON.stringify(params || {}), [params]);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(Boolean(enabled && path));
  const [error, setError] = useState(null);

  const load = useCallback(
    async ({ quiet = false } = {}) => {
      if (!enabled || !path) {
        setLoading(false);
        return null;
      }
      if (!quiet) setLoading(true);
      try {
        const response = await apiClient.get(path, JSON.parse(paramsKey || '{}'));
        setData(response.data?.data ?? null);
        setError(null);
        return response.data?.data ?? null;
      } catch (requestError) {
        setError(describeApiError(requestError));
        return null;
      } finally {
        setLoading(false);
      }
    },
    [path, paramsKey, enabled],
  );

  useEffect(() => {
    load();
  }, [load]);

  return { data, loading, error, reload: load, setData };
}

export async function apiGet(path, params, config) {
  const response = await apiClient.get(path, params, config);
  if (config?.responseType === 'blob') return response.data;
  return response.data?.data;
}

export async function apiPost(path, body, config) {
  const response = await apiClient.post(path, body, config);
  return response.data?.data;
}

export async function apiPatch(path, body) {
  const response = await apiClient.patch(path, body);
  return response.data?.data;
}

export async function apiDelete(path) {
  const response = await apiClient.delete(path);
  return response.data?.data;
}

export async function apiUpload(path, formData, config) {
  const response = await apiClient.upload(path, formData, config);
  return response.data?.data;
}

export default useApi;
