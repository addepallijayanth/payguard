/**
 * Money helpers. The API carries money as integer minor units (`amountMinor`) plus a decimal string
 * (`amount`); requests send `amount` as a decimal string. Floats are never used for arithmetic here:
 * parsing is string based, and division by the exponent only happens for display formatting.
 */
export const SUPPORTED_CURRENCIES = ['INR', 'USD', 'EUR', 'GBP'] as const;
export type SupportedCurrency = (typeof SUPPORTED_CURRENCIES)[number];

interface CurrencyMeta {
  locale: string;
  exponent: number;
  name: string;
  symbol: string;
}

const CURRENCY_META: Record<SupportedCurrency, CurrencyMeta> = {
  INR: { locale: 'en-IN', exponent: 2, name: 'Indian rupee', symbol: '₹' },
  USD: { locale: 'en-US', exponent: 2, name: 'US dollar', symbol: '$' },
  EUR: { locale: 'en-IE', exponent: 2, name: 'Euro', symbol: '€' },
  GBP: { locale: 'en-GB', exponent: 2, name: 'Pound sterling', symbol: '£' },
};

const FALLBACK_META: CurrencyMeta = { locale: 'en-US', exponent: 2, name: '', symbol: '' };

/** Largest amount (in major units) the UI accepts in a single payment. */
export const MAX_MAJOR_AMOUNT = 100_000_000;

function meta(currency: string): CurrencyMeta {
  return (CURRENCY_META as Record<string, CurrencyMeta | undefined>)[currency] ?? FALLBACK_META;
}

export function isSupportedCurrency(value: string): value is SupportedCurrency {
  return (SUPPORTED_CURRENCIES as readonly string[]).includes(value);
}

export function currencyExponent(currency: string): number {
  return meta(currency).exponent;
}

export function currencyLocale(currency: string): string {
  return meta(currency).locale;
}

export function currencyName(currency: string): string {
  return meta(currency).name || currency;
}

export function currencySymbol(currency: string): string {
  return meta(currency).symbol || currency;
}

const formatterCache = new Map<string, Intl.NumberFormat>();

function formatter(currency: string, options: Intl.NumberFormatOptions, key: string): Intl.NumberFormat {
  const cacheKey = `${currency}|${key}`;
  let f = formatterCache.get(cacheKey);
  if (!f) {
    const m = meta(currency);
    try {
      f = new Intl.NumberFormat(m.locale, { style: 'currency', currency, ...options });
    } catch {
      // Invalid ISO code: format as a plain number and let the caller append the code.
      f = new Intl.NumberFormat(m.locale, { minimumFractionDigits: m.exponent, maximumFractionDigits: m.exponent });
    }
    formatterCache.set(cacheKey, f);
  }
  return f;
}

export interface FormatMoneyOptions {
  /** Show "+" for positive values (useful for credits). */
  signed?: boolean;
  /** Compact notation, e.g. ₹9.9L or $1.2M (KPI tiles). */
  compact?: boolean;
  /** Hide the fraction digits when they are zero. */
  trimZeroFraction?: boolean;
}

/**
 * Format minor units for display, using en-IN for INR (₹2,50,000.00) and en-US for USD ($5,000.00).
 */
export function formatMoney(
  minor: number | null | undefined,
  currency: string,
  options: FormatMoneyOptions = {},
): string {
  if (minor === null || minor === undefined || !Number.isFinite(minor)) return '—';
  const { exponent } = meta(currency);
  const major = minor / 10 ** exponent;
  const fraction = options.trimZeroFraction && Number.isInteger(major) ? 0 : exponent;
  const intlOptions: Intl.NumberFormatOptions = options.compact
    ? { notation: 'compact', maximumFractionDigits: 1 }
    : { minimumFractionDigits: fraction, maximumFractionDigits: exponent };
  if (options.signed) intlOptions.signDisplay = 'exceptZero';
  const key = `${options.compact ? 'c' : 'n'}${fraction}${options.signed ? 's' : ''}`;
  const text = formatter(currency, intlOptions, key).format(major);
  // A malformed currency code falls back to a plain number, so append the code for clarity.
  return /^[A-Z]{3}$/.test(currency) ? text : `${text} ${currency}`;
}

/** Format a decimal string such as "1250.50" (as returned by the API) without float arithmetic errors. */
export function formatDecimalAmount(amount: string | null | undefined, currency: string): string {
  if (amount === null || amount === undefined) return '—';
  const trimmed = amount.trim();
  const negative = trimmed.startsWith('-');
  const minor = parseAmountToMinor(negative ? trimmed.slice(1) : trimmed, currency);
  if (minor === null) return `${amount} ${currency}`;
  return formatMoney(negative ? -minor : minor, currency);
}

/** Regular expression for a valid amount in the given currency (no sign, optional decimals). */
export function amountPattern(currency: string): RegExp {
  const exponent = currencyExponent(currency);
  return exponent === 0 ? /^\d+$/ : new RegExp(`^\\d+(\\.\\d{1,${exponent}})?$`);
}

/** Remove grouping separators and whitespace typed by users, e.g. "2,50,000.00" -> "250000.00". */
export function normalizeAmountInput(input: string): string {
  return input.replace(/[\s,_]/g, '');
}

/**
 * Parse a user-entered decimal amount into integer minor units.
 * Returns `null` when the input is not a valid amount for the currency
 * (wrong format, too many decimals, negative, or above {@link MAX_MAJOR_AMOUNT}).
 */
export function parseAmountToMinor(input: string, currency: string): number | null {
  if (typeof input !== 'string') return null;
  const normalized = normalizeAmountInput(input);
  if (normalized === '' || !amountPattern(currency).test(normalized)) return null;
  const exponent = currencyExponent(currency);
  const [whole, fraction = ''] = normalized.split('.');
  const wholeNumber = Number(whole);
  if (!Number.isSafeInteger(wholeNumber) || wholeNumber > MAX_MAJOR_AMOUNT) return null;
  const fractionDigits = fraction.padEnd(exponent, '0').slice(0, exponent);
  const minor = wholeNumber * 10 ** exponent + (fractionDigits ? Number(fractionDigits) : 0);
  return Number.isSafeInteger(minor) ? minor : null;
}

/** Convert minor units to the canonical decimal string used in requests, e.g. 125050 -> "1250.50". */
export function minorToDecimalString(minor: number, currency: string): string {
  const exponent = currencyExponent(currency);
  const negative = minor < 0;
  const digits = Math.abs(Math.trunc(minor)).toString();
  if (exponent === 0) return `${negative ? '-' : ''}${digits}`;
  const padded = digits.padStart(exponent + 1, '0');
  const whole = padded.slice(0, padded.length - exponent);
  const fraction = padded.slice(padded.length - exponent);
  return `${negative ? '-' : ''}${whole}.${fraction}`;
}

/** Canonicalise a user-entered amount into the request format ("1,250.5" -> "1250.50"). */
export function canonicalAmount(input: string, currency: string): string | null {
  const minor = parseAmountToMinor(input, currency);
  return minor === null ? null : minorToDecimalString(minor, currency);
}
