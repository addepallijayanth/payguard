/**
 * TypeScript mirror of the PayGuard REST and WebSocket contracts (docs/contracts.md sections 6 and 8).
 * Field names and shapes must match the backend exactly. Timestamps are ISO-8601 UTC strings,
 * money is `amountMinor` (integer minor units) plus `amount` (decimal string) plus `currency`.
 */

/** Unbounded string union helper: keeps autocomplete for known values but tolerates new ones. */
type Open<T extends string> = T | (string & {});

export type Currency = Open<'INR' | 'USD' | 'EUR' | 'GBP'>;
export type IsoDateTime = string;
export type Uuid = string;

// ---------------------------------------------------------------------------------------------
// Common
// ---------------------------------------------------------------------------------------------

export interface Page<T> {
  content: T[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
}

export interface PageRequest {
  page?: number;
  size?: number;
}

export interface FieldErrorDetail {
  field: string;
  message: string;
}

/** RFC 9457 application/problem+json body. */
export interface ProblemDetail {
  type?: string;
  title?: string;
  status?: number;
  detail?: string;
  instance?: string;
  correlationId?: string;
  errors?: FieldErrorDetail[];
}

export interface DecisionReason {
  code: string;
  description: string;
  contribution: number;
}

// ---------------------------------------------------------------------------------------------
// payment-service (6.1)
// ---------------------------------------------------------------------------------------------

export type PaymentStatus =
  | 'PENDING'
  | 'FUNDS_RESERVED'
  | 'IN_REVIEW'
  | 'APPROVED'
  | 'COMPLETED'
  | 'DECLINED'
  | 'FAILED';

export type Decision = 'APPROVE' | 'REVIEW' | 'DECLINE';
export type Channel = 'WEB' | 'MOBILE' | 'API' | 'CARD';

export type FailureReason = Open<
  | 'INSUFFICIENT_FUNDS'
  | 'ACCOUNT_NOT_ACTIVE'
  | 'CURRENCY_MISMATCH'
  | 'ACCOUNT_NOT_FOUND'
  | 'RESERVE_TIMEOUT'
  | 'SETTLEMENT_FAILED'
  | 'FRAUD_DECLINED'
  | 'ANALYST_DECLINED'
>;

export interface CreatePaymentRequest {
  fromAccountId: Uuid;
  toAccountId: Uuid;
  /** Decimal string, e.g. "1250.50". */
  amount: string;
  currency: Currency;
  description?: string;
  channel?: Channel;
  deviceId?: string;
  ipAddress?: string;
  country?: string;
}

export interface PaymentTimelineEntry {
  status: PaymentStatus;
  reason: string | null;
  at: IsoDateTime;
}

export interface PaymentResponse {
  id: Uuid;
  customerId: string;
  fromAccountId: Uuid;
  toAccountId: Uuid;
  amountMinor: number;
  amount: string;
  currency: Currency;
  description: string | null;
  channel: Channel;
  merchantCategory: string | null;
  status: PaymentStatus;
  failureReason: FailureReason | null;
  riskScore: number | null;
  decision: Decision | null;
  decisionReasons: DecisionReason[] | null;
  rulesTriggered: string[] | null;
  modelVersion: string | null;
  caseId: Uuid | null;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
  timeline: PaymentTimelineEntry[] | null;
}

export interface PaymentListParams extends PageRequest {
  accountId?: string;
  status?: PaymentStatus;
  customerId?: string;
}

export interface CurrencyVolume {
  amountMinor: number;
  amount: string;
}

export interface PaymentStats {
  windowMinutes: number;
  total: number;
  pending: number;
  inReview: number;
  completed: number;
  declined: number;
  failed: number;
  approvalRate: number;
  declineRate: number;
  reviewRate: number;
  avgRiskScore: number;
  tpsLastMinute: number;
  volumeByCurrency: Record<string, CurrencyVolume>;
}

export interface DltTopic {
  topic: string;
  originalTopic: string;
  messageCount: number;
  pendingReplay: number;
}

export interface DltMessage {
  partition: number;
  offset: number;
  key: string | null;
  eventType: string | null;
  eventId: string | null;
  timestamp: IsoDateTime | null;
  exceptionMessage: string | null;
  /** Raw record value (JSON text). */
  value: string | null;
}

export interface DltReplayResult {
  topic: string;
  replayed: number;
}

// ---------------------------------------------------------------------------------------------
// account-service (6.2)
// ---------------------------------------------------------------------------------------------

export type AccountType = Open<'SYSTEM' | 'CUSTOMER' | 'MERCHANT'>;
export type AccountStatus = Open<'ACTIVE' | 'FROZEN' | 'CLOSED'>;

export interface AccountResponse {
  id: Uuid;
  /** Human account number: PG-000-01-IN (customers), PGM-000-01-IN (merchants), PGS-000-01-IN (system). */
  accountNumber: string;
  ownerId: string;
  ownerName: string | null;
  email: string | null;
  type: AccountType;
  currency: Currency;
  availableMinor: number;
  heldMinor: number;
  ledgerBalanceMinor: number;
  available: string;
  held: string;
  ledgerBalance: string;
  status: AccountStatus;
  merchantCategory: string | null;
  createdAt: IsoDateTime;
}

/**
 * GET /api/accounts/{id}/public and GET /api/accounts/lookup?accountNumber= — beneficiary lookup with masked
 * person names. The account number is included because the payer already has it.
 */
export interface PublicAccount {
  id: Uuid;
  accountNumber: string;
  displayName: string;
  type: AccountType;
  currency: Currency;
  status: AccountStatus;
  merchantCategory: string | null;
}

export interface AccountListParams extends PageRequest {
  ownerId?: string;
  /** Exact account number (any case), e.g. PG-000-01-IN. */
  accountNumber?: string;
  type?: string;
}

export type LedgerDirection = 'DEBIT' | 'CREDIT';

export interface LedgerEntry {
  id: Uuid;
  journalId: Uuid;
  paymentId: Uuid | null;
  journalType: string;
  direction: LedgerDirection;
  amountMinor: number;
  amount: string;
  currency: Currency;
  description: string | null;
  createdAt: IsoDateTime;
}

export type HoldStatus = 'ACTIVE' | 'RELEASED' | 'SETTLED';

export interface Hold {
  id: Uuid;
  paymentId: Uuid;
  amountMinor: number;
  amount: string;
  currency: Currency;
  status: HoldStatus;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
}

export interface DepositRequest {
  amount: string;
  reference: string;
}

export interface LedgerIntegrityReport {
  checkedAt: IsoDateTime;
  balanced: boolean;
  journalCount: number;
  entryCount: number;
  imbalanceByCurrency: Record<string, number>;
  accountsChecked: number;
  accountsMismatched: number;
  mismatchedAccountIds: Uuid[];
}

// ---------------------------------------------------------------------------------------------
// case-service (6.3)
// ---------------------------------------------------------------------------------------------

export type CaseStatus = 'OPEN' | 'IN_PROGRESS' | 'RESOLVED';
export type CaseResolution = 'APPROVED' | 'DECLINED';
export type CasePriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
export type OpenReason = 'RISK_REVIEW' | 'FRAUD_SERVICE_UNAVAILABLE';

export interface CaseResponse {
  id: Uuid;
  paymentId: Uuid;
  customerId: string;
  fromAccountId: Uuid;
  toAccountId: Uuid;
  amountMinor: number;
  amount: string;
  currency: Currency;
  riskScore: number | null;
  reasons: DecisionReason[] | null;
  rulesTriggered: string[] | null;
  modelVersion: string | null;
  openReason: OpenReason;
  priority: CasePriority;
  status: CaseStatus;
  assignedTo: string | null;
  resolution: CaseResolution | null;
  decisionNote: string | null;
  decidedBy: string | null;
  decidedAt: IsoDateTime | null;
  confirmedFraud: boolean | null;
  slaDueAt: IsoDateTime;
  slaBreached: boolean;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
  version: number;
}

export interface CaseListParams extends PageRequest {
  status?: CaseStatus;
  priority?: CasePriority;
  assignee?: string;
}

export interface CaseStats {
  open: number;
  inProgress: number;
  resolvedToday: number;
  slaBreached: number;
  avgResolutionMinutes: number | null;
  byPriority: Partial<Record<CasePriority, number>>;
}

export interface AuditEntry {
  id: Uuid;
  actor: string;
  action: string;
  entityType: string;
  entityId: string;
  details: Record<string, unknown> | null;
  occurredAt: IsoDateTime;
  prevHash: string | null;
  hash: string;
}

export interface AuditVerifyResult {
  valid: boolean;
  entriesChecked: number;
  firstInvalidId: Uuid | null;
  checkedAt: IsoDateTime;
}

// ---------------------------------------------------------------------------------------------
// fraud-service (6.4)
// ---------------------------------------------------------------------------------------------

/** ScoreRisk payload (contracts/events/score-risk.schema.json) used by the what-if playground. */
export interface ScoreRiskRequest {
  paymentId: Uuid;
  customerId: string;
  fromAccountId: Uuid;
  toAccountId: Uuid;
  amountMinor: number;
  currency: Currency;
  channel: Channel;
  merchantCategory?: string | null;
  deviceId?: string | null;
  ipAddress?: string | null;
  country?: string | null;
  initiatedAt: IsoDateTime;
}

/** RiskScored payload (contracts/events/risk-scored.schema.json). */
export interface RiskScored {
  paymentId: Uuid;
  score: number;
  decision: Decision;
  reasons: DecisionReason[];
  rulesTriggered: string[];
  modelVersion: string;
  latencyMs: number;
  features: Record<string, number>;
}

export interface RiskThresholds {
  review: number;
  decline: number;
}

export interface ModelMetrics {
  prAuc: number;
  rocAuc: number;
  precision: number;
  recall: number;
  f1: number;
  threshold: number;
}

export interface ModelInfo {
  version: string;
  trainedAt: IsoDateTime;
  algorithm: string;
  features: string[];
  thresholds: RiskThresholds;
  metrics: ModelMetrics;
  trainingRows: number;
  fraudRate: number;
}

export type RuleAction = Open<'REVIEW' | 'DECLINE'>;

export interface FraudRule {
  id: string;
  description: string;
  when: string;
  action: RuleAction;
  enabled: boolean;
}

export interface FraudRules {
  version: string | number;
  thresholds: RiskThresholds;
  blockedCountries: string[];
  rules: FraudRule[];
}

export type NetworkNodeType = 'ACCOUNT' | 'DEVICE' | 'IP';
export type NetworkEdgeType = 'USED_DEVICE' | 'USED_IP';

export interface NetworkNode {
  id: string;
  type: NetworkNodeType;
  label: string;
  risk: number | null;
}

export interface NetworkEdge {
  source: string;
  target: string;
  type: NetworkEdgeType;
}

export interface AccountNetwork {
  accountId: Uuid;
  linkedAccountCount: number;
  nodes: NetworkNode[];
  edges: NetworkEdge[];
}

export type DriftStatus = 'OK' | 'WARN' | 'ALERT';

export interface FeatureDrift {
  feature: string;
  psi: number;
  status: DriftStatus;
}

export interface DriftReport {
  computedAt: IsoDateTime;
  sampleSize: number;
  features: FeatureDrift[];
}

// ---------------------------------------------------------------------------------------------
// ai-copilot-service (6.5)
// ---------------------------------------------------------------------------------------------

export interface CopilotStatus {
  available: boolean;
  provider: string | null;
  chatModel: string | null;
  embeddingModel: string | null;
  knowledgeChunks: number | null;
}

export type RecommendedAction = 'APPROVE' | 'DECLINE' | 'ESCALATE';
export type GeneratedBy = 'llm' | 'fallback';

export interface CaseSummary {
  caseId: Uuid;
  summary: string;
  keyRiskFactors: string[];
  recommendedAction: RecommendedAction;
  confidence: number;
  rationale: string;
  citedPlaybooks: string[];
  generatedBy: GeneratedBy;
  model: string | null;
  latencyMs: number;
  generatedAt: IsoDateTime;
  guardrailFlags: string[];
}

export interface SarDraft {
  caseId: Uuid;
  /** Markdown narrative. */
  narrative: string;
  generatedBy: GeneratedBy;
  model: string | null;
  generatedAt: IsoDateTime;
  disclaimer: string;
}

export interface ChatRequest {
  conversationId?: string;
  message: string;
  caseId?: string;
}

/** SSE `meta` event data. */
export interface ChatMetaEvent {
  conversationId: string;
}

/** SSE `delta` event data (repeated). */
export interface ChatDeltaEvent {
  text: string;
}

/** SSE `done` event data. */
export interface ChatDoneEvent {
  conversationId: string;
  model: string;
  latencyMs: number;
}

/** SSE `error` event data. */
export interface ChatErrorEvent {
  message: string;
}

export interface KnowledgeHit {
  source: string;
  title: string;
  excerpt: string;
  score: number;
}

// ---------------------------------------------------------------------------------------------
// WebSocket (section 8)
// ---------------------------------------------------------------------------------------------

export interface WsMessage<T = unknown> {
  type: string;
  eventId: string;
  occurredAt: IsoDateTime;
  data: T;
}

/** PaymentStatusChanged (contracts/events/payment-status-changed.schema.json). */
export interface PaymentStatusChangedEvent {
  paymentId: Uuid;
  customerId: string;
  fromAccountId: Uuid;
  toAccountId: Uuid;
  amountMinor: number;
  currency: Currency;
  previousStatus?: PaymentStatus | null;
  status: PaymentStatus;
  reason?: string | null;
  riskScore?: number | null;
  decision?: Decision | null;
  channel: Channel;
  merchantCategory?: string | null;
  country?: string | null;
  deviceId?: string | null;
  caseId?: Uuid | null;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
}

/** CaseOpened (contracts/events/case-opened.schema.json). */
export interface CaseOpenedEvent {
  caseId: Uuid;
  paymentId: Uuid;
  priority: CasePriority;
  slaDueAt: IsoDateTime;
}

/** CaseResolved (contracts/events/case-resolved.schema.json). */
export interface CaseResolvedEvent {
  caseId: Uuid;
  paymentId: Uuid;
  resolution: CaseResolution;
  decidedBy: string;
  note?: string | null;
  confirmedFraud: boolean;
}
