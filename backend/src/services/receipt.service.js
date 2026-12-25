import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { PAYMENT_METHOD_LABELS, SAVINGS_TYPE_LABELS } from '../config/constants.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const LOGO_PATH = path.resolve(__dirname, '../../../frontend/public/logo.png');

const SOCIETY_NAME = 'SHOPNONIR SOMOBAI SOMITEE';
const SOCIETY_ADDRESS = 'Dhaka, Bangladesh';
const BRAND = '#0f766e';
const INK = '#111827';
const MUTED = '#6b7280';
const LINE = '#d1d5db';
const SURFACE = '#f0fdfa';

const METHOD_LABELS = {
  cash: 'Cash',
  bank_transfer: 'Bank Transfer',
  bkash: 'bKash',
  nagad: 'Nagad',
  rocket: 'Rocket',
  card: 'Card',
  other: 'Other',
};

const TYPE_LABELS = {
  monthly: 'Monthly savings',
  half_yearly: 'Half-yearly savings',
  one_time: 'One-time savings',
};

function amount(paisa) {
  return (Number(paisa || 0) / 100).toLocaleString('en-BD', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function money(paisa) {
  return `BDT ${amount(paisa)}`;
}

function formatDate(value) {
  if (!value) return '-';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Dhaka',
  });
}

/**
 * Get the actual payment date for a transaction item.
 * Priority: paidAt (from savingsDue) -> postedAt -> confirmedAt -> createdAt
 */
function getPaymentDate(item) {
  return item.savingsDue?.paidAt || item.postedAt || item.confirmedAt || item.createdAt;
}

/**
 * Format payment method label for display.
 */
function formatMethodLabel(method) {
  if (!method) return '-';
  const label = PAYMENT_METHOD_LABELS[method];
  if (label && typeof label === 'object' && label.en) {
    return label.en;
  }
  if (typeof label === 'string') {
    return label;
  }
  return METHOD_LABELS[method] || method;
}

/**
 * Format period for display (e.g., "2026-01" -> "Jan 2026", "2026-H1" -> "2026-H1")
 */
function formatPeriod(period) {
  if (!period) return '-';
  const monthMatch = period.match(/^(\d{4})-(\d{2})$/);
  if (monthMatch) {
    const year = monthMatch[1];
    const month = parseInt(monthMatch[2], 10);
    const date = new Date(year, month - 1, 1);
    return date.toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'Asia/Dhaka' });
  }
  return period;
}

function collectPdf(doc) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
}

function drawHeader(doc, title, subtitle) {
  doc.fillColor(BRAND).font('Helvetica-Bold').fontSize(18).text(SOCIETY_NAME);
  doc.fillColor(MUTED).font('Helvetica').fontSize(9).text(SOCIETY_ADDRESS);
  doc.moveDown(0.5);
  doc.strokeColor(BRAND).lineWidth(2).moveTo(50, doc.y).lineTo(545, doc.y).stroke();
  doc.moveDown(1);
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(15).text(title);
  if (subtitle) {
    doc.fillColor(MUTED).font('Helvetica').fontSize(10).text(subtitle);
  }
  doc.moveDown(0.8);
}

function detailRow(doc, label, value, x = 50, width = 240) {
  const y = doc.y;
  doc.fillColor(MUTED).font('Helvetica').fontSize(8).text(label.toUpperCase(), x, y, { width });
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(10).text(value || '-', x, y + 12, { width });
  doc.y = y + 32;
}

function fieldGrid(doc, fields, columns = 3) {
  const gap = 15;
  const columnWidth = (495 - gap * (columns - 1)) / columns;
  for (let index = 0; index < fields.length; index += columns) {
    const row = fields.slice(index, index + columns);
    const startY = doc.y;
    row.forEach((field, column) => {
      detailRow(doc, field.label, field.value, 50 + column * (columnWidth + gap), columnWidth);
    });
    doc.y = startY + 36;
  }
}

function drawTable(doc, columns, rows, options = {}) {
  const startX = 50;
  const tableWidth = 495;
  const rowHeight = options.rowHeight || 22;
  const headerHeight = 24;
  const cellPadding = options.cellPadding ?? 5;
  const fontSize = options.fontSize || 8;
  const headerFontSize = options.headerFontSize || 7.5;

  const drawHead = () => {
    const y = doc.y;
    doc.rect(startX, y, tableWidth, headerHeight).fill(SURFACE);
    doc.fillColor(BRAND).font('Helvetica-Bold').fontSize(headerFontSize);
    let x = startX + cellPadding;
    columns.forEach((column) => {
      doc.text(column.label, x, y + (headerHeight - headerFontSize) / 2, {
        width: column.width - cellPadding * 2,
        align: column.align || 'left',
        lineBreak: false,
      });
      x += column.width;
    });
    doc.y = y + headerHeight;
  };

  drawHead();

  rows.forEach((row, rowIndex) => {
    if (doc.y + rowHeight > doc.page.height - 80) {
      doc.addPage();
      drawHead();
    }
    const y = doc.y;

    if (rowIndex % 2 === 1) {
      doc.rect(startX, y, tableWidth, rowHeight).fill('#f9fafb');
    }

    doc.fillColor(INK).font('Helvetica').fontSize(fontSize);
    let x = startX + cellPadding;
    columns.forEach((column) => {
      const value = String(row[column.key] ?? '-');
      doc.text(value, x, y + (rowHeight - fontSize) / 2, {
        width: column.width - cellPadding * 2,
        align: column.align || 'left',
        lineBreak: false,
        ellipsis: true,
      });
      x += column.width;
    });

    doc.y = y + rowHeight;
    doc.strokeColor('#f3f4f6').lineWidth(0.5).moveTo(startX, doc.y).lineTo(startX + tableWidth, doc.y).stroke();
  });
}

function drawFooter(doc) {
  const y = doc.page.height - 50;
  doc.strokeColor(LINE).lineWidth(0.5).moveTo(50, y).lineTo(545, y).stroke();
  doc.fillColor(MUTED).font('Helvetica').fontSize(7).text(
    `Generated on ${new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Dhaka' })}`,
    50,
    y + 6,
    { width: 495, align: 'center' },
  );
}

export async function buildMemberStatementPdf(member, statement, query = {}) {
  const doc = new PDFDocument({ size: 'A4', margin: 50 });
  const done = collectPdf(doc);

  const margin = 50;
  const contentWidth = 495;

  const fromLabel = query.from ? formatDate(query.from) : 'Beginning';
  const toLabel = query.to ? formatDate(query.to) : 'Today';
  const range = query.from || query.to
    ? `${fromLabel} to ${toLabel}`
    : 'All transactions';

  let y = margin;

  const hasLogo = fs.existsSync(LOGO_PATH);
  if (hasLogo) {
    doc.image(LOGO_PATH, margin, y, { fit: [44, 44] });
    doc.fillColor(BRAND).font('Helvetica-Bold').fontSize(15).text(SOCIETY_NAME, margin + 54, y + 5, { width: contentWidth - 54 });
    doc.fillColor(MUTED).font('Helvetica').fontSize(8.5).text(SOCIETY_ADDRESS, margin + 54, y + 25, { width: contentWidth - 54 });
    y += 52;
  } else {
    doc.fillColor(BRAND).font('Helvetica-Bold').fontSize(18).text(SOCIETY_NAME, margin, y, { width: contentWidth, align: 'center' });
    doc.fillColor(MUTED).font('Helvetica').fontSize(9).text(SOCIETY_ADDRESS, margin, y + 23, { width: contentWidth, align: 'center' });
    y += 44;
  }

  doc.strokeColor(BRAND).lineWidth(2).moveTo(margin, y).lineTo(margin + contentWidth, y).stroke();
  y += 14;

  doc.fillColor(INK).font('Helvetica-Bold').fontSize(13).text('Savings Statement', margin, y, { width: contentWidth });
  doc.fillColor(MUTED).font('Helvetica').fontSize(8.5).text(`Statement Period: ${range}`, margin, y + 17, { width: contentWidth });
  y += 38;

  const infoBoxHeight = 62;
  doc.roundedRect(margin, y, contentWidth, infoBoxHeight, 6).fillAndStroke('#ffffff', LINE);

  doc.fillColor(BRAND).font('Helvetica-Bold').fontSize(7.5).text('MEMBER INFORMATION', margin + 12, y + 10);
  doc.fillColor(MUTED).font('Helvetica').fontSize(7).text('MEMBER NAME', margin + 12, y + 24);
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(9).text(member.fullName || '-', margin + 12, y + 34, { width: 138, lineBreak: false, ellipsis: true });
  doc.fillColor(MUTED).font('Helvetica').fontSize(7).text('MEMBER ID', margin + 160, y + 24);
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(9).text(member.code || '-', margin + 160, y + 34, { width: 75, lineBreak: false, ellipsis: true });
  doc.fillColor(MUTED).font('Helvetica').fontSize(7).text('PHONE', margin + 245, y + 24);
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(9).text(member.phone || '-', margin + 245, y + 34, { width: 95, lineBreak: false, ellipsis: true });

  doc.strokeColor(LINE).lineWidth(0.75).moveTo(margin + 352, y + 10).lineTo(margin + 352, y + infoBoxHeight - 10).stroke();

  doc.fillColor(BRAND).font('Helvetica-Bold').fontSize(7.5).text('STATEMENT PERIOD', margin + 364, y + 10);
  doc.fillColor(MUTED).font('Helvetica').fontSize(7).text('FROM', margin + 364, y + 24);
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(8).text(fromLabel, margin + 364, y + 34, { width: 55, lineBreak: false, ellipsis: true });
  doc.fillColor(MUTED).font('Helvetica').fontSize(7).text('TO', margin + 430, y + 24);
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(8).text(toLabel, margin + 430, y + 34, { width: 55, lineBreak: false, ellipsis: true });

  y += infoBoxHeight + 12;

  const items = statement.items || [];

  // Always compute summary directly from items so it never shows 0.00 when table has data
  const computedCredit = items
    .filter((i) => ['deposit', 'interest', 'adjustment'].includes(i.type))
    .reduce((sum, i) => sum + Number(i.amountPaisa || 0), 0);
  const computedDebit = items
    .filter((i) => ['withdrawal', 'fee'].includes(i.type))
    .reduce((sum, i) => sum + Number(i.amountPaisa || 0), 0);

  const summary = {
    totalCredit: computedCredit,
    totalDebit: computedDebit,
    balance: computedCredit - computedDebit,
  };

  const summaryBoxes = [
    { label: 'TOTAL CREDIT', value: money(summary.totalCredit), color: '#047857' },
    { label: 'TOTAL DEBIT', value: money(summary.totalDebit), color: '#b91c1c' },
    { label: 'NET BALANCE', value: money(summary.balance), color: BRAND },
  ];
  const summaryGap = 10;
  const summaryWidth = (contentWidth - summaryGap * 2) / 3;
  summaryBoxes.forEach((box, index) => {
    const x = margin + index * (summaryWidth + summaryGap);
    doc.roundedRect(x, y, summaryWidth, 48, 6).fillAndStroke(SURFACE, '#99f6e4');
    doc.fillColor(MUTED).font('Helvetica-Bold').fontSize(7.5).text(box.label, x + 10, y + 10, { width: summaryWidth - 20 });
    doc.fillColor(box.color).font('Helvetica-Bold').fontSize(11.5).text(box.value, x + 10, y + 24, { width: summaryWidth - 20, lineBreak: false, ellipsis: true });
  });
  y += 48 + 16;

  doc.fillColor(BRAND).font('Helvetica-Bold').fontSize(8.5).text('TRANSACTION DETAILS', margin, y, { lineBreak: false });
  doc.fillColor(MUTED).font('Helvetica').fontSize(7.5).text('Amounts in BDT', margin, y, { width: contentWidth, align: 'right', lineBreak: false });
  y += 14;

  // Sort by actual payment date ascending, with numeric txnNo tie-breaker for same-date entries
  const sortedItems = [...items]
    .map((item) => {
      const paymentDate = getPaymentDate(item);
      const isCredit = ['deposit', 'interest', 'adjustment'].includes(item.type);
      const isDebit = ['withdrawal', 'fee'].includes(item.type);
      const formattedMethod = formatMethodLabel(item.method || item.payment?.method);
      return {
        paymentDate,
        date: formatDate(paymentDate),
        txnNo: item.txnNo || '-',
        type: formattedMethod !== '-' ? formattedMethod : (item.type || '-'),
        spReceiptNo: item.receiptNo || '-',
        period: formatPeriod(item.savingsDue?.period),
        credit: isCredit ? amount(item.amountPaisa) : '-',
        debit: isDebit ? amount(item.amountPaisa) : '-',
        isCredit,
        isDebit,
        amountPaisa: Number(item.amountPaisa || 0),
      };
    })
    .sort((a, b) => {
      const dateDiff = new Date(a.paymentDate) - new Date(b.paymentDate);
      if (dateDiff !== 0) return dateDiff;
      return String(a.txnNo).localeCompare(String(b.txnNo), undefined, { numeric: true });
    });

  // Recalculate running balance in chronological order
  let runningBalancePaisa = 0;
  const rows = sortedItems.map((item) => {
    if (item.isCredit) {
      runningBalancePaisa += item.amountPaisa;
    } else if (item.isDebit) {
      runningBalancePaisa -= item.amountPaisa;
    }
    return {
      date: item.date,
      txnNo: item.txnNo,
      type: item.type,
      spReceiptNo: item.spReceiptNo,
      period: item.period,
      credit: item.credit,
      debit: item.debit,
      balance: amount(runningBalancePaisa),
    };
  });

  doc.y = y;
  if (!rows.length) {
    doc.moveDown(1);
    doc.fillColor(MUTED).font('Helvetica').fontSize(10).text('No transactions found for the selected period.');
  } else {
    // Total width = 62 + 48 + 64 + 78 + 49 + 64 + 64 + 66 = 495
    drawTable(
      doc,
      [
        { key: 'date', label: 'DATE', width: 62 },
        { key: 'txnNo', label: 'TXN NO', width: 48 },
        { key: 'type', label: 'METHOD', width: 64 },
        { key: 'spReceiptNo', label: 'SP RECEIPT NO', width: 78 },
        { key: 'period', label: 'PERIOD', width: 49 },
        { key: 'credit', label: 'CREDIT', width: 64, align: 'right' },
        { key: 'debit', label: 'DEBIT', width: 64, align: 'right' },
        { key: 'balance', label: 'BALANCE', width: 66, align: 'right' },
      ],
      rows,
      { rowHeight: 22 },
    );
  }

  drawFooter(doc);
  doc.end();
  return done;
}

export async function buildPaymentReceiptPdf(payment) {
  const receiptNo = payment.receiptNo || payment.paymentNo;
  const pageWidth = 360;
  const pageHeight = 620;
  const margin = 22;
  const contentWidth = pageWidth - margin * 2;

  const doc = new PDFDocument({ size: [pageWidth, pageHeight], margin: 0 });
  const done = collectPdf(doc);

  const member = payment.member || {};
  const due = payment.savingsDue || {};
  const paidAt = payment.paidAt || payment.confirmedAt || payment.createdAt;
  const paymentDate = formatDate(paidAt);
  const paymentTime = paidAt
    ? new Date(paidAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Dhaka' })
    : '-';
  const savingsTypeLabel = TYPE_LABELS[due.savingsType] || 'Savings deposit';
  const methodLabel = METHOD_LABELS[payment.method] || payment.method;
  const principalAmount = money(due.principalPaisa ?? payment.amountPaisa);
  const lateFeeAmount = money(due.lateFeePaisa || 0);
  const totalAmount = money(payment.amountPaisa);

  doc.rect(0, 0, pageWidth, pageHeight).fill('#ffffff');
  doc.strokeColor('#e5e7eb').lineWidth(1).rect(10, 10, pageWidth - 20, pageHeight - 20).stroke();

  let y = 26;
  const hasLogo = fs.existsSync(LOGO_PATH);
  if (hasLogo) {
    doc.image(LOGO_PATH, margin, y, { fit: [42, 42] });
    doc.fillColor(BRAND).font('Helvetica-Bold').fontSize(12.5).text(SOCIETY_NAME, margin + 50, y + 6, { width: contentWidth - 50, align: 'left' });
    doc.fillColor(MUTED).font('Helvetica').fontSize(8).text(SOCIETY_ADDRESS, margin + 50, y + 23, { width: contentWidth - 50, align: 'left' });
    y += 52;
  } else {
    doc.fillColor(BRAND).font('Helvetica-Bold').fontSize(14).text(SOCIETY_NAME, margin, y, { width: contentWidth, align: 'center' });
    doc.fillColor(MUTED).font('Helvetica').fontSize(8).text(SOCIETY_ADDRESS, margin, y + 18, { width: contentWidth, align: 'center' });
    y += 38;
  }

  doc.roundedRect(margin, y, contentWidth, 24, 4).fill(SURFACE);
  doc.fillColor(BRAND).font('Helvetica-Bold').fontSize(10).text('SAVINGS PAYMENT RECEIPT', margin, y + 7, { width: contentWidth, align: 'center' });
  y += 34;

  doc.fillColor(MUTED).font('Helvetica').fontSize(7).text('RECEIPT NO', margin, y);
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(9.5).text(receiptNo, margin, y + 10);

  doc.fillColor(MUTED).font('Helvetica').fontSize(7).text('DATE & TIME', margin + contentWidth / 2, y, { width: contentWidth / 2, align: 'right' });
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(8.5).text(`${paymentDate}, ${paymentTime}`, margin + contentWidth / 2, y + 10, { width: contentWidth / 2, align: 'right' });
  y += 30;

  drawDashedLine(doc, margin, y, contentWidth);
  y += 12;

  doc.fillColor(BRAND).font('Helvetica-Bold').fontSize(8.5).text('BILL INFORMATION', margin, y);
  y += 16;

  const billInfo = [
    ['Member Name', member.fullName || '-'],
    ['Member ID', member.code || '-'],
    ['Phone', member.phone || '-'],
    ['Savings Type', savingsTypeLabel],
    ['Period', due.period || '-'],
  ];

  billInfo.forEach(([label, val]) => {
    doc.fillColor(MUTED).font('Helvetica').fontSize(8).text(label, margin, y, { width: contentWidth * 0.45 });
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(8).text(String(val), margin + contentWidth * 0.45, y, { width: contentWidth * 0.55, align: 'right' });
    y += 16;
  });

  y += 4;
  drawDashedLine(doc, margin, y, contentWidth);
  y += 12;

  doc.fillColor(BRAND).font('Helvetica-Bold').fontSize(8.5).text('PAYMENT INFORMATION', margin, y);
  y += 16;

  const paymentInfo = [
    ['Payment Method', methodLabel],
    ['Transaction Ref', payment.providerRef || payment.transaction?.txnNo || '-'],
    ['Bank Name', payment.bankName || '-'],
    ['Sender Number', payment.senderNumber || '-'],
  ];

  paymentInfo.forEach(([label, val]) => {
    if (val === '-') return;
    doc.fillColor(MUTED).font('Helvetica').fontSize(8).text(label, margin, y, { width: contentWidth * 0.45 });
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(8).text(String(val), margin + contentWidth * 0.45, y, { width: contentWidth * 0.55, align: 'right' });
    y += 16;
  });

  y += 4;
  drawDashedLine(doc, margin, y, contentWidth);
  y += 12;

  doc.fillColor(BRAND).font('Helvetica-Bold').fontSize(8.5).text('AMOUNT BREAKDOWN', margin, y);
  y += 16;

  doc.fillColor(INK).font('Helvetica').fontSize(8.5).text(savingsTypeLabel, margin, y, { width: contentWidth * 0.6 });
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(8.5).text(principalAmount, margin + contentWidth * 0.6, y, { width: contentWidth * 0.4, align: 'right' });
  y += 16;

  doc.fillColor(INK).font('Helvetica').fontSize(8.5).text('Late Fee', margin, y, { width: contentWidth * 0.6 });
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(8.5).text(lateFeeAmount, margin + contentWidth * 0.6, y, { width: contentWidth * 0.4, align: 'right' });
  y += 18;

  doc.roundedRect(margin, y, contentWidth, 28, 4).fill(SURFACE);
  doc.fillColor(BRAND).font('Helvetica-Bold').fontSize(9.5).text('TOTAL PAID', margin + 10, y + 8, { width: contentWidth * 0.5 });
  doc.fillColor(BRAND).font('Helvetica-Bold').fontSize(11).text(totalAmount, margin + contentWidth * 0.45, y + 7, { width: contentWidth * 0.55 - 10, align: 'right' });
  y += 42;

  drawStamp(doc, margin + 62, y + 40, 30, 'PAID');

  const qrUrl = `${process.env.FRONTEND_URL || 'http://localhost:3000'}/receipts/${encodeURIComponent(receiptNo)}`;
  try {
    const qrBuffer = await QRCode.toBuffer(qrUrl, { width: 90, margin: 1 });
    doc.image(qrBuffer, pageWidth - margin - 82, y, { width: 80, height: 80 });
    doc.fillColor(MUTED).font('Helvetica').fontSize(6.5).text('Scan for online copy', pageWidth - margin - 92, y + 82, { width: 100, align: 'center' });
  } catch (e) {
    // skip QR if generation fails
  }

  y += 102;
  drawDashedLine(doc, margin, y, contentWidth);
  y += 10;

  if (due.lateFeeWaived === true) {
    doc.fillColor('#8a6d3b').font('Helvetica').fontSize(7).text('Late fee waived — historical migration entry.', margin, y, { width: contentWidth, align: 'center' });
    y += 12;
  }

  doc.fillColor(MUTED).font('Helvetica').fontSize(6.5).text(
    `This receipt has been generated electronically on ${formatDate(new Date())}.`,
    margin,
    y,
    { width: contentWidth, align: 'center' },
  );

  doc.end();
  return done;
}

function drawDashedLine(doc, x, y, width, dashLength = 4, gapLength = 4) {
  doc.strokeColor(LINE).lineWidth(1);
  let currentX = x;
  while (currentX < x + width) {
    const endX = Math.min(currentX + dashLength, x + width);
    doc.moveTo(currentX, y).lineTo(endX, y).stroke();
    currentX += dashLength + gapLength;
  }
}

function drawStamp(doc, cx, cy, radius, text) {
  doc.save();
  doc.translate(cx, cy);
  doc.rotate(-12);
  doc.strokeColor(BRAND).lineWidth(2).circle(0, 0, radius).stroke();
  doc.strokeColor(BRAND).lineWidth(0.8).circle(0, 0, radius - 4).stroke();
  doc.fillColor(BRAND).font('Helvetica-Bold').fontSize(12);
  doc.text(text, -radius, -5, { width: radius * 2, align: 'center' });
  doc.restore();
}

export async function buildExpenseVoucherPdf(expense) {
  const doc = new PDFDocument({ size: 'A4', margin: 50 });
  const done = collectPdf(doc);

  drawHeader(doc, 'EXPENSE VOUCHER', `Voucher No: ${expense.expenseNo}`);

  fieldGrid(doc, [
    { label: 'Voucher No', value: expense.expenseNo },
    { label: 'Date', value: formatDate(expense.expenseDate) },
    { label: 'Title', value: expense.title },
  ]);

  fieldGrid(doc, [
    { label: 'Category', value: expense.category },
    { label: 'Amount', value: money(expense.amountPaisa) },
    { label: 'Payment Method', value: METHOD_LABELS[expense.paymentMethod] || expense.paymentMethod },
  ]);

  fieldGrid(doc, [
    { label: 'Paid To', value: expense.payee || '-' },
    { label: 'Voucher Ref', value: expense.voucherNo || '-' },
    { label: 'Status', value: String(expense.status || '').toUpperCase() },
  ]);

  if (expense.description) {
    doc.moveDown(0.5);
    doc.fillColor(MUTED).font('Helvetica').fontSize(8).text('DESCRIPTION');
    doc.fillColor(INK).font('Helvetica').fontSize(10).text(expense.description, { width: 495 });
  }

  if (expense.approvals?.length) {
    doc.moveDown(1);
    doc.fillColor(BRAND).font('Helvetica-Bold').fontSize(12).text('Approval Chain');
    doc.moveDown(0.5);

    expense.approvals.forEach((a) => {
      const approvalLine = `${a.role}: ${a.decision} by ${a.user?.name || 'Unknown'} at ${formatDate(a.at)}`;
      doc.fillColor(INK).font('Helvetica').fontSize(9).text(approvalLine);
      if (a.comment) {
        doc.fillColor(MUTED).font('Helvetica').fontSize(8).text(`  Comment: ${a.comment}`, { width: 495, indent: 20 });
      }
      doc.moveDown(0.3);
    });
  }

  drawFooter(doc);
  doc.end();
  return done;
}

function formatDateOnly(value) {
  if (!value) return '-';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return formatDate(new Date(`${value}T12:00:00+06:00`));
  }
  return formatDate(value);
}

function rowDateLabel(row) {
  if (row?.date) {
    const formatted = formatDate(row.date);
    if (formatted !== '-') return formatted;
  }
  return row?.dateText || '-';
}

const SITE_STATEMENT_SECTION_ORDER = ['savings', 'dues', 'expenses', 'payments'];
const SITE_STATEMENT_SUBJECT_LABELS = {
  all: 'All',
  savings: 'Savings',
  dues: 'Dues',
  expenses: 'Expenses',
  payments: 'Payments',
};

function resolveSiteStatementSubject(statement) {
  const normalized = String(statement?.subject || '').trim().toLowerCase();
  if (Object.prototype.hasOwnProperty.call(SITE_STATEMENT_SUBJECT_LABELS, normalized)) {
    return normalized;
  }
  if (
    Array.isArray(statement?.sections)
    && statement.sections.length === 1
    && SITE_STATEMENT_SECTION_ORDER.includes(statement.sections[0])
  ) {
    return statement.sections[0];
  }
  return 'all';
}

function resolveSiteStatementSections(statement) {
  const subject = resolveSiteStatementSubject(statement);
  const requested = Array.isArray(statement?.sections) && statement.sections.length
    ? statement.sections
    : (subject === 'all' ? SITE_STATEMENT_SECTION_ORDER : [subject]);
  return SITE_STATEMENT_SECTION_ORDER.filter((section) => requested.includes(section));
}

function siteStatementMemberLabel(member) {
  if (!member) return 'All Members';
  if (typeof member === 'string') return member;
  return member.display
    || [member.code, member.name || member.fullName].filter(Boolean).join(' ')
    || 'Member';
}

function siteStatementTitle(statement, subject) {
  const label = SITE_STATEMENT_SUBJECT_LABELS[subject] || 'All';
  if (subject === 'all') {
    return statement?.member ? 'Member Financial Statement' : 'Full-Site Financial Statement';
  }
  return `${statement?.member ? 'Member ' : ''}${label} Statement`;
}

function ensureSiteStatementSpace(doc, neededHeight) {
  if (doc.y + neededHeight > doc.page.height - 80) {
    doc.addPage();
  }
}

function drawSiteStatementHeader(doc, statement) {
  const margin = 50;
  const contentWidth = 495;
  let y = margin;
  const hasLogo = fs.existsSync(LOGO_PATH);

  if (hasLogo) {
    doc.image(LOGO_PATH, margin, y, { fit: [44, 44] });
    doc.fillColor(BRAND).font('Helvetica-Bold').fontSize(15).text(SOCIETY_NAME, margin + 54, y + 5, { width: contentWidth - 54 });
    doc.fillColor(MUTED).font('Helvetica').fontSize(8.5).text(SOCIETY_ADDRESS, margin + 54, y + 25, { width: contentWidth - 54 });
    y += 52;
  } else {
    doc.fillColor(BRAND).font('Helvetica-Bold').fontSize(18).text(SOCIETY_NAME, margin, y, { width: contentWidth, align: 'center' });
    doc.fillColor(MUTED).font('Helvetica').fontSize(9).text(SOCIETY_ADDRESS, margin, y + 23, { width: contentWidth, align: 'center' });
    y += 44;
  }

  doc.strokeColor(BRAND).lineWidth(2).moveTo(margin, y).lineTo(margin + contentWidth, y).stroke();
  y += 14;

  const period = statement.period || {};
  const fromLabel = formatDateOnly(period.from);
  const toLabel = formatDateOnly(period.to);
  const periodLabel = period.mode === 'year' && period.year
    ? `Year ${period.year} (${fromLabel} to ${toLabel})`
    : `${fromLabel} to ${toLabel}`;
  const subject = resolveSiteStatementSubject(statement);
  const title = siteStatementTitle(statement, subject);

  doc.fillColor(INK).font('Helvetica-Bold').fontSize(15).text(title, margin, y, { width: contentWidth });
  doc.fillColor(MUTED).font('Helvetica').fontSize(8.5).text(`Period: ${periodLabel}`, margin, y + 20, { width: contentWidth });
  doc.fillColor(MUTED).font('Helvetica').fontSize(8.5).text(`Member: ${siteStatementMemberLabel(statement.member)}`, margin, y + 32, { width: contentWidth });
  doc.fillColor(MUTED).font('Helvetica').fontSize(8.5).text(`Subject: ${SITE_STATEMENT_SUBJECT_LABELS[subject]}`, margin, y + 44, { width: contentWidth });
  let headerBottom = y + 58;
  if (statement.member) {
    doc.fillColor(MUTED).font('Helvetica').fontSize(7.5).text(
      'Site-wide expenses are not attributed to individual members and are excluded from member-filtered statements.',
      margin,
      y + 56,
      { width: contentWidth, lineBreak: false, ellipsis: true },
    );
    headerBottom = y + 72;
  }
  doc.y = headerBottom;
}

function drawSiteStatementSummary(doc, summary, sections, showNetPosition) {
  const margin = 50;
  const contentWidth = 495;
  const gap = 10;
  const boxHeight = 42;

  const allBoxes = [
    ['savings', 'Savings Credit', summary.savings.creditPaisa, '#047857'],
    ['savings', 'Savings Debit', summary.savings.debitPaisa, '#b91c1c'],
    ['savings', 'Savings Net', summary.savings.netPaisa, BRAND],
    ['dues', 'Dues Billed', summary.dues.billedPaisa, BRAND],
    ['dues', 'Dues Paid', summary.dues.paidPaisa, '#047857'],
    ['dues', 'Dues Outstanding', summary.dues.outstandingPaisa, '#b45309'],
    ['expenses', 'Approved Expenses', summary.expenses.approvedPaisa, '#b91c1c'],
    ['expenses', 'Pending Expenses', summary.expenses.pendingPaisa, '#b45309'],
    ['payments', 'Confirmed Payments', summary.payments.confirmedPaisa, BRAND],
  ];
  const boxes = allBoxes
    .filter(([section]) => sections.includes(section))
    .map(([, label, value, color]) => [label, value, color]);

  if (!boxes.length && !showNetPosition) return;

  let y = doc.y;
  if (boxes.length) {
    doc.fillColor(BRAND).font('Helvetica-Bold').fontSize(8.5).text('SUMMARY', margin, y, { lineBreak: false });
    doc.fillColor(MUTED).font('Helvetica').fontSize(7.5).text('Amounts in BDT', margin, y, { width: contentWidth, align: 'right', lineBreak: false });
    y += 14;

    const columns = Math.min(3, boxes.length);
    const boxWidth = (contentWidth - gap * (columns - 1)) / columns;
    boxes.forEach(([label, value, color], index) => {
      const column = index % columns;
      const row = Math.floor(index / columns);
      const x = margin + column * (boxWidth + gap);
      const boxY = y + row * (boxHeight + gap);
      doc.roundedRect(x, boxY, boxWidth, boxHeight, 5).fillAndStroke(SURFACE, '#99f6e4');
      doc.fillColor(MUTED).font('Helvetica-Bold').fontSize(6.5).text(label.toUpperCase(), x + 8, boxY + 8, { width: boxWidth - 16, lineBreak: false, ellipsis: true });
      doc.fillColor(color).font('Helvetica-Bold').fontSize(9.5).text(money(value), x + 8, boxY + 21, { width: boxWidth - 16, lineBreak: false, ellipsis: true });
    });

    y += Math.ceil(boxes.length / columns) * (boxHeight + gap) + 2;
  }

  if (showNetPosition) {
    doc.roundedRect(margin, y, contentWidth, 34, 5).fillAndStroke('#ecfdf5', BRAND);
    doc.fillColor(BRAND).font('Helvetica-Bold').fontSize(8).text('NET PERIOD POSITION (SAVINGS NET - APPROVED EXPENSES)', margin + 10, y + 12, { width: contentWidth - 190, lineBreak: false, ellipsis: true });
    doc.fillColor(summary.netPeriodPaisa >= 0 ? '#047857' : '#b91c1c').font('Helvetica-Bold').fontSize(11).text(money(summary.netPeriodPaisa), margin + contentWidth - 170, y + 10, { width: 160, align: 'right', lineBreak: false });
    y += 34 + 16;
  } else {
    y += 4;
  }

  doc.y = y;
}

function drawSiteStatementSection(doc, title, columns, rows) {
  ensureSiteStatementSpace(doc, 70);
  const y = doc.y;
  doc.fillColor(BRAND).font('Helvetica-Bold').fontSize(8.5).text(`${title} (${rows.length})`, 50, y, { lineBreak: false });
  doc.fillColor(MUTED).font('Helvetica').fontSize(7.5).text('Amounts in BDT', 50, y, { width: 495, align: 'right', lineBreak: false });
  doc.y = y + 14;

  if (!rows.length) {
    doc.fillColor(MUTED).font('Helvetica').fontSize(8.5).text('No records in this period.', 50, doc.y + 2, { width: 495 });
    doc.y += 20;
    return;
  }

  drawTable(doc, columns, rows, {
    rowHeight: 22,
    fontSize: 7,
    headerFontSize: 7,
    cellPadding: 3,
  });
  doc.y += 10;
}

function drawSiteStatementFooters(doc) {
  const range = doc.bufferedPageRange();
  const totalPages = range.count;
  const generatedDate = formatDate(new Date());

  for (let index = 0; index < totalPages; index += 1) {
    doc.switchToPage(range.start + index);
    const previousBottomMargin = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    const y = doc.page.height - 44;

    doc.strokeColor(LINE).lineWidth(0.5).moveTo(50, y).lineTo(545, y).stroke();
    doc.fillColor(MUTED).font('Helvetica').fontSize(7);
    doc.text(`Generated on ${generatedDate}`, 50, y + 6, { width: 200, align: 'left', lineBreak: false });
    doc.text(`Page ${index + 1} of ${totalPages}`, 345, y + 6, { width: 200, align: 'right', lineBreak: false });
    doc.page.margins.bottom = previousBottomMargin;
  }
}

export async function buildSiteStatementPdf(statement = {}) {
  const doc = new PDFDocument({ size: 'A4', margin: 50, bufferPages: true });
  const done = collectPdf(doc);

  const summaryInput = statement.summary || {};
  const savingsInput = summaryInput.savings || {};
  const duesInput = summaryInput.dues || {};
  const expensesInput = summaryInput.expenses || {};
  const paymentsInput = summaryInput.payments || {};
  const savingsCredit = Number(savingsInput.creditPaisa || 0);
  const savingsDebit = Number(savingsInput.debitPaisa || 0);
  const approvedExpenses = Number(expensesInput.approvedPaisa || 0);
  const summary = {
    savings: {
      ...savingsInput,
      creditPaisa: savingsCredit,
      debitPaisa: savingsDebit,
      netPaisa: Number(savingsInput.netPaisa ?? (savingsCredit - savingsDebit)),
    },
    dues: {
      ...duesInput,
      billedPaisa: Number(duesInput.billedPaisa || 0),
      paidPaisa: Number(duesInput.paidPaisa || 0),
    },
    expenses: {
      ...expensesInput,
      approvedPaisa: approvedExpenses,
      pendingPaisa: Number(expensesInput.pendingPaisa || 0),
    },
    payments: {
      ...paymentsInput,
      confirmedPaisa: Number(paymentsInput.confirmedPaisa || 0),
    },
    netPeriodPaisa: Number(summaryInput.netPeriodPaisa ?? (savingsCredit - savingsDebit - approvedExpenses)),
  };
  summary.dues.outstandingPaisa = Number(
    duesInput.outstandingPaisa
      ?? (summary.dues.billedPaisa - summary.dues.paidPaisa),
  );

  const savingsTransactions = statement.savingsTransactions || [];
  const dues = statement.dues || [];
  const expenses = statement.expenses || [];
  const payments = statement.payments || [];

  const sections = resolveSiteStatementSections(statement);
  const showNetPosition = sections.includes('savings')
    && sections.includes('expenses')
    && !statement.member;

  drawSiteStatementHeader(doc, statement);
  drawSiteStatementSummary(doc, summary, sections, showNetPosition);

  if (sections.includes('savings')) {
    drawSiteStatementSection(
      doc,
      'SAVINGS TRANSACTIONS',
      [
        { key: 'date', label: 'DATE', width: 46 },
        { key: 'txnNo', label: 'TXN NO', width: 74 },
        { key: 'member', label: 'MEMBER', width: 118 },
        { key: 'type', label: 'TYPE', width: 41 },
        { key: 'method', label: 'METHOD', width: 50 },
        { key: 'amount', label: 'AMOUNT', width: 44, align: 'right' },
        { key: 'status', label: 'STATUS', width: 64 },
        { key: 'receiptNo', label: 'RECEIPT NO', width: 58 },
      ],
      savingsTransactions.map((row) => ({
        date: rowDateLabel(row),
        txnNo: row.txnNo || '-',
        member: row.member || [row.memberCode, row.memberName].filter(Boolean).join(' ') || '-',
        type: row.typeLabel || row.type || '-',
        method: row.methodLabel || row.method || '-',
        amount: amount(row.amountPaisa),
        status: row.statusLabel || row.status || '-',
        receiptNo: row.receiptNo || '-',
      })),
    );
  }

  if (sections.includes('dues')) {
    drawSiteStatementSection(
      doc,
      'SAVINGS DUES',
      [
        { key: 'date', label: 'DATE', width: 48 },
        { key: 'dueNo', label: 'DUE NO', width: 82 },
        { key: 'member', label: 'MEMBER', width: 134 },
        { key: 'type', label: 'TYPE', width: 42 },
        { key: 'period', label: 'PERIOD', width: 36 },
        { key: 'total', label: 'TOTAL', width: 50, align: 'right' },
        { key: 'status', label: 'STATUS', width: 50 },
        { key: 'paidAt', label: 'PAID ON', width: 53 },
      ],
      dues.map((row) => ({
        date: rowDateLabel(row),
        dueNo: row.dueNo || '-',
        member: row.member || [row.memberCode, row.memberName].filter(Boolean).join(' ') || '-',
        type: row.savingsTypeLabel || row.savingsType || '-',
        period: row.period || '-',
        total: amount(row.totalDuePaisa),
        status: row.statusLabel || row.status || '-',
        paidAt: row.paidAt ? formatDate(row.paidAt) : (row.paidAtText || '-'),
      })),
    );
  }

  if (sections.includes('expenses')) {
    drawSiteStatementSection(
      doc,
      'EXPENSES',
      [
        { key: 'date', label: 'DATE', width: 46 },
        { key: 'expenseNo', label: 'EXPENSE NO', width: 78 },
        { key: 'title', label: 'TITLE', width: 126 },
        { key: 'category', label: 'CATEGORY', width: 63 },
        { key: 'payee', label: 'PAYEE', width: 59 },
        { key: 'amount', label: 'AMOUNT', width: 57, align: 'right' },
        { key: 'status', label: 'STATUS', width: 66 },
      ],
      expenses.map((row) => ({
        date: rowDateLabel(row),
        expenseNo: row.expenseNo || '-',
        title: row.title || '-',
        category: row.category || '-',
        payee: row.payee || '-',
        amount: amount(row.amountPaisa),
        status: row.statusLabel || row.status || '-',
      })),
    );
  }

  if (sections.includes('payments')) {
    drawSiteStatementSection(
      doc,
      'PAYMENTS',
      [
        { key: 'date', label: 'DATE', width: 48 },
        { key: 'paymentNo', label: 'PAYMENT NO', width: 76 },
        { key: 'receiptNo', label: 'RECEIPT NO', width: 56 },
        { key: 'member', label: 'MEMBER', width: 118 },
        { key: 'method', label: 'METHOD', width: 50 },
        { key: 'providerRef', label: 'REF', width: 50 },
        { key: 'amount', label: 'AMOUNT', width: 48, align: 'right' },
        { key: 'status', label: 'STATUS', width: 49 },
      ],
      payments.map((row) => ({
        date: rowDateLabel(row),
        paymentNo: row.paymentNo || '-',
        receiptNo: row.receiptNo || '-',
        member: row.member || [row.memberCode, row.memberName].filter(Boolean).join(' ') || '-',
        method: row.methodLabel || row.method || '-',
        providerRef: row.providerRef || '-',
        amount: amount(row.amountPaisa),
        status: row.statusLabel || row.status || '-',
      })),
    );
  }

  drawSiteStatementFooters(doc);
  doc.end();
  return done;
}

export default {
  buildPaymentReceiptPdf,
  buildMemberStatementPdf,
  buildExpenseVoucherPdf,
  buildSiteStatementPdf,
};