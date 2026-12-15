import { queryOptions, useQueries, useQuery } from '@tanstack/react-query';
import { getAccountByNumber, getMerchants, getMyAccounts, getPublicAccount } from '@/api/accounts';
import { getCaseStats } from '@/api/cases';
import { getCopilotStatus } from '@/api/copilot';
import { getModelInfo } from '@/api/fraud';
import { queryKeys } from '@/api/queryKeys';
import { DEFAULT_THRESHOLDS } from '@/lib/labels';
import { isAccountNumber, isUuid, normalizeAccountNumber } from '@/lib/utils';

export function useMyAccounts(enabled = true) {
  return useQuery({
    queryKey: queryKeys.accounts.mine(),
    queryFn: ({ signal }) => getMyAccounts(signal),
    enabled,
    staleTime: 10_000,
  });
}

/** Merchant directory: changes rarely, cache for the session. */
export function useMerchants() {
  return useQuery({
    queryKey: queryKeys.accounts.merchants(),
    queryFn: ({ signal }) => getMerchants(signal),
    staleTime: 10 * 60_000,
  });
}

export function usePublicAccount(id: string | null | undefined, enabled = true) {
  return useQuery({
    queryKey: queryKeys.accounts.public(id ?? ''),
    queryFn: ({ signal }) => getPublicAccount(id as string, signal),
    enabled: enabled && isUuid(id),
    staleTime: Infinity,
    retry: false,
    meta: { silent: true },
  });
}

/** Account numbers for several account ids (e.g. graph nodes); shares the usePublicAccount cache. */
export function useAccountNumbers(ids: readonly string[]): ReadonlyMap<string, string> {
  const unique = [...new Set(ids)].filter((id) => isUuid(id));
  const results = useQueries({
    queries: unique.map((id) =>
      queryOptions({
        queryKey: queryKeys.accounts.public(id),
        queryFn: ({ signal }) => getPublicAccount(id, signal),
        staleTime: Infinity,
        retry: false,
        meta: { silent: true },
      }),
    ),
  });
  const numbers = new Map<string, string>();
  results.forEach((result, i) => {
    if (result.data?.accountNumber) numbers.set(unique[i], result.data.accountNumber);
  });
  return numbers;
}

/** Beneficiary lookup by account number (PG-000-02-IN, any case); same masked view as usePublicAccount. */
export function useAccountByNumber(accountNumber: string | null | undefined, enabled = true) {
  const normalized = accountNumber ? normalizeAccountNumber(accountNumber) : '';
  return useQuery({
    queryKey: queryKeys.accounts.byNumber(normalized),
    queryFn: ({ signal }) => getAccountByNumber(normalized, signal),
    enabled: enabled && isAccountNumber(normalized),
    staleTime: Infinity,
    retry: false,
    meta: { silent: true },
  });
}

/**
 * Display name for a payee account: the merchant directory first (no extra request),
 * otherwise the masked public lookup (e.g. "Ajit M.").
 */
export function usePayeeName(accountId: string | null | undefined) {
  const merchants = useMerchants();
  const merchant = merchants.data?.find((m) => m.id === accountId);
  const lookup = usePublicAccount(accountId, !merchant && !merchants.isLoading);
  const info = merchant ?? lookup.data ?? null;
  return {
    name: info?.displayName ?? null,
    accountNumber: info?.accountNumber ? info.accountNumber : null,
    merchantCategory: info?.merchantCategory ?? null,
    type: info?.type ?? null,
    isLoading: merchants.isLoading || lookup.isLoading,
  };
}

export function useCaseStats(refetchInterval: number | false = 30_000, enabled = true) {
  return useQuery({
    queryKey: queryKeys.cases.stats(),
    queryFn: ({ signal }) => getCaseStats(signal),
    refetchInterval,
    enabled,
    meta: { silent: true },
  });
}

export function useCopilotStatus(enabled = true) {
  return useQuery({
    queryKey: queryKeys.copilot.status(),
    queryFn: ({ signal }) => getCopilotStatus(signal),
    enabled,
    staleTime: 60_000,
    retry: false,
    meta: { silent: true },
  });
}

/** Live decision thresholds from the deployed model, falling back to the documented defaults. */
export function useThresholds(enabled = true) {
  const model = useQuery({
    queryKey: queryKeys.fraud.model(),
    queryFn: ({ signal }) => getModelInfo(signal),
    enabled,
    staleTime: 5 * 60_000,
    retry: false,
    meta: { silent: true },
  });
  return model.data?.thresholds ?? DEFAULT_THRESHOLDS;
}
