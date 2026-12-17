import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';

const SOCIETY_NAME = 'SHOPNONIR SOMOBAI SOMITEE';
const SOCIETY_ADDRESS = 'Dhaka, Bangladesh';
const BRAND = '#0f766e';
const INK = '#111827';
const MUTED = '#6b7280';
const LINE = '#d1d5db';
const SURFACE = '#f0fdfa';

const METHOD_LABELS = {
  cash: 'Cash',
  bank_transfer: 'Bank transfer',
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

function money(paisa) {
  return `BDT ${(Number(paisa || 0) / 100).toLocaleString('en-BD', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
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

function collectPdf(doc) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.end();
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

  const drawHead = () => {
    const y = doc.y;
    doc.rect(startX, y, tableWidth, headerHeight).fill(SURFACE);
    doc.fillColor(BRAND).font('Helvetica-Bold').fontSize(8);
    let x = startX + 6;
    columns.forEach((column) => {
      doc.text(column.label, x, y + 8, {
        width: column.width - 12,
        align: column.align || 'left',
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
    doc.fillColor(INK).font('Helvetica').fontSize(8);
    let x = startX + 6;
    columns.forEach((column) => {
      doc.text(String(row[column.key] ?? '-'), x, y + 7, {
        width: column.width - 12,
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
  const y = doc.page.height - 72;
  doc.strokeColor(LINE).lineWidth(0.5).moveTo(50, y).lineTo(545, y).stroke();
  doc.fillColor(MUTED).font('Helvetica').fontSize(7.5).text(
    `Computer-generated document. Generated on ${formatDate(new Date())}.`,
    50,
    y + 6,
    { width: 330, lineBreak: false },
  );
  doc.fillColor(MUTED).font('Helvetica').fontSize(7.5).text(
    'Authorised signature',
    420,
    y + 6,
    { width: 125, align: 'right', lineBreak: false },
  );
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

function drawCircleStamp(doc, x, y, radius, text) {
  doc.save();
  doc.strokeColor(BRAND).lineWidth(2);
  doc.circle(x, y, radius).stroke();
  doc.fillColor(BRAND).font('Helvetica-Bold').fontSize(14);
  const textWidth = doc.widthOfString(text);
  doc.text(text, x - textWidth / 2, y - 5);
  doc.restore();
}

export async function buildPaymentReceiptPdf(payment) {
  const receiptNo = payment.receiptNo || payment.paymentNo;
  const pageWidth = 360;
  const pageHeight = 620;
  const margin = 20;
  const contentWidth = pageWidth - margin * 2;

  const doc = new PDFDocument({ size: [pageWidth, pageHeight], margin: 0 });
  const done = collectPdf(doc);

  const member = payment.member || {};
  const due = payment.savingsDue || {};
  const paidAt = payment.paidAt || payment.confirmedAt || payment.createdAt;
  const paymentDate = formatDate(paidAt);
  const paymentTime = paidAt ? new Date(paidAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Dhaka' }) : '-';
  const savingsTypeLabel = TYPE_LABELS[due.savingsType] || 'Savings deposit';
  const methodLabel = METHOD_LABELS[payment.method] || payment.method;
  const principalAmount = money(due.principalPaisa ?? payment.amountPaisa);
  const lateFeeAmount = money(due.lateFeePaisa || 0);
  const totalAmount = money(payment.amountPaisa);

  // Background
  doc.rect(0, 0, pageWidth, pageHeight).fill('#ffffff');

  // Header - Shopnonir branding
  doc.fillColor(BRAND).font('Helvetica-Bold').fontSize(14).text(SOCIETY_NAME, margin, margin, { width: contentWidth, align: 'center' });
  doc.fillColor(MUTED).font('Helvetica').fontSize(8).text(SOCIETY_ADDRESS, margin, margin + 18, { width: contentWidth, align: 'center' });
  doc.moveDown(0.5);

  // Bill title
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(11).text('SAVINGS PAYMENT RECEIPT', margin, margin + 32, { width: contentWidth, align: 'center' });
  doc.moveDown(0.3);

  // Dashed line
  drawDashedLine(doc, margin, doc.y, contentWidth);
  doc.moveDown(0.5);

  // Receipt number and date
  doc.fillColor(MUTED).font('Helvetica').fontSize(7).text('RECEIPT NO:', margin, doc.y, { width: contentWidth / 2 - 5, align: 'left' });
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(9).text(receiptNo, margin, doc.y + 10, { width: contentWidth / 2 - 5, align: 'left' });

  doc.fillColor(MUTED).font('Helvetica').fontSize(7).text('DATE:', margin + contentWidth / 2, doc.y, { width: contentWidth / 2 - 5, align: 'right' });
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(9).text(paymentDate, margin + contentWidth / 2, doc.y + 10, { width: contentWidth / 2 - 5, align: 'right' });

  doc.fillColor(MUTED).font('Helvetica').fontSize(7).text('TIME:', margin + contentWidth / 2, doc.y + 22, { width: contentWidth / 2 - 5, align: 'right' });
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(9).text(paymentTime, margin + contentWidth / 2, doc.y + 32, { width: contentWidth / 2 - 5, align: 'right' });

  doc.y += 45;

  // Dashed line
  drawDashedLine(doc, margin, doc.y, contentWidth);
  doc.moveDown(0.5);

  // Bill Information Section
  doc.fillColor(BRAND).font('Helvetica-Bold').fontSize(9).text('BILL INFORMATION', margin, doc.y, { width: contentWidth, align: 'left' });
  doc.moveDown(0.5);

  const billInfo = [
    { label: 'Member Name', value: member.fullName || '-' },
    { label: 'Member ID', value: member.code || '-' },
    { label: 'Phone', value: member.phone || '-' },
    { label: 'Savings Type', value: savingsTypeLabel },
    { label: 'Period', value: due.period || '-' },
  ];

  billInfo.forEach((item, idx) => {
    const y = doc.y;
    doc.fillColor(MUTED).font('Helvetica').fontSize(7).text(item.label.toUpperCase(), margin, y, { width: contentWidth * 0.4, align: 'left' });
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(8).text(item.value, margin + contentWidth * 0.45, y, { width: contentWidth * 0.55, align: 'right' });
    doc.y = y + 16;
  });

  doc.moveDown(0.3);

  // Dashed line
  drawDashedLine(doc, margin, doc.y, contentWidth);
  doc.moveDown(0.5);

  // Payment Information Section
  doc.fillColor(BRAND).font('Helvetica-Bold').fontSize(9).text('PAYMENT INFORMATION', margin, doc.y, { width: contentWidth, align: 'left' });
  doc.moveDown(0.5);

  const paymentInfo = [
    { label: 'Payment Method', value: methodLabel },
    { label: 'Transaction Ref', value: payment.providerRef || payment.transaction?.txnNo || '-' },
    { label: 'Bank Name', value: payment.bankName || '-' },
    { label: 'Sender Number', value: payment.senderNumber || '-' },
  ];

  paymentInfo.forEach((item) => {
    if (item.value === '-') return;
    const y = doc.y;
    doc.fillColor(MUTED).font('Helvetica').fontSize(7).text(item.label.toUpperCase(), margin, y, { width: contentWidth * 0.45, align: 'left' });
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(8).text(item.value, margin + contentWidth * 0.5, y, { width: contentWidth * 0.5, align: 'right' });
    doc.y = y + 16;
  });

  doc.moveDown(0.3);

  // Dashed line
  drawDashedLine(doc, margin, doc.y, contentWidth);
  doc.moveDown(0.5);

  // Amount breakdown table
  doc.fillColor(BRAND).font('Helvetica-Bold').fontSize(9).text('AMOUNT BREAKDOWN', margin, doc.y, { width: contentWidth, align: 'left' });
  doc.moveDown(0.5);

  const amounts = [
    { label: savingsTypeLabel, amount: principalAmount },
    { label: 'Late Fee', amount: lateFeeAmount },
  ];

  amounts.forEach((item) => {
    const y = doc.y;
    doc.fillColor(INK).font('Helvetica').fontSize(8).text(item.label, margin, y, { width: contentWidth * 0.6, align: 'left' });
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(8).text(item.amount, margin + contentWidth * 0.6, y, { width: contentWidth * 0.4, align: 'right' });
    doc.y = y + 16;
  });

  // Total line
  drawDashedLine(doc, margin, doc.y, contentWidth);
  doc.moveDown(0.3);
  const totalY = doc.y;
  doc.fillColor(BRAND).font('Helvetica-Bold').fontSize(9).text('TOTAL PAID', margin, totalY, { width: contentWidth * 0.6, align: 'left' });
  doc.fillColor(BRAND).font('Helvetica-Bold').fontSize(10).text(totalAmount, margin + contentWidth * 0.6, totalY, { width: contentWidth * 0.4, align: 'right' });
  doc.y = totalY + 20;

  // PAID circle stamp (centered)
  const stampX = pageWidth / 2;
  const stampY = doc.y + 25;
  drawCircleStamp(doc, stampX, stampY, 30, 'PAID');

  // Late fee waived note
  if (due.lateFeeWaived === true) {
    doc.y = stampY + 35;
    doc.fillColor('#8a6d3b').font('Helvetica').fontSize(7).text('Late fee waived — historical migration entry.', margin, doc.y, { width: contentWidth, align: 'center' });
  }

  doc.y = stampY + 45;

  // QR Code section
  const qrUrl = `${process.env.FRONTEND_URL || 'http://localhost:3000'}/receipts/${encodeURIComponent(receiptNo)}`;
  try {
    const qrBuffer = await QRCode.toBuffer(qrUrl, { width: 80, margin: 1 });
    const qrX = (pageWidth - 80) / 2;
    doc.image(qrBuffer, qrX, doc.y, { width: 80, height: 80 });
    doc.y += 85;
  } catch (e) {
    doc.moveDown(2);
  }

  doc.fillColor(MUTED).font('Helvetica').fontSize(6).text('Scan for online copy', margin, doc.y, { width: contentWidth, align: 'center' });
  doc.moveDown(0.3);

  // Footer
  drawDashedLine(doc, margin, doc.y, contentWidth);
  doc.moveDown(0.3);
  doc.fillColor(MUTED).font('Helvetica').fontSize(6).text(
    `Computer-generated. Generated on ${formatDate(new Date())}.`,
    margin,
    doc.y,
    { width: contentWidth, align: 'center', lineBreak: false }
  );
  doc.moveDown(0.2);
  doc.fillColor(MUTED).font('Helvetica').fontSize(6).text(
    'Authorised signature',
    margin,
    doc.y,
    { width: contentWidth, align: 'center', lineBreak: false }
  );

  return done;
}

export async function buildMemberStatementPdf(member, statement, query = {}) {
  const doc = new PDFDocument({ size: 'A4', margin: 50 });
  const done = collectPdf(doc);

  const range = query.from || query.to
    ? `${query.from ? formatDate(query.from) : 'Beginning'} to ${query.to ? formatDate(query.to) : 'Today'}`
    : 'All transactions';

  drawHeader(doc, 'Member Savings Statement', range);

  fieldGrid(doc, [
    { label: 'Member name', value: member.fullName },
    { label: 'Member ID', value: member.code },
    { label: 'Phone', value: member.phone },
  ]);

  const summary = statement.summary || { totalCredit: 0, totalDebit: 0, balance: 0 };
  fieldGrid(doc, [
    { label: 'Total credit', value: money(summary.totalCredit) },
    { label: 'Total debit', value: money(summary.totalDebit) },
    { label: 'Net balance', value: money(summary.balance) },
  ]);

  const rows = [...(statement.items || [])].reverse().map((item) => ({
    date: formatDate(item.createdAt),
    txnNo: item.txnNo || '-',
    type: String(item.type || '').replace('_', ' '),
    description: item.note || item.savingsDue?.dueNo || '-',
    credit: ['deposit', 'interest', 'adjustment'].includes(item.type)
      ? money(item.amountPaisa)
      : '-',
    debit: ['withdrawal', 'fee'].includes(item.type)
      ? money(item.amountPaisa)
      : '-',
  }));

  if (!rows.length) {
    doc.moveDown(1);
    doc.fillColor(MUTED).font('Helvetica').fontSize(10).text('No transactions found for the selected period.');
  } else {
    drawTable(
      doc,
      [
        { key: 'date', label: 'DATE', width: 65 },
        { key: 'txnNo', label: 'TRANSACTION', width: 85 },
        { key: 'type', label: 'TYPE', width: 70 },
        { key: 'description', label: 'DESCRIPTION', width: 125 },
        { key: 'credit', label: 'CREDIT', width: 75, align: 'right' },
        { key: 'debit', label: 'DEBIT', width: 75, align: 'right' },
      ],
      rows,
      { rowHeight: 21 },
    );
  }

  drawFooter(doc);
  return done;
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
  return done;
}

export default {
  buildPaymentReceiptPdf,
  buildMemberStatementPdf,
  buildExpenseVoucherPdf,
};