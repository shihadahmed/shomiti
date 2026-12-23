import { asyncHandler } from '../utils/asyncHandler.js';
import * as hardDeleteService from '../services/hardDelete.service.js';

export const permanentDelete = asyncHandler(async (req, res) => {
  const { entity, id } = req.params;
  const deleted = await hardDeleteService.hardDeleteEntity(entity, id, req.user, req);
  res.json({ success: true, data: { deleted } });
});

export default { permanentDelete };
