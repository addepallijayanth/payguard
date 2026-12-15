import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

/** Merge conditional class names and resolve Tailwind conflicts (last one wins). */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

/** Clamp a number into [min, max]. */
export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Accept either a bare array or a Spring `Page`-like object and always return an array. */
export function asArray<T>(value: T[] | { content?: T[] } | null | undefined): T[] {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  return Array.isArray(value.content) ? value.content : [];
}

export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string | null | undefined): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value.trim());
}

/** Human account numbers: PG-000-01-IN (customers), PGM-000-01-IN (merchants), PGS-000-01-IN (system). */
export const ACCOUNT_NUMBER_PATTERN = /^PG[MS]?-\d{3}-\d{2}-[A-Z]{2}$/i;

export function isAccountNumber(value: string | null | undefined): value is string {
  return typeof value === 'string' && ACCOUNT_NUMBER_PATTERN.test(value.trim());
}

/** Account numbers are stored upper case; accept any case and surrounding spaces. */
export function normalizeAccountNumber(value: string): string {
  return value.trim().toUpperCase();
}

/**
 * Staff account page address. The account number (PG-000-01-IN) keeps the internal UUID out of the
 * address bar; the id is only used until the number is known (the page then swaps it for the number).
 */
export function accountPath(account: { id: string; accountNumber?: string | null }): string {
  return `/analyst/accounts/${account.accountNumber || account.id}`;
}

/** Router state that account links carry, so the account page can load before the number lookup returns. */
export interface AccountLinkState {
  accountId: string;
}

export function accountIdFromState(state: unknown): string | null {
  if (typeof state !== 'object' || state === null || !('accountId' in state)) return null;
  const { accountId } = state as { accountId: unknown };
  return typeof accountId === 'string' && isUuid(accountId) ? accountId : null;
}
