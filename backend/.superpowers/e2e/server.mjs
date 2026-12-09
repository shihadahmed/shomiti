/**
 * Isolated E2E backend: in-memory MongoDB replica set on port 4001.
 * Never reads MONGODB_URI — `mongoose.connect` below is the only connection.
 */
process.env.NODE_ENV = 'test';
process.env.MAIL_ENABLED = 'false';
process.env.MAIL_TRANSPORT = 'json';
process.env.BCRYPT_ROUNDS = '4';
// The E2E frontend copy runs on :3010; the API's CORS allowlist otherwise only
// contains the dev server origins.
process.env.CLIENT_ORIGIN = 'http://localhost:3010,http://localhost:3000';

import { writeFile } from 'node:fs/promises';

// Static ESM imports are hoisted and evaluated before any statement in this file,
// so anything that reads env at module scope (config/env.js) must be loaded with a
// dynamic import *after* the overrides below. Otherwise backend/.env wins and CORS
// rejects the :3010 test origin.
const mongoose = (await import('mongoose')).default;
const { MongoMemoryReplSet } = await import('mongodb-memory-server');
const app = (await import('../../src/app.js')).default;
const User = (await import('../../src/models/User.js')).default;
const Expense = (await import('../../src/models/Expense.js')).default;
const { hashPassword } = await import('../../src/utils/password.js');
const { initializeDefaultRoles } = await import('../../src/services/role.service.js');
const { ensureChartOfAccounts } = await import('../../src/services/ledger.service.js');

const PORT = 4001;
const SEED_FILE = 'C:\\Users\\shiha\\AppData\\Local\\Temp\\opencode\\expenses-e2e\\seed.json';
const PASSWORD = 'Expense@12345';

const dhakaDayKey = (value) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(value);

function shiftMonth(monthKey, delta) {
  const [year, month] = monthKey.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1 + delta, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

const pad = (value) => String(value).padStart(2, '0');

const todayKey = dhakaDayKey(new Date());
const currentMonth = todayKey.slice(0, 7);
const currentYear = todayKey.slice(0, 4);
const daysInCurrentMonth = Array.from({ length: Number(todayKey.slice(8, 10)) }, (_, i) =>
  `${currentMonth}-${pad(i + 1)}`,
);
const previousMonth = shiftMonth(currentMonth, -1);
const threeMonthsAgo = shiftMonth(currentMonth, -3);
const fourMonthsAgo = shiftMonth(currentMonth, -4);

const monthStatuses = [
  'approved', 'approved', 'draft', 'pending_treasurer', 'approved',
  'rejected', 'approved', 'pending_gs', 'draft', 'approved',
  'pending_president', 'approved', 'pending_treasurer', 'draft', 'approved',
  'rejected', 'approved', 'pending_gs', 'draft', 'approved',
];

const rows = [];

for (let i = 0; i < 20; i += 1) {
  const dayKey = daysInCurrentMonth[i % daysInCurrentMonth.length];
  rows.push({
    dayKey,
    amountPaisa: 100000 + i * 5000,
    status: monthStatuses[i],
    category: i % 3 === 0 ? 'Office' : i % 3 === 1 ? 'Travel' : 'Utilities',
    title: `Seeded current month ${i + 1}`,
  });
}

for (let i = 0; i < 12; i += 1) {
  rows.push({
    dayKey: `${previousMonth}-${pad(i % 2 === 0 ? 3 : 17)}`,
    amountPaisa: 200000 + i * 2500,
    status: i % 4 === 0 ? 'approved' : i % 4 === 1 ? 'rejected' : i % 4 === 2 ? 'draft' : 'pending_treasurer',
    category: 'Office',
    title: `Seeded previous month ${i + 1}`,
  });
}

const earlierStatuses = ['approved', 'approved', 'draft', 'rejected', 'approved', 'pending_gs', 'approved', 'draft'];
for (let i = 0; i < 8; i += 1) {
  rows.push({
    dayKey: `${i % 2 === 0 ? threeMonthsAgo : fourMonthsAgo}-12`,
    amountPaisa: 300000 + i * 1500,
    status: earlierStatuses[i],
    category: 'Utilities',
    title: `Seeded earlier ${i + 1}`,
  });
}

const summarize = (list) => ({
  totalEntries: list.length,
  totalPaisa: list.reduce((sum, row) => sum + row.amountPaisa, 0),
  approvedPaisa: list
    .filter((row) => row.status === 'approved')
    .reduce((sum, row) => sum + row.amountPaisa, 0),
  pendingCount: list.filter((row) => row.status.startsWith('pending_')).length,
});

const dailyByDate = {};
for (const row of rows) {
  dailyByDate[row.dayKey] = (dailyByDate[row.dayKey] || 0) + 1;
}

const seed = {
  todayKey,
  currentMonth,
  currentYear,
  expected: {
    all: summarize(rows),
    daily: summarize(rows.filter((row) => row.dayKey === todayKey)),
    monthly: summarize(rows.filter((row) => row.dayKey.slice(0, 7) === currentMonth)),
    yearly: summarize(rows.filter((row) => row.dayKey.slice(0, 4) === currentYear)),
  },
  dailyByDate,
  total: rows.length,
};

async function main() {
  const mongoServer = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });
  await mongoose.connect(mongoServer.getUri());

  await initializeDefaultRoles();

  const actors = [
    { key: 'treasurer', role: 'treasurer', email: 'e2e.treasurer@test.local', phone: '01900000001' },
    { key: 'gs', role: 'general_secretary', email: 'e2e.gs@test.local', phone: '01900000002' },
    { key: 'president', role: 'president', email: 'e2e.president@test.local', phone: '01900000003' },
    { key: 'admin', role: 'super_admin', email: 'e2e.admin@test.local', phone: '01900000004' },
  ];

  const created = {};
  for (const actor of actors) {
    created[actor.key] = await User.create({
      name: `E2E ${actor.role.replace(/_/g, ' ')}`,
      email: actor.email,
      phone: actor.phone,
      role: actor.role,
      status: 'active',
      isActive: true,
      language: 'en',
      passwordHash: await hashPassword(PASSWORD),
    });
  }

  await ensureChartOfAccounts();

  const documents = rows.map((row, index) => {
    const time = `${pad(8 + (index % 12))}:${pad((index * 7) % 60)}:00.000+06:00`;
    return {
      expenseNo: `EXP-E2E-${String(index + 1).padStart(4, '0')}`,
      title: row.title,
      category: row.category,
      amountPaisa: row.amountPaisa,
      payee: 'E2E Vendor',
      paymentMethod: 'cash',
      description: 'Seeded for the expenses E2E run.',
      status: row.status,
      currentApproverRole: row.status === 'pending_treasurer'
        ? 'treasurer'
        : row.status === 'pending_gs'
          ? 'general_secretary'
          : row.status === 'pending_president'
            ? 'president'
            : undefined,
      approvals: [],
      createdBy: created.treasurer._id,
      createdAt: new Date(`${row.dayKey}T${time}`),
      updatedAt: new Date(`${row.dayKey}T${time}`),
    };
  });

  await Expense.collection.insertMany(documents);
  await writeFile(SEED_FILE, JSON.stringify(seed, null, 2), 'utf8');

  const server = app.listen(PORT, () => {
    console.log(`READY ${JSON.stringify({ port: PORT, expenses: documents.length, todayKey })}`);
  });

  const shutdown = async () => {
    server.close();
    await mongoose.disconnect();
    await mongoServer.stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((error) => {
  console.error('[e2e-server] failed:', error);
  process.exit(1);
});
