import { asyncHandler } from '../utils/asyncHandler.js';
import * as settingsService from '../services/savings-settings.service.js';

export const getSettings = asyncHandler(async (_req, res) => {
  const settings = await settingsService.getSavingsSettings();
  res.json({
    success: true,
    data: { settings },
  });
});

export const updateSettings = asyncHandler(async (req, res) => {
  const settings = await settingsService.updateSavingsSettings(
    req.body,
    req.user,
    req,
  );
  res.json({
    success: true,
    data: { settings },
    message: 'Savings settings updated.',
  });
});

export default { getSettings, updateSettings };
