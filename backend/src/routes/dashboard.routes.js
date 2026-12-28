import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import { requireStaff } from '../middleware/authorize.js';
import * as dashboardController from '../controllers/dashboard.controller.js';

const router = Router();

// Member dashboard route (any authenticated user with a linked member record, no staff requirement).
// Registered before the staff guard so members are not rejected by requireStaff.
router.get('/my', authenticate, dashboardController.getMemberDashboard);

// Admin/staff dashboard routes
router.use(authenticate, requireStaff);

router.get('/', dashboardController.getDashboard);
router.get('/transactions', dashboardController.getRecentTransactions);
router.get('/approvals', dashboardController.getPendingApprovals);
router.get('/overdue', dashboardController.getOverdueMembers);
router.get('/trend', dashboardController.getMonthlyTrend);

export default router;