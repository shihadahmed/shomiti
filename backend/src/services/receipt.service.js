import PDFDocument from 'pdfkit';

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

export async function buildPaymentReceiptPdf(payment) {
  const doc = new PDFDocument({ size: 'A4', margin: 50 });
  const done = collectPdf(doc);

  drawHeader(doc, 'Savings Payment Receipt', `Receipt No: ${payment.receiptNo || payment.paymentNo}`);

  const member = payment.member || {};
  const due = payment.savingsDue || {};

  fieldGrid(doc, [
    { label: 'Member name', value: member.fullName },
    { label: 'Member ID', value: member.code },
    { label: 'Phone', value: member.phone },
  ]);

  fieldGrid(doc, [
    { label: 'Payment date', value: formatDate(payment.paidAt || payment.confirmedAt || payment.createdAt) },
    { label: 'Payment no', value: payment.paymentNo },
    { label: 'Status', value: String(payment.status || '').toUpperCase() },
  ]);

  doc.moveDown(0.5);
  drawTable(
    doc,
    [
      { key: 'label', label: 'DESCRIPTION', width: 180 },
      { key: 'period', label: 'PERIOD', width: 90 },
      { key: 'amount', label: 'AMOUNT', width: 225, align: 'right' },
    ],
    [
      {
        label: TYPE_LABELS[due.savingsType] || 'Savings deposit',
        period: due.period || '-',
        amount: money(due.principalPaisa ?? payment.amountPaisa),
      },
      {
        label: 'Late fee',
        period: due.period || '-',
        amount: money(due.lateFeePaisa || 0),
      },
      {
        label: 'Total paid',
        period: due.period || '-',
        amount: money(payment.amountPaisa),
      },
    ],
  );

  if (due.lateFeeWaived === true) {
    doc.moveDown(0.5);
    doc.fontSize(9).fillColor('#8a6d3b').text('Late fee waived — historical migration entry.');
  }

  doc.moveDown(1);
  fieldGrid(doc, [
    { label: 'Payment method', value: METHOD_LABELS[payment.method] || payment.method },
    { label: 'Transaction / reference', value: payment.providerRef || payment.transaction?.txnNo },
    { label: 'Bank', value: payment.bankName },
  ]);

  if (payment.senderNumber) {
    fieldGrid(doc, [{ label: 'Sender number', value: payment.senderNumber }]);
  }

  if (payment.note) {
    doc.moveDown(0.3);
    doc.fillColor(MUTED).font('Helvetica').fontSize(8).text('NOTE');
    doc.fillColor(INK).font('Helvetica').fontSize(10).text(payment.note, { width: 495 });
  }

  drawFooter(doc);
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
