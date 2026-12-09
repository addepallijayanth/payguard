import { api, seg } from './client';
import type {
  AuditEntry,
  AuditVerifyResult,
  CaseListParams,
  CaseResponse,
  CaseStats,
  Page,
  PageRequest,
} from './types';
import { asArray } from '@/lib/utils';

export function listCases(params: CaseListParams = {}, signal?: AbortSignal): Promise<Page<CaseResponse>> {
  return api.get<Page<CaseResponse>>('/api/cases', {
    query: {
      status: params.status,
      priority: params.priority,
      assignee: params.assignee,
      page: params.page ?? 0,
      size: params.size ?? 20,
    },
    signal,
  });
}

export function getCase(id: string, signal?: AbortSignal): Promise<CaseResponse> {
  return api.get<CaseResponse>(`/api/cases/${seg(id)}`, { signal });
}

export function getCaseByPayment(paymentId: string, signal?: AbortSignal): Promise<CaseResponse> {
  return api.get<CaseResponse>(`/api/cases/by-payment/${seg(paymentId)}`, { signal });
}

/** Assign a case. Without `assignee` the backend assigns it to the caller. */
export function assignCase(id: string, assignee?: string): Promise<CaseResponse> {
  return api.post<CaseResponse>(`/api/cases/${seg(id)}/assign`, assignee ? { assignee } : undefined);
}

export function approveCase(id: string, note: string): Promise<CaseResponse> {
  return api.post<CaseResponse>(`/api/cases/${seg(id)}/approve`, { note });
}

export function declineCase(id: string, note: string, confirmedFraud: boolean): Promise<CaseResponse> {
  return api.post<CaseResponse>(`/api/cases/${seg(id)}/decline`, { note, confirmedFraud });
}

export async function getCaseAudit(id: string, signal?: AbortSignal): Promise<AuditEntry[]> {
  return asArray(await api.get<AuditEntry[] | Page<AuditEntry>>(`/api/cases/${seg(id)}/audit`, { signal }));
}

export function getCaseStats(signal?: AbortSignal): Promise<CaseStats> {
  return api.get<CaseStats>('/api/cases/stats', { signal });
}

export function listAudit(params: PageRequest & { entityId?: string } = {}, signal?: AbortSignal): Promise<Page<AuditEntry>> {
  return api.get<Page<AuditEntry>>('/api/audit', {
    query: { entityId: params.entityId, page: params.page ?? 0, size: params.size ?? 20 },
    signal,
  });
}

export function verifyAuditChain(signal?: AbortSignal): Promise<AuditVerifyResult> {
  return api.get<AuditVerifyResult>('/api/audit/verify', { signal });
}
