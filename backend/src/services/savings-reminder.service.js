import config from '../config/env.js';
import Member from '../models/Member.js';
import SavingsDue from '../models/SavingsDue.js';
import Payment from '../models/Payment.js';
import SavingsReminder from '../models/SavingsReminder.js';
import Notification from '../models/Notification.js';
import { NOTIFICATION_TYPE } from '../config/constants.js';
import { notifyMemberUser, findMemberUser } from './notification.service.js';
import { sendMonthlySavingsReminderEmail } from './email.service.js';
import { isSmsEnabled, sendSms } from './sms.service.js';
import {
  periodOf,
  dayOfMonth,
  buildMonthlyState,
  getMonthlySavingsState,
} from './monthly-savings.service.js';
import { getSavingsSettings, settingsRules } from './savings-settings.service.js';

const reminderInFlight = new Map();
const reminderCooldowns = new Map();

function formatDeadline(date) {
  return date.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Dhaka',
  }).replace(/(\d+)\s(\w+)\s(\d+)/, '$2 $1, $3');
}

function formatDeadlineBn(date) {
  const bnMonths = [
    'জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন',
    'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর',
  ];
  const bnNumerals = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
  function toBn(num) {
    return String(num).split('').map(d => bnNumerals[Number(d)]).join('');
  }
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const get = (type) => Number(parts.find((p) => p.type === type)?.value);
  const day = get('day');
  const month = get('month');
  const year = get('year');
  return `${toBn(day)} ${bnMonths[month - 1]}, ${toBn(year)}`;
}

export function buildSavingsReminderContent({
  language,
  unpaidCount,
  totalPaisa,
  deadline,
  overdueCount,
  lateFeePaisa,
}) {
  const amount = (totalPaisa / 100).toLocaleString('en-BD', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const formattedDeadline = language === 'bn' ? formatDeadlineBn(deadline) : formatDeadline(deadline);
  const feeAmount = (lateFeePaisa / 100).toLocaleString('en-BD', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  if (language === 'bn') {
    const toBnNum = (n) => String(n).split('').map(d => '০১২৩৪৫৬৭৮৯'[Number(d)]).join('');
    const feeAmountBn = feeAmount.split('').map(d => '০১২৩৪৫৬৭৮৯'[d] || d).join('');
    const overdueCountBn = toBnNum(overdueCount);
    if (overdueCount > 0) {
      return {
        title: 'মাসিক সঞ্চয়ের তাগাদা',
        message: `আপনার ${toBnNum(unpaidCount)} মাসের মাসিক সঞ্চয় বাকি আছে। মোট পরিশোধযোগ্য: ৳${amount}। বিলম্ব ফি এড়াতে ${formattedDeadline} তারিখের মধ্যে পরিশোধ করুন। ${overdueCountBn} মাসের জন্য ৳${feeAmountBn} বিলম্ব ফি প্রযোজ্য।`,
      };
    }
    return {
      title: 'মাসিক সঞ্চয়ের তাগাদা',
      message: `আপনার ${toBnNum(unpaidCount)} মাসের মাসিক সঞ্চয় বাকি আছে। মোট পরিশোধযোগ্য: ৳${amount}। ${formattedDeadline} তারিখের মধ্যে পরিশোধ করুন।`,
    };
  }

  if (overdueCount > 0) {
    const overdueCountBn = String(overdueCount).split('').map(d => '০১২৩৪৫৬৭৮৯'[Number(d)]).join('');
    const feeAmountBn = feeAmount.split('').map(d => '০১২৩৪৫৬৭৮৯'[d] || d).join('');
    return {
      title: 'Monthly Savings Reminder',
      message: `You have ${unpaidCount} unpaid monthly savings month(s). Total payable: ৳${amount}. Pay by ${formattedDeadline} to avoid the late fee. A late fee of ৳${feeAmount} applies to ${overdueCount} overdue month(s).`,
    };
  }
  return {
    title: 'Monthly Savings Reminder',
    message: `You have ${unpaidCount} unpaid monthly savings month(s). Total payable: ৳${amount}. Pay by ${formattedDeadline}.`,
  };
}

async function runSavingsRemindersInternal({ now = new Date(), actor = null, req = null } = {}) {
  if (!config.reminders.enabled) {
    return { considered: 0, sentCount: 0, skippedCount: 0, channels: { inApp: 0, email: 0, sms: 0 }, windowOpen: false };
  }

  const settings = await getSavingsSettings();
  if (!settings) {
    // No savings configuration exists - cannot send reminders
    return { considered: 0, sentCount: 0, skippedCount: 0, channels: { inApp: 0, email: 0, sms: 0 }, windowOpen: false, error: 'No savings settings configured' };
  }
  const effectiveRules = settingsRules(settings);

  const windowOpen = dayOfMonth(now) >= 1 && dayOfMonth(now) <= effectiveRules.monthlyDueDay;

  const members = await Member.find({ status: 'active' })
    .select('_id code fullName fullNameBn phone email joinDate userId createdAt')
    .lean();

  let considered = 0;
  let sentCount = 0;
  let skippedCount = 0;
  const channels = { inApp: 0, email: 0, sms: 0 };

  for (const member of members) {
    const user = await findMemberUser(member._id);
    if (!user) continue;

    const state = await getMonthlySavingsState(member._id, { now, rules: effectiveRules });
    if (state.periods.length === 0) continue;

    considered++;

    const eligiblePeriods = state.periods.filter(p => !p.pendingPayment);
    if (eligiblePeriods.length === 0) {
      // All unpaid months have pending payments - skip this member
      continue;
    }

    if (!windowOpen) {
      // Window closed - count as considered but don't send reminders
      continue;
    }

    const reminderDate = `${periodOf(now)}-${String(dayOfMonth(now)).padStart(2, '0')}`;

    let reminder;
    try {
      reminder = await SavingsReminder.create([{
        member: member._id,
        reminderDate,
        unpaidCount: state.summary.unpaidCount,
        totalPaisa: state.summary.totalPaisa,
        status: 'processing',
      }]);
      reminder = reminder[0];
    } catch (error) {
      if (error.code === 11000) {
        skippedCount++;
        continue;
      }
      throw error;
    }

    const { title, message } = buildSavingsReminderContent({
      language: user.language || 'bn',
      unpaidCount: state.summary.unpaidCount,
      totalPaisa: state.summary.totalPaisa,
      deadline: state.summary.deadline,
      overdueCount: state.summary.overdueCount,
      lateFeePaisa: state.summary.lateFeePaisa,
    });

    const periodList = state.periods.map(p => ({
      period: p.period,
      principalPaisa: p.principalPaisa,
      lateFeePaisa: p.lateFeePaisa,
      totalPaisa: p.totalPaisa,
      status: p.status,
    }));

    const results = await Promise.allSettled([
      (async () => {
        const result = await notifyMemberUser({
          memberId: member._id,
          type: NOTIFICATION_TYPE.SAVINGS_REMINDER,
          title,
          message,
          link: '/savings/my/dues',
          metadata: {
            unpaidCount: state.summary.unpaidCount,
            totalPaisa: state.summary.totalPaisa,
            deadline: state.summary.deadline,
            periods: periodList,
          },
          actor: actor?._id,
          req,
        });
        return result ? 'sent' : 'skipped';
      })(),
      (async () => {
        const email = user.email || member.email;
        if (!email) return 'skipped';
        try {
          await sendMonthlySavingsReminderEmail({
            to: email,
            name: language === 'bn' ? member.fullNameBn : member.fullName,
            language: user.language || 'bn',
            unpaidCount: state.summary.unpaidCount,
            totalPaisa: state.summary.totalPaisa,
            deadline: state.summary.deadline,
            overdueCount: state.summary.overdueCount,
            lateFeePaisa: state.summary.lateFeePaisa,
          });
          return 'sent';
        } catch {
          return 'failed';
        }
      })(),
      (async () => {
        if (!isSmsEnabled() || !member.phone) return 'skipped';
        try {
          await sendSms({ to: member.phone, message });
          return 'sent';
        } catch {
          return 'failed';
        }
      })(),
    ]);

    const [inAppResult, emailResult, smsResult] = results.map(r => r.status === 'fulfilled' ? r.value : 'failed');

    const anySent = inAppResult === 'sent' || emailResult === 'sent' || smsResult === 'sent';
    reminder.status = anySent ? 'sent' : 'failed';
    reminder.channels = { inApp: inAppResult, email: emailResult, sms: smsResult };
    reminder.sentAt = new Date();
    await reminder.save();

    // Count channels
    if (inAppResult === 'sent') channels.inApp++;
    else if (inAppResult === 'skipped') channels.inApp++;
    if (emailResult === 'sent') channels.email++;
    else if (emailResult === 'skipped') channels.email++;
    if (smsResult === 'sent') channels.sms++;
    else if (smsResult === 'skipped') channels.sms++;

    // sentCount = number of members who received at least one reminder
    if (anySent) sentCount++;
    else skippedCount++;
  }

  return { considered, sentCount, skippedCount, channels, windowOpen };
}

export async function runSavingsReminders(options = {}) {
  return runSavingsRemindersInternal(options);
}

export async function runReminderSafetyNet(actor, req) {
  if (!config.reminders.lazyEnabled) return;

  const key = 'reminder-safety-net';
  const lastRun = reminderCooldowns.get(key) || 0;
  const cooldownMs = config.reminders.cooldownMs || 5 * 60 * 1000;

  if (Date.now() - lastRun < cooldownMs) return;
  if (reminderInFlight.has(key)) return;

  reminderCooldowns.set(key, Date.now());
  const promise = runSavingsRemindersInternal({ now: new Date(), actor, req })
    .catch((err) => console.error('[savings-reminder] safety net failed:', err.message))
    .finally(() => reminderInFlight.delete(key));

  reminderInFlight.set(key, promise);
  return promise;
}

export default {
  runSavingsReminders,
  runReminderSafetyNet,
  buildSavingsReminderContent,
};
