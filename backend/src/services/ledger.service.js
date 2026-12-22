import ChartOfAccounts from '../models/ChartOfAccounts.js';
import { ACCOUNT_CODES } from '../config/constants.js';

const DEFAULT_ACCOUNTS = [
  { code: ACCOUNT_CODES.CASH, name: 'Cash in Hand', nameBn: 'হাতের টাকা', type: 'asset', description: 'Physical cash held by the cooperative' },
  { code: ACCOUNT_CODES.BANK, name: 'Bank Account', nameBn: 'ব্যাংক অ্যাকাউন্ট', type: 'asset', description: 'Bank current/savings accounts' },
  { code: ACCOUNT_CODES.BKASH, name: 'bKash Wallet', nameBn: 'বিকাশ ওয়ালেট', type: 'asset', description: 'bKash mobile money wallet' },
  { code: ACCOUNT_CODES.NAGAD, name: 'Nagad Wallet', nameBn: 'নগদ ওয়ালেট', type: 'asset', description: 'Nagad mobile money wallet' },
  { code: ACCOUNT_CODES.ROCKET, name: 'Rocket Wallet', nameBn: 'রকেট ওয়ালেট', type: 'asset', description: 'Rocket mobile money wallet' },
  { code: ACCOUNT_CODES.MEMBER_SAVINGS_PAYABLE, name: 'Member Savings Payable', nameBn: 'সদস্য সঞ্চয় দেয়', type: 'liability', description: 'Savings deposits owed to members' },
  { code: ACCOUNT_CODES.MEMBER_SHARE_CAPITAL, name: 'Member Share Capital', nameBn: 'সদস্য শেয়ার পুঁজি', type: 'equity', description: 'Share capital contributed by members' },
  { code: ACCOUNT_CODES.GENERAL_FUND, name: 'General Fund', nameBn: 'সাধারণ তহবিল', type: 'equity', description: 'General reserve fund of the cooperative' },
  { code: ACCOUNT_CODES.MEMBERSHIP_FEE_INCOME, name: 'Membership Fee Income', nameBn: 'সদস্য フィー আয়', type: 'income', description: 'Income from membership admission fees' },
  { code: ACCOUNT_CODES.SERVICE_CHARGE_INCOME, name: 'Service Charge Income', nameBn: 'সার্ভিস চার্জ আয়', type: 'income', description: 'Income from service charges and fees' },
  { code: ACCOUNT_CODES.ADMIN_EXPENSE, name: 'Administrative Expenses', nameBn: 'প্রশাসনিক ব্যয়', type: 'expense', description: 'General administrative and operating expenses' },
  { code: ACCOUNT_CODES.INTEREST_EXPENSE, name: 'Interest Expense', nameBn: 'সুদ ব্যয়', type: 'expense', description: 'Interest paid on member savings or borrowings' },
];

export async function ensureChartOfAccounts() {
  for (const account of DEFAULT_ACCOUNTS) {
    await ChartOfAccounts.findOneAndUpdate(
      { code: account.code },
      { $setOnInsert: account },
      { upsert: true, returnDocument: 'after' },
    );
  }
}

export async function getChartOfAccounts() {
  return ChartOfAccounts.find({ isActive: true }).sort({ code: 1 });
}

export async function getAccountByCode(code) {
  return ChartOfAccounts.findOne({ code, isActive: true });
}