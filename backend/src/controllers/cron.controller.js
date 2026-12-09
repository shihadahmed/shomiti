import { asyncHandler } from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import config from '../config/env.js';
import * as savingsService from '../services/savings.service.js';
import { removeObsoleteMonthlyDues } from '../services/monthly-savings.service.js';
import User from '../models/User.js';
import { ROLES, SAVINGS_TYPES } from '../config/constants.js';

/**
 * Validates the cron secret from the header or query string.
 * Throws 401 when missing, 403 when wrong and 500 when the server has no secret.
 */
function validateCronSecret(req) {
  const providedSecret = req.get('x-cron-secret') || req.query.secret;

  if (!providedSecret) {
    throw ApiError.unauthorized(
      'Cron secret is required. Provide it via the x-cron-secret header or ?secret= query parameter.',
      'CRON_SECRET_REQUIRED',
    );
  }

  if (!config.cronSecret) {
    throw ApiError.internal(
      'CRON_SECRET is not configured on the server.',
      'CRON_SECRET_NOT_CONFIGURED',
    );
  }

  if (providedSecret !== config.cronSecret) {
    throw ApiError.forbidden('Invalid cron secret.', 'INVALID_CRON_SECRET');
  }

  return true;
}

/** Active super admin used as the audit actor for automated changes. */
async function getSystemActor() {
  return User.findOne({
    role: ROLES.SUPER_ADMIN,
    status: 'active',
  }).select('_id name role');
}

/**
 * Runs the complete savings cycle:
 *   1. half-yearly dues for the current YYYY-H1/H2 cycle
 *   2. overdue refresh (status + 5% late fee + notification)
 *   3. cleanup of obsolete unpaid monthly dues
 *   4. daily reminders for unpaid monthly savings (Task 4)
 *
 * Protected by CRON_SECRET; intended for cPanel Cron Jobs or cron-job.org.
 */
async function executeSavingsCycle(req) {
  validateCronSecret(req);

  const actor = await getSystemActor();
  if (!actor) {
    throw ApiError.internal(
      'No active super admin found to act as the system actor.',
      'NO_SYSTEM_ACTOR',
    );
  }

  const monthlyPeriod = savingsService.currentMonthlyPeriod();
  const halfYearlyPeriod = savingsService.currentHalfYearlyPeriod();

  const halfYearly = await savingsService.ensureDuesForPeriod(
    SAVINGS_TYPES.HALF_YEARLY,
    halfYearlyPeriod,
    actor,
    req,
    { notify: true },
  );

  const overdueUpdatedCount = await savingsService.refreshOverdueDuesNow({ notify: true });

  const cleanup = await removeObsoleteMonthlyDues();

  // Placeholder for reminders (added in Task 4)
  const reminders = { considered: 0, sentCount: 0, skippedCount: 0, channels: { inApp: 0, email: 0, sms: 0 }, windowOpen: false };

  return {
    generatedCount: halfYearly.createdCount,
    overdueUpdatedCount,
    period: {
      monthly: monthlyPeriod,
      halfYearly: halfYearlyPeriod,
    },
    breakdown: {
      monthly: 0,
      halfYearly: halfYearly.createdCount,
    },
    reminders,
    cleanup: { removedCount: cleanup.removedCount },
    timestamp: new Date().toISOString(),
  };
}

export const runSavingsCycle = asyncHandler(async (req, res) => {
  const summary = await executeSavingsCycle(req);
  res.json({
    success: true,
    data: summary,
    message: `Savings cycle completed for ${summary.period.monthly} / ${summary.period.halfYearly}. Generated: ${summary.generatedCount}, overdue updated: ${summary.overdueUpdatedCount}.`,
  });
});

/** GET alias so a plain cPanel `curl` job can trigger the cycle. */
export const runSavingsCycleGet = runSavingsCycle;

export default {
  runSavingsCycle,
  runSavingsCycleGet,
};
