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
 * If no active settings exist, creates a default for the current year.
 */
export async function getSavingsSettings(year) {
  const targetYear = year ?? currentDhakaYear();

  // Try to find active settings for the target year
  let settings = await SavingsSettings.findOne({ year: targetYear, status: 'active' });

  // If not found and requesting current year, create default
  if (!settings && targetYear === currentDhakaYear()) {
    try {
      settings = await SavingsSettings.create({ year: targetYear, status: 'active' });
    } catch (error) {
      if (error?.code === 11000) {
        settings = await SavingsSettings.findOne({ year: targetYear, status: 'active' });
      } else {
        throw error;
      }
    }
  }

  // If still not found, fall back to latest active settings (for backward compatibility)
  if (!settings) {
    settings = await SavingsSettings.findOne({ status: 'active' }).sort({ year: -1 });
  }

  // If still no settings at all, create for current year
  if (!settings) {
    settings = await SavingsSettings.create({ year: currentDhakaYear(), status: 'active' });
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
 * When creating/activating a new year's config, all other active configs are deactivated.
 * Past inactive configs cannot be edited.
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

  // Check if we're trying to edit an existing config
  const existingSettings = await SavingsSettings.findOne({ year: targetYear });

  if (existingSettings) {
    // Prevent editing inactive (past) configurations
    if (existingSettings.status === 'inactive') {
      throw ApiError.forbidden(
        'Cannot edit historical (inactive) savings configurations. They are preserved for audit integrity.',
        'CANNOT_EDIT_INACTIVE_CONFIG',
      );
    }

    // Updating existing active config for this year
    const before = existingSettings.toObject();
    const updates = normalizeUpdates(payload);

    // Snapshot rule for savingsStartConfiguredAt
    const hadStart = Boolean(existingSettings.savingsStartPeriod);
    const nextStart = updates.savingsStartPeriod;
    if (!hadStart && nextStart) {
      updates.savingsStartConfiguredAt = new Date();
    } else if (hadStart && nextStart === null) {
      updates.savingsStartConfiguredAt = null;
    }

    Object.assign(existingSettings, updates, { updatedBy: actor?._id });
    await existingSettings.save();

    await writeAudit({
      actor: actor?._id,
      action: 'savings_settings.updated',
      entityType: 'SavingsSettings',
      entityId: existingSettings._id,
      before,
      after: existingSettings.toObject(),
      req,
    });

    return existingSettings;
  }

  // Creating new config for this year
  // First, deactivate all currently active configs
  await SavingsSettings.updateMany(
    { status: 'active' },
    { $set: { status: 'inactive', deactivatedAt: new Date() } },
  );

  // Create new active config for the target year
  const baseDefaults = {
    monthlyPrincipalPaisa: 50000, // 500.00 BDT default
    halfYearlyPrincipalPaisa: 300000, // 3000.00 BDT default
    monthlyDueDay: 20,
    lateFeePercent: 5,
    savingsStartPeriod: null,
    savingsStartConfiguredAt: null,
  };

  const updates = normalizeUpdates(payload);

  // Snapshot rule for savingsStartConfiguredAt (for new config creation)
  if (updates.savingsStartPeriod) {
    updates.savingsStartConfiguredAt = new Date();
  }

  const newSettings = await SavingsSettings.create({
    year: targetYear,
    status: 'active',
    ...baseDefaults,
    ...updates,
    updatedBy: actor?._id,
  });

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