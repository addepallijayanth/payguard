import { describe, expect, it } from 'vitest';
import {
  amountPattern,
  canonicalAmount,
  formatDecimalAmount,
  formatMoney,
  MAX_MAJOR_AMOUNT,
  minorToDecimalString,
  parseAmountToMinor,
} from './money';

/** ICU may use U+2212 (minus) or non-breaking spaces depending on the version: normalise for asserts. */
const norm = (s: string) => s.replace(/−/g, '-').replace(/\s/g, ' ');

describe('formatMoney', () => {
  it('formats INR with Indian digit grouping and the rupee sign (en-IN)', () => {
    expect(norm(formatMoney(25_000_000, 'INR'))).toBe('₹2,50,000.00');
    expect(norm(formatMoney(1_000_000_000, 'INR'))).toBe('₹1,00,00,000.00');
  });

  it('formats USD with en-US grouping', () => {
    expect(norm(formatMoney(500_000, 'USD'))).toBe('$5,000.00');
  });

  it('keeps minor-unit precision', () => {
    expect(norm(formatMoney(125_050, 'INR'))).toBe('₹1,250.50');
    expect(norm(formatMoney(1, 'USD'))).toBe('$0.01');
    expect(norm(formatMoney(0, 'INR'))).toBe('₹0.00');
  });

  it('formats negative balances (system funding accounts may go negative)', () => {
    expect(norm(formatMoney(-125_050, 'INR'))).toBe('-₹1,250.50');
  });

  it('adds an explicit plus sign for signed credits', () => {
    expect(norm(formatMoney(100, 'USD', { signed: true }))).toBe('+$1.00');
  });

  it('renders an em dash for missing or invalid values', () => {
    expect(formatMoney(null, 'INR')).toBe('—');
    expect(formatMoney(undefined, 'INR')).toBe('—');
    expect(formatMoney(Number.NaN, 'INR')).toBe('—');
  });

  it('formats decimal strings from the API without float drift', () => {
    expect(norm(formatDecimalAmount('1250.50', 'INR'))).toBe('₹1,250.50');
    expect(norm(formatDecimalAmount('0.10', 'USD'))).toBe('$0.10');
    expect(norm(formatDecimalAmount('-20.00', 'USD'))).toBe('-$20.00');
  });
});

describe('parseAmountToMinor', () => {
  it.each([
    ['1250.50', 125_050],
    ['1250.5', 125_050],
    ['1250', 125_000],
    ['0.01', 1],
    ['0.1', 10],
    ['2,50,000.00', 25_000_000],
    ['  10  ', 1_000],
    ['1 000.25', 100_025],
  ])('parses %j as %d minor units', (input, expected) => {
    expect(parseAmountToMinor(input, 'INR')).toBe(expected);
  });

  it.each(['', 'abc', '1.234', '12.', '.5', '-5', '+5', '1e3', '1.2.3', 'NaN', '₹100'])('rejects %j', (input) => {
    expect(parseAmountToMinor(input, 'INR')).toBeNull();
  });

  it('accepts zero (the form rejects it separately with a clearer message)', () => {
    expect(parseAmountToMinor('0', 'USD')).toBe(0);
    expect(parseAmountToMinor('0.00', 'USD')).toBe(0);
  });

  it('enforces the single-payment ceiling', () => {
    expect(parseAmountToMinor(String(MAX_MAJOR_AMOUNT), 'INR')).toBe(MAX_MAJOR_AMOUNT * 100);
    expect(parseAmountToMinor(String(MAX_MAJOR_AMOUNT + 1), 'INR')).toBeNull();
  });

  it('never loses precision on large values', () => {
    expect(parseAmountToMinor('99999999.99', 'INR')).toBe(9_999_999_999);
  });
});

describe('minorToDecimalString / canonicalAmount', () => {
  it.each([
    [125_050, '1250.50'],
    [5, '0.05'],
    [0, '0.00'],
    [100, '1.00'],
    [-125_050, '-1250.50'],
  ])('converts %d to %s', (minor, expected) => {
    expect(minorToDecimalString(minor, 'INR')).toBe(expected);
  });

  it('canonicalises user input into the request format', () => {
    expect(canonicalAmount('1,250.5', 'INR')).toBe('1250.50');
    expect(canonicalAmount('42', 'USD')).toBe('42.00');
    expect(canonicalAmount('4.567', 'USD')).toBeNull();
  });

  it('builds a currency-specific amount pattern', () => {
    expect(amountPattern('INR').test('10.25')).toBe(true);
    expect(amountPattern('INR').test('10.255')).toBe(false);
  });
});
