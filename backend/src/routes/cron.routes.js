import { Router } from 'express';
import * as cronController from '../controllers/cron.controller.js';

const router = Router();

// Cron endpoints - no authentication required, protected by CRON_SECRET
// Support both POST and GET for flexibility with external schedulers (cPanel, cron-job.org)
router.post('/run-savings-cycle', cronController.runSavingsCycle);
router.get('/run-savings-cycle', cronController.runSavingsCycleGet);

export default router;