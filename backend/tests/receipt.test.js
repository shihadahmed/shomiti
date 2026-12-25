import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import {
  buildPaymentReceiptPdf,
  buildMemberStatementPdf,
  buildSiteStatementPdf,
} from '../src/services/receipt.service.js';

function extractPdfText(buffer) {
  const raw = buffer.toString('latin1');
  const lines = [];
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match;
  while ((match = streamRegex.exec(raw)) !== null) {
    let content;
    try {
      content = zlib.inflateSync(Buffer.from(match[1], 'latin1')).toString('latin1');
    } catch {
      content = match[1];
    }
    const opRegex = /(\[[^\]]*\]|<[0-9A-Fa-f\s]+>|\((?:\\.|[^\\()])*\))\s*(?:TJ|Tj)/g;
    let op;
    while ((op = opRegex.exec(content)) !== null) {
      let text = '';
      const tokenRegex = /<([0-9A-Fa-f\s]+)>|\(((?:\\.|[^\\()])*)\)/g;
      let token;
      while ((token = tokenRegex.exec(op[1])) !== null) {
        if (token[1] !== undefined) {
          text += Buffer.from(token[1].replace(/\s+/g, ''), 'hex').toString('latin1');
        } else {
          text += token[2].replace(/\\([()\\])/g, '$1');
        }
      }
      if (text) lines.push(text);
    }
  }
  return lines.join('\n');
}

test('payment receipt renders a PDF buffer', async () => {
  const buffer = await buildPaymentReceiptPdf({
    paymentNo: 'PAY-2026-000001',
    receiptNo: 'RCP-2026-000001',
    status: 'confirmed',
    amountPaisa: 1050000,
    method: 'bkash',
    providerRef: 'BKX123',
    createdAt: new Date('2026-01-20T10:00:00Z'),
    paidAt: new Date('2026-01-20T10:00:00Z'),
    member: { code: 'M-001', fullName: 'Test Member', phone: '01700000000' },
    savingsDue: {
      savingsType: 'monthly',
      period: '2026-01',
      principalPaisa: 1000000,
      lateFeePaisa: 50000,
    },
  });

  assert.ok(Buffer.isBuffer(buffer));
  assert.ok(buffer.length > 1000);
  assert.equal(buffer.subarray(0, 4).toString(), '%PDF');
});

test('member statement renders a PDF buffer and handles no rows', async () => {
  const buffer = await buildMemberStatementPdf(
    { code: 'M-001', fullName: 'Test Member', phone: '01700000000' },
    {
      items: [],
      summary: { totalCredit: 0, totalDebit: 0, balance: 0 },
    },
    {},
  );

  assert.ok(Buffer.isBuffer(buffer));
  assert.ok(buffer.length > 500);
  assert.equal(buffer.subarray(0, 4).toString(), '%PDF');
});

test('member statement renders bank layout, all columns and running balance', async () => {
  const buffer = await buildMemberStatementPdf(
    { code: 'M-001', fullName: 'Test Member', phone: '01700000000' },
    {
      items: [
        {
          txnNo: 'TXN-0002',
          type: 'withdrawal',
          method: 'cash',
          receiptNo: 'RS13-WD1',
          note: 'Cash withdrawal',
          amountPaisa: 25000,
          balanceAfterPaisa: 475000,
          createdAt: new Date('2026-02-15T10:00:00Z'),
          postedAt: new Date('2026-02-15T10:00:00Z'),
          savingsDue: { period: '2026-02' },
        },
        {
          txnNo: 'TXN-0001',
          type: 'deposit',
          method: 'bkash',
          receiptNo: 'RS13-DP1',
          note: 'Monthly savings',
          amountPaisa: 200000,
          balanceAfterPaisa: 500000,
          createdAt: new Date('2026-01-15T10:00:00Z'),
          postedAt: new Date('2026-01-15T10:00:00Z'),
          savingsDue: { period: '2026-01' },
        },
      ],
      summary: { totalCredit: 200000, totalDebit: 25000, balance: 175000 },
    },
    { from: '2026-01-01', to: '2026-02-28' },
  );

  const text = extractPdfText(buffer);
  for (const label of [
    'MEMBER INFORMATION',
    'STATEMENT PERIOD',
    'TOTAL CREDIT',
    'TOTAL DEBIT',
    'NET BALANCE',
    'DATE',
    'TXN NO',
    'METHOD',
    'SP RECEIPT NO',
    'PERIOD',
    'CREDIT',
    'DEBIT',
    'BALANCE',
  ]) {
    assert.ok(text.includes(label), `expected statement PDF to include "${label}"`);
  }
  assert.ok(text.includes('TXN-0001'));
  assert.ok(text.includes('TXN-0002'));
  assert.ok(text.includes('RS13-DP1'));
  assert.ok(text.includes('RS13-WD1'));
  assert.ok(text.includes('Jan 2026'));
  assert.ok(text.includes('Feb 2026'));
  assert.ok(text.includes('bKash'));
  assert.ok(text.includes('Cash'));
  // Verify ascending sort by payment date (Jan before Feb)
  const janIdx = text.indexOf('Jan 2026');
  const febIdx = text.indexOf('Feb 2026');
  assert.ok(janIdx < febIdx, 'Rows should be sorted ascending by payment date');
});

const sampleSiteStatement = {
  period: { mode: 'year', year: 2026, from: '2026-01-01', to: '2026-12-31' },
  summary: {
    savings: { creditPaisa: 150000, debitPaisa: 25000, netPaisa: 125000, postedCount: 3, totalCount: 3 },
    dues: { billedPaisa: 200000, paidPaisa: 100000, outstandingPaisa: 100000, count: 2 },
    expenses: { approvedPaisa: 50000, pendingPaisa: 15000, approvedCount: 1, pendingCount: 1, totalCount: 2 },
    payments: { confirmedPaisa: 100000, confirmedCount: 1, totalCount: 2 },
    netPeriodPaisa: 75000,
  },
  savingsTransactions: [
    {
      date: new Date('2026-01-15T10:00:00+06:00'),
      txnNo: 'TXN-0001',
      member: 'M-001 Test Member',
      typeLabel: 'Deposit',
      methodLabel: 'Cash',
      amountPaisa: 100000,
      statusLabel: 'Posted',
      receiptNo: 'RCP-0001',
    },
  ],
  dues: [
    {
      date: new Date('2026-02-01T12:00:00+06:00'),
      dueNo: 'DUE-0001',
      member: 'M-001 Test Member',
      savingsTypeLabel: 'Monthly',
      period: '2026-01',
      totalDuePaisa: 100000,
      statusLabel: 'Paid',
      paidAt: new Date('2026-02-05T12:00:00+06:00'),
    },
  ],
  expenses: [
    {
      date: new Date('2026-02-10T12:00:00+06:00'),
      expenseNo: 'EXP-0001',
      title: 'Electricity Bill',
      category: 'Utilities',
      payee: 'DESCO',
      amountPaisa: 45000,
      statusLabel: 'Approved',
    },
  ],
  payments: [
    {
      date: new Date('2026-02-10T12:00:00+06:00'),
      paymentNo: 'PAY-0001',
      receiptNo: 'RCP-PAY-0001',
      member: 'M-001 Test Member',
      methodLabel: 'bKash',
      providerRef: 'BKX-1',
      amountPaisa: 100000,
      statusLabel: 'Confirmed',
    },
  ],
};

test('site statement PDF renders summary labels and all four sections', async () => {
  const buffer = await buildSiteStatementPdf(sampleSiteStatement);

  assert.ok(Buffer.isBuffer(buffer));
  assert.ok(buffer.length > 1000);
  assert.equal(buffer.subarray(0, 4).toString(), '%PDF');

  const text = extractPdfText(buffer);
  for (const label of [
    'Full-Site Financial Statement',
    'SUMMARY',
    'SAVINGS CREDIT',
    'SAVINGS DEBIT',
    'SAVINGS NET',
    'DUES BILLED',
    'DUES PAID',
    'DUES OUTSTANDING',
    'APPROVED EXPENSES',
    'PENDING EXPENSES',
    'CONFIRMED PAYMENTS',
    'NET PERIOD POSITION',
    'SAVINGS TRANSACTIONS',
    'SAVINGS DUES',
    'EXPENSES',
    'PAYMENTS',
    'Page 1 of',
  ]) {
    assert.ok(text.includes(label), `expected site statement PDF to include "${label}"`);
  }

  assert.ok(text.includes('TXN-0001'));
  assert.ok(text.includes('DUE-0001'));
  assert.ok(text.includes('EXP-0001'));
  assert.ok(text.includes('PAY-0001'));
  assert.ok(text.includes('Test Member'));
  assert.ok(text.includes('Electricity Bill'));
});

test('site statement PDF paginates long sections and numbers every page', async () => {
  const rows = Array.from({ length: 80 }, (_, index) => ({
    date: new Date('2026-01-15T10:00:00+06:00'),
    txnNo: `TXN-${String(index + 1).padStart(4, '0')}`,
    member: 'M-001 Test Member',
    typeLabel: 'Deposit',
    methodLabel: 'Cash',
    amountPaisa: 100000,
    statusLabel: 'Posted',
    receiptNo: `RCP-${index + 1}`,
  }));

  const buffer = await buildSiteStatementPdf({
    ...sampleSiteStatement,
    savingsTransactions: rows,
  });

  assert.equal(buffer.subarray(0, 4).toString(), '%PDF');
  const text = extractPdfText(buffer);
  assert.match(text, /Page 1 of \d+/);
  assert.match(text, /Page 2 of \d+/);
  assert.ok(text.includes('TXN-0080'));
});
