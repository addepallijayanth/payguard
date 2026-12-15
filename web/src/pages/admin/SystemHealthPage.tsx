import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import type { AuditVerifyResult, LedgerIntegrityReport } from '@/api/types';
import {
  Activity,
  BookOpen,
  BrainCircuit,
  CircleCheck,
  CircleX,
  ExternalLink,
  KeyRound,
  Layers,
  Link2,
  RefreshCw,
  Scale,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';
import { getLedgerIntegrity } from '@/api/accounts';
import { verifyAuditChain } from '@/api/cases';
import { getModelInfo } from '@/api/fraud';
import { queryKeys } from '@/api/queryKeys';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/misc';
import { PageHeader } from '@/components/shared/PageHeader';
import { ErrorState } from '@/components/shared/states';
import { TimeAgo } from '@/components/shared/misc';
import { IdText } from '@/components/shared/CopyButton';
import { AccountLink } from '@/components/shared/PayeeName';
import { config } from '@/config';
import { useCopilotStatus } from '@/hooks/queries';
import { formatDateTime, formatNumber } from '@/lib/format';
import { formatMoney } from '@/lib/money';
import { cn } from '@/lib/utils';
import { useRealtime } from '@/realtime/hooks';

export default function SystemHealthPage() {
  const integrity = useQuery({
    queryKey: queryKeys.ledger.integrity(),
    queryFn: ({ signal }) => getLedgerIntegrity(signal),
    refetchInterval: 60_000,
  });
  const audit = useQuery({
    queryKey: queryKeys.audit.verify(),
    queryFn: ({ signal }) => verifyAuditChain(signal),
    staleTime: 60_000,
  });

  return (
    <>
      <PageHeader
        title="System health"
        description="Financial integrity checks, tamper-evidence and the operational tooling around PayGuard."
        actions={
          <Button
            variant="outline"
            onClick={() => {
              void integrity.refetch();
              void audit.refetch();
            }}
            loading={integrity.isFetching || audit.isFetching}
          >
            <RefreshCw aria-hidden="true" /> Re-run checks
          </Button>
        }
      />

      <div className="mb-6 grid gap-6 lg:grid-cols-3">
        <LedgerIntegrityCard query={integrity} />
        <AuditChainCard query={audit} />
      </div>

      <ServiceStatusRow />

      <section aria-labelledby="tools-heading" className="mt-8">
        <h2 id="tools-heading" className="mb-3 text-sm font-semibold">
          Operations tooling
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <ToolLink href={config.links.grafana} icon={Activity} title="Grafana" text="Dashboards for payments, saga latency, Kafka lag and fraud metrics." />
          <ToolLink href={config.links.kafkaUi} icon={Layers} title="Kafka UI" text="Topics, consumer groups, DLTs and message browsing (Kafbat)." />
          <ToolLink href={config.links.swagger} icon={BookOpen} title="Swagger UI" text="Aggregated OpenAPI for every service, with Keycloak PKCE login." />
          <ToolLink href={config.links.keycloak} icon={KeyRound} title="Keycloak" text="Realm payguard: users, roles and the web/CLI/copilot clients." />
        </div>
      </section>
    </>
  );
}

function LedgerIntegrityCard({ query }: { query: UseQueryResult<LedgerIntegrityReport> }) {
  const report = query.data;
  const imbalances = Object.entries(report?.imbalanceByCurrency ?? {});
  return (
    <Card className="lg:col-span-2">
      <CardHeader>
        <div>
          <CardTitle className="flex items-center gap-2">
            <Scale className="size-4 text-muted-foreground" aria-hidden="true" /> Ledger integrity
          </CardTitle>
          <CardDescription>Double-entry reconciliation: every journal must net to zero and balances must match postings</CardDescription>
        </div>
        {report ? (
          <CardAction>
            <span className="text-xs text-muted-foreground">
              Checked <TimeAgo value={report.checkedAt} />
            </span>
          </CardAction>
        ) : null}
      </CardHeader>
      <CardContent>
        {query.isLoading ? (
          <Skeleton className="h-48 rounded-lg" />
        ) : query.error || !report ? (
          <ErrorState error={query.error} title="Integrity report unavailable" onRetry={() => void query.refetch()} compact />
        ) : (
          <div className="space-y-5">
            <div
              className={cn(
                'flex items-center gap-4 rounded-xl p-5',
                report.balanced
                  ? 'bg-linear-to-r from-emerald-50 to-emerald-50/30 ring-1 ring-emerald-200 dark:from-emerald-400/10 dark:to-transparent dark:ring-emerald-400/20'
                  : 'bg-linear-to-r from-rose-50 to-rose-50/30 ring-1 ring-rose-200 dark:from-rose-400/10 dark:to-transparent dark:ring-rose-400/20',
              )}
              role="status"
            >
              <span
                className={cn(
                  'flex size-14 shrink-0 items-center justify-center rounded-full text-white shadow-lg',
                  report.balanced ? 'bg-emerald-500 shadow-emerald-500/30' : 'bg-rose-500 shadow-rose-500/30',
                )}
              >
                {report.balanced ? <CircleCheck className="size-7" aria-hidden="true" /> : <CircleX className="size-7" aria-hidden="true" />}
              </span>
              <div>
                <p className={cn('text-xl font-semibold', report.balanced ? 'text-emerald-800 dark:text-emerald-300' : 'text-rose-800 dark:text-rose-300')}>
                  {report.balanced ? 'Ledger balanced' : 'Ledger out of balance'}
                </p>
                <p className="text-sm text-muted-foreground">
                  {report.balanced
                    ? 'All journals net to zero and every account balance matches its postings.'
                    : `${formatNumber(report.accountsMismatched)} account(s) disagree with their postings. Investigate before settling more payments.`}
                </p>
              </div>
            </div>

            <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <Stat label="Journals" value={formatNumber(report.journalCount)} />
              <Stat label="Entries" value={formatNumber(report.entryCount)} />
              <Stat label="Accounts checked" value={formatNumber(report.accountsChecked)} />
              <Stat label="Mismatched" value={formatNumber(report.accountsMismatched)} danger={report.accountsMismatched > 0} />
            </dl>

            {imbalances.length > 0 ? (
              <div>
                <h4 className="mb-2 text-xs font-semibold tracking-wider text-muted-foreground uppercase">Net imbalance by currency</h4>
                <div className="flex flex-wrap gap-2">
                  {imbalances.map(([currency, minor]) => (
                    <Badge key={currency} tone={minor === 0 ? 'success' : 'danger'} className="font-mono">
                      {currency} {formatMoney(minor, currency)}
                    </Badge>
                  ))}
                </div>
              </div>
            ) : null}

            {(report.mismatchedAccountIds ?? []).length > 0 ? (
              <div>
                <h4 className="mb-2 text-xs font-semibold tracking-wider text-muted-foreground uppercase">Mismatched accounts</h4>
                <ul className="flex flex-wrap gap-2">
                  {(report.mismatchedAccountIds ?? []).map((id) => (
                    <li key={id}>
                      <AccountLink accountId={id} />
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function AuditChainCard({ query }: { query: UseQueryResult<AuditVerifyResult> }) {
  const result = query.data;
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle className="flex items-center gap-2">
            <Link2 className="size-4 text-muted-foreground" aria-hidden="true" /> Audit chain
          </CardTitle>
          <CardDescription>Each entry hashes the previous one; any edit breaks the chain</CardDescription>
        </div>
      </CardHeader>
      <CardContent>
        {query.isLoading ? (
          <Skeleton className="h-48 rounded-lg" />
        ) : query.error || !result ? (
          <ErrorState error={query.error} title="Verification unavailable" onRetry={() => void query.refetch()} compact />
        ) : (
          <div className="flex flex-col items-center gap-3 py-2 text-center" role="status">
            <span
              className={cn(
                'flex size-16 items-center justify-center rounded-full ring-8',
                result.valid
                  ? 'bg-emerald-500 text-white ring-emerald-500/15'
                  : 'bg-rose-500 text-white ring-rose-500/15',
              )}
            >
              {result.valid ? <CircleCheck className="size-8" aria-hidden="true" /> : <CircleX className="size-8" aria-hidden="true" />}
            </span>
            <div>
              <p className="text-lg font-semibold">{result.valid ? 'Chain intact' : 'Chain broken'}</p>
              <p className="text-sm text-muted-foreground">
                <span className="font-medium text-foreground tabular-nums">{formatNumber(result.entriesChecked)}</span> entries verified
              </p>
            </div>
            {!result.valid && result.firstInvalidId ? (
              <div className="text-xs text-rose-700 dark:text-rose-300">
                First invalid entry <IdText id={result.firstInvalidId} />
              </div>
            ) : null}
            <p className="text-xs text-muted-foreground">Verified {formatDateTime(result.checkedAt)}</p>
            <Button variant="outline" size="sm" onClick={() => void query.refetch()} loading={query.isFetching}>
              <RefreshCw aria-hidden="true" /> Verify again
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function ServiceStatusRow() {
  const { status } = useRealtime();
  const copilot = useCopilotStatus();
  const model = useQuery({
    queryKey: queryKeys.fraud.model(),
    queryFn: ({ signal }) => getModelInfo(signal),
    retry: false,
    meta: { silent: true },
  });

  return (
    <section aria-label="Service status" className="grid gap-4 md:grid-cols-3">
      <StatusTile
        icon={Activity}
        title="Real-time channel"
        ok={status === 'connected'}
        pending={status === 'connecting' || status === 'reconnecting'}
        detail={status === 'connected' ? 'STOMP over WebSocket via the gateway' : `Status: ${status}`}
      />
      <StatusTile
        icon={BrainCircuit}
        title="Fraud model"
        ok={!!model.data}
        pending={model.isLoading}
        detail={model.data ? `${model.data.algorithm} · ${model.data.version}` : 'fraud-service did not answer'}
      />
      <StatusTile
        icon={Sparkles}
        title="AI copilot"
        ok={!!copilot.data?.available}
        pending={copilot.isLoading}
        warn={!!copilot.data && !copilot.data.available}
        detail={
          copilot.data?.available
            ? `${copilot.data.provider ?? 'LLM'} · ${copilot.data.chatModel ?? ''}`
            : copilot.data
              ? 'Service up, model unavailable (rule-based fallback)'
              : 'Offline (optional "ai" compose profile)'
        }
      />
    </section>
  );
}

function StatusTile({
  icon: Icon,
  title,
  ok,
  pending,
  warn,
  detail,
}: {
  icon: LucideIcon;
  title: string;
  ok: boolean;
  pending?: boolean;
  warn?: boolean;
  detail: string;
}) {
  const label = pending ? 'Checking' : ok ? 'Operational' : warn ? 'Degraded' : 'Unavailable';
  const tone = pending ? 'neutral' : ok ? 'success' : warn ? 'warning' : 'danger';
  return (
    <Card className="flex-row items-center gap-4 p-4">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
        <Icon className="size-5" aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-medium">{title}</p>
          <Badge tone={tone}>{label}</Badge>
        </div>
        <p className="mt-0.5 truncate text-xs text-muted-foreground" title={detail}>
          {detail}
        </p>
      </div>
    </Card>
  );
}

function Stat({ label, value, danger }: { label: string; value: string; danger?: boolean }) {
  return (
    <div className="rounded-lg border bg-muted/30 p-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn('mt-1 text-lg font-semibold tabular-nums', danger && 'text-rose-600 dark:text-rose-400')}>{value}</dd>
    </div>
  );
}

function ToolLink({ href, icon: Icon, title, text }: { href: string; icon: LucideIcon; title: string; text: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer noopener"
      className="group flex flex-col gap-2 rounded-xl border bg-card p-4 shadow-xs transition-all hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
    >
      <span className="flex items-center justify-between">
        <span className="flex size-9 items-center justify-center rounded-lg bg-accent text-accent-foreground">
          <Icon className="size-4" aria-hidden="true" />
        </span>
        <ExternalLink className="size-4 text-muted-foreground transition-colors group-hover:text-primary" aria-hidden="true" />
      </span>
      <span className="text-sm font-semibold">{title}</span>
      <span className="text-xs text-muted-foreground">{text}</span>
      <span className="truncate font-mono text-[11px] text-muted-foreground/80">{href}</span>
    </a>
  );
}
