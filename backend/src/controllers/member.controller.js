import { asyncHandler } from '../utils/asyncHandler.js';
import * as memberService from '../services/member.service.js';
import * as savingsService from '../services/savings.service.js';

/** GET /api/members — searchable, paginated member registry. */
export const listMembers = asyncHandler(async (req, res) => {
  const result = await memberService.listMembers(req.query, req.user);
  res.json({ success: true, data: result });
});

/** GET /api/members/options — compact list for member pickers. */
export const memberOptions = asyncHandler(async (req, res) => {
  const items = await memberService.getMemberOptions(req.query);
  res.json({ success: true, data: { items } });
});

/** GET /api/members/:id — profile, accounts and recent transactions. */
export const getMember = asyncHandler(async (req, res) => {
  const result = await memberService.getMemberById(req.params.id, req.user);
  res.json({ success: true, data: result });
});

/** POST /api/members */
export const createMember = asyncHandler(async (req, res) => {
  const result = await memberService.createMember(req.body, req.user, req);
  res.status(201).json({
    success: true,
    data: result,
    message: 'Member created successfully.',
  });
});

/** PATCH /api/members/:id */
export const updateMember = asyncHandler(async (req, res) => {
  const member = await memberService.updateMember(req.params.id, req.body, req.user, req);
  res.json({ success: true, data: { member }, message: 'Member updated successfully.' });
});

/** DELETE /api/members/:id — soft deactivate, history is retained. */
export const deleteMember = asyncHandler(async (req, res) => {
  const member = await memberService.deactivateMember(req.params.id, req.user, req);
  res.json({ success: true, data: { member }, message: 'Member deactivated successfully.' });
});

/** GET /api/members/:id/transactions */
export const getMemberTransactions = asyncHandler(async (req, res) => {
  const result = await memberService.getMemberTransactions(req.params.id, req.query, req.user);
  res.json({ success: true, data: result });
});

/** GET /api/members/:id/payments — payment history for the member profile. */
export const getMemberPayments = asyncHandler(async (req, res) => {
  const result = await savingsService.listMemberPayments(req.params.id, req.query, req.user);
  res.json({ success: true, data: result });
});

/** POST /api/members/:id/photo */
export const uploadPhoto = asyncHandler(async (req, res) => {
  const member = await memberService.setMemberPhoto(req.params.id, req.file, req.user, req);
  res.json({ success: true, data: { member }, message: 'Member photo updated.' });
});

/** GET /api/members/:id/photo */
export const downloadPhoto = asyncHandler(async (req, res) => {
  const photo = await memberService.getMemberPhoto(req.params.id);
  // Redirect to Cloudinary URL
  return res.redirect(photo.url);
});

/** PATCH /api/members/:id/role — assign or change member's role */
export const updateMemberRole = asyncHandler(async (req, res) => {
  const { role } = req.body;
  const result = await memberService.updateMemberRole(req.params.id, role, req.user, req);
  res.json({ success: true, data: result, message: 'Member role updated successfully.' });
});

/** PATCH /api/members/:id/account-status — enable or disable portal access */
export const updateMemberAccountStatus = asyncHandler(async (req, res) => {
  const result = await memberService.updateMemberAccountStatus(
    req.params.id,
    req.body.isActive,
    req.user,
    req,
  );
  res.json({ success: true, data: result, message: 'Member portal access updated successfully.' });
});

/** POST /api/members/:id/reset-password-email — send a password setup email */
export const sendMemberPasswordResetEmail = asyncHandler(async (req, res) => {
  const result = await memberService.sendMemberPasswordResetEmail(req.params.id, req.user, req);
  res.json({ success: true, data: result, message: 'Password reset email sent.' });
});

/** POST /api/members/:id/reset-password — issue a temporary password */
export const resetMemberPassword = asyncHandler(async (req, res) => {
  const result = await memberService.resetMemberPassword(req.params.id, req.user, req);
  res.json({ success: true, data: result, message: 'Temporary password generated.' });
});

export default {
  listMembers,
  memberOptions,
  getMember,
  createMember,
  updateMember,
  deleteMember,
  getMemberTransactions,
  uploadPhoto,
  downloadPhoto,
  updateMemberRole,
  updateMemberAccountStatus,
  sendMemberPasswordResetEmail,
  resetMemberPassword,
};
