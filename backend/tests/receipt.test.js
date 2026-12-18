import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import {
  buildPaymentReceiptPdf,
  buildMemberStatementPdf,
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
