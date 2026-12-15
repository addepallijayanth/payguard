import { describe, expect, it } from 'vitest';
import {
  createSendMoneySchema,
  EMPTY_SEND_MONEY,
  isValidIp,
  toCreatePaymentRequest,
  type PayeeSnapshot,
  type SendMoneyFormValues,
} from './sendMoneySchema';

// Seed accounts (V2__seed_demo_data.sql): Sanidhya Sharma's PG-000-01-IN / PG-000-01-US, Swiggy Instamart
// PGM-000-01-IN and Microsoft Store's USD account PGM-000-11-US.
const SANIDHYA_INR = 'a1000000-0000-4000-8000-000000000001';
const SANIDHYA_USD = 'a1000000-0000-4000-8000-000000000101';
const SWIGGY_INSTAMART = 'b1000000-0000-4000-8000-000000000001';
const MICROSOFT_STORE_USD = 'b1000000-0000-4000-8000-000000000111';

const CURRENCIES: Record<string, string> = { [SANIDHYA_INR]: 'INR', [SANIDHYA_USD]: 'USD' };

function schemaWith(payee: PayeeSnapshot | null = null) {
  return createSendMoneySchema(() => ({ accountCurrency: (id) => CURRENCIES[id], payee }));
}

const valid: SendMoneyFormValues = {
  ...EMPTY_SEND_MONEY,
  fromAccountId: SANIDHYA_INR,
  toAccountId: SWIGGY_INSTAMART,
  amount: '1250.50',
  description: 'Groceries',
};

function errorsOf(values: SendMoneyFormValues, payee: PayeeSnapshot | null = null): Record<string, string> {
  const result = schemaWith(payee).safeParse(values);
  if (result.success) return {};
  const errors: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const key = issue.path.join('.');
    if (!errors[key]) errors[key] = issue.message;
  }
  return errors;
}

describe('send money validation', () => {
  it('accepts a valid INR payment to a merchant', () => {
    expect(errorsOf(valid, { id: SWIGGY_INSTAMART, currency: 'INR', status: 'ACTIVE' })).toEqual({});
  });

  it('requires a source account, a payee and an amount', () => {
    const errors = errorsOf({ ...EMPTY_SEND_MONEY });
    expect(errors.fromAccountId).toMatch(/account to pay from/i);
    expect(errors.toAccountId).toMatch(/payee/i);
    expect(errors.amount).toMatch(/enter an amount/i);
  });

  it.each(['12.345', 'abc', '1.2.3', '-10', '1e5'])('rejects the malformed amount %j', (amount) => {
    expect(errorsOf({ ...valid, amount }).amount).toMatch(/1250\.50|decimal/i);
  });

  it('rejects a zero amount', () => {
    expect(errorsOf({ ...valid, amount: '0.00' }).amount).toMatch(/greater than zero/i);
  });

  it('accepts amounts typed with Indian digit grouping', () => {
    expect(errorsOf({ ...valid, amount: '2,50,000.00' })).toEqual({});
  });

  it('rejects amounts above the single-payment maximum', () => {
    expect(errorsOf({ ...valid, amount: '100000001' }).amount).toMatch(/maximum/i);
  });

  it('rejects paying the account you are paying from', () => {
    expect(errorsOf({ ...valid, toAccountId: SANIDHYA_INR }).toAccountId).toMatch(/cannot pay the account/i);
  });

  it('rejects a payee that holds another currency (no FX)', () => {
    const errors = errorsOf({ ...valid, toAccountId: MICROSOFT_STORE_USD }, { id: MICROSOFT_STORE_USD, currency: 'USD', status: 'ACTIVE' });
    expect(errors.toAccountId).toMatch(/holds USD/);
  });

  it('accepts the same payee when paying from an account in its currency', () => {
    const errors = errorsOf(
      { ...valid, fromAccountId: SANIDHYA_USD, toAccountId: MICROSOFT_STORE_USD, amount: '49.99' },
      { id: MICROSOFT_STORE_USD, currency: 'USD', status: 'ACTIVE' },
    );
    expect(errors).toEqual({});
  });

  it('rejects inactive payees', () => {
    expect(errorsOf(valid, { id: SWIGGY_INSTAMART, currency: 'INR', status: 'FROZEN' }).toAccountId).toMatch(/not active/i);
  });

  it('validates the optional demo device context', () => {
    const errors = errorsOf({ ...valid, country: 'IND', ipAddress: '999.1.1.1', deviceId: 'bad id with spaces' });
    expect(errors.country).toMatch(/2-letter/);
    expect(errors.ipAddress).toMatch(/IPv4 or IPv6/);
    expect(errors.deviceId).toBeDefined();
  });

  it('limits the description to 140 characters', () => {
    expect(errorsOf({ ...valid, description: 'x'.repeat(141) }).description).toMatch(/140/);
  });
});

describe('isValidIp', () => {
  it.each(['49.36.10.20', '10.0.0.1', '255.255.255.255', '::1', '2001:db8::8a2e:370:7334'])('accepts %s', (ip) => {
    expect(isValidIp(ip)).toBe(true);
  });

  it.each(['256.1.1.1', '1.2.3', 'abc', '1::2::3', '01.2.3.4.5'])('rejects %s', (ip) => {
    expect(isValidIp(ip)).toBe(false);
  });
});

describe('toCreatePaymentRequest', () => {
  it('canonicalises the amount, upper-cases the country and omits empty optional fields', () => {
    const request = toCreatePaymentRequest(
      { ...valid, amount: '2,50,000.5', country: 'in', deviceId: '', ipAddress: '  ', description: '  ', channel: 'MOBILE' },
      'INR',
    );
    expect(request).toEqual({
      fromAccountId: SANIDHYA_INR,
      toAccountId: SWIGGY_INSTAMART,
      amount: '250000.50',
      currency: 'INR',
      channel: 'MOBILE',
      country: 'IN',
    });
  });

  it('includes device context when provided', () => {
    const request = toCreatePaymentRequest({ ...valid, deviceId: 'dev-7f3a', ipAddress: '49.36.10.20', country: 'KP' }, 'INR');
    expect(request).toMatchObject({ deviceId: 'dev-7f3a', ipAddress: '49.36.10.20', country: 'KP', description: 'Groceries' });
  });
});
