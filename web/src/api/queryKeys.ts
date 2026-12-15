import type { AccountListParams, CaseListParams, PaymentListParams } from './types';

/** Central TanStack Query keys, so invalidation from WebSocket events stays consistent. */
export const queryKeys = {
  accounts: {
    all: ['accounts'] as const,
    mine: () => ['accounts', 'mine'] as const,
    list: (params: AccountListParams) => ['accounts', 'list', params] as const,
    detail: (id: string) => ['accounts', 'detail', id] as const,
    public: (id: string) => ['accounts', 'public', id] as const,
    byNumber: (accountNumber: string) => ['accounts', 'by-number', accountNumber] as const,
    ledger: (id: string, page: number, size: number) => ['accounts', 'ledger', id, page, size] as const,
    holds: (id: string) => ['accounts', 'holds', id] as const,
    merchants: () => ['accounts', 'merchants'] as const,
  },
  ledger: {
    integrity: () => ['ledger', 'integrity'] as const,
  },
  payments: {
    all: ['payments'] as const,
    lists: () => ['payments', 'list'] as const,
    list: (params: PaymentListParams) => ['payments', 'list', params] as const,
    detail: (id: string) => ['payments', 'detail', id] as const,
    stats: (minutes: number) => ['payments', 'stats', minutes] as const,
  },
  cases: {
    all: ['cases'] as const,
    lists: () => ['cases', 'list'] as const,
    list: (params: CaseListParams) => ['cases', 'list', params] as const,
    detail: (id: string) => ['cases', 'detail', id] as const,
    audit: (id: string) => ['cases', 'audit', id] as const,
    stats: () => ['cases', 'stats'] as const,
    byPayment: (paymentId: string) => ['cases', 'by-payment', paymentId] as const,
  },
  audit: {
    verify: () => ['audit', 'verify'] as const,
  },
  fraud: {
    model: () => ['fraud', 'model'] as const,
    rules: () => ['fraud', 'rules'] as const,
    drift: () => ['fraud', 'drift'] as const,
    network: (accountId: string) => ['fraud', 'network', accountId] as const,
  },
  copilot: {
    status: () => ['copilot', 'status'] as const,
  },
  admin: {
    dlt: () => ['admin', 'dlt'] as const,
    dltMessages: (topic: string, limit: number) => ['admin', 'dlt', topic, 'messages', limit] as const,
  },
};
