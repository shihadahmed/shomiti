import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import { requireSiteStatementAccess, requireStaff } from '../middleware/authorize.js';
import * as reportController from '../controllers/report.controller.js';

const router = Router();

router.use(authenticate);
router.get('/site-statement/export', requireSiteStatementAccess, reportController.exportSiteStatement);
router.use(requireStaff);

router.get('/', reportController.getReport);
router.get('/export', reportController.exportReport);

export default router;