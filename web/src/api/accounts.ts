import { api, seg } from './client';
import type {
  AccountListParams,
  AccountResponse,
  DepositRequest,
  Hold,
  LedgerEntry,
  LedgerIntegrityReport,
  Page,
  PublicAccount,
} from './types';
import { asArray } from '@/lib/utils';

export async function getMyAccounts(signal?: AbortSignal): Promise<AccountResponse[]> {
  return asArray(await api.get<AccountResponse[] | Page<AccountResponse>>('/api/accounts/me', { signal }));
}

export function listAccounts(params: AccountListParams = {}, signal?: AbortSignal): Promise<Page<AccountResponse>> {
  return api.get<Page<AccountResponse>>('/api/accounts', {
    query: {
      ownerId: params.ownerId,
      accountNumber: params.accountNumber,
      type: params.type,
      page: params.page ?? 0,
      size: params.size ?? 20,
    },
    signal,
  });
}

/** The merchant directory may be served as public views or full accounts; normalise to PublicAccount. */
type MerchantPayload = Partial<PublicAccount> & Partial<AccountResponse> & { id: string };

function toPublicAccount(raw: MerchantPayload): PublicAccount {
  return {
    id: raw.id,
    accountNumber: raw.accountNumber ?? '',
    displayName: raw.displayName ?? raw.ownerName ?? raw.ownerId ?? raw.id,
    type: raw.type ?? 'MERCHANT',
    currency: raw.currency ?? 'INR',
    status: raw.status ?? 'ACTIVE',
    merchantCategory: raw.merchantCategory ?? null,
  };
}

export async function getMerchants(signal?: AbortSignal): Promise<PublicAccount[]> {
  const data = await api.get<MerchantPayload[] | Page<MerchantPayload>>('/api/accounts/merchants', { signal });
  return asArray(data).map(toPublicAccount);
}

export function getAccount(id: string, signal?: AbortSignal): Promise<AccountResponse> {
  return api.get<AccountResponse>(`/api/accounts/${seg(id)}`, { signal });
}

export function getPublicAccount(id: string, signal?: AbortSignal): Promise<PublicAccount> {
  return api.get<PublicAccount>(`/api/accounts/${seg(id)}/public`, { signal });
}

/** Beneficiary lookup by account number (e.g. PG-000-02-IN); same masked view as getPublicAccount. */
export function getAccountByNumber(accountNumber: string, signal?: AbortSignal): Promise<PublicAccount> {
  return api.get<PublicAccount>('/api/accounts/lookup', { query: { accountNumber }, signal });
}

export function getLedger(id: string, page = 0, size = 20, signal?: AbortSignal): Promise<Page<LedgerEntry>> {
  return api.get<Page<LedgerEntry>>(`/api/accounts/${seg(id)}/ledger`, { query: { page, size }, signal });
}

export async function getHolds(id: string, signal?: AbortSignal): Promise<Hold[]> {
  return asArray(await api.get<Hold[] | Page<Hold>>(`/api/accounts/${seg(id)}/holds`, { signal }));
}

export function depositToAccount(id: string, request: DepositRequest): Promise<unknown> {
  return api.post<unknown>(`/api/accounts/${seg(id)}/deposit`, request);
}

export function freezeAccount(id: string): Promise<unknown> {
  return api.post<unknown>(`/api/accounts/${seg(id)}/freeze`);
}

export function unfreezeAccount(id: string): Promise<unknown> {
  return api.post<unknown>(`/api/accounts/${seg(id)}/unfreeze`);
}

export function getLedgerIntegrity(signal?: AbortSignal): Promise<LedgerIntegrityReport> {
  return api.get<LedgerIntegrityReport>('/api/ledger/integrity', { signal });
}
