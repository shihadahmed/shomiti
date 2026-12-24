import mongoose from 'mongoose';
import softDeletePlugin from './plugins/softDelete.js';

const savingsReminderSchema = new mongoose.Schema(
  {
    member: { type: mongoose.Schema.Types.ObjectId, ref: 'Member', required: true, index: true },
    reminderDate: { type: String, required: true },
    unpaidCount: { type: Number, required: true, min: 0 },
    totalPaisa: { type: Number, required: true, min: 0 },
    status: {
      type: String,
      enum: ['processing', 'sent', 'failed', 'skipped'],
      default: 'processing',
    },
    channels: {
      inApp: { type: String, enum: ['sent', 'skipped', 'failed'], default: 'skipped' },
      email: { type: String, enum: ['sent', 'skipped', 'failed'], default: 'skipped' },
      sms: { type: String, enum: ['sent', 'skipped', 'failed'], default: 'skipped' },
    },
    errors: { type: [String], default: [] },
    sentAt: Date,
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

savingsReminderSchema.index({ member: 1, reminderDate: 1 }, { unique: true });

savingsReminderSchema.plugin(softDeletePlugin);

export default mongoose.models.SavingsReminder
  || mongoose.model('SavingsReminder', savingsReminderSchema);
