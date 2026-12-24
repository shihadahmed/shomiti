/**
 * Shared paisa <-> BDT formatting helpers.
 *
 * All monetary values are stored and transported in **paisa** (integer) by the
 * backend/API. Display always converts to BDT (divide by 100) and formats with
 * Indian (lakh) grouping and the Taka symbol:
 *
 *   1000000 paisa -> "৳10,00,000"   (৳10,00,000)
 *   120000  paisa -> "৳1,20,000"    (৳1,20,000)
 *   10000   paisa -> "৳100"         (৳100)
 *   0       paisa -> "৳0"
 *
 * Compact notation (for tight summary cards / badges) uses K / M suffixes and
 * carries the exact full amount on a `title` attribute for hover tooltips:
 *
 *   1000000 paisa -> value "৳10L", title "৳10,00,000"
 *   120000  paisa -> value "৳120K", title "৳1,20,000"
 */

const PAISA_PER_BDT = 100;

/** Convert paisa (int) to BDT (float). Non-numeric values treat as 0. */
function toBDT(paisa) {
  return Number(paisa || 0) / PAISA_PER_BDT;
}

/** Convert BDT (float) to paisa (int), rounded. Non-numeric values treat as 0. */
function toPaisa(bdt) {
  return Math.round(Number(bdt || 0) * PAISA_PER_BDT);
}

/**
 * Format a BDT value with Indian (lakh) grouping, Western digits, and the Taka
 * symbol as a prefix. No forced decimals (whole amounts show without cents).
 *
 * @param {number} bdt - Amount in BDT.
 * @param {object} [opts]
 * @param {boolean} [opts.showSymbol=true] - Prepend the ৳ symbol.
 * @param {number} [opts.minimumFractionDigits=0]
 * @param {number} [opts.maximumFractionDigits=2]
 * @returns {string}
 */
function formatBDT(bdt, opts = {}) {
  const {
    showSymbol = true,
    minimumFractionDigits = 0,
    maximumFractionDigits = 2,
  } = opts;

  const value = Number(bdt || 0);
  if (!Number.isFinite(value)) {
    return showSymbol ? '৳0' : '0';
  }

  const parts = new Intl.NumberFormat('en-IN', {
    useGrouping: true,
    minimumFractionDigits,
    maximumFractionDigits,
  }).formatToParts(value);

  const numberString = parts.map((p) => p.value).join('');
  return showSymbol ? `৳${numberString}` : numberString;
}

/**
 * Format a paisa value as a full BDT amount (canonical display formatter).
 * This is the single `formatMoney` every caller should use.
 *
 * @param {number} paisa - Amount in paisa.
 * @param {object} [opts] - See formatBDT options.
 * @returns {string}
 */
function formatMoney(paisa, opts = {}) {
  return formatBDT(toBDT(paisa), opts);
}

/**
 * Compact formatting for tight summary cards / badges.
 *
 * @param {number} paisa - Amount in paisa.
 * @param {object} [opts]
 * @param {boolean} [opts.showSymbol=false] - Compact badges usually omit the symbol.
 * @returns {{ value: string, title: string }} - `value` is compact (e.g. "১০ লা"/"120K"),
 *   `title` is the exact full amount (e.g. "৳10,00,000").
 */
function formatCompact(paisa, opts = {}) {
  const { showSymbol = false } = opts;
  const value = Number(paisa || 0);
  if (!Number.isFinite(value)) {
    return { value: showSymbol ? '৳0' : '0', title: showSymbol ? '৳0' : '0' };
  }

  const bdt = value / PAISA_PER_BDT;

  const compact = new Intl.NumberFormat('en-US', {
    notation: 'compact',
    compactDisplay: 'short',
    maximumFractionDigits: 1,
  }).format(bdt);

  const full = formatBDT(bdt, { showSymbol: true, minimumFractionDigits: 0, maximumFractionDigits: 2 });

  return {
    value: showSymbol ? `৳${compact}` : compact,
    title: full,
  };
}

/**
 * Convenience helper for StatCard-like components that need a compact value
 * with the exact full amount exposed on a `title` attribute.
 *
 * @param {number} paisa - Amount in paisa.
 * @param {object} [opts] - See formatCompact options.
 * @returns {{ value: string, title: string }}
 */
function amountWithTitle(paisa, opts = {}) {
  return formatCompact(paisa, opts);
}

module.exports = {
  toBDT,
  toPaisa,
  formatBDT,
  formatMoney,
  formatCompact,
  amountWithTitle,
};
