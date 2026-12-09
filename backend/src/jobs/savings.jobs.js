import cron from 'node-cron';
import User from '../models/User.js';
import { ROLES, SAVINGS_TYPES } from '../config/constants.js';
import {
  generateDuesForPeriod,
  refreshOverdueDues,
} from '../services/savings.service.js';

const DHAKA_TZ = 'Asia/Dhaka';

let tasks = [];

function dhakaParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: DHAKA_TZ,
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(date);
  const get = (type) => parts.find((part) => part.type === type)?.value;
  return { year: Number(get('year')), month: Number(get('month')) };
}

export function currentMonthlyPeriod(date = new Date()) {
  const { year, month } = dhakaParts(date);
  return `${year}-${String(month).padStart(2, '0')}`;
}

export function currentHalfYearlyPeriod(date = new Date()) {
  const { year, month } = dhakaParts(date);
  return `${year}-${month <= 6 ? 'H1' : 'H2'}`;
}

async function systemActor() {
  const user = await User.findOne({
    role: ROLES.SUPER_ADMIN,
    status: 'active',
  }).select('_id name role');
  if (!user) {
    console.warn('[savings-jobs] no active super admin found; skipping run');
    return null;
  }
  return user;
}

async function runMonthlyGeneration() {
  const actor = await systemActor();
  if (!actor) return;
  const period = currentMonthlyPeriod();
  const dues = await generateDuesForPeriod(
    SAVINGS_TYPES.MONTHLY,
    period,
    actor,
    null,
    { notify: true },
  );
  console.info(`[savings-jobs] monthly ${period}: ${dues.length} dues ensured`);
}

async function runHalfYearlyGeneration() {
  const actor = await systemActor();
  if (!actor) return;
  const period = currentHalfYearlyPeriod();
  const dues = await generateDuesForPeriod(
    SAVINGS_TYPES.HALF_YEARLY,
    period,
    actor,
    null,
    { notify: true },
  );
  console.info(`[savings-jobs] half-yearly ${period}: ${dues.length} dues ensured`);
}

async function runOverdueRefresh() {
  const count = await refreshOverdueDues();
  if (count > 0) {
    console.info(`[savings-jobs] marked ${count} dues overdue`);
  }
}

async function safeRun(label, fn) {
  try {
    await fn();
  } catch (error) {
    console.error(`[savings-jobs] ${label} failed:`, error);
  }
}

/** Start the recurring savings due jobs. Safe to call once per process. */
export function startSavingsJobs() {
  if (tasks.length) return tasks;

  tasks = [
    // Monthly dues on the 1st at 00:05 Asia/Dhaka.
    cron.schedule(
      '5 0 1 * *',
      () => safeRun('monthly generation', runMonthlyGeneration),
      { timezone: DHAKA_TZ },
    ),
    // Half-yearly dues on January 1 and July 1 at 00:10 Asia/Dhaka.
    cron.schedule(
      '10 0 1 1,7 *',
      () => safeRun('half-yearly generation', runHalfYearlyGeneration),
      { timezone: DHAKA_TZ },
    ),
    // Overdue refresh every day at 00:05 Asia/Dhaka.
    cron.schedule(
      '5 0 * * *',
      () => safeRun('overdue refresh', runOverdueRefresh),
      { timezone: DHAKA_TZ },
    ),
  ];

  console.info('[savings-jobs] scheduled monthly, half-yearly and overdue jobs');
  return tasks;
}

/** Stop all jobs (used during graceful shutdown and in tests). */
export function stopSavingsJobs() {
  tasks.forEach((task) => task.stop());
  tasks = [];
}

export default { startSavingsJobs, stopSavingsJobs };
