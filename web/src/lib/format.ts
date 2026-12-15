import { format, formatDistanceToNowStrict, isValid, parseISO } from 'date-fns';

function toDate(value: string | number | Date | null | undefined): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const date = typeof value === 'string' ? parseISO(value) : new Date(value);
  return isValid(date) ? date : null;
}

/** 09 Dec 2026, 10:15:30 (local time). */
export function formatDateTime(value: string | number | Date | null | undefined): string {
  const date = toDate(value);
  return date ? format(date, 'dd MMM yyyy, HH:mm:ss') : '—';
}

/** 09 Dec 2026 */
export function formatDate(value: string | number | Date | null | undefined): string {
  const date = toDate(value);
  return date ? format(date, 'dd MMM yyyy') : '—';
}

/** 10:15:30 */
export function formatTime(value: string | number | Date | null | undefined): string {
  const date = toDate(value);
  return date ? format(date, 'HH:mm:ss') : '—';
}

/** 10:15:30.123 (used on the payment timeline to show sub-second saga steps). */
export function formatTimeMs(value: string | number | Date | null | undefined): string {
  const date = toDate(value);
  return date ? format(date, 'HH:mm:ss.SSS') : '—';
}

/** "3 minutes ago" */
export function formatRelative(value: string | number | Date | null | undefined): string {
  const date = toDate(value);
  if (!date) return '—';
  if (Math.abs(Date.now() - date.getTime()) < 5_000) return 'just now';
  return formatDistanceToNowStrict(date, { addSuffix: true });
}

export function toEpochMs(value: string | number | Date | null | undefined): number | null {
  const date = toDate(value);
  return date ? date.getTime() : null;
}

/** 412 ms, 2.4 s, 3m 12s, 1h 05m */
export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '—';
  const abs = Math.abs(ms);
  if (abs < 1000) return `${Math.round(abs)} ms`;
  if (abs < 60_000) return `${(abs / 1000).toFixed(abs < 10_000 ? 1 : 0)} s`;
  const totalSeconds = Math.round(abs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}h ${String(minutes).padStart(2, '0')}m`;
  return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
}

/** Countdown text for SLA chips: "14m 05s", "2h 10m", "3d 4h". */
export function formatCountdown(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(Math.abs(totalSeconds)));
  const days = Math.floor(s / 86_400);
  const hours = Math.floor((s % 86_400) / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  const seconds = s % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${String(minutes).padStart(2, '0')}m`;
  return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
}

const numberFormat = new Intl.NumberFormat('en-US');

export function formatNumber(value: number | null | undefined, maximumFractionDigits = 0): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  if (maximumFractionDigits === 0) return numberFormat.format(Math.round(value));
  return new Intl.NumberFormat('en-US', { maximumFractionDigits }).format(value);
}

/** 0.9167 -> "91.7%" */
export function formatPercent(ratio: number | null | undefined, fractionDigits = 1): string {
  if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) return '—';
  return `${(ratio * 100).toFixed(fractionDigits)}%`;
}

/** Risk scores are probabilities in [0, 1]; show two decimals. */
export function formatScore(score: number | null | undefined, digits = 2): string {
  if (score === null || score === undefined || !Number.isFinite(score)) return '—';
  return score.toFixed(digits);
}

/** First 8 characters of a UUID, enough to recognise it on screen. */
export function shortId(id: string | null | undefined): string {
  if (!id) return '—';
  return id.length > 8 ? id.slice(0, 8) : id;
}

/** Masked account reference, e.g. "•••• 0001". */
export function maskAccountId(id: string | null | undefined): string {
  if (!id) return '—';
  return `•••• ${id.replace(/-/g, '').slice(-4)}`;
}

/** Account reference for display: the account number (PG-000-01-IN) when known, else the masked id. */
export function accountRef(account: { id: string; accountNumber?: string | null } | null | undefined): string {
  if (!account) return '—';
  return account.accountNumber ? account.accountNumber : maskAccountId(account.id);
}

/** VELOCITY_BURST -> "Velocity burst", amount_to_avg_ratio -> "Amount to avg ratio". */
export function humanize(code: string | null | undefined): string {
  if (!code) return '—';
  const words = code.replace(/[_-]+/g, ' ').trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Initials for avatars: "Sanidhya Sharma" -> "SS", "deepika-p" -> "DE". */
export function initials(name: string | null | undefined): string {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  return name.trim().slice(0, 2).toUpperCase();
}

/** Pretty-print JSON strings when possible, otherwise return the input unchanged. */
export function prettyJson(raw: string | null | undefined): string {
  if (!raw) return '';
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}
