import mongoose from 'mongoose';
import { MEMBER_STATUS, MEMBER_STATUS_VALUES } from '../config/constants.js';
import softDeletePlugin from './plugins/softDelete.js';

const addressSchema = new mongoose.Schema(
  {
    village: { type: String, trim: true, maxlength: 120 },
    postOffice: { type: String, trim: true, maxlength: 120 },
    upazila: { type: String, trim: true, maxlength: 120 },
    district: { type: String, trim: true, maxlength: 120 },
    // Additional fields for present/permanent address as free text
    fullAddress: { type: String, trim: true, maxlength: 500 },
  },
  { _id: false },
);

const nomineeSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    relation: { type: String, required: true, trim: true, maxlength: 60 },
    fatherHusbandName: { type: String, trim: true, maxlength: 160 },
    nid: { type: String, required: true, trim: true, maxlength: 30 },
    dateOfBirth: Date,
    phone: { type: String, trim: true, maxlength: 20 },
    address: { type: addressSchema, default: () => ({}) },
    percentage: { type: Number, required: true, min: 0, max: 100 },
    // Cloudinary URLs for nominee photo and NID document
    photo: { type: String, trim: true },
    nidDocument: { type: String, trim: true },
  },
  { _id: true },
);

const memberSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    fullName: { type: String, required: true, trim: true, maxlength: 160 },
    fullNameBn: { type: String, trim: true, maxlength: 160 },
    fatherHusbandName: { type: String, trim: true, maxlength: 160 },
    motherName: { type: String, trim: true, maxlength: 160 },
    spouseName: { type: String, trim: true, maxlength: 160 },
    nid: { type: String, required: true, unique: true, trim: true },
    dateOfBirth: Date,
    phone: { type: String, required: true, unique: true, trim: true },
    email: { type: String, trim: true, lowercase: true, sparse: true },
    presentAddress: { type: addressSchema, default: () => ({}) },
    permanentAddress: { type: addressSchema, default: () => ({}) },
    occupation: { type: String, trim: true, maxlength: 120 },
    // Cloudinary URLs for member photo and NID document
    photo: { type: String, trim: true },
    nidDocument: { type: String, trim: true },
    joinDate: { type: Date, default: Date.now },
    status: { type: String, enum: MEMBER_STATUS_VALUES, default: MEMBER_STATUS.ACTIVE, index: true },
    shareCount: { type: Number, default: 1, min: 1 },
    nominees: { type: [nomineeSchema], default: [] },
    notes: { type: String, maxlength: 1000 },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', unique: true, sparse: true },
  },
  {
    timestamps: true,
    toJSON: {
      virtuals: true,
      transform: (_doc, ret) => {
        delete ret.__v;
        return ret;
      },
    },
  },
);

memberSchema.index({ fullName: 'text', code: 'text', phone: 'text', fullNameBn: 'text', email: 'text' });
memberSchema.index({ createdAt: -1 });
memberSchema.index({ status: 1, createdAt: -1 });

memberSchema.virtual('age').get(function age() {
  if (!this.dateOfBirth) return null;
  const diff = Date.now() - new Date(this.dateOfBirth).getTime();
  return Math.floor(diff / (365.25 * 24 * 60 * 60 * 1000));
});

memberSchema.virtual('hasPhoto').get(function hasPhoto() {
  return Boolean(this.photo);
});

memberSchema.virtual('nomineeTotalPercentage').get(function nomineeTotalPercentage() {
  return (this.nominees || []).reduce((sum, n) => sum + (n.percentage || 0), 0);
});

memberSchema.virtual('totalSavings').get(function totalSavings() {
  // This would be populated from SavingsAccount
  return 0;
});

memberSchema.pre('validate', async function validateNominees() {
  const nominees = this.nominees || [];
  if (nominees.length > 0) {
    const total = nominees.reduce((sum, n) => sum + (n.percentage || 0), 0);
    if (total !== 100) {
      throw new Error('Nominee percentages must sum to exactly 100%');
    }
    const dupes = nominees.filter((n, i, arr) => arr.findIndex((x) => x.nid === n.nid) !== i);
    if (dupes.length) {
      throw new Error('Duplicate nominee NIDs are not allowed');
    }
  }
});

memberSchema.plugin(softDeletePlugin);

export default mongoose.models.Member || mongoose.model('Member', memberSchema);