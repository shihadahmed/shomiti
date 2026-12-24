import ApiError from './ApiError.js';
import Member from '../models/Member.js';
import SavingsAccount from '../models/SavingsAccount.js';
import MemberSavingsAccount from '../models/MemberSavingsAccount.js';
import Payment from '../models/Payment.js';
import SavingsTransaction from '../models/SavingsTransaction.js';
import SavingsDue from '../models/SavingsDue.js';

/** Registry of the six root entities that support soft delete/restore. */
export const RECORD_ENTITIES = Object.freeze({
  members: Object.freeze({
    model: Member,
    modelName: 'Member',
    singular: 'member',
    notFoundCode: 'MEMBER_NOT_FOUND',
  }),
  'savings-accounts': Object.freeze({
    model: SavingsAccount,
    modelName: 'SavingsAccount',
    singular: 'savings_account',
    notFoundCode: 'SAVINGS_ACCOUNT_NOT_FOUND',
  }),
  'member-savings-accounts': Object.freeze({
    model: MemberSavingsAccount,
    modelName: 'MemberSavingsAccount',
    singular: 'member_savings_account',
    notFoundCode: 'MEMBER_SAVINGS_ACCOUNT_NOT_FOUND',
  }),
  payments: Object.freeze({
    model: Payment,
    modelName: 'Payment',
    singular: 'payment',
    notFoundCode: 'PAYMENT_NOT_FOUND',
  }),
  'savings-transactions': Object.freeze({
    model: SavingsTransaction,
    modelName: 'SavingsTransaction',
    singular: 'savings_transaction',
    notFoundCode: 'SAVINGS_TRANSACTION_NOT_FOUND',
  }),
  'savings-dues': Object.freeze({
    model: SavingsDue,
    modelName: 'SavingsDue',
    singular: 'savings_due',
    notFoundCode: 'SAVINGS_DUE_NOT_FOUND',
  }),
});

export function getRecordEntity(entity) {
  const config = RECORD_ENTITIES[entity];
  if (!config) {
    throw ApiError.badRequest(`Unknown delete entity: ${String(entity)}`, 'INVALID_DELETE_ENTITY');
  }
  return config;
}
