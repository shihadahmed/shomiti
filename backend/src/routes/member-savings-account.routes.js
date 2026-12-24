import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import { requireStaff, requireRoles, requireRolesOrPermission } from '../middleware/authorize.js';
import { validate } from '../middleware/validate.js';
import { ROLES } from '../config/constants.js';
import {
  applyAccountRules,
  approveAccountRules,
  rejectAccountRules,
  accountIdParam,
} from '../validators/member-savings-account.validator.js';
import * as accountController from '../controllers/member-savings-account.controller.js';

const router = Router();

// Member endpoints (authenticated members)
router.use(authenticate);

router.get('/my/accounts', accountController.getMyAccounts);
router.post('/my/accounts', applyAccountRules, validate, accountController.applyForAccount);

// Staff endpoints (super_admin, admin, treasurer)
router.use(requireStaff);

// GET account-requests: role-based OR permission-based access
router.get(
  '/account-requests',
  requireRolesOrPermission(
    [ROLES.SUPER_ADMIN, ROLES.TREASURER, ROLES.GENERAL_SECRETARY],
    ['savings.view', 'savings.manual_entry_all', 'savings.configure'],
  ),
  accountController.listApplications,
);
router.get(
  '/account-requests/:id',
  accountIdParam,
  validate,
  requireRolesOrPermission(
    [ROLES.SUPER_ADMIN, ROLES.TREASURER, ROLES.GENERAL_SECRETARY],
    ['savings.view', 'savings.manual_entry_all', 'savings.configure'],
  ),
  accountController.getApplication,
);

// PATCH approve/reject: built-in approver roles only
router.patch(
  '/account-requests/:id/approve',
  accountIdParam,
  approveAccountRules,
  validate,
  requireRoles(ROLES.SUPER_ADMIN, ROLES.TREASURER, ROLES.GENERAL_SECRETARY),
  accountController.approveApplication,
);
router.patch(
  '/account-requests/:id/reject',
  accountIdParam,
  rejectAccountRules,
  validate,
  requireRoles(ROLES.SUPER_ADMIN, ROLES.TREASURER, ROLES.GENERAL_SECRETARY),
  accountController.rejectApplication,
);

export default router;