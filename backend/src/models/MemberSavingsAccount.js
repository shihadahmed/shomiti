import mongoose from 'mongoose';
import { MEMBER_SAVINGS_ACCOUNT_STATUS, MEMBER_SAVINGS_ACCOUNT_STATUS_VALUES } from '../config/constants.js';
import softDeletePlugin from './plugins/softDelete.js';

const memberSavingsAccountSchema = new mongoose.Schema(
  {
    member: { type: mongoose.Schema.Types.ObjectId, ref: 'Member', required: true, index: true },
    accountNumber: { type: Number, required: true, min: 1 },
    startPeriod: { type: String, required: true, trim: true },
    note: { type: String, trim: true, maxlength: 500 },
    status: {
      type: String,
      enum: MEMBER_SAVINGS_ACCOUNT_STATUS_VALUES,
      default: MEMBER_SAVINGS_ACCOUNT_STATUS.PENDING,
      index: true,
    },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reviewedAt: Date,
    rejectionReason: { type: String, trim: true, maxlength: 500 },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
  },
);

memberSavingsAccountSchema.index({ member: 1, accountNumber: 1 }, { unique: true });
memberSavingsAccountSchema.index({ member: 1, status: 1 });

memberSavingsAccountSchema.virtual('periodLabel').get(function periodLabel() {
  if (!this.startPeriod) return '';
  const [year, month] = String(this.startPeriod).split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, 1));
  return date.toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
});

memberSavingsAccountSchema.virtual('periodLabelBn').get(function periodLabelBn() {
  if (!this.startPeriod) return '';
  const [year, month] = String(this.startPeriod).split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, 1));
  return date.toLocaleString('bn-BD', { month: 'long', year: 'numeric', timeZone: 'UTC' });
});

memberSavingsAccountSchema.plugin(softDeletePlugin);

export default mongoose.models.MemberSavingsAccount
  || mongoose.model('MemberSavingsAccount', memberSavingsAccountSchema);