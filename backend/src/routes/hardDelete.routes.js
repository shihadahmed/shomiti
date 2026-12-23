import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import { requireRoles } from '../middleware/authorize.js';
import { ROLES } from '../config/constants.js';
import * as hardDeleteController from '../controllers/hardDelete.controller.js';

const router = Router();

router.use(authenticate, requireRoles(ROLES.SUPER_ADMIN));
router.delete('/:entity/:id', hardDeleteController.permanentDelete);

export default router;
