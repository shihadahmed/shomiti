import SavingsSettings from '../models/SavingsSettings.js';
import ApiError from '../utils/ApiError.js';
import { writeAudit } from '../utils/audit.js';

const SETTINGS_KEY = 'global';

/** Fields that may be changed from the savings configuration screen. */
const EDITABLE_FIELDS = [
  'monthlyPrincipalPaisa',
  'halfYearlyPrincipalPaisa',
  'monthlyDueDay',
  'lateFeePercent',
  'savingsStartPeriod',
];

function validateIntegerPaisa(value, label) {
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0) {
    throw ApiError.badRequest(`${label} must be a positive whole amount.`, 'INVALID_SETTING');
  }
  return number;
}

/** Returns the current period in Asia/Dhaka in YYYY-MM format (en-CA). */
function currentDhakaPeriod() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: '2-digit',
  }).format(new Date());
}

function normalizeUpdates(payload = {}) {
  const updates = {};

  if (payload.monthlyPrincipalPaisa !== undefined) {
    updates.monthlyPrincipalPaisa = validateIntegerPaisa(
      payload.monthlyPrincipalPaisa,
      'Monthly principal',
    );
  }
  if (payload.halfYearlyPrincipalPaisa !== undefined) {
    updates.halfYearlyPrincipalPaisa = validateIntegerPaisa(
      payload.halfYearlyPrincipalPaisa,
      'Half-yearly principal',
    );
  }
  if (payload.monthlyDueDay !== undefined) {
    const day = Number(payload.monthlyDueDay);
    if (!Number.isInteger(day) || day < 1 || day > 28) {
      throw ApiError.badRequest(
        'Monthly due day must be between 1 and 28.',
        'INVALID_DUE_DAY',
      );
    }
    updates.monthlyDueDay = day;
  }
  if (payload.lateFeePercent !== undefined) {
    const percent = Number(payload.lateFeePercent);
    if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
      throw ApiError.badRequest(
        'Late fee percent must be between 0 and 100.',
        'INVALID_LATE_FEE',
      );
    }
    updates.lateFeePercent = Math.round(percent * 100) / 100;
  }
  if (payload.savingsStartPeriod !== undefined) {
    const raw = payload.savingsStartPeriod;
    if (raw === null || raw === '') {
      updates.savingsStartPeriod = null;
    } else {
      const value = String(raw);
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) {
        throw ApiError.badRequest('Start period must use YYYY-MM.', 'INVALID_START_PERIOD');
      }
      if (value < '2000-01') {
        throw ApiError.badRequest('Start period is too far in the past.', 'INVALID_START_PERIOD');
      }
      if (value > currentDhakaPeriod()) {
        throw ApiError.badRequest('Start period cannot be in the future.', 'INVALID_START_PERIOD');
      }
      updates.savingsStartPeriod = value;
    }
  }

  const changed = Object.keys(updates);
  if (!changed.length) {
    throw ApiError.badRequest('No settings were provided.', 'NO_SETTINGS_PROVIDED');
  }
  if (changed.some((field) => !EDITABLE_FIELDS.includes(field))) {
    throw ApiError.badRequest('Unknown savings setting.', 'INVALID_SETTING');
  }

  return updates;
}

/** Returns the singleton savings settings, creating it with defaults if needed. */
export async function getSavingsSettings() {
  let settings = await SavingsSettings.findOne({ key: SETTINGS_KEY });
  if (!settings) {
    try {
      settings = await SavingsSettings.create({ key: SETTINGS_KEY });
    } catch (error) {
      if (error?.code === 11000) {
        settings = await SavingsSettings.findOne({ key: SETTINGS_KEY });
      } else {
        throw error;
      }
    }
  }
  return settings;
}

/** Updates editable savings settings and records an audit trail. */
export async function updateSavingsSettings(payload, actor, req) {
  const RATE_FIELDS = ['monthlyPrincipalPaisa', 'halfYearlyPrincipalPaisa', 'monthlyDueDay', 'lateFeePercent'];
  const permissions = actor?.permissions;
  if (
    Array.isArray(permissions)
    && !permissions.includes('savings.configure')
    && RATE_FIELDS.some((field) => payload[field] !== undefined)
  ) {
    throw ApiError.forbidden(
      'Changing savings rates requires the rate configuration permission.',
      'RATE_CONFIG_PERMISSION_REQUIRED',
    );
  }
  const settings = await getSavingsSettings();
  const before = settings.toObject();
  const updates = normalizeUpdates(payload);

  // Snapshot rule for savingsStartConfiguredAt
  const hadStart = Boolean(settings.savingsStartPeriod);
  const nextStart = updates.savingsStartPeriod;
  if (!hadStart && nextStart) {
    updates.savingsStartConfiguredAt = new Date();
  } else if (hadStart && nextStart === null) {
    updates.savingsStartConfiguredAt = null;
  }

  Object.assign(settings, updates, { updatedBy: actor?._id });
  await settings.save();

  await writeAudit({
    actor: actor?._id,
    action: 'savings_settings.updated',
    entityType: 'SavingsSettings',
    entityId: settings._id,
    before,
    after: settings.toObject(),
    req,
  });

  return settings;
}

/** Plain values needed by the savings calculation helpers. */
export function settingsRules(settings) {
  return {
    monthlyPrincipalPaisa: settings.monthlyPrincipalPaisa,
    halfYearlyPrincipalPaisa: settings.halfYearlyPrincipalPaisa,
    monthlyDueDay: settings.monthlyDueDay,
    lateFeePercent: settings.lateFeePercent,
    savingsStartPeriod: settings.savingsStartPeriod,
    savingsStartConfiguredAt: settings.savingsStartConfiguredAt,
  };
}

export default {
  getSavingsSettings,
  updateSavingsSettings,
  settingsRules,
};
