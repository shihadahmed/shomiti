import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import { requireRoles, requirePermission } from '../middleware/authorize.js';
import { ROLES } from '../config/constants.js';
import * as auditController from '../controllers/audit.controller.js';

const router = Router();

// All audit routes require authentication
router.use(authenticate);

// GET /api/audit - View audit logs
// - super_admin, president, and users with 'reports.audit_logs' permission can view all
// - Other authenticated users can only view their own activities
router.get('/', auditController.list);

export default router;