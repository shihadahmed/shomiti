import './helpers/test-env.js';
import { test } from 'node:test';
import assert from 'node:assert';
import { parseDhakaDateInput, dhakaCalendarDate } from '../src/utils/dhaka-date.js';

test('date-only values become noon Dhaka', () => {
  const date = parseDhakaDateInput('2025-11-18');
  assert.equal(date.toISOString(), '2025-11-18T06:00:00.000Z');
});

test('datetime without an offset is Dhaka wall time', () => {
  const date = parseDhakaDateInput('2025-11-18T10:30');
  assert.equal(date.toISOString(), '2025-11-18T04:30:00.000Z');
});

test('ISO strings with an offset are kept as that instant', () => {
  const date = parseDhakaDateInput('2025-11-18T04:30:00.000Z');
  assert.equal(date.toISOString(), '2025-11-18T04:30:00.000Z');
});

test('invalid values are rejected with INVALID_PAYMENT_DATE', () => {
  assert.throws(
    () => parseDhakaDateInput('18/11/2025'),
    (error) => error.code === 'INVALID_PAYMENT_DATE',
  );
});

test('dhakaCalendarDate uses the Dhaka calendar day', () => {
  assert.equal(
    dhakaCalendarDate(new Date('2025-11-18T20:00:00.000Z')),
    '2025-11-19',
  );
});