import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArrowUpRight, CircleCheck, CircleX, Network, ScrollText, ShieldX } from 'lucide-react';
import { getAccount } from '@/api/accounts';
import { isApiError } from '@/api/client';
import { assignCase, getCase, getCaseAudit } from '@/api/cases';
import { getAccountNetwork } from '@/api/fraud';
import { getPayment, listPayments } from '@/api/payments';
import { queryKeys } from '@/api/queryKeys';
import type { CaseResponse, PaymentResponse } from '@/api/types';
import { useAuth } from '@/auth/useAuth';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/misc';
import { CaseStatusBadge, PriorityBadge, RiskBadge, StatusBadge } from '@/components/shared/badges';
import { IdText } from '@/components/shared/CopyButton';
import { DataTable, type Column } from '@/components/shared/DataTable';
import { DetailItem, SlaChip, TimeAgo } from '@/components/shared/misc';
import { MoneyText } from '@/components/shared/MoneyText';
import { PageHeader } from '@/components/shared/PageHeader';
import { AccountLink, PayeeName } from '@/components/shared/PayeeName';
import { AssignMenu } from '@/components/shared/AssignMenu';
import { ReasonBars, RiskGauge, RulesList } from '@/components/shared/risk';
import { CardSkeleton, EmptyState, ErrorState } from '@/components/shared/states';
import { AuditTrail } from '@/features/cases/AuditTrail';
import { DecisionDialog } from '@/features/cases/DecisionDialog';
import { NetworkGraph } from '@/features/cases/NetworkGraph';
import { CopilotPanel } from '@/features/copilot/CopilotPanel';
import { useThresholds } from '@/hooks/queries';
import { formatDate, formatDateTime, shortId } from '@/lib/format';
import { channelLabel, countryName, mccLabel, openReasonLabel, priorityMeta } from '@/lib/labels';
import { formatMoney } from '@/lib/money';
import { notifyError } from '@/lib/notify';
import { accountPath, type AccountLinkState } from '@/lib/utils';

export default function CaseDetailPage() {
  const { caseId = '' } = useParams();
  const caseQuery = useQuery({
    queryKey: queryKeys.cases.detail(caseId),
    queryFn: ({ signal }) => getCase(caseId, signal),
    enabled: caseId !== '',
  });

  if (caseQuery.isLoading) {
    return (
      <>
        <PageHeader title="Case" back={{ to: '/analyst/cases', label: 'Case queue' }} />
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="space-y-6 lg:col-span-2">
            <Skeleton className="h-80 rounded-xl" />
            <Skeleton className="h-64 rounded-xl" />
          </div>
          <Skeleton className="h-96 rounded-xl" />
        </div>
      </>
    );
  }
  if (caseQuery.error || !caseQuery.data) {
    return (
      <>
        <PageHeader title="Case" back={{ to: '/analyst/cases', label: 'Case queue' }} />
        <Card>
          <ErrorState error={caseQuery.error} title="We couldn't load this case" onRetry={() => void caseQuery.refetch()} />
        </Card>
      </>
    );
  }
  return <CaseDetail caseItem={caseQuery.data} />;
}

function CaseDetail({ caseItem }: { caseItem: CaseResponse }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const thresholds = useThresholds();
  const [dialog, setDialog] = useState<'approve' | 'decline' | null>(null);
  const resolved = caseItem.status === 'RESOLVED';
  const mine = caseItem.assignedTo === user.username;

  const payment = useQuery({
    queryKey: queryKeys.payments.detail(caseItem.paymentId),
    queryFn: ({ signal }) => getPayment(caseItem.paymentId, signal),
  });
  const audit = useQuery({
    queryKey: queryKeys.cases.audit(caseItem.id),
    queryFn: ({ signal }) => getCaseAudit(caseItem.id, signal),
  });

  const assign = useMutation({
    mutationFn: (assignee: string) => assignCase(caseItem.id, assignee),
    onSuccess: (updated, assignee) => {
      queryClient.setQueryData(queryKeys.cases.detail(caseItem.id), updated);
      void queryClient.invalidateQueries({ queryKey: queryKeys.cases.lists() });
      void queryClient.invalidateQueries({ queryKey: queryKeys.cases.audit(caseItem.id) });
      toast.success(assignee === user.username ? 'Case assigned to you' : `Case assigned to @${assignee}`);
    },
    onError: (error) => {
      if (isApiError(error) && error.status === 409) {
        toast.warning('This case was just taken by another analyst');
        void queryClient.invalidateQueries({ queryKey: queryKeys.cases.detail(caseItem.id) });
        return;
      }
      notifyError(error);
    },
  });

  const amount = formatMoney(caseItem.amountMinor, caseItem.currency);

  return (
    <>
      <PageHeader
        back={{ to: '/analyst/cases', label: 'Case queue' }}
        documentTitle={`Case ${shortId(caseItem.id)}`}
        eyebrow={
          <>
            <PriorityBadge priority={caseItem.priority} />
            <span data-testid="case-status" data-status={caseItem.status} data-resolution={caseItem.resolution ?? ''}>
              <CaseStatusBadge status={caseItem.status} resolution={caseItem.resolution} />
            </span>
            <SlaChip
              dueAt={caseItem.slaDueAt}
              breached={caseItem.slaBreached}
              resolved={resolved}
              slaMinutes={priorityMeta(caseItem.priority).slaMinutes}
            />
          </>
        }
        title={
          <span className="tabular-nums">
            {amount}
            <span className="ml-2 text-base font-normal text-muted-foreground">from @{caseItem.customerId}</span>
          </span>
        }
        description={
          <>
            Case <span className="font-mono">{shortId(caseItem.id)}</span> · {openReasonLabel(caseItem.openReason)} · opened{' '}
            <TimeAgo value={caseItem.createdAt} />
            {caseItem.assignedTo ? ` · assigned to ${mine ? 'you' : `@${caseItem.assignedTo}`}` : ' · unassigned'}
          </>
        }
        actions={
          resolved ? null : (
            <>
              <AssignMenu
                currentUser={user.username}
                assignedTo={caseItem.assignedTo}
                onAssign={(assignee) => assign.mutate(assignee)}
                loading={assign.isPending}
              />
              <Button variant="destructive" onClick={() => setDialog('decline')}>
                <ShieldX aria-hidden="true" /> Decline
              </Button>
              <Button variant="success" onClick={() => setDialog('approve')}>
                <CircleCheck aria-hidden="true" /> Approve
              </Button>
            </>
          )
        }
      />

      {resolved ? (
        <Alert variant={caseItem.resolution === 'APPROVED' ? 'success' : 'destructive'} className="mb-6">
          {caseItem.resolution === 'APPROVED' ? <CircleCheck aria-hidden="true" /> : <CircleX aria-hidden="true" />}
          <AlertTitle>
            {caseItem.resolution === 'APPROVED' ? 'Approved' : 'Declined'} by @{caseItem.decidedBy ?? 'unknown'}
            {caseItem.decidedAt ? ` on ${formatDateTime(caseItem.decidedAt)}` : ''}
            {caseItem.confirmedFraud ? ' · confirmed fraud' : ''}
          </AlertTitle>
          {caseItem.decisionNote ? <AlertDescription>“{caseItem.decisionNote}”</AlertDescription> : null}
        </Alert>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="min-w-0 space-y-6 lg:col-span-2">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Risk analysis</CardTitle>
                <CardDescription>Why the fraud engine held this payment</CardDescription>
              </div>
              <CardAction>
                <RiskBadge score={caseItem.riskScore} thresholds={thresholds} />
              </CardAction>
            </CardHeader>
            <CardContent>
              <div className="grid gap-6 md:grid-cols-[auto_1fr] md:items-start">
                <RiskGauge score={caseItem.riskScore} thresholds={thresholds} size={210} />
                <div className="space-y-5">
                  <div>
                    <h4 className="mb-3 text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                      Top contributions (SHAP)
                    </h4>
                    <ReasonBars reasons={caseItem.reasons} />
                  </div>
                  <div>
                    <h4 className="mb-2 text-xs font-semibold tracking-wider text-muted-foreground uppercase">Rules triggered</h4>
                    <RulesList rules={caseItem.rulesTriggered} />
                  </div>
                  <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-muted-foreground">
                    <span>
                      Open reason: <span className="font-medium text-foreground">{openReasonLabel(caseItem.openReason)}</span>
                    </span>
                    {caseItem.modelVersion ? (
                      <span>
                        Model <code className="font-mono">{caseItem.modelVersion}</code>
                      </span>
                    ) : null}
                  </div>
                  {caseItem.openReason === 'FRAUD_SERVICE_UNAVAILABLE' ? (
                    <Alert variant="info">
                      <AlertDescription>
                        The fraud engine did not answer within 5 seconds, so the saga failed safe into review instead of
                        auto-approving. There is no model score for this payment.
                      </AlertDescription>
                    </Alert>
                  ) : null}
                </div>
              </div>
            </CardContent>
          </Card>

          <PaymentSummaryCard paymentQuery={payment} caseItem={caseItem} />

          <RecentPaymentsCard accountId={caseItem.fromAccountId} currentPaymentId={caseItem.paymentId} />

          <NetworkCard accountId={caseItem.fromAccountId} />

          <Card>
            <CardHeader>
              <div>
                <CardTitle className="flex items-center gap-2">
                  <ScrollText className="size-4 text-muted-foreground" aria-hidden="true" /> Audit trail
                </CardTitle>
                <CardDescription>Hash-chained and tamper-evident; every action is attributed</CardDescription>
              </div>
            </CardHeader>
            <CardContent>
              {audit.isLoading ? (
                <CardSkeleton rows={4} className="p-0" />
              ) : audit.error ? (
                <ErrorState error={audit.error} onRetry={() => void audit.refetch()} compact />
              ) : (
                <AuditTrail entries={audit.data ?? []} />
              )}
            </CardContent>
          </Card>
        </div>

        <div className="min-w-0 space-y-6">
          <div className="lg:sticky lg:top-20">
            <CopilotPanel caseId={caseItem.id} />
          </div>
          <AccountSnapshotCard accountId={caseItem.fromAccountId} />
        </div>
      </div>

      <DecisionDialog kind="approve" caseItem={caseItem} open={dialog === 'approve'} onOpenChange={(open) => setDialog(open ? 'approve' : null)} />
      <DecisionDialog kind="decline" caseItem={caseItem} open={dialog === 'decline'} onOpenChange={(open) => setDialog(open ? 'decline' : null)} />
    </>
  );
}

function PaymentSummaryCard({
  paymentQuery,
  caseItem,
}: {
  paymentQuery: { data: PaymentResponse | undefined; isLoading: boolean; error: unknown; refetch: () => unknown };
  caseItem: CaseResponse;
}) {
  const payment = paymentQuery.data;
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Payment</CardTitle>
          <CardDescription>The transaction under review</CardDescription>
        </div>
        <CardAction>
          {payment ? <StatusBadge status={payment.status} /> : null}
          <Button asChild variant="ghost" size="sm">
            <Link to={`/analyst/payments/${caseItem.paymentId}`}>
              Details <ArrowUpRight aria-hidden="true" />
            </Link>
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        {paymentQuery.isLoading ? (
          <CardSkeleton rows={3} className="p-0" />
        ) : paymentQuery.error && !payment ? (
          <ErrorState error={paymentQuery.error} onRetry={() => void paymentQuery.refetch()} compact />
        ) : (
          <div className="space-y-5">
            <div className="flex flex-col gap-3 rounded-lg border bg-muted/30 p-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-xs text-muted-foreground">From @{caseItem.customerId}</p>
                <AccountLink accountId={caseItem.fromAccountId} className="text-sm" />
              </div>
              <ArrowUpRight className="hidden size-4 rotate-45 text-muted-foreground sm:block" aria-hidden="true" />
              <PayeeName accountId={caseItem.toAccountId} merchantCategory={payment?.merchantCategory} />
            </div>
            <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <DetailItem label="Amount">
                <MoneyText minor={caseItem.amountMinor} currency={caseItem.currency} className="font-semibold" />
              </DetailItem>
              <DetailItem label="Channel">{channelLabel(payment?.channel)}</DetailItem>
              <DetailItem label="Category">{mccLabel(payment?.merchantCategory)}</DetailItem>
              <DetailItem label="Created">{formatDateTime(payment?.createdAt ?? caseItem.createdAt)}</DetailItem>
              <DetailItem label="Description" className="col-span-2">
                {payment?.description || '—'}
              </DetailItem>
              <DetailItem label="Payment ID" className="col-span-2">
                <IdText id={caseItem.paymentId} />
              </DetailItem>
            </dl>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function RecentPaymentsCard({ accountId, currentPaymentId }: { accountId: string; currentPaymentId: string }) {
  const navigate = useNavigate();
  const params = { accountId, page: 0, size: 8 };
  const recent = useQuery({
    queryKey: queryKeys.payments.list(params),
    queryFn: ({ signal }) => listPayments(params, signal),
  });
  const columns: Column<PaymentResponse>[] = [
    {
      id: 'when',
      header: 'When',
      cell: (p) => (
        <span className="text-muted-foreground">
          <TimeAgo value={p.createdAt} />
        </span>
      ),
    },
    {
      id: 'merchant',
      header: 'Category',
      cell: (p) => <span className="block max-w-40 truncate">{mccLabel(p.merchantCategory)}</span>,
      hideBelow: 'sm',
    },
    { id: 'channel', header: 'Channel', cell: (p) => channelLabel(p.channel), hideBelow: 'md' },
    { id: 'risk', header: 'Risk', cell: (p) => <RiskBadge score={p.riskScore} compact /> },
    { id: 'status', header: 'Status', cell: (p) => <StatusBadge status={p.status} /> },
    {
      id: 'amount',
      header: 'Amount',
      align: 'right',
      cell: (p) => <MoneyText minor={p.amountMinor} currency={p.currency} className="font-medium" />,
    },
  ];
  return (
    <Card className="gap-0 overflow-hidden">
      <CardHeader>
        <div>
          <CardTitle>Customer&apos;s recent payments</CardTitle>
          <CardDescription>Same source account, newest first. The payment under review is highlighted.</CardDescription>
        </div>
      </CardHeader>
      <DataTable
        columns={columns}
        rows={recent.data?.content}
        getRowId={(p) => p.id}
        isLoading={recent.isLoading}
        error={recent.error}
        onRetry={() => void recent.refetch()}
        onRowClick={(p) => navigate(`/analyst/payments/${p.id}`)}
        rowClassName={(p) => (p.id === currentPaymentId ? 'bg-accent/50' : undefined)}
        skeletonRows={4}
        empty={<EmptyState title="No other payments from this account" compact />}
      />
    </Card>
  );
}

function NetworkCard({ accountId }: { accountId: string }) {
  const network = useQuery({
    queryKey: queryKeys.fraud.network(accountId),
    queryFn: ({ signal }) => getAccountNetwork(accountId, signal),
    retry: false,
    meta: { silent: true },
  });
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle className="flex items-center gap-2">
            <Network className="size-4 text-muted-foreground" aria-hidden="true" /> Linked accounts
          </CardTitle>
          <CardDescription>Accounts that share devices or IP addresses with this customer (mule-ring signal)</CardDescription>
        </div>
        {network.data ? (
          <CardAction>
            <Badge tone={network.data.linkedAccountCount >= 4 ? 'danger' : network.data.linkedAccountCount > 0 ? 'warning' : 'success'}>
              {network.data.linkedAccountCount} linked
            </Badge>
          </CardAction>
        ) : null}
      </CardHeader>
      <CardContent>
        {network.isLoading ? (
          <Skeleton className="h-72 rounded-lg" />
        ) : network.error ? (
          <ErrorState error={network.error} title="Network graph unavailable" onRetry={() => void network.refetch()} compact />
        ) : network.data && network.data.nodes.length > 1 ? (
          <NetworkGraph network={network.data} />
        ) : (
          <EmptyState icon={Network} title="No shared devices or IPs" description="This account has not been seen alongside other accounts." compact />
        )}
      </CardContent>
    </Card>
  );
}

function AccountSnapshotCard({ accountId }: { accountId: string }) {
  const account = useQuery({
    queryKey: queryKeys.accounts.detail(accountId),
    queryFn: ({ signal }) => getAccount(accountId, signal),
  });
  const a = account.data;
  const linkState: AccountLinkState = { accountId };
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Account snapshot</CardTitle>
          <CardDescription>Source account at a glance</CardDescription>
        </div>
        <CardAction>
          <Button asChild variant="ghost" size="sm">
            <Link to={accountPath(a ?? { id: accountId })} state={linkState}>
              Explore <ArrowUpRight aria-hidden="true" />
            </Link>
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        {account.isLoading ? (
          <CardSkeleton rows={4} className="p-0" />
        ) : account.error || !a ? (
          <ErrorState error={account.error} compact onRetry={() => void account.refetch()} />
        ) : (
          <dl className="grid grid-cols-2 gap-4">
            <DetailItem label="Owner" className="col-span-2">
              {a.ownerName ?? a.ownerId} <span className="text-muted-foreground">@{a.ownerId}</span>
              {a.accountNumber ? <span className="font-mono text-xs text-muted-foreground"> · {a.accountNumber}</span> : null}
            </DetailItem>
            <DetailItem label="Available">
              <MoneyText minor={a.availableMinor} currency={a.currency} className="font-semibold" />
            </DetailItem>
            <DetailItem label="On hold">
              <MoneyText minor={a.heldMinor} currency={a.currency} />
            </DetailItem>
            <DetailItem label="Ledger balance">
              <MoneyText minor={a.ledgerBalanceMinor} currency={a.currency} />
            </DetailItem>
            <DetailItem label="Status">
              <Badge tone={a.status === 'ACTIVE' ? 'success' : 'danger'}>{a.status}</Badge>
            </DetailItem>
            <DetailItem label="Home country">{countryName('IN')}</DetailItem>
            <DetailItem label="Customer since">{formatDate(a.createdAt)}</DetailItem>
          </dl>
        )}
      </CardContent>
    </Card>
  );
}
