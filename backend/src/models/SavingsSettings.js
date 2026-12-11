import mongoose from 'mongoose';
import { BUSINESS_RULES } from '../config/constants.js';

const savingsSettingsSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      default: 'global',
      unique: true,
      immutable: true,
    },
    monthlyPrincipalPaisa: {
      type: Number,
      required: true,
      min: 1,
      default: BUSINESS_RULES.MONTHLY_PRINCIPAL_PAISA,
      validate: { validator: Number.isInteger, message: 'Principal must be integer paisa' },
    },
    halfYearlyPrincipalPaisa: {
      type: Number,
      required: true,
      min: 1,
      default: BUSINESS_RULES.HALF_YEARLY_PRINCIPAL_PAISA,
      validate: { validator: Number.isInteger, message: 'Principal must be integer paisa' },
    },
    monthlyDueDay: {
      type: Number,
      required: true,
      min: 1,
      max: 28,
      default: BUSINESS_RULES.MONTHLY_DUE_DAY,
      validate: { validator: Number.isInteger, message: 'Due day must be a whole number' },
    },
    lateFeePercent: {
      type: Number,
      required: true,
      min: 0,
      max: 100,
      default: BUSINESS_RULES.LATE_FEE_PERCENT,
    },
    savingsStartPeriod: {
      type: String,
      default: null,
      match: [/^\d{4}-(0[1-9]|1[0-2])$/, 'Start period must use YYYY-MM'],
    },
    savingsStartConfiguredAt: { type: Date, default: null },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
  },
);

savingsSettingsSchema.virtual('monthlyPrincipal').get(function monthlyPrincipal() {
  return Math.round(this.monthlyPrincipalPaisa || 0) / 100;
});

savingsSettingsSchema.virtual('halfYearlyPrincipal').get(function halfYearlyPrincipal() {
  return Math.round(this.halfYearlyPrincipalPaisa || 0) / 100;
});

export default mongoose.models.SavingsSettings
  || mongoose.model('SavingsSettings', savingsSettingsSchema);
