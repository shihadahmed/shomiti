import ApiError from './ApiError.js';

/** Parse a date string into a Dhaka timezone Date.
 * Date-only → noon Dhaka (06:00 UTC next day).
 * Datetime without offset → treated as Dhaka wall time (append +06:00).
 * ISO string with offset → kept as that instant.
 * Invalid values → throw INVALID_PAYMENT_DATE.
 */
export function parseDhakaDateInput(value) {
  if (/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(value)) {
    // Date-only: treat as noon in Dhaka → 06:00 UTC same day
    return new Date(`${value}T12:00:00+06:00`);
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(value)) {
    // Datetime without offset: treat as Dhaka wall time
    return new Date(`${value}+06:00`);
  }
  // Try ISO string with offset
  const date = new Date(value);
  if (!Number.isNaN(date.getTime())) {
    return date;
  }
  throw ApiError.badRequest('Invalid payment date.', 'INVALID_PAYMENT_DATE');
}

/** Format a Date as YYYY-MM-DD using the Dhaka calendar. */
export function dhakaCalendarDate(date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const get = (type) => Number(parts.find((part) => part.type === type)?.value);
  return `${get('year')}-${String(get('month')).padStart(2, '0')}-${String(get('day')).padStart(2, '0')}`;
}