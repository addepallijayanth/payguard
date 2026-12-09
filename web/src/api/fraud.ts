import { api, seg } from './client';
import type { AccountNetwork, DriftReport, FraudRules, ModelInfo, RiskScored, ScoreRiskRequest } from './types';

/** What-if scoring. Dry run: does not update velocity state on the fraud engine. */
export function scoreRisk(payload: ScoreRiskRequest): Promise<RiskScored> {
  return api.post<RiskScored>('/api/fraud/score', payload);
}

export function getModelInfo(signal?: AbortSignal): Promise<ModelInfo> {
  return api.get<ModelInfo>('/api/fraud/model', { signal });
}

export function getFraudRules(signal?: AbortSignal): Promise<FraudRules> {
  return api.get<FraudRules>('/api/fraud/rules', { signal });
}

/** Expressions are validated server-side (safe AST) and hot-reloaded on every fraud-service instance. */
export function updateFraudRules(rules: FraudRules): Promise<FraudRules> {
  return api.put<FraudRules>('/api/fraud/rules', rules);
}

export function getAccountNetwork(accountId: string, signal?: AbortSignal): Promise<AccountNetwork> {
  return api.get<AccountNetwork>(`/api/fraud/network/${seg(accountId)}`, { signal });
}

export function getDrift(signal?: AbortSignal): Promise<DriftReport> {
  return api.get<DriftReport>('/api/fraud/drift', { signal });
}
