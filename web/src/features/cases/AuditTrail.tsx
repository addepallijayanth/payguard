import { CircleCheck, CircleX, Inbox, Link2, ScrollText, UserCheck } from 'lucide-react';
import type { AuditEntry } from '@/api/types';
import { formatDateTime, humanize } from '@/lib/format';
import { cn } from '@/lib/utils';

function iconFor(action: string) {
  const a = action.toUpperCase();
  if (a.includes('APPROV')) return { Icon: CircleCheck, tone: 'bg-emerald-500' };
  if (a.includes('DECLIN')) return { Icon: CircleX, tone: 'bg-rose-500' };
  if (a.includes('ASSIGN')) return { Icon: UserCheck, tone: 'bg-sky-500' };
  if (a.includes('OPEN') || a.includes('CREAT')) return { Icon: Inbox, tone: 'bg-amber-500' };
  return { Icon: ScrollText, tone: 'bg-slate-400' };
}

function renderValue(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

/** Hash-chained, tamper-evident audit entries for a case (oldest first). */
export function AuditTrail({ entries }: { entries: AuditEntry[] }) {
  const sorted = [...entries].sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
  if (sorted.length === 0) {
    return <p className="text-sm text-muted-foreground">No audit entries yet.</p>;
  }
  return (
    <ol className="relative space-y-5" aria-label="Audit trail">
      {sorted.map((entry, index) => {
        const { Icon, tone } = iconFor(entry.action);
        const details = Object.entries(entry.details ?? {}).filter(([, v]) => v !== null && v !== undefined && v !== '');
        return (
          <li key={entry.id} className="relative flex gap-3">
            {index < sorted.length - 1 ? (
              <span className="absolute top-8 left-[13px] h-[calc(100%-0.75rem)] w-px bg-border" aria-hidden="true" />
            ) : null}
            <span className={cn('relative z-10 flex size-7 shrink-0 items-center justify-center rounded-full text-white ring-4 ring-card', tone)}>
              <Icon className="size-3.5" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <p className="text-sm font-medium">
                  {humanize(entry.action)} <span className="font-normal text-muted-foreground">by @{entry.actor}</span>
                </p>
                <time className="text-xs text-muted-foreground tabular-nums" dateTime={entry.occurredAt}>
                  {formatDateTime(entry.occurredAt)}
                </time>
              </div>
              {details.length > 0 ? (
                <dl className="flex flex-wrap gap-1.5">
                  {details.slice(0, 8).map(([key, value]) => (
                    <div key={key} className="inline-flex max-w-full items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-xs">
                      <dt className="text-muted-foreground">{humanize(key)}:</dt>
                      <dd className="truncate font-medium">{renderValue(value)}</dd>
                    </div>
                  ))}
                </dl>
              ) : null}
              <p className="flex items-center gap-1 font-mono text-[10px] text-muted-foreground" title={`prev ${entry.prevHash ?? '∅'} → ${entry.hash}`}>
                <Link2 className="size-3" aria-hidden="true" />
                {(entry.prevHash ?? 'genesis').slice(0, 10)} → {entry.hash.slice(0, 10)}
              </p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
