import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import { requireRoles, requireStaff, requirePermission } from '../middleware/authorize.js';
import { validate } from '../middleware/validate.js';
import { uploadSlipSingle } from '../middleware/upload.js';
import { ROLES } from '../config/constants.js';
import {
  listTransactionRules,
  transactionIdParam,
  paySavingsDueRules,
  verifyPaymentRules,
  listDuesRules,
  dueIdParam,
  generateDuesRules,
  updateSavingsSettingsRules,
  createOfflinePaymentRules,
  createManualEntryRules,
  createManualHalfYearlyEntryRules,
  listMemberPaymentsRules,
  payMonthlySavingsRules,
  memberMonthlyStateRules,
  memberStatementPdfRules,
  historicalDuesRules,
} from '../validators/savings.validator.js';
import * as savingsController from '../controllers/savings.controller.js';
import * as settingsController from '../controllers/savings-settings.controller.js';
import memberSavingsAccountRoutes from './member-savings-account.routes.js';

const router = Router();

// Public receipt verification (no auth required)
router.get('/receipts/:receiptNo', savingsController.publicReceipt);

router.use(authenticate);

// Member self-service (linked member portal accounts)
router.get('/my', savingsController.mySavingsDashboard);
router.get('/my/dues', savingsController.myDues);
router.get('/my/transactions', savingsController.myTransactions);
router.get('/my/schemes', savingsController.mySchemes);
router.get(
  '/my/payments',
  listMemberPaymentsRules,
  validate,
  savingsController.myPayments,
);

// Payment submission (members may pay their own dues, staff may pay any)
router.post(
  '/dues/:id/pay',
  requireRoles(ROLES.SUPER_ADMIN, ROLES.TREASURER, ROLES.MEMBER),
  uploadSlipSingle('slip'),
  paySavingsDueRules,
  validate,
  savingsController.payDue,
);
router.post(
  '/payments/offline',
  requireRoles(ROLES.SUPER_ADMIN, ROLES.TREASURER, ROLES.MEMBER),
  uploadSlipSingle('slip'),
  createOfflinePaymentRules,
  validate,
  savingsController.submitOfflinePayment,
);

// Manual savings entry for any member (requires savings.manual_entry_all permission)
router.post(
  '/manual-entry',
  requirePermission('savings.manual_entry_all'),
  createManualEntryRules,
  validate,
  savingsController.createManualEntry,
);

// Manual half-yearly savings entry for any member (requires savings.manual_entry_all permission)
router.post(
  '/manual-entry/half-yearly',
  requirePermission('savings.manual_entry_all'),
  createManualHalfYearlyEntryRules,
  validate,
  savingsController.createManualHalfYearlyEntry,
);

router.get(
  '/payments/:id/slip',
  dueIdParam,
  validate,
  savingsController.paymentSlip,
);
router.get(
  '/payments/:id/receipt',
  dueIdParam,
  validate,
  savingsController.paymentReceipt,
);

// Member statement
router.get('/statement', savingsController.memberStatement);
router.get('/statement/pdf', savingsController.memberStatementPdf);
router.get('/statement/export', savingsController.memberStatementExport);
router.get('/my/statement/pdf', savingsController.memberStatementPdf);

// Member monthly savings payment (computed due created at payment time)
router.post(
  '/my/months/:period/pay',
  requireRoles(ROLES.MEMBER),
  uploadSlipSingle('slip'),
  payMonthlySavingsRules,
  validate,
  savingsController.payMonthlySaving,
);

// Member Savings Account routes (member applications + admin approvals)
// Must be BEFORE requireStaff middleware so members can access /my/accounts
router.use('/', memberSavingsAccountRoutes);

// Staff endpoints below
router.use(requireStaff);

// Savings configuration
router.get(
  '/settings',
  requirePermission('savings.configure', 'savings.manual_entry_all'),
  settingsController.getSettings,
);
router.get(
  '/settings/history',
  requirePermission('savings.configure', 'savings.manual_entry_all'),
  settingsController.getSettingsHistory,
);
router.patch(
  '/settings',
  requirePermission('savings.configure', 'savings.manual_entry_all'),
  updateSavingsSettingsRules,
  validate,
  settingsController.updateSettings,
);

// Historical member dues (for Settings tab)
router.get(
  '/historical-dues',
  requirePermission('savings.manual_entry_all'),
  historicalDuesRules,
  validate,
  savingsController.getHistoricalDues,
);

// Staff monthly member endpoint
router.get(
  '/members/:memberId/monthly',
  requirePermission('savings.view', 'savings.manual_entry_all'),
  memberMonthlyStateRules,
  validate,
  savingsController.memberMonthlyState,
);

router.get(
  '/members/:memberId/statement/pdf',
  requirePermission('savings.view', 'savings.manual_entry_all'),
  memberStatementPdfRules,
  validate,
  savingsController.memberStatementPdfForMember,
);

// Dues management
router.get('/dues', listDuesRules, validate, savingsController.listDues);
router.get('/dues/:id', dueIdParam, validate, savingsController.getDue);
router.post(
  '/dues/generate',
  requireRoles(ROLES.SUPER_ADMIN, ROLES.TREASURER),
  generateDuesRules,
  validate,
  savingsController.generateDues,
);

// Manual payment slip review queue
router.get('/payments', savingsController.listPaymentSlips);
router.get('/payments/:id', dueIdParam, validate, savingsController.paymentSlipDetail);
router.post(
  '/payments/:id/verify',
  requireRoles(ROLES.SUPER_ADMIN, ROLES.TREASURER, ROLES.GENERAL_SECRETARY, ROLES.PRESIDENT),
  verifyPaymentRules,
  validate,
  savingsController.verifyPayment,
);

// Transactions
router.get('/transactions', listTransactionRules, validate, savingsController.listTransactions);
router.get(
  '/transactions/:id',
  transactionIdParam,
  validate,
  savingsController.transactionDetail,
);
router.delete(
  '/transactions/:id',
  requireRoles(ROLES.SUPER_ADMIN, ROLES.TREASURER),
  transactionIdParam,
  validate,
  savingsController.reverseTransaction,
);
router.get('/members/:memberId/accounts', savingsController.memberAccounts);

export default router;
