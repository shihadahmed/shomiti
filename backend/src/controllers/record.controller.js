import { asyncHandler } from '../utils/asyncHandler.js';
import * as softDeleteService from '../services/softDelete.service.js';

export const softDelete = asyncHandler(async (req, res) => {
  const { entity, id } = req.params;
  const result = await softDeleteService.softDeleteEntity(entity, id, req.user, req);
  res.json({ success: true, data: result });
});

export default { softDelete };
