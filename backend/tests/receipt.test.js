import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPaymentReceiptPdf,
  buildMemberStatementPdf,
} from '../src/services/receipt.service.js';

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
