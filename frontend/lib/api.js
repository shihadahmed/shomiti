import axios from 'axios';
import { getLang } from './i18n';
import { useAuthStore } from './auth';

const API_BASE = process.env.NEXT_PUBLIC_API_URL || '/api';

export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.message = message;
    this.details = details;
  }
}

/** Translate API error codes to user-friendly messages. */
export function translateApiError(code) {
  const messages = {
    DUPLICATE_MONTHLY_ENTRY: 'A monthly savings entry for this month already exists.',
    DUPLICATE_HALF_YEARLY_ENTRY: 'A half-yearly savings entry for this period already exists.',
    MAX_HALF_YEARLY_ENTRIES_REACHED: 'Maximum of 2 half-yearly savings entries allowed per year (H1 and H2).',
    DUPLICATE_ONE_TIME_ENTRY: 'A one-time savings entry for this month already exists.',
    DUE_ALREADY_PAID: 'This due has already been paid.',
    DUE_CANCELLED: 'This due has been cancelled.',
    PAYMENT_ALREADY_PENDING: 'A payment for this month is already pending.',
    DUPLICATE_PENDING_ENTRY: 'A pending manual entry already exists for this due.',
    INVALID_PAYMENT_DATE: 'Invalid payment date.',
    INVALID_PERIOD: 'Invalid period format.',
    WAIVER_NOT_ALLOWED: 'Late fee waiver is not allowed for this savings type.',
    PERIOD_NOT_PAYABLE: 'That month is not payable for this member.',
    HISTORICAL_PAYMENT_STAFF_ONLY: 'Past monthly savings can only be recorded by staff.',
    FORBIDDEN: 'You do not have permission to perform this action.',
    NO_SAVINGS_CONFIG: 'No savings configuration exists.',
    NO_SAVINGS_CONFIG_FOR_YEAR: 'No savings configuration exists for this year.',
    ACCOUNT_NOT_FOUND: 'No active savings account for this member.',
    ACCOUNT_CLOSED: 'Savings account is closed.',
    INSUFFICIENT_BALANCE: 'Insufficient savings balance for this withdrawal.',
    PARTIAL_PAYMENT_NOT_ALLOWED: 'Partial payments not allowed. Exact amount due.',
    PAYMENT_NOT_CONFIRMED: 'Payment is not confirmed.',
    REJECTION_REASON_REQUIRED: 'A rejection reason is mandatory.',
  };
  return messages[code] || 'An error occurred. Please try again.';
}

const api = axios.create({
  baseURL: API_BASE,
  withCredentials: true,
  headers: {
    'X-Requested-With': 'XMLHttpRequest',
    Accept: 'application/json',
  },
});

api.interceptors.request.use((config) => {
  const lang = getLang();
  config.headers['Accept-Language'] = lang;

  // Attach Bearer token from store as fallback when cookie is unavailable
  const token = useAuthStore.getState()?.token;
  if (token && !config.headers.Authorization) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      const config = error.config;
      if (!config?.skipAuthRedirect && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('session-expired'));
      }
    }
    const data = error.response?.data;
    throw new ApiError(
      error.response?.status || 0,
      data?.error?.code || 'REQUEST_FAILED',
      data?.error?.message || 'Something went wrong',
      data?.error?.details
    );
  }
);

export const apiClient = {
  get: (url, params, config) =>
    api.get(url, { params, ...config }),
  post: (url, data, config) =>
    api.post(url, data, config),
  patch: (url, data, config) =>
    api.patch(url, data, config),
  delete: (url, config) =>
    api.delete(url, config),
  upload: (url, formData, config) =>
    api.post(url, formData, {
      ...config,
      headers: { ...config?.headers, 'Content-Type': 'multipart/form-data' },
    }),
  raw: api,
  baseURL: API_BASE,
};

export default apiClient;