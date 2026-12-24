import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import { requireStaff } from '../middleware/authorize.js';
import * as recordController from '../controllers/record.controller.js';

const router = Router();

router.use(authenticate, requireStaff);

router.delete('/:entity/:id', recordController.softDelete);
router.post('/:entity/:id/restore', recordController.restore);

export default router;
