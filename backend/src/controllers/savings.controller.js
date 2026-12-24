import { Readable } from 'node:stream';
import { asyncHandler } from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { PAYMENT_STATUS, ROLES } from '../config/constants.js';
import * as savingsService from '../services/savings.service.js';
import * as schemeService from '../services/scheme.service.js';
import { payMonthlySaving as payMonthlySavingService, removeObsoleteMonthlyDues, getMonthlySavingsState } from '../services/monthly-savings.service.js';
import {
  buildPaymentReceiptPdf,
  buildMemberStatementPdf,
} from '../services/receipt.service.js';

export const listDues = asyncHandler(async (req, res) => {
  // Ensure current period dues exist and refresh overdue status for admin view
  await savingsService.ensureCurrentPeriodDues(req.user, req);
  await savingsService.refreshOverdueDuesIfNeeded();
  // Clean up obsolete unpaid monthly dues (no pending payments)
  await removeObsoleteMonthlyDues();
  const result = await savingsService.listDues(req.query, req.user);
  res.json({ success: true, data: result });
});

export const myDues = asyncHandler(async (req, res) => {
  if (!req.user.memberId) {
    return res.json({
      success: true,
      data: { items: [], meta: { total: 0, page: 1, limit: 20, pages: 0 }, monthly: null },
    });
  }
  // Ensure current period dues exist and refresh overdue status
  await savingsService.ensureCurrentPeriodDues(req.user, req);
  await savingsService.refreshOverdueDuesIfNeeded();
  const result = await savingsService.listDues(
    { ...req.query, memberId: String(req.user.memberId), excludeUnpaidMonthly: 'true' },
    null,
  );
  const monthly = await getMonthlySavingsState(String(req.user.memberId));
  return res.json({ success: true, data: { ...result, monthly } });
});

export const getDue = asyncHandler(async (req, res) => {
  const due = await savingsService.getDueById(req.params.id);
  if (
    req.user.role === ROLES.MEMBER
    && String(due.member?._id || due.member) !== String(req.user.memberId)
  ) {
    return res.status(403).json({ success: false, message: 'You can only view your own dues.' });
  }
  return res.json({ success: true, data: { due } });
});

export const myPayments = asyncHandler(async (req, res) => {
  if (!req.user.memberId) {
    return res.json({
      success: true,
      data: { items: [], meta: { total: 0, page: 1, limit: 20, pages: 0 } },
    });
  }
  const result = await savingsService.listMemberPayments(
    String(req.user.memberId),
    req.query,
    null,
  );
  return res.json({ success: true, data: result });
});

export const submitOfflinePayment = asyncHandler(async (req, res) => {
  const idempotencyKey = req.get('idempotency-key') || undefined;
  const result = await savingsService.createOfflinePayment(
    { ...req.body, slipFile: req.file },
    req.user,
    req,
    { idempotencyKey },
  );

  res.status(result.duplicate ? 200 : 201).json({
    success: true,
    data: result,
    message: result.duplicate
      ? 'Payment already submitted.'
      : 'Payment submitted for verification.',
  });
});

export const createManualEntry = asyncHandler(async (req, res) => {
  const idempotencyKey = req.get('idempotency-key') || undefined;
  const result = await savingsService.createManualSavingsEntry(
    req.body,
    req.user,
    req,
    { idempotencyKey, accountId: req.body.accountId },
  );

  res.status(result.duplicate ? 200 : 201).json({
    success: true,
    data: result,
    message: result.duplicate
      ? 'Manual entry already exists.'
      : 'Manual savings entry created successfully.',
  });
});

export const createManualHalfYearlyEntry = asyncHandler(async (req, res) => {
  const idempotencyKey = req.get('idempotency-key') || undefined;
  const result = await savingsService.createManualHalfYearlyEntry(
    req.body,
    req.user,
    req,
    { idempotencyKey, accountId: req.body.accountId },
  );

  res.status(201).json({
    success: true,
    data: result,
    message: 'Manual half-yearly savings entry created successfully.',
  });
});

export const paymentSlip = asyncHandler(async (req, res) => {
  const file = await savingsService.getPaymentSlipFile(req.params.id, req.user);
  const disposition = req.query.download === '1' || req.query.download === 'true'
    ? 'attachment'
    : 'inline';

  if (file.storage === 'remote') {
    const remote = await fetch(file.url);
    if (!remote.ok || !remote.body) {
      throw new ApiError(502, 'SLIP_FETCH_FAILED', 'Failed to load the payment slip.');
    }
    const remoteType = remote.headers.get('content-type') || '';
    const contentType = remoteType && !remoteType.includes('application/octet-stream')
      ? remoteType
      : file.mimeType;
    res.setHeader('Content-Type', contentType);
    res.setHeader(
      'Content-Disposition',
      `${disposition}; filename="payment-slip"`,
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    Readable.fromWeb(remote.body).pipe(res);
    return;
  }

  res.setHeader('Content-Type', file.mimeType);
  res.setHeader(
    'Content-Disposition',
    `${disposition}; filename="${encodeURIComponent(file.fileName)}"`,
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return res.sendFile(file.absolutePath, (error) => {
    if (error && !res.headersSent) {
      res.status(404).json({ success: false, message: 'Payment slip file not found.' });
    }
  });
});

export const payDue = asyncHandler(async (req, res) => {
  const idempotencyKey = req.get('idempotency-key') || undefined;
  const result = await savingsService.paySavingsDue(
    req.params.id,
    { ...req.body, slipFile: req.file },
    req.user,
    req,
    { idempotencyKey },
  );

  const message = result.needsOfflineVerification
    ? 'Payment submitted for verification.'
    : result.duplicate
      ? 'Payment already recorded.'
      : 'Payment processed successfully.';

  res.status(result.duplicate ? 200 : 201).json({
    success: true,
    data: result,
    message,
  });
});

export const paymentReceipt = asyncHandler(async (req, res) => {
  const payment = await savingsService.getPaymentForActor(req.params.id, req.user);
  if (payment.status !== PAYMENT_STATUS.CONFIRMED) {
    throw ApiError.conflict(
      'A receipt is available after the payment is confirmed.',
      'PAYMENT_NOT_CONFIRMED',
    );
  }

  const buffer = await buildPaymentReceiptPdf(payment);
  const filename = `receipt-${payment.receiptNo || payment.paymentNo}.pdf`;
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Content-Length', buffer.length);
  res.end(buffer);
});

export const publicReceipt = asyncHandler(async (req, res) => {
  const { receiptNo } = req.params;
  const payment = await savingsService.getPaymentByReceiptNo(receiptNo);

  const member = payment.member || {};
  const due = payment.savingsDue || {};
  const paidAt = payment.paidAt || payment.confirmedAt || payment.createdAt;

  const formatMoney = (paisa) =>
    `BDT ${(Number(paisa || 0) / 100).toLocaleString('en-BD', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const formatDate = (value) => {
    if (!value) return '-';
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return '-';
    return date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Dhaka' });
  };

  const TYPE_LABELS = {
    monthly: 'Monthly savings',
    half_yearly: 'Half-yearly savings',
    one_time: 'One-time savings',
  };

  const METHOD_LABELS = {
    cash: 'Cash',
    bank_transfer: 'Bank transfer',
    bkash: 'bKash',
    nagad: 'Nagad',
    rocket: 'Rocket',
    card: 'Card',
    other: 'Other',
  };

  res.json({
    success: true,
    data: {
      receiptNo: payment.receiptNo || payment.paymentNo,
      paymentNo: payment.paymentNo,
      date: formatDate(paidAt),
      time: paidAt ? new Date(paidAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Dhaka' }) : '-',
      status: payment.status,
      member: {
        name: member.fullName,
        code: member.code,
        phone: member.phone,
      },
      savings: {
        type: TYPE_LABELS[due.savingsType] || 'Savings deposit',
        period: due.period || '-',
        principal: formatMoney(due.principalPaisa ?? payment.amountPaisa),
        principalPaisa: due.principalPaisa ?? payment.amountPaisa,
        lateFee: formatMoney(due.lateFeePaisa || 0),
        lateFeePaisa: due.lateFeePaisa || 0,
        total: formatMoney(payment.amountPaisa),
        totalPaisa: payment.amountPaisa,
        lateFeeWaived: due.lateFeeWaived === true,
      },
      payment: {
        method: METHOD_LABELS[payment.method] || payment.method,
        transactionRef: payment.providerRef || payment.transaction?.txnNo || '-',
        bankName: payment.bankName || '-',
        senderNumber: payment.senderNumber || '-',
      },
      note: payment.note || '',
    },
  });
});

export const verifyPayment = asyncHandler(async (req, res) => {
  const result = await savingsService.verifyPayment(req.params.id, req.body, req.user, req);
  const message = result.status === 'confirmed' ? 'Payment verified and posted.' : 'Payment rejected.';
  res.json({ success: true, data: { payment: result }, message });
});

export const payMonthlySaving = asyncHandler(async (req, res) => {
  const idempotencyKey = req.get('idempotency-key') || undefined;
  const result = await payMonthlySavingService(
    req.params.period,
    { ...req.body, slipFile: req.file },
    req.user,
    req,
    { idempotencyKey },
  );

  const message = result.needsOfflineVerification
    ? 'Payment submitted for verification.'
    : result.duplicate
      ? 'Payment already recorded.'
      : 'Payment processed successfully.';

  res.status(result.duplicate ? 200 : 201).json({
    success: true,
    data: result,
    message,
  });
});

export const listPaymentSlips = asyncHandler(async (req, res) => {
  const result = await savingsService.listPaymentSlips(req.query, req.user);
  res.json({ success: true, data: result });
});

export const paymentSlipDetail = asyncHandler(async (req, res) => {
  const payment = await savingsService.getPaymentSlipById(req.params.id);
  res.json({ success: true, data: { payment } });
});

export const generateDues = asyncHandler(async (req, res) => {
  const { savingsType, period } = req.body;
  const dues = await savingsService.generateDuesForPeriod(savingsType, period, req.user, req);
  res.status(201).json({
    success: true,
    data: { items: dues, count: dues.length },
    message: `Generated ${dues.length} dues for ${period}.`,
  });
});

export const listTransactions = asyncHandler(async (req, res) => {
  const result = await savingsService.listTransactions(req.query, req.user);
  res.json({ success: true, data: result });
});

export const reverseTransaction = asyncHandler(async (req, res) => {
  const result = await savingsService.reverseSavingsTransaction(req.params.id, req.user, req);
  res.json({
    success: true,
    data: { transaction: result },
    message: 'Savings transaction reversed and linked records cleaned up.',
  });
});

export const myTransactions = asyncHandler(async (req, res) => {
  if (!req.user.memberId) {
    return res.json({
      success: true,
      data: { items: [], meta: { total: 0, page: 1, limit: 20, pages: 0 } },
    });
  }
  const result = await savingsService.listTransactions(
    { ...req.query, memberId: String(req.user.memberId) },
    null,
  );
  return res.json({ success: true, data: result });
});

export const transactionDetail = asyncHandler(async (req, res) => {
  const transaction = await savingsService.getTransactionById(req.params.id);
  res.json({ success: true, data: { transaction } });
});

export const memberAccounts = asyncHandler(async (req, res) => {
  const items = await savingsService.listAccounts(req.params.memberId);
  res.json({ success: true, data: { items } });
});

export const memberMonthlyState = asyncHandler(async (req, res) => {
  const monthly = await getMonthlySavingsState(String(req.params.memberId));
  res.json({ success: true, data: { monthly } });
});

export const mySavingsDashboard = asyncHandler(async (req, res) => {
  if (!req.user.memberId) {
    return res.json({
      success: true,
      data: {
        accounts: [],
        totalBalancePaisa: 0,
        duesSummary: { dueCount: 0, overdueCount: 0, totalDueCount: 0, totalDuePaisa: 0 },
        monthly: null,
        recentTransactions: [],
        enrolledSchemes: [],
      },
    });
  }
  // Ensure current period dues exist and refresh overdue status
  await savingsService.ensureCurrentPeriodDues(req.user, req);
  await savingsService.refreshOverdueDuesIfNeeded();
  await import('../services/monthly-savings.service.js').then(m => m.runReminderSafetyNet(req.user, req)).catch(() => {});
  const dashboard = await savingsService.getMemberSavingsDashboard(String(req.user.memberId));
  res.json({ success: true, data: dashboard });
});

export const mySchemes = asyncHandler(async (req, res) => {
  if (!req.user.memberId) {
    return res.json({ success: true, data: { items: [] } });
  }
  const schemes = await schemeService.getMemberSchemes(String(req.user.memberId));
  res.json({ success: true, data: { items: schemes } });
});

export const memberStatement = asyncHandler(async (req, res) => {
  if (!req.user.memberId) {
    return res.json({
      success: true,
      data: { items: [], summary: { totalCredit: 0, totalDebit: 0, balance: 0 }, meta: { total: 0, page: 1, limit: 20, pages: 0 } },
    });
  }
  const result = await savingsService.getMemberStatement(String(req.user.memberId), req.query);
  res.json({ success: true, data: result });
});

export const memberStatementExport = asyncHandler(async (req, res) => {
  if (!req.user.memberId) {
    return res.status(400).json({ success: false, message: 'No member linked' });
  }
  const result = await savingsService.getMemberStatement(String(req.user.memberId), { ...req.query, limit: 10000 });
  res.json({ success: true, data: result });
});

async function sendMemberStatementPdf(res, memberId, query) {
  const { member, statement } = await savingsService.getStatementPdfData(
    String(memberId),
    query,
  );
  const buffer = await buildMemberStatementPdf(member, statement, query);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="statement-${member.code || member._id}.pdf"`,
  );
  res.setHeader('Content-Length', buffer.length);
  res.end(buffer);
}

export const memberStatementPdf = asyncHandler(async (req, res) => {
  if (!req.user.memberId) {
    throw ApiError.badRequest('Your account is not linked to a member.', 'MEMBER_NOT_LINKED');
  }
  await sendMemberStatementPdf(res, req.user.memberId, req.query);
});

export const memberStatementPdfForMember = asyncHandler(async (req, res) => {
  await sendMemberStatementPdf(res, req.params.memberId, req.query);
});

export const getHistoricalDues = asyncHandler(async (req, res) => {
  const result = await savingsService.getHistoricalMemberDues(req.query);
  res.json({ success: true, data: result });
});

export default {
  listDues,
  myDues,
  getDue,
  payDue,
  verifyPayment,
  listPaymentSlips,
  paymentSlipDetail,
  myPayments,
  submitOfflinePayment,
  createManualEntry,
  createManualHalfYearlyEntry,
  paymentSlip,
  paymentReceipt,
  generateDues,
  listTransactions,
  reverseTransaction,
  myTransactions,
  transactionDetail,
  memberAccounts,
  mySavingsDashboard,
  mySchemes,
  memberStatement,
  memberStatementExport,
  memberStatementPdf,
  memberStatementPdfForMember,
  payMonthlySaving,
  getHistoricalDues,
  publicReceipt,
};