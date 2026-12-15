import type {
  CasePriority,
  CaseStatus,
  Channel,
  Decision,
  OpenReason,
  PaymentStatus,
} from '@/api/types';

/** Semantic colour families shared by badges, chips and charts. */
export type Tone = 'success' | 'warning' | 'danger' | 'info' | 'neutral' | 'primary';

// ---------------------------------------------------------------------------------------------
// Payments
// ---------------------------------------------------------------------------------------------

export const PAYMENT_STATUSES: PaymentStatus[] = [
  'PENDING',
  'FUNDS_RESERVED',
  'IN_REVIEW',
  'APPROVED',
  'COMPLETED',
  'DECLINED',
  'FAILED',
];

export const TERMINAL_PAYMENT_STATUSES: ReadonlySet<PaymentStatus> = new Set([
  'COMPLETED',
  'DECLINED',
  'FAILED',
]);

export function isTerminalStatus(status: PaymentStatus | null | undefined): boolean {
  return !!status && TERMINAL_PAYMENT_STATUSES.has(status);
}

interface StatusMeta {
  label: string;
  tone: Tone;
  description: string;
  /** Show an animated dot (the saga is still moving). */
  live?: boolean;
}

export const PAYMENT_STATUS_META: Record<PaymentStatus, StatusMeta> = {
  PENDING: {
    label: 'Initiated',
    tone: 'info',
    live: true,
    description: 'Payment received. Placing a hold on the funds.',
  },
  FUNDS_RESERVED: {
    label: 'Funds reserved',
    tone: 'info',
    live: true,
    description: 'Funds are on hold while real-time fraud screening runs.',
  },
  IN_REVIEW: {
    label: 'In review',
    tone: 'warning',
    live: true,
    description: 'Held for a fraud analyst to review. Funds stay reserved.',
  },
  APPROVED: {
    label: 'Approved',
    tone: 'primary',
    live: true,
    description: 'Approved. Settling with the payee.',
  },
  COMPLETED: {
    label: 'Completed',
    tone: 'success',
    description: 'Money delivered to the payee.',
  },
  DECLINED: {
    label: 'Declined',
    tone: 'danger',
    description: 'Blocked to protect the account. Reserved funds were released.',
  },
  FAILED: {
    label: 'Failed',
    tone: 'danger',
    description: 'The payment could not be processed. No money left the account.',
  },
};

export function paymentStatusMeta(status: string): StatusMeta {
  return (
    (PAYMENT_STATUS_META as Record<string, StatusMeta | undefined>)[status] ?? {
      label: status,
      tone: 'neutral',
      description: '',
    }
  );
}

const FAILURE_REASONS: Record<string, string> = {
  INSUFFICIENT_FUNDS: 'There was not enough available balance in the source account.',
  ACCOUNT_NOT_ACTIVE: 'One of the accounts is frozen or closed, so the payment could not proceed.',
  CURRENCY_MISMATCH:
    'The two accounts use different currencies. PayGuard does not convert currencies.',
  ACCOUNT_NOT_FOUND: 'The payee account could not be found.',
  RESERVE_TIMEOUT:
    'The ledger did not confirm the funds hold in time. No money left the account; please try again.',
  SETTLEMENT_FAILED: 'Settlement could not be completed and the hold on the funds was released.',
  FRAUD_DECLINED:
    'Real-time fraud screening blocked this payment to protect the account. Reserved funds were released.',
  ANALYST_DECLINED:
    'A fraud analyst reviewed this payment and declined it. Reserved funds were released.',
};

/** Human explanation for a `failureReason` code. */
export function describeFailure(reason: string | null | undefined): string | null {
  if (!reason) return null;
  return FAILURE_REASONS[reason] ?? `The payment stopped with reason ${reason.replace(/_/g, ' ').toLowerCase()}.`;
}

export const CHANNELS: Channel[] = ['WEB', 'MOBILE', 'API', 'CARD'];

export const CHANNEL_LABELS: Record<Channel, string> = {
  WEB: 'Web',
  MOBILE: 'Mobile',
  API: 'API',
  CARD: 'Card',
};

export function channelLabel(channel: string | null | undefined): string {
  if (!channel) return '—';
  return (CHANNEL_LABELS as Record<string, string | undefined>)[channel] ?? channel;
}

// ---------------------------------------------------------------------------------------------
// Risk and decisions
// ---------------------------------------------------------------------------------------------

/** Default model thresholds (contracts section 9); the live values come from GET /api/fraud/model. */
export const DEFAULT_THRESHOLDS = { review: 0.3, decline: 0.8 } as const;

export type RiskBand = 'low' | 'elevated' | 'high';

export function riskBand(
  score: number,
  thresholds: { review: number; decline: number } = DEFAULT_THRESHOLDS,
): RiskBand {
  if (score >= thresholds.decline) return 'high';
  if (score >= thresholds.review) return 'elevated';
  return 'low';
}

export const RISK_BAND_META: Record<RiskBand, { label: string; tone: Tone }> = {
  low: { label: 'Low', tone: 'success' },
  elevated: { label: 'Elevated', tone: 'warning' },
  high: { label: 'High', tone: 'danger' },
};

export const DECISION_META: Record<Decision, { label: string; tone: Tone }> = {
  APPROVE: { label: 'Approve', tone: 'success' },
  REVIEW: { label: 'Review', tone: 'warning' },
  DECLINE: { label: 'Decline', tone: 'danger' },
};

export function decisionMeta(decision: string): { label: string; tone: Tone } {
  return (
    (DECISION_META as Record<string, { label: string; tone: Tone } | undefined>)[decision] ?? {
      label: decision,
      tone: 'neutral',
    }
  );
}

// ---------------------------------------------------------------------------------------------
// Cases
// ---------------------------------------------------------------------------------------------

export const CASE_PRIORITIES: CasePriority[] = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];
export const CASE_STATUSES: CaseStatus[] = ['OPEN', 'IN_PROGRESS', 'RESOLVED'];

export const PRIORITY_META: Record<CasePriority, { label: string; tone: Tone; slaMinutes: number }> = {
  CRITICAL: { label: 'Critical', tone: 'danger', slaMinutes: 15 },
  HIGH: { label: 'High', tone: 'warning', slaMinutes: 60 },
  MEDIUM: { label: 'Medium', tone: 'info', slaMinutes: 240 },
  LOW: { label: 'Low', tone: 'neutral', slaMinutes: 1440 },
};

export function priorityMeta(priority: string) {
  return (
    (PRIORITY_META as Record<string, (typeof PRIORITY_META)[CasePriority] | undefined>)[priority] ?? {
      label: priority,
      tone: 'neutral' as Tone,
      slaMinutes: 1440,
    }
  );
}

export const CASE_STATUS_META: Record<CaseStatus, { label: string; tone: Tone }> = {
  OPEN: { label: 'Open', tone: 'warning' },
  IN_PROGRESS: { label: 'In progress', tone: 'info' },
  RESOLVED: { label: 'Resolved', tone: 'neutral' },
};

export const OPEN_REASON_LABELS: Record<OpenReason, string> = {
  RISK_REVIEW: 'Risk review',
  FRAUD_SERVICE_UNAVAILABLE: 'Fraud engine unavailable (fail-safe)',
};

export function openReasonLabel(reason: string | null | undefined): string {
  if (!reason) return '—';
  return (OPEN_REASON_LABELS as Record<string, string | undefined>)[reason] ?? reason;
}

// ---------------------------------------------------------------------------------------------
// Merchant categories (contracts section 5)
// ---------------------------------------------------------------------------------------------

interface MccMeta {
  label: string;
  risk: number;
}

export const MCC_META: Record<string, MccMeta> = {
  '5411': { label: 'Grocery stores', risk: 0.05 },
  '5814': { label: 'Food delivery & fast food', risk: 0.05 },
  '4900': { label: 'Utilities', risk: 0.02 },
  '4899': { label: 'Streaming & cable', risk: 0.05 },
  '5691': { label: 'Clothing & fashion', risk: 0.1 },
  '5977': { label: 'Cosmetics & beauty', risk: 0.1 },
  '5734': { label: 'Software & app stores', risk: 0.2 },
  '7011': { label: 'Hotels & stays', risk: 0.25 },
  '4511': { label: 'Airlines', risk: 0.3 },
  '5732': { label: 'Electronics', risk: 0.35 },
  '5944': { label: 'Jewellery', risk: 0.6 },
  '5815': { label: 'Digital goods & gift cards', risk: 0.7 },
  '7995': { label: 'Gambling', risk: 0.85 },
  '6051': { label: 'Crypto & quasi-cash', risk: 0.9 },
};

/** Risk weight used for person-to-person payments (no MCC). */
export const P2P_RISK = 0.15;

export function mccLabel(mcc: string | null | undefined): string {
  if (!mcc) return 'Person to person';
  return MCC_META[mcc]?.label ?? `MCC ${mcc}`;
}

export function mccRisk(mcc: string | null | undefined): number {
  if (!mcc) return P2P_RISK;
  return MCC_META[mcc]?.risk ?? P2P_RISK;
}

// ---------------------------------------------------------------------------------------------
// Fraud model features (contracts section 9) and default rules
// ---------------------------------------------------------------------------------------------

export const FEATURE_DESCRIPTIONS: Record<string, string> = {
  amount_log: 'ln(1 + amount in major units)',
  amount_to_avg_ratio: "Amount divided by the customer's average completed amount",
  velocity_1m: 'Payments from this account in the last 60 seconds',
  velocity_1h: 'Payments from this account in the last hour',
  velocity_24h: 'Payments from this account in the last 24 hours',
  amount_sum_1h_log: 'ln(1 + sum of amounts in the last hour)',
  is_new_beneficiary: 'First payment to this payee',
  is_new_device: 'Device never seen for this account',
  is_new_country: 'Country never seen for this account',
  impossible_travel: "Country differs from the previous payment's within 60 minutes",
  hour_sin: 'Hour of day, cyclical encoding (sine)',
  hour_cos: 'Hour of day, cyclical encoding (cosine)',
  is_unusual_hour: "Hour used in under 5% of the customer's history",
  merchant_risk: 'Merchant-category risk weight',
  device_account_count: 'Distinct accounts seen on this device (mule-ring signal)',
  history_count_log: 'ln(1 + completed payments)',
  channel_risk: 'Channel risk weight (WEB 0.3, MOBILE 0.2, API 0.6, CARD 0.4)',
  is_round_amount: 'Amount is a multiple of 1,000 (structuring signal)',
  // Not a model feature: the fraud engine reports it as a reason code for unusual-hour signals.
  hour_of_day: 'Hour of day the payment was initiated',
};

export function featureDescription(name: string): string {
  return FEATURE_DESCRIPTIONS[name] ?? humanizeCode(name);
}

/** Variables an expression in rules.yaml may reference, for the rules editor help panel. */
export const RULE_VARIABLES: string[] = [
  ...Object.keys(FEATURE_DESCRIPTIONS).filter((name) => name !== 'hour_of_day'),
  'amount_major',
  'country',
  'blocked_countries',
];

export const RULE_LABELS: Record<string, string> = {
  VELOCITY_BURST: 'Velocity burst',
  LARGE_AMOUNT_NEW_BENEFICIARY: 'Large amount to new payee',
  BLOCKED_COUNTRY: 'Blocked country',
  IMPOSSIBLE_TRAVEL: 'Impossible travel',
  DEVICE_MULE_RING: 'Device mule ring',
  HIGH_VALUE: 'High value',
};

export function ruleLabel(id: string): string {
  return RULE_LABELS[id] ?? humanizeCode(id);
}

function humanizeCode(code: string): string {
  const words = code.replace(/[_-]+/g, ' ').trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// ---------------------------------------------------------------------------------------------
// Countries used by the demo device context
// ---------------------------------------------------------------------------------------------

export const HOME_COUNTRY = 'IN';
export const DEFAULT_BLOCKED_COUNTRIES = ['KP', 'IR', 'SY', 'CU'];

export const COUNTRY_NAMES: Record<string, string> = {
  IN: 'India',
  US: 'United States',
  GB: 'United Kingdom',
  AE: 'United Arab Emirates',
  SG: 'Singapore',
  DE: 'Germany',
  NG: 'Nigeria',
  RU: 'Russia',
  BR: 'Brazil',
  KP: 'North Korea',
  IR: 'Iran',
  SY: 'Syria',
  CU: 'Cuba',
};

export function countryName(code: string | null | undefined): string {
  if (!code) return '—';
  return COUNTRY_NAMES[code.toUpperCase()] ?? code.toUpperCase();
}
