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
  // Handle "YYYY-MM" format
  const monthMatch = period.match(/^(\d{4})-(\d{2})$/);
  if (monthMatch) {
    const year = monthMatch[1];
    const month = parseInt(monthMatch[2], 10);
    const date = new Date(year, month - 1, 1);
    return date.toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'Asia/Dhaka' });
  }
  // Handle "YYYY-H1"/"YYYY-H2" or other formats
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
  const cellPadding = 6;

  const drawHead = () => {
    const y = doc.y;
    doc.rect(startX, y, tableWidth, headerHeight).fill(SURFACE);
    doc.fillColor(BRAND).font('Helvetica-Bold').fontSize(8);
    let x = startX + cellPadding;
    columns.forEach((column) => {
      doc.text(column.label, x, y + 8, {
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
    // Check if we need a new page
    if (doc.y + rowHeight > doc.page.height - 80) {
      doc.addPage();
      drawHead();
    }
    const y = doc.y;
    
    // Alternate row background
    if (rowIndex % 2 === 1) {
      doc.rect(startX, y, tableWidth, rowHeight).fill('#f9fafb');
    }
    
    doc.fillColor(INK).font('Helvetica').fontSize(8);
    let x = startX + cellPadding;
    columns.forEach((column) => {
      const value = String(row[column.key] ?? '-');
      doc.text(value, x, y + (rowHeight - 8) / 2, {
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

  // Use summary from service (already in paisa), fallback to computed from items
  const rawSummary = statement.summary || {};
  const computedCredit = items
    .filter((i) => ['deposit', 'interest', 'adjustment'].includes(i.type))
    .reduce((sum, i) => sum + Number(i.amountPaisa || 0), 0);
  const computedDebit = items
    .filter((i) => ['withdrawal', 'fee'].includes(i.type))
    .reduce((sum, i) => sum + Number(i.amountPaisa || 0), 0);

  const summary = {
    totalCredit: rawSummary.totalCredit ?? computedCredit,
    totalDebit: rawSummary.totalDebit ?? computedDebit,
    balance: rawSummary.balance ?? (computedCredit - computedDebit),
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

  // Process rows: sort by actual payment date ascending, then recalculate running balance
  const sortedItems = [...items]
    .map((item) => {
      const paymentDate = getPaymentDate(item);
      const isCredit = ['deposit', 'interest', 'adjustment'].includes(item.type);
      const isDebit = ['withdrawal', 'fee'].includes(item.type);
      const formattedMethod = formatMethodLabel(item.method || item.payment?.method);
      return {
        paymentDate, // Used for sorting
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
    .sort((a, b) => new Date(a.paymentDate) - new Date(b.paymentDate));

  // Recalculate running balance in chronological order
  // Start from 0 (net change during the statement period)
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
    drawTable(
      doc,
      [
        { key: 'date', label: 'DATE', width: 72 },
        { key: 'txnNo', label: 'TXN NO', width: 54 },
        { key: 'type', label: 'METHOD', width: 64 },
        { key: 'spReceiptNo', label: 'SP RECEIPT NO', width: 95 },
        { key: 'period', label: 'PERIOD', width: 53 },
        { key: 'credit', label: 'CREDIT', width: 60, align: 'right' },
        { key: 'debit', label: 'DEBIT', width: 60, align: 'right' },
        { key: 'balance', label: 'BALANCE', width: 64, align: 'right' },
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

  // White background + subtle outer border
  doc.rect(0, 0, pageWidth, pageHeight).fill('#ffffff');
  doc.strokeColor('#e5e7eb').lineWidth(1).rect(10, 10, pageWidth - 20, pageHeight - 20).stroke();

  // Top Header with Logo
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

  // Receipt Title Pill
  doc.roundedRect(margin, y, contentWidth, 24, 4).fill(SURFACE);
  doc.fillColor(BRAND).font('Helvetica-Bold').fontSize(10).text('SAVINGS PAYMENT RECEIPT', margin, y + 7, { width: contentWidth, align: 'center' });
  y += 34;

  // Receipt Meta (Receipt No | Date & Time)
  doc.fillColor(MUTED).font('Helvetica').fontSize(7).text('RECEIPT NO', margin, y);
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(9.5).text(receiptNo, margin, y + 10);

  doc.fillColor(MUTED).font('Helvetica').fontSize(7).text('DATE & TIME', margin + contentWidth / 2, y, { width: contentWidth / 2, align: 'right' });
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(8.5).text(`${paymentDate}, ${paymentTime}`, margin + contentWidth / 2, y + 10, { width: contentWidth / 2, align: 'right' });
  y += 30;

  drawDashedLine(doc, margin, y, contentWidth);
  y += 12;

  // Bill Information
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

  // Payment Information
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

  // Amount Breakdown
  doc.fillColor(BRAND).font('Helvetica-Bold').fontSize(8.5).text('AMOUNT BREAKDOWN', margin, y);
  y += 16;

  doc.fillColor(INK).font('Helvetica').fontSize(8.5).text(savingsTypeLabel, margin, y, { width: contentWidth * 0.6 });
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(8.5).text(principalAmount, margin + contentWidth * 0.6, y, { width: contentWidth * 0.4, align: 'right' });
  y += 16;

  doc.fillColor(INK).font('Helvetica').fontSize(8.5).text('Late Fee', margin, y, { width: contentWidth * 0.6 });
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(8.5).text(lateFeeAmount, margin + contentWidth * 0.6, y, { width: contentWidth * 0.4, align: 'right' });
  y += 18;

  // Highlighted Total Box
  doc.roundedRect(margin, y, contentWidth, 28, 4).fill(SURFACE);
  doc.fillColor(BRAND).font('Helvetica-Bold').fontSize(9.5).text('TOTAL PAID', margin + 10, y + 8, { width: contentWidth * 0.5 });
  doc.fillColor(BRAND).font('Helvetica-Bold').fontSize(11).text(totalAmount, margin + contentWidth * 0.45, y + 7, { width: contentWidth * 0.55 - 10, align: 'right' });
  y += 42;

  // PAID Stamp (Left) & QR Code (Right) side by side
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

  // Footer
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

export default {
  buildPaymentReceiptPdf,
  buildMemberStatementPdf,
  buildExpenseVoucherPdf,
};