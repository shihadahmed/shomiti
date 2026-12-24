import Member from '../../models/Member.js';
import User from '../../models/User.js';
import SavingsAccount from '../../models/SavingsAccount.js';
import MemberSavingsAccount from '../../models/MemberSavingsAccount.js';
import SavingsTransaction from '../../models/SavingsTransaction.js';
import Payment from '../../models/Payment.js';
import SavingsDue from '../../models/SavingsDue.js';
import SavingsReminder from '../../models/SavingsReminder.js';
import SchemeEnrollment from '../../models/SchemeEnrollment.js';
import Document from '../../models/Document.js';
import ApprovalRequest from '../../models/ApprovalRequest.js';
import Notification from '../../models/Notification.js';
import { withDeleted } from '../../utils/softDeleteScope.js';

/**
 * Ordered registry of the document collections that can be tagged by a
 * `DeletionBatch`. `core` collections must have every affected id present
 * among the batch-tagged docs for a restore to proceed.
 */
export const BATCH_DOC_COLLECTIONS = Object.freeze([
  { key: 'members', affectedKey: 'members', model: Member, core: true },
  { key: 'savingsAccounts', affectedKey: 'savingsAccounts', model: SavingsAccount, core: true },
  {
    key: 'memberSavingsAccounts',
    affectedKey: 'memberSavingsAccounts',
    model: MemberSavingsAccount,
    core: true,
  },
  {
    key: 'savingsTransactions',
    affectedKey: 'savingsTransactions',
    model: SavingsTransaction,
    core: true,
  },
  { key: 'payments', affectedKey: 'payments', model: Payment, core: true },
  { key: 'savingsDues', affectedKey: 'savingsDues', model: SavingsDue, core: true },
  { key: 'savingsReminders', affectedKey: 'savingsReminders', model: SavingsReminder, core: false },
  {
    key: 'schemeEnrollments',
    affectedKey: 'schemeEnrollments',
    model: SchemeEnrollment,
    core: false,
  },
  { key: 'documents', affectedKey: 'documents', model: Document, core: false },
  {
    key: 'approvalRequests',
    affectedKey: 'approvalRequests',
    model: ApprovalRequest,
    core: false,
  },
  { key: 'notifications', affectedKey: 'notifications', model: Notification, core: false },
]);

/**
 * Load every doc tagged by a `DeletionBatch` (via `withDeleted` so soft-deleted
 * docs are readable) and cross-check the batch's `affected` id lists.
 *
 * Returns { docs, users, missingCoreIds, missingUserIds }.
 */
export async function loadBatchDocuments(batch, session) {
  const docs = {};
  const missingCoreIds = [];
  for (const { key, affectedKey, model, core } of BATCH_DOC_COLLECTIONS) {
    const tagged = await model.find(
      { deletionBatch: batch._id },
      null,
      { ...withDeleted(), session },
    );
    docs[key] = tagged;
    if (core) {
      const taggedIds = new Set(tagged.map((d) => String(d._id)));
      const affectedIds = Array.isArray(batch.affected && batch.affected[affectedKey])
        ? batch.affected[affectedKey]
        : [];
      for (const id of affectedIds) {
        if (!taggedIds.has(String(id))) missingCoreIds.push(String(id));
      }
    }
  }

  const users = [];
  const missingUserIds = [];
  for (const { user, wasActive } of Array.isArray(batch.affected && batch.affected.users)
    ? batch.affected.users
    : []) {
    const doc = await User.findById(user).session(session);
    if (!doc) {
      missingUserIds.push(String(user));
    } else {
      users.push({ doc, wasActive: wasActive === true });
    }
  }

  return { docs, users, missingCoreIds, missingUserIds };
}
