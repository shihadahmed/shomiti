import { asyncHandler } from '../utils/asyncHandler.js';
import * as expenseService from '../services/expense.service.js';
import { buildExpenseVoucherPdf } from '../services/receipt.service.js';
import { EXPENSE_STATUS } from '../config/constants.js';

export const list = asyncHandler(async (req, res) => {
  const result = await expenseService.listExpenses({
    ...req.query,
    expenseDateFrom: req.query.expenseDateFrom,
    expenseDateTo: req.query.expenseDateTo,
    paymentSource: req.query.paymentSource,
    userId: req.user._id,
    userRole: req.user.role,
  });
  res.json({ success: true, data: result });
});

export const create = asyncHandler(async (req, res) => {
  const payload = { ...req.body };
  if (req.file) {
    payload.attachment = {
      storedName: req.file.filename,
      originalName: req.file.originalname,
      mimeType: req.file.mimetype,
      size: req.file.size,
    };
  }
  const expense = await expenseService.createExpense({
    ...payload,
    expenseDate: payload.expenseDate,
    voucherNo: payload.voucherNo,
  }, req.user, req);
  res.status(201).json({ success: true, data: { expense } });
});

export const detail = asyncHandler(async (req, res) => {
  const expense = await expenseService.getExpenseById(req.params.id);
  res.json({ success: true, data: { expense } });
});

export const submit = asyncHandler(async (req, res) => {
  const expense = await expenseService.submitExpense(req.params.id, req.user, req);
  res.json({ success: true, data: { expense }, message: 'Expense submitted for approval.' });
});

export const approve = asyncHandler(async (req, res) => {
  const expense = await expenseService.approveExpense(req.params.id, req.body, req.user, req);
  const message = expense.status === 'approved' ? 'Expense fully approved and posted to ledger.' : 'Expense approved, forwarded to next approver.';
  res.json({ success: true, data: { expense }, message });
});

export const reject = asyncHandler(async (req, res) => {
  const expense = await expenseService.rejectExpense(req.params.id, req.body, req.user, req);
  res.json({ success: true, data: { expense }, message: 'Expense rejected.' });
});

export const pendingForMe = asyncHandler(async (req, res) => {
  const items = await expenseService.listPendingForUser(req.user);
  res.json({ success: true, data: { items } });
});

export const categories = asyncHandler(async (_req, res) => {
  const items = await expenseService.listExpenseCategories();
  res.json({ success: true, data: { items } });
});

export const downloadVoucher = asyncHandler(async (req, res) => {
  const expense = await expenseService.getExpenseById(req.params.id);
  if (expense.status !== EXPENSE_STATUS.APPROVED) {
    throw ApiError.conflict('Voucher available only after full approval.', 'EXPENSE_NOT_APPROVED');
  }
  const buffer = await buildExpenseVoucherPdf(expense);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="voucher-${expense.expenseNo}.pdf"`);
  res.send(buffer);
});

export default { list, create, detail, submit, approve, reject, pendingForMe, categories, downloadVoucher };