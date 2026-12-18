import { body, param, query } from 'express-validator';
import { SAVINGS_TYPE_VALUES, SAVINGS_DUE_STATUS_VALUES, PAYMENT_METHOD_VALUES, PAYMENT_STATUS_VALUES, TRANSACTION_STATUS_VALUES, TRANSACTION_TYPE_VALUES } from '../config/constants.js';

export const createTransactionRules = [
  body('memberId').isMongoId().withMessage('validation.identifier'),
  body('accountId').isMongoId().withMessage('validation.identifier'),
  body('type').isIn(TRANSACTION_TYPE_VALUES).withMessage('validation.enum'),
  body('amount').custom((value) => {
    const amount = Number(value);
    if (!Number.isFinite(amount) || amount <= 0) throw new Error('validation.amount');
    if (!/^\d+(\.\d{1,2})?$/.test(String(value))) throw new Error('validation.amountFormat');
    return true;
  }),
  body('method').isIn(PAYMENT_METHOD_VALUES).withMessage('validation.enum'),
  body('providerRef').optional({ values: 'falsy' }).trim().isLength({ max: 120 }),
  body('senderNumber').optional({ values: 'falsy' }).trim().isLength({ max: 30 }),
  body('bankName').optional({ values: 'falsy' }).trim().isLength({ max: 120 }),
  body('note').optional({ values: 'falsy' }).trim().isLength({ max: 500 }),
  body('schemeId').optional({ values: 'falsy' }).isMongoId().withMessage('validation.identifier'),
  body('installmentNo').optional().isInt({ min: 1 }),
];

export const listTransactionRules = [
  query('page').optional().isInt({ min: 1 }).toInt(),
  query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
  query('memberId').optional({ values: 'falsy' }).isMongoId().withMessage('validation.identifier'),
  query('accountId').optional({ values: 'falsy' }).isMongoId().withMessage('validation.identifier'),
  query('type').optional().isIn(TRANSACTION_TYPE_VALUES).withMessage('validation.enum'),
  query('status').optional().isIn(TRANSACTION_STATUS_VALUES).withMessage('validation.enum'),
  query('from').optional().isISO8601(),
  query('to').optional().isISO8601(),
  query('search').optional().trim(),
];

export const transactionIdParam = [param('id').isMongoId().withMessage('validation.identifier')];

export const generateDuesRules = [
  body('savingsType').isIn(SAVINGS_TYPE_VALUES).withMessage('validation.enum'),
  body('period').trim().isLength({ min: 1, max: 20 }),
  body('members').optional().isArray(),
  body('members.*').optional().isMongoId().withMessage('validation.identifier'),
];

export const paySavingsDueRules = [
  param('id').isMongoId().withMessage('validation.identifier'),
  body('amount').custom((value) => {
    const amount = Number(value);
    if (!Number.isFinite(amount) || amount <= 0) throw new Error('validation.amount');
    if (!/^\d+(\.\d{1,2})?$/.test(String(value))) throw new Error('validation.amountFormat');
    return true;
  }),
  body('method').isIn(PAYMENT_METHOD_VALUES).withMessage('validation.enum'),
  body('providerRef').optional({ values: 'falsy' }).trim().isLength({ max: 120 }),
  body('senderNumber').optional({ values: 'falsy' }).trim().isLength({ max: 30 }),
  body('bankName').optional({ values: 'falsy' }).trim().isLength({ max: 120 }),
  body('note').optional({ values: 'falsy' }).trim().isLength({ max: 500 }),
];

export const monthlyPayPeriodParam = [
  param('period').matches(/^\d{4}-(0[1-9]|1[0-2])$/).withMessage('validation.period'),
];

export const payMonthlySavingsRules = [
  ...monthlyPayPeriodParam,
  body('method').isIn(PAYMENT_METHOD_VALUES).withMessage('validation.enum'),
  body('providerRef').optional({ values: 'falsy' }).trim().isLength({ max: 120 }),
  body('senderNumber').optional({ values: 'falsy' }).trim().isLength({ max: 30 }),
  body('bankName').optional({ values: 'falsy' }).trim().isLength({ max: 120 }),
  body('note').optional({ values: 'falsy' }).trim().isLength({ max: 500 }),
];

export const verifyPaymentRules = [
  param('id').isMongoId().withMessage('validation.identifier'),
  body('approved').isBoolean().withMessage('validation.boolean'),
  body('rejectionReason').if(body('approved').equals('false')).notEmpty().withMessage('validation.required').trim().isLength({ max: 500 }),
];

export const listDuesRules = [
  query('page').optional().isInt({ min: 1 }).toInt(),
  query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
  query('memberId').optional({ values: 'falsy' }).isMongoId().withMessage('validation.identifier'),
  query('savingsType').optional().isIn(SAVINGS_TYPE_VALUES).withMessage('validation.enum'),
  query('status').optional().isIn(SAVINGS_DUE_STATUS_VALUES).withMessage('validation.enum'),
  query('period').optional().trim(),
  query('search').optional().trim(),
];

export const dueIdParam = [param('id').isMongoId().withMessage('validation.identifier')];

export const updateSavingsSettingsRules = [
  body('year')
    .notEmpty()
    .withMessage('validation.required')
    .isInt({ min: 2020 })
    .withMessage('validation.integer')
    .toInt()
    .custom((value, { req }) => {
      const currentYear = new Date().getFullYear();
      if (value > currentYear + 1) {
        throw new Error('Year cannot be more than one year in the future');
      }
      return true;
    }),
  body('monthlyPrincipalPaisa')
    .optional()
    .isInt({ min: 1 })
    .withMessage('validation.amount')
    .toInt(),
  body('halfYearlyPrincipalPaisa')
    .optional()
    .isInt({ min: 1 })
    .withMessage('validation.amount')
    .toInt(),
  body('monthlyDueDay')
    .optional()
    .isInt({ min: 1, max: 28 })
    .withMessage('validation.range')
    .toInt(),
  body('lateFeePercent')
    .optional()
    .isFloat({ min: 0, max: 100 })
    .withMessage('validation.range')
    .toFloat(),
  body('savingsStartPeriod')
    .optional({ nullable: true })
    .custom((value) => {
      if (value === null || value === '') return true;
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(value))) throw new Error('validation.pattern');
      return true;
    }),
  body().custom((_value, { req }) => {
    const fields = [
      'monthlyPrincipalPaisa',
      'halfYearlyPrincipalPaisa',
      'monthlyDueDay',
      'lateFeePercent',
      'savingsStartPeriod',
    ];
    if (!fields.some((field) => req.body[field] !== undefined)) {
      throw new Error('validation.required');
    }
    return true;
  }),
];

export const listMemberPaymentsRules = [
  query('page').optional().isInt({ min: 1 }).toInt(),
  query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
  query('status').optional().isIn(PAYMENT_STATUS_VALUES).withMessage('validation.enum'),
  query('method').optional().isIn(PAYMENT_METHOD_VALUES).withMessage('validation.enum'),
  query('search').optional().trim(),
];

export const createOfflinePaymentRules = [
  body('dueId').optional({ values: 'falsy' }).isMongoId().withMessage('validation.identifier'),
  body('memberId').optional({ values: 'falsy' }).isMongoId().withMessage('validation.identifier'),
  body('savingsType').optional({ values: 'falsy' }).isIn(SAVINGS_TYPE_VALUES).withMessage('validation.enum'),
  body('period').optional({ values: 'falsy' }).trim().isLength({ min: 1, max: 20 }),
  body('amount').custom((value) => {
    const amount = Number(value);
    if (!Number.isFinite(amount) || amount <= 0) throw new Error('validation.amount');
    if (!/^\d+(\.\d{1,2})?$/.test(String(value))) throw new Error('validation.amountFormat');
    return true;
  }),
  body('method').isIn(PAYMENT_METHOD_VALUES).withMessage('validation.enum'),
  body('providerRef').optional({ values: 'falsy' }).trim().isLength({ max: 120 }),
  body('senderNumber').optional({ values: 'falsy' }).trim().isLength({ max: 30 }),
  body('bankName').optional({ values: 'falsy' }).trim().isLength({ max: 120 }),
  body('note').optional({ values: 'falsy' }).trim().isLength({ max: 500 }),
  body().custom((_value, { req }) => {
    if (req.body.dueId) return true;
    if (req.body.savingsType && req.body.period) return true;
    throw new Error('validation.required');
  }),
];

export const memberMonthlyStateRules = [
  param('memberId').isMongoId().withMessage('validation.identifier'),
];

export const memberStatementPdfRules = [
  param('memberId').isMongoId().withMessage('validation.identifier'),
];

export const createManualEntryRules = [
  body('memberId').isMongoId().withMessage('validation.identifier'),
  body('savingsType').isIn(SAVINGS_TYPE_VALUES).withMessage('validation.enum'),
  body('period').trim().isLength({ min: 1, max: 20 }),
  body('amount').optional({ values: 'falsy' }).custom((value) => {
    const amount = Number(value);
    if (!Number.isFinite(amount) || amount <= 0) throw new Error('validation.amount');
    return true;
  }),
  body('waiveLateFee').optional().isBoolean().toBoolean(),
  body('isCustomAmount').optional().isBoolean().toBoolean(),
  body('allowPaidOverride').optional().isBoolean().toBoolean(),
  body().custom((_value, { req }) => {
    if (req.body.savingsType === 'monthly') {
      if (req.body.isCustomAmount === true) throw new Error('validation.enum');
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(req.body.period || ''))) {
        throw new Error('validation.pattern');
      }
      return true;
    }
    if (!req.body.amount) throw new Error('validation.required');
    return true;
  }),
  body('method').isIn(PAYMENT_METHOD_VALUES).withMessage('validation.enum'),
  body('paidAt').optional().isISO8601().withMessage('validation.date'),
  body('providerRef').optional({ values: 'falsy' }).trim().isLength({ max: 120 }),
  body('senderNumber').optional({ values: 'falsy' }).trim().isLength({ max: 30 }),
  body('bankName').optional({ values: 'falsy' }).trim().isLength({ max: 120 }),
  body('note').optional({ values: 'falsy' }).trim().isLength({ max: 500 }),
];

export const createManualHalfYearlyEntryRules = [
  body('memberId').isMongoId().withMessage('validation.identifier'),
  body('period').matches(/^\d{4}-H[12]$/).withMessage('validation.period'),
  body('amount').optional({ values: 'falsy' }).custom((value) => {
    const amount = Number(value);
    if (!Number.isFinite(amount) || amount <= 0) throw new Error('validation.amount');
    return true;
  }),
  body('waiveLateFee').optional().isBoolean().toBoolean(),
  body('allowPaidOverride').optional().isBoolean().toBoolean(),
  body('method').isIn(PAYMENT_METHOD_VALUES).withMessage('validation.enum'),
  body('paidAt').optional().isISO8601().withMessage('validation.date'),
  body('providerRef').optional({ values: 'falsy' }).trim().isLength({ max: 120 }),
  body('senderNumber').optional({ values: 'falsy' }).trim().isLength({ max: 30 }),
  body('bankName').optional({ values: 'falsy' }).trim().isLength({ max: 120 }),
  body('note').optional({ values: 'falsy' }).trim().isLength({ max: 500 }),
];

export const historicalDuesRules = [
  query('page').optional().isInt({ min: 1 }).toInt(),
  query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
  query('search').optional().trim(),
  query('period').optional().matches(/^\d{4}-(0[1-9]|1[0-2])$/).withMessage('validation.period'),
  query('startPeriod').optional().matches(/^\d{4}-(0[1-9]|1[0-2])$/).withMessage('validation.period'),
  query('includePaid').optional().isBoolean().toBoolean(),
];

// Member Savings Account validators (re-exported from dedicated validator file)
export {
  accountIdParam,
  applyAccountRules,
  approveAccountRules,
  rejectAccountRules,
} from './member-savings-account.validator.js';