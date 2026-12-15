import { z } from 'zod';
import type { Channel, CreatePaymentRequest } from '@/api/types';
import {
  amountPattern,
  canonicalAmount,
  currencyExponent,
  MAX_MAJOR_AMOUNT,
  normalizeAmountInput,
  parseAmountToMinor,
} from '@/lib/money';
import { UUID_PATTERN } from '@/lib/utils';

const COUNTRY = /^[A-Za-z]{2}$/;
const DEVICE_ID = /^[A-Za-z0-9._:-]{1,64}$/;
const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const IPV6 = /^(?=.*:)[0-9A-Fa-f:.]{2,45}$/;

export function isValidIp(value: string): boolean {
  return IPV4.test(value) || (IPV6.test(value) && value.split('::').length <= 2);
}

export const CHANNEL_VALUES = ['WEB', 'MOBILE', 'API', 'CARD'] as const;

/** Field-level rules that do not depend on other data. */
export const sendMoneyBaseSchema = z.object({
  fromAccountId: z.string().regex(UUID_PATTERN, 'Choose the account to pay from'),
  payeeMode: z.enum(['merchant', 'account']),
  // The payee picker resolves an account number (PG-000-02-IN) to the account ID before this runs.
  toAccountId: z.string().trim().regex(UUID_PATTERN, 'Choose a payee or enter a valid account number'),
  amount: z.string().trim().min(1, 'Enter an amount'),
  description: z.string().trim().max(140, 'Keep the description under 140 characters'),
  channel: z.enum(CHANNEL_VALUES),
  deviceId: z
    .string()
    .trim()
    .refine((v) => v === '' || DEVICE_ID.test(v), 'Use up to 64 letters, digits or . _ : -'),
  country: z
    .string()
    .trim()
    .refine((v) => v === '' || COUNTRY.test(v), 'Use a 2-letter ISO country code, e.g. IN'),
  ipAddress: z
    .string()
    .trim()
    .refine((v) => v === '' || isValidIp(v), 'Enter a valid IPv4 or IPv6 address'),
});

export type SendMoneyFormValues = z.infer<typeof sendMoneyBaseSchema>;

export interface PayeeSnapshot {
  id: string;
  currency: string;
  status: string;
}

/** Data the cross-field rules need; supplied lazily so the schema (and resolver) stay stable. */
export interface SendMoneyContext {
  /** Currency of one of the caller's own accounts, or undefined if unknown. */
  accountCurrency: (accountId: string) => string | undefined;
  /** The resolved payee (merchant directory or public lookup), when known. */
  payee: PayeeSnapshot | null;
}

/**
 * Full schema: amount format and range by currency, no self-payments, no cross-currency
 * payments (PayGuard has no FX), and no payments to inactive accounts.
 */
export function createSendMoneySchema(getContext: () => SendMoneyContext) {
  return sendMoneyBaseSchema.superRefine((values, ctx) => {
    const context = getContext();
    const currency = context.accountCurrency(values.fromAccountId);

    if (currency && values.amount) {
      const normalized = normalizeAmountInput(values.amount);
      const exponent = currencyExponent(currency);
      if (!amountPattern(currency).test(normalized)) {
        ctx.addIssue({
          code: 'custom',
          path: ['amount'],
          message:
            exponent === 0
              ? 'Enter a whole number amount'
              : `Enter an amount like 1250.50 (digits, up to ${exponent} decimal places)`,
        });
      } else {
        const minor = parseAmountToMinor(normalized, currency);
        if (minor === null) {
          ctx.addIssue({
            code: 'custom',
            path: ['amount'],
            message: `The maximum for a single payment is ${MAX_MAJOR_AMOUNT.toLocaleString('en-US')} ${currency}`,
          });
        } else if (minor <= 0) {
          ctx.addIssue({ code: 'custom', path: ['amount'], message: 'The amount must be greater than zero' });
        }
      }
    }

    if (values.toAccountId && values.toAccountId === values.fromAccountId) {
      ctx.addIssue({ code: 'custom', path: ['toAccountId'], message: 'You cannot pay the account you are paying from' });
    }

    const payee = context.payee;
    if (payee && payee.id === values.toAccountId) {
      if (currency && payee.currency !== currency) {
        ctx.addIssue({
          code: 'custom',
          path: ['toAccountId'],
          message: `This payee holds ${payee.currency}. Pay from a ${payee.currency} account (PayGuard does not convert currencies).`,
        });
      }
      if (payee.status !== 'ACTIVE') {
        ctx.addIssue({ code: 'custom', path: ['toAccountId'], message: 'This payee account is not active' });
      }
    }
  });
}

/** Build the API request from valid form values (amount canonicalised, optional fields omitted). */
export function toCreatePaymentRequest(values: SendMoneyFormValues, currency: string): CreatePaymentRequest {
  const amount = canonicalAmount(values.amount, currency) ?? values.amount.trim();
  const request: CreatePaymentRequest = {
    fromAccountId: values.fromAccountId,
    toAccountId: values.toAccountId.trim(),
    amount,
    currency,
    channel: values.channel as Channel,
  };
  if (values.description.trim()) request.description = values.description.trim();
  if (values.deviceId.trim()) request.deviceId = values.deviceId.trim();
  if (values.country.trim()) request.country = values.country.trim().toUpperCase();
  if (values.ipAddress.trim()) request.ipAddress = values.ipAddress.trim();
  return request;
}

export const EMPTY_SEND_MONEY: SendMoneyFormValues = {
  fromAccountId: '',
  payeeMode: 'merchant',
  toAccountId: '',
  amount: '',
  description: '',
  channel: 'WEB',
  deviceId: '',
  country: '',
  ipAddress: '',
};
