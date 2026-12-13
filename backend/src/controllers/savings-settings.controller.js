import { asyncHandler } from '../utils/asyncHandler.js';
import * as settingsService from '../services/savings-settings.service.js';

export const getSettings = asyncHandler(async (req, res) => {
  const year = req.query.year ? Number(req.query.year) : undefined;
  const settings = await settingsService.getSavingsSettings(year);
  res.json({
    success: true,
    data: { settings },
  });
});

export const getSettingsHistory = asyncHandler(async (_req, res) => {
  const history = await settingsService.getSavingsSettingsHistory();
  res.json({
    success: true,
    data: { history },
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

export default { getSettings, getSettingsHistory, updateSettings };