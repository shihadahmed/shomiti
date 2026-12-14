import { body, param } from 'express-validator';

export const accountIdParam = param('id')
  .isMongoId()
  .withMessage('Invalid account ID.');

export const applyAccountRules = [
  body('startPeriod')
    .notEmpty()
    .withMessage('Start period is required.')
    .matches(/^\d{4}-\d{2}$/)
    .withMessage('Start period must be in YYYY-MM format.'),
  body('note')
    .optional()
    .isString()
    .trim()
    .isLength({ max: 500 })
    .withMessage('Note must be at most 500 characters.'),
];

export const approveAccountRules = [
  // No body parameters needed for approve
];

export const rejectAccountRules = [
  body('rejectionReason')
    .notEmpty()
    .withMessage('Rejection reason is required.')
    .isString()
    .trim()
    .isLength({ min: 1, max: 500 })
    .withMessage('Rejection reason must be between 1 and 500 characters.'),
];

export default {
  accountIdParam,
  applyAccountRules,
  approveAccountRules,
  rejectAccountRules,
};