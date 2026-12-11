import '../helpers/test-env.js';
import { test, describe } from 'node:test';
import assert from 'node:assert';
import { createExpenseRules, listExpenseRules, submitExpenseRules, approveExpenseRules, rejectExpenseRules, expenseIdParam } from '../../src/validators/expense.validator.js';

describe('expense validator rules', () => {
  test('createExpenseRules is an array with expected length', () => {
    assert(Array.isArray(createExpenseRules));
    // Should have: title, category, amount, payee, paymentMethod, description, expenseDate, voucherNo = 8 rules
    assert.strictEqual(createExpenseRules.length, 8);
  });

  test('listExpenseRules is an array with expected length', () => {
    assert(Array.isArray(listExpenseRules));
    // Should have: page, limit, status, category, search, from, to, expenseDateFrom, expenseDateTo, paymentSource = 10 rules
    assert.strictEqual(listExpenseRules.length, 10);
  });

  test('submitExpenseRules is an array', () => {
    assert(Array.isArray(submitExpenseRules));
    assert.strictEqual(submitExpenseRules.length, 1);
  });

  test('approveExpenseRules is an array', () => {
    assert(Array.isArray(approveExpenseRules));
    assert.strictEqual(approveExpenseRules.length, 2);
  });

  test('rejectExpenseRules is an array', () => {
    assert(Array.isArray(rejectExpenseRules));
    assert.strictEqual(rejectExpenseRules.length, 2);
  });

  test('expenseIdParam is an array', () => {
    assert(Array.isArray(expenseIdParam));
    assert.strictEqual(expenseIdParam.length, 1);
  });

  test('createExpenseRules contains expenseDate validation', () => {
    // Check that the expenseDate rule exists in the array
    const hasExpenseDateRule = createExpenseRules.some(rule => 
      rule.builder && rule.builder.fields && rule.builder.fields.includes('expenseDate')
    );
    assert(hasExpenseDateRule);
  });

  test('createExpenseRules contains voucherNo validation', () => {
    const hasVoucherNoRule = createExpenseRules.some(rule => 
      rule.builder && rule.builder.fields && rule.builder.fields.includes('voucherNo')
    );
    assert(hasVoucherNoRule);
  });

  test('listExpenseRules contains expenseDateFrom validation', () => {
    const hasExpenseDateFromRule = listExpenseRules.some(rule => 
      rule.builder && rule.builder.fields && rule.builder.fields.includes('expenseDateFrom')
    );
    assert(hasExpenseDateFromRule);
  });

  test('listExpenseRules contains expenseDateTo validation', () => {
    const hasExpenseDateToRule = listExpenseRules.some(rule => 
      rule.builder && rule.builder.fields && rule.builder.fields.includes('expenseDateTo')
    );
    assert(hasExpenseDateToRule);
  });

  test('listExpenseRules contains paymentSource validation', () => {
    const hasPaymentSourceRule = listExpenseRules.some(rule => 
      rule.builder && rule.builder.fields && rule.builder.fields.includes('paymentSource')
    );
    assert(hasPaymentSourceRule);
  });
});