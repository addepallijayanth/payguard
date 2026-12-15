import { Link, useLocation, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, CircleAlert, Inbox, Radio, RefreshCw, Repeat, ShieldCheck, Timer } from 'lucide-react';
import { getPayment } from '@/api/payments';
import { queryKeys } from '@/api/queryKeys';
import type { PaymentResponse } from '@/api/types';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/misc';
import { DecisionBadge, StatusBadge } from '@/components/shared/badges';
import { IdText } from '@/components/shared/CopyButton';
import { DetailItem, TimeAgo } from '@/components/shared/misc';
import { MoneyText } from '@/components/shared/MoneyText';
import { PageHeader } from '@/components/shared/PageHeader';
import { AccountNumberText, PayeeName } from '@/components/shared/PayeeName';
import { PaymentTimeline } from '@/components/shared/PaymentTimeline';
import { ReasonBars, RiskGauge, RulesList } from '@/components/shared/risk';
import { ErrorState } from '@/components/shared/states';
import { useThresholds } from '@/hooks/queries';
import { formatDateTime } from '@/lib/format';
import { channelLabel, describeFailure, isTerminalStatus, mccLabel, paymentStatusMeta } from '@/lib/labels';
import { formatMoney } from '@/lib/money';
import { useRealtime } from '@/realtime/hooks';

interface PaymentDetailViewProps {
  variant: 'customer' | 'analyst';
}

export function PaymentDetailView({ variant }: PaymentDetailViewProps) {
  const { paymentId = '' } = useParams();
  const location = useLocation();
  const navState = (location.state ?? {}) as { replayed?: boolean; idempotencyKey?: string };
  const { status: wsStatus } = useRealtime();
  const thresholds = useThresholds(variant === 'analyst');

  const query = useQuery({
    queryKey: queryKeys.payments.detail(paymentId),
    queryFn: ({ signal }) => getPayment(paymentId, signal),
    enabled: paymentId !== '',
    // Live updates arrive over STOMP; poll every 2 s as a fallback until the saga finishes.
    refetchInterval: (q) => {
      const status = q.state.data?.status;
      if (status && isTerminalStatus(status)) return false;
      return wsStatus === 'connected' ? 10_000 : 2_000;
    },
  });

  const backLink = variant === 'customer' ? { to: '/app/payments', label: 'All payments' } : { to: '/analyst/live', label: 'Live monitor' };

  if (query.isLoading) {
    return (
      <>
        <PageHeader title="Payment" back={backLink} />
        <div className="grid gap-6 lg:grid-cols-3">
          <Skeleton className="h-96 rounded-xl lg:col-span-2" />
          <Skeleton className="h-96 rounded-xl" />
        </div>
      </>
    );
  }
  if (query.error || !query.data) {
    return (
      <>
        <PageHeader title="Payment" back={backLink} />
        <Card>
          <ErrorState error={query.error} title="We couldn't load this payment" onRetry={() => void query.refetch()} />
        </Card>
      </>
    );
  }

  const payment = query.data;
  const terminal = isTerminalStatus(payment.status);
  const failure = payment.status === 'FAILED' || payment.status === 'DECLINED' ? describeFailure(payment.failureReason) : null;

  return (
    <>
      <PageHeader
        back={backLink}
        documentTitle={`Payment ${formatMoney(payment.amountMinor, payment.currency)}`}
        eyebrow={
          <>
            <span data-testid="payment-status" data-status={payment.status}>
              <StatusBadge status={payment.status} />
            </span>
            {navState.replayed ? (
              <Badge tone="info" title="The server answered from its idempotency store">
                <Repeat aria-hidden="true" /> Replayed
              </Badge>
            ) : null}
            <LiveHint terminal={terminal} wsConnected={wsStatus === 'connected'} />
          </>
        }
        title={
          <span className="tabular-nums">
            {formatMoney(payment.amountMinor, payment.currency)}
            <span className="ml-2 text-base font-normal text-muted-foreground">{payment.description || mccLabel(payment.merchantCategory)}</span>
          </span>
        }
        description={paymentStatusMeta(payment.status).description}
        actions={
          variant === 'customer' ? (
            <Button asChild variant="outline">
              <Link to={`/app/send?from=${payment.fromAccountId}`}>
                <RefreshCw aria-hidden="true" />
                New payment
              </Link>
            </Button>
          ) : payment.caseId ? (
            <Button asChild>
              <Link to={`/analyst/cases/${payment.caseId}`}>
                <Inbox aria-hidden="true" />
                Open case
                <ArrowRight aria-hidden="true" />
              </Link>
            </Button>
          ) : null
        }
      />

      {failure ? (
        <Alert variant="destructive" className="mb-6">
          <CircleAlert aria-hidden="true" />
          <AlertTitle>{payment.status === 'DECLINED' ? 'Payment declined' : 'Payment failed'}</AlertTitle>
          <AlertDescription>
            <p>{failure}</p>
            {payment.failureReason ? <code className="font-mono text-xs opacity-80">{payment.failureReason}</code> : null}
          </AlertDescription>
        </Alert>
      ) : null}
      {payment.status === 'IN_REVIEW' && variant === 'customer' ? (
        <Alert variant="warning" className="mb-6">
          <ShieldCheck aria-hidden="true" />
          <AlertTitle>Held for a quick security review</AlertTitle>
          <AlertDescription>
            Something about this payment looked unusual, so a PayGuard analyst is checking it. Your funds stay reserved and are never lost:
            the payment completes if approved, or the hold is released.
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Progress</CardTitle>
                <CardDescription>Each step of the payment saga, with timings</CardDescription>
              </div>
              <CardAction>
                {query.isFetching ? <span className="text-xs text-muted-foreground">Refreshing…</span> : null}
              </CardAction>
            </CardHeader>
            <CardContent>
              <PaymentTimeline payment={payment} />
            </CardContent>
          </Card>

          <RiskCard payment={payment} thresholds={thresholds} />
        </div>

        <Card className="h-fit">
          <CardHeader>
            <CardTitle>Details</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="mb-5 rounded-lg border bg-muted/30 p-3">
              <p className="mb-2 text-xs font-medium text-muted-foreground">Paid to</p>
              <PayeeName accountId={payment.toAccountId} merchantCategory={payment.merchantCategory} />
            </div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-4">
              <DetailItem label="Amount">
                <MoneyText minor={payment.amountMinor} currency={payment.currency} className="font-medium" />
              </DetailItem>
              <DetailItem label="Channel">{channelLabel(payment.channel)}</DetailItem>
              <DetailItem label="From account">
                {variant === 'analyst' ? (
                  <Link to={`/analyst/accounts/${payment.fromAccountId}`} className="font-mono text-xs text-primary hover:underline">
                    <AccountNumberText accountId={payment.fromAccountId} />
                  </Link>
                ) : (
                  <span className="font-mono text-xs">
                    <AccountNumberText accountId={payment.fromAccountId} />
                  </span>
                )}
              </DetailItem>
              <DetailItem label="Category">{mccLabel(payment.merchantCategory)}</DetailItem>
              {variant === 'analyst' ? <DetailItem label="Customer">@{payment.customerId}</DetailItem> : null}
              {variant === 'analyst' ? (
                <DetailItem label="Payee account">
                  <Link to={`/analyst/accounts/${payment.toAccountId}`} className="font-mono text-xs text-primary hover:underline">
                    <AccountNumberText accountId={payment.toAccountId} />
                  </Link>
                </DetailItem>
              ) : null}
              <DetailItem label="Created" className="col-span-2">
                {formatDateTime(payment.createdAt)} · <TimeAgo value={payment.createdAt} className="text-muted-foreground" />
              </DetailItem>
              <DetailItem label="Last update" className="col-span-2">
                {formatDateTime(payment.updatedAt)}
              </DetailItem>
              <DetailItem label="Payment ID" className="col-span-2">
                <IdText id={payment.id} />
              </DetailItem>
              {navState.idempotencyKey ? (
                <DetailItem label="Idempotency-Key" className="col-span-2">
                  <IdText id={navState.idempotencyKey} />
                </DetailItem>
              ) : null}
            </dl>
          </CardContent>
        </Card>
      </div>
    </>
  );
}

function LiveHint({ terminal, wsConnected }: { terminal: boolean; wsConnected: boolean }) {
  if (terminal) {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
        <ShieldCheck className="size-3.5" aria-hidden="true" /> Final status
      </span>
    );
  }
  return wsConnected ? (
    <span className="inline-flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400">
      <Radio className="size-3.5" aria-hidden="true" /> Live via WebSocket
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 text-xs text-amber-700 dark:text-amber-400">
      <Timer className="size-3.5" aria-hidden="true" /> Polling every 2 s
    </span>
  );
}

function RiskCard({ payment, thresholds }: { payment: PaymentResponse; thresholds: { review: number; decline: number } }) {
  const scored = payment.riskScore !== null && payment.riskScore !== undefined;
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Fraud screening</CardTitle>
          <CardDescription>
            {scored
              ? 'Machine-learning score with the signals that drove it'
              : payment.status === 'PENDING' || payment.status === 'FUNDS_RESERVED'
                ? 'Scoring in progress…'
                : 'This payment was not scored'}
          </CardDescription>
        </div>
        <CardAction>
          <DecisionBadge decision={payment.decision} />
        </CardAction>
      </CardHeader>
      <CardContent>
        <div className="grid gap-6 md:grid-cols-[auto_1fr] md:items-start">
          <RiskGauge score={payment.riskScore} thresholds={thresholds} size={200} />
          <div className="space-y-5">
            <div>
              <h4 className="mb-3 text-xs font-semibold tracking-wider text-muted-foreground uppercase">Why</h4>
              <ReasonBars reasons={payment.decisionReasons} />
            </div>
            <div>
              <h4 className="mb-2 text-xs font-semibold tracking-wider text-muted-foreground uppercase">Rules triggered</h4>
              <RulesList rules={payment.rulesTriggered} />
            </div>
            {payment.modelVersion ? (
              <p className="text-xs text-muted-foreground">
                Model <code className="font-mono">{payment.modelVersion}</code>
              </p>
            ) : null}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
