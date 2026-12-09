/**
 * Environment overrides for the test suite. Imported first (before anything that
 * pulls in `config/env.js`) so these win over the values in `.env` — dotenv never
 * overwrites variables that are already set.
 *
 * MAIL_TRANSPORT=json keeps nodemailer fully offline; the captured messages are
 * published through `testOutbox` in `services/email.service.js`.
 */
process.env.NODE_ENV = 'test';
process.env.MAIL_ENABLED = 'true';
process.env.MAIL_TRANSPORT = 'json';
process.env.BCRYPT_ROUNDS = '4';
process.env.CRON_SECRET = 'test-cron-secret';
// Run the lazy automation pass on every call so tests stay deterministic.
process.env.SAVINGS_AUTOMATION_COOLDOWN_MS = '0';
// Reminders and SMS
process.env.SMS_ENABLED = 'false';
process.env.SAVINGS_REMINDERS_ENABLED = 'true';
process.env.SAVINGS_REMINDER_LAZY_ENABLED = 'false';
