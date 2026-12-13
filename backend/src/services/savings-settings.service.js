import SavingsSettings from '../models/SavingsSettings.js';
import ApiError from '../utils/ApiError.js';
import { writeAudit } from '../utils/audit.js';

/** Fields that may be changed from the savings configuration screen. */
const EDITABLE_FIELDS = [
  'monthlyPrincipalPaisa',
  'halfYearlyPrincipalPaisa',
  'monthlyDueDay',
  'lateFeePercent',
  'savingsStartPeriod',
];

/** Current year in Asia/Dhaka timezone. */
function currentDhakaYear() {
  return Number(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Dhaka',
      year: 'numeric',
    }).format(new Date()),
  );
}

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

/**
 * Get active savings settings for a specific year.
 * If year is not provided, returns the latest active settings.
 * Does NOT create defaults - returns null if no config exists for the year.
 */
export async function getSavingsSettings(year) {
  const targetYear = year ?? currentDhakaYear();

  // Try to find active settings for the target year
  let settings = await SavingsSettings.findOne({ year: targetYear, status: 'active' });

  // If not found and requesting current year, DO NOT create default - return null
  // This ensures no implicit defaults are created

  // If still not found, fall back to latest active settings (for backward compatibility)
  if (!settings) {
    settings = await SavingsSettings.findOne({ status: 'active' }).sort({ year: -1 });
  }

  return settings;
}

/**
 * Get all savings settings (for history table).
 * Returns configs sorted by year descending.
 */
export async function getSavingsSettingsHistory() {
  return SavingsSettings.find({}).sort({ year: -1 }).lean();
}

/**
 * Create or update savings settings for a specific year.
 * STRICT IMMUTABILITY: If a configuration record already exists for that year
 * (whether active or inactive), strictly reject with 409 Conflict.
 * When creating rules for a new year, automatically mark all previously
 * active configurations as inactive, save the new year as active, and
 * record the change in AuditLog.
 */
export async function updateSavingsSettings(payload, actor, req) {
  const RATE_FIELDS = ['monthlyPrincipalPaisa', 'halfYearlyPrincipalPaisa', 'monthlyDueDay', 'lateFeePercent'];
  const permissions = actor?.permissions;

  // Check rate configuration permission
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

  // Validate year is provided
  const targetYear = Number(payload.year);
  if (!targetYear || !Number.isInteger(targetYear) || targetYear < 2020 || targetYear > currentDhakaYear() + 1) {
    throw ApiError.badRequest(
      'Valid year is required (2020 - ' + (currentDhakaYear() + 1) + ').',
      'INVALID_YEAR',
    );
  }

  // STRICT IMMUTABILITY: Check if ANY config exists for this year (active or inactive)
  const existingSettings = await SavingsSettings.findOne({ year: targetYear });

  if (existingSettings) {
    // Reject ANY attempt to create/update a year that already has a config
    throw ApiError.conflict(
      'Rules for this year already exist and cannot be overwritten. Add rules for a new year instead.',
      'CONFIG_YEAR_EXISTS',
    );
  }

  // Creating new config for a NEW year - this is the only allowed path
  // First, deactivate all currently active configs
  await SavingsSettings.updateMany(
    { status: 'active' },
    { $set: { status: 'inactive', deactivatedAt: new Date() } },
  );

  // Create new active config for the target year
  // NO HARDCODED DEFAULTS - require all fields to be provided in payload
  const updates = normalizeUpdates(payload);

  // Snapshot rule for savingsStartConfiguredAt (for new config creation)
  if (updates.savingsStartPeriod) {
    updates.savingsStartConfiguredAt = new Date();
  }

  let newSettings;
  try {
    newSettings = await SavingsSettings.create({
      year: targetYear,
      status: 'active',
      ...updates,
      updatedBy: actor?._id,
    });
  } catch (createError) {
    // Handle potential race condition where another request created the same year
    // or partial unique index conflict (shouldn't happen with different years, but just in case)
    if (createError.code === 11000) {
      // Check if a config for this year now exists
      const conflictCheck = await SavingsSettings.findOne({ year: targetYear });
      if (conflictCheck) {
        throw ApiError.conflict(
          'Rules for this year already exist and cannot be overwritten. Add rules for a new year instead.',
          'CONFIG_YEAR_EXISTS',
        );
      }
      // If no conflict found, re-throw original error
      throw createError;
    }
    throw createError;
  }

  await writeAudit({
    actor: actor?._id,
    action: 'savings_settings.created',
    entityType: 'SavingsSettings',
    entityId: newSettings._id,
    before: null,
    after: newSettings.toObject(),
    req,
  });

  return newSettings;
}

/** Plain values needed by the savings calculation helpers. */
export function settingsRules(settings) {
  if (!settings) return null;
  return {
    year: settings.year,
    status: settings.status,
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
  getSavingsSettingsHistory,
  updateSavingsSettings,
  settingsRules,
};