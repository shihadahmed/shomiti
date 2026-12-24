import mongoose from 'mongoose';
import { RECORD_ENTITIES } from '../utils/recordEntities.js';

const userEntrySchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    wasActive: { type: Boolean, default: false },
  },
  { _id: false },
);

const affectedSchema = new mongoose.Schema(
  {
    members: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Member' }],
    savingsAccounts: [{ type: mongoose.Schema.Types.ObjectId, ref: 'SavingsAccount' }],
    memberSavingsAccounts: [
      { type: mongoose.Schema.Types.ObjectId, ref: 'MemberSavingsAccount' },
    ],
    savingsTransactions: [
      { type: mongoose.Schema.Types.ObjectId, ref: 'SavingsTransaction' },
    ],
    payments: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Payment' }],
    savingsDues: [{ type: mongoose.Schema.Types.ObjectId, ref: 'SavingsDue' }],
    savingsReminders: [{ type: mongoose.Schema.Types.ObjectId, ref: 'SavingsReminder' }],
    schemeEnrollments: [{ type: mongoose.Schema.Types.ObjectId, ref: 'SchemeEnrollment' }],
    documents: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Document' }],
    approvalRequests: [{ type: mongoose.Schema.Types.ObjectId, ref: 'ApprovalRequest' }],
    notifications: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Notification' }],
    users: { type: [userEntrySchema], default: [] },
  },
  { _id: false },
);

const metaSchema = new mongoose.Schema(
  {
    touchedAccountIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'SavingsAccount' }],
    reconciledDueIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'SavingsDue' }],
    counts: { type: mongoose.Schema.Types.Mixed, default: () => ({}) },
  },
  { _id: false },
);

const deletionBatchSchema = new mongoose.Schema(
  {
    entity: {
      type: String,
      enum: Object.keys(RECORD_ENTITIES),
      required: true,
      index: true,
    },
    rootModel: { type: String, required: true },
    rootId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    actorRole: { type: String, required: true },
    status: {
      type: String,
      enum: ['deleted', 'restored', 'purged'],
      default: 'deleted',
      index: true,
    },
    deletedAt: { type: Date, default: null },
    restoredAt: { type: Date, default: null },
    restoredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    purgedAt: { type: Date, default: null },
    purgedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    affected: { type: affectedSchema, default: () => ({}) },
    meta: { type: metaSchema, default: () => ({}) },
  },
  { timestamps: true },
);

deletionBatchSchema.index({ entity: 1, status: 1 });
deletionBatchSchema.index({ rootId: 1, status: 1 });

export default mongoose.models.DeletionBatch
  || mongoose.model('DeletionBatch', deletionBatchSchema);
