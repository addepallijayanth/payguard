import { api, apiRequest, seg } from './client';
import type {
  CreatePaymentRequest,
  DltMessage,
  DltReplayResult,
  DltTopic,
  Page,
  PaymentListParams,
  PaymentResponse,
  PaymentStats,
} from './types';
import { asArray } from '@/lib/utils';

export interface CreatePaymentResult {
  id: string;
  payment: PaymentResponse | null;
  /** True when the server answered from its idempotency store (`Idempotency-Replayed: true`). */
  replayed: boolean;
  location: string | null;
}

/**
 * POST /api/payments. The caller owns the `Idempotency-Key` so that automatic and manual retries
 * of the same submission reuse it (the server then replays the stored 202 response).
 */
export async function createPayment(
  request: CreatePaymentRequest,
  idempotencyKey: string,
  signal?: AbortSignal,
): Promise<CreatePaymentResult> {
  const res = await apiRequest<PaymentResponse | undefined>('/api/payments', {
    method: 'POST',
    body: request,
    headers: { 'Idempotency-Key': idempotencyKey },
    signal,
  });
  const location = res.headers.get('Location');
  const payment = res.data && typeof res.data === 'object' ? res.data : null;
  const id = payment?.id ?? location?.split('/').filter(Boolean).pop() ?? '';
  return {
    id,
    payment,
    replayed: (res.headers.get('Idempotency-Replayed') ?? '').toLowerCase() === 'true',
    location,
  };
}

export function getPayment(id: string, signal?: AbortSignal): Promise<PaymentResponse> {
  return api.get<PaymentResponse>(`/api/payments/${seg(id)}`, { signal });
}

export function listPayments(params: PaymentListParams = {}, signal?: AbortSignal): Promise<Page<PaymentResponse>> {
  return api.get<Page<PaymentResponse>>('/api/payments', {
    query: {
      accountId: params.accountId,
      status: params.status,
      customerId: params.customerId,
      page: params.page ?? 0,
      size: params.size ?? 20,
    },
    signal,
  });
}

export function getPaymentStats(minutes = 60, signal?: AbortSignal): Promise<PaymentStats> {
  return api.get<PaymentStats>('/api/payments/stats', { query: { minutes }, signal });
}

// --- Dead-letter topics (ADMIN) -------------------------------------------------------------

export async function listDltTopics(signal?: AbortSignal): Promise<DltTopic[]> {
  return asArray(await api.get<DltTopic[] | Page<DltTopic>>('/api/admin/dlt', { signal }));
}

export async function peekDltMessages(topic: string, limit = 20, signal?: AbortSignal): Promise<DltMessage[]> {
  return asArray(
    await api.get<DltMessage[] | Page<DltMessage>>(`/api/admin/dlt/${seg(topic)}/messages`, {
      query: { limit },
      signal,
    }),
  );
}

export function replayDlt(topic: string, limit = 100): Promise<DltReplayResult> {
  return api.post<DltReplayResult>(`/api/admin/dlt/${seg(topic)}/replay`, undefined, { query: { limit } });
}
