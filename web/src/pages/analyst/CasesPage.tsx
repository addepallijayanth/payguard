import { useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Inbox, X } from 'lucide-react';
import { isApiError } from '@/api/client';
import { assignCase, listCases } from '@/api/cases';
import { queryKeys } from '@/api/queryKeys';
import type { CaseListParams, CaseOpenedEvent, CasePriority, CaseResponse, CaseStatus, WsMessage } from '@/api/types';
import { useAuth } from '@/auth/useAuth';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Avatar, AvatarFallback } from '@/components/ui/misc';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { CaseStatusBadge, PriorityBadge, RiskBadge } from '@/components/shared/badges';
import { AssignMenu } from '@/components/shared/AssignMenu';
import { DataTable, Pagination, type Column } from '@/components/shared/DataTable';
import { SlaChip, TimeAgo } from '@/components/shared/misc';
import { MoneyText } from '@/components/shared/MoneyText';
import { PageHeader } from '@/components/shared/PageHeader';
import { EmptyState } from '@/components/shared/states';
import { useCaseStats, useThresholds } from '@/hooks/queries';
import { formatNumber, initials, shortId } from '@/lib/format';
import { CASE_PRIORITIES, openReasonLabel, priorityMeta, ruleLabel } from '@/lib/labels';
import { notifyError } from '@/lib/notify';
import { cn } from '@/lib/utils';
import { useStompSubscription } from '@/realtime/hooks';

const ALL = 'ALL';
const STATUS_TABS: { value: CaseStatus | typeof ALL; label: string }[] = [
  { value: 'OPEN', label: 'Open' },
  { value: 'IN_PROGRESS', label: 'In progress' },
  { value: 'RESOLVED', label: 'Resolved' },
  { value: ALL, label: 'All' },
];

export default function CasesPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const thresholds = useThresholds();
  const caseStats = useCaseStats(15_000);
  const [params, setParams] = useSearchParams();

  const status = (params.get('status') ?? 'OPEN') as CaseStatus | typeof ALL;
  const priority = (params.get('priority') ?? ALL) as CasePriority | typeof ALL;
  const assignee = params.get('assignee') ?? ALL;
  const page = Math.max(0, Number(params.get('page') ?? 0) || 0);
  const size = Number(params.get('size') ?? 20) || 20;

  const query: CaseListParams = {
    status: status === ALL ? undefined : status,
    priority: priority === ALL ? undefined : priority,
    assignee: assignee === 'ME' ? user.username : undefined,
    page,
    size,
  };

  const cases = useQuery({
    queryKey: queryKeys.cases.list(query),
    queryFn: ({ signal }) => listCases(query, signal),
    placeholderData: keepPreviousData,
    refetchInterval: 15_000,
  });

  const assign = useMutation({
    mutationFn: ({ caseId, assignee }: { caseId: string; assignee: string }) => assignCase(caseId, assignee),
    onSuccess: (updated, { assignee }) => {
      toast.success(`Case ${shortId(updated.id)} assigned to ${assignee === user.username ? 'you' : `@${assignee}`}`);
      void queryClient.invalidateQueries({ queryKey: queryKeys.cases.all });
    },
    onError: (error) => {
      if (isApiError(error) && error.status === 409) {
        toast.warning('Someone else just picked up this case', { description: 'The queue has been refreshed.' });
        void queryClient.invalidateQueries({ queryKey: queryKeys.cases.lists() });
        return;
      }
      notifyError(error);
    },
  });

  // Aggregate bursts of CaseOpened events into a single toast (critical ones are announced app-wide).
  const pendingRef = useRef<CaseOpenedEvent[]>([]);
  const timerRef = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timerRef.current), []);
  useStompSubscription<CaseOpenedEvent>('/topic/cases', (message: WsMessage<CaseOpenedEvent>) => {
    if (message.type !== 'CaseOpened' || !message.data?.caseId || message.data.priority === 'CRITICAL') return;
    pendingRef.current.push(message.data);
    if (timerRef.current !== undefined) return;
    timerRef.current = window.setTimeout(() => {
      const batch = pendingRef.current;
      pendingRef.current = [];
      timerRef.current = undefined;
      if (batch.length === 1) {
        const opened = batch[0];
        toast.info(`New ${priorityMeta(opened.priority).label.toLowerCase()} priority case`, {
          description: `Payment ${shortId(opened.paymentId)} needs review.`,
          action: { label: 'Open', onClick: () => navigate(`/analyst/cases/${opened.caseId}`) },
        });
      } else if (batch.length > 1) {
        toast.info(`${batch.length} new cases in the queue`);
      }
    }, 1_500);
  });

  const update = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value === null || (value === ALL && key !== 'status')) next.delete(key);
      else next.set(key, value);
    }
    if (!('page' in changes)) next.delete('page');
    setParams(next, { replace: true });
  };

  const stats = caseStats.data;

  const columns: Column<CaseResponse>[] = [
    { id: 'priority', header: 'Priority', cell: (c) => <PriorityBadge priority={c.priority} /> },
    {
      id: 'case',
      header: 'Case',
      cell: (c) => (
        <div>
          <span className="font-mono text-xs font-medium">{shortId(c.id)}</span>
          <span className="block text-xs text-muted-foreground">
            <TimeAgo value={c.createdAt} />
          </span>
        </div>
      ),
    },
    { id: 'customer', header: 'Customer', cell: (c) => <span className="font-medium">@{c.customerId}</span>, hideBelow: 'md' },
    {
      id: 'amount',
      header: 'Amount',
      align: 'right',
      cell: (c) => <MoneyText minor={c.amountMinor} currency={c.currency} className="font-semibold" />,
    },
    { id: 'risk', header: 'Risk', cell: (c) => <RiskBadge score={c.riskScore} thresholds={thresholds} compact /> },
    {
      id: 'reason',
      header: 'Why',
      hideBelow: 'lg',
      cell: (c) => (
        <div className="max-w-56">
          <span className="block truncate text-sm">
            {c.rulesTriggered && c.rulesTriggered.length > 0 ? ruleLabel(c.rulesTriggered[0]) : openReasonLabel(c.openReason)}
          </span>
          <span className="block truncate text-xs text-muted-foreground">
            {c.reasons && c.reasons.length > 0 ? c.reasons[0].description : openReasonLabel(c.openReason)}
          </span>
        </div>
      ),
    },
    { id: 'status', header: 'Status', cell: (c) => <CaseStatusBadge status={c.status} resolution={c.resolution} /> },
    {
      id: 'assignee',
      header: 'Assignee',
      hideBelow: 'md',
      cell: (c) =>
        c.assignedTo ? (
          <span className="inline-flex items-center gap-2">
            <Avatar className="size-6">
              <AvatarFallback className="text-[10px]">{initials(c.assignedTo)}</AvatarFallback>
            </Avatar>
            <span className={cn('text-sm', c.assignedTo === user.username && 'font-medium')}>
              {c.assignedTo === user.username ? 'You' : c.assignedTo}
            </span>
          </span>
        ) : (
          <span className="text-sm text-muted-foreground">Unassigned</span>
        ),
    },
    {
      id: 'sla',
      header: 'SLA',
      cell: (c) => (
        <SlaChip dueAt={c.slaDueAt} breached={c.slaBreached} resolved={c.status === 'RESOLVED'} slaMinutes={priorityMeta(c.priority).slaMinutes} />
      ),
    },
    {
      id: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'right',
      cell: (c) =>
        c.status !== 'RESOLVED' ? (
          <AssignMenu
            size="sm"
            currentUser={user.username}
            assignedTo={c.assignedTo}
            loading={assign.isPending && assign.variables?.caseId === c.id}
            onAssign={(assignee) => assign.mutate({ caseId: c.id, assignee })}
          />
        ) : null,
    },
  ];

  return (
    <>
      <PageHeader
        title="Case queue"
        description="Payments held for review. Oldest SLA first within each priority; new cases arrive live."
        eyebrow={
          stats ? (
            <span className="flex flex-wrap gap-3 text-xs text-muted-foreground">
              <span>
                <span className="font-semibold text-foreground tabular-nums">{formatNumber(stats.open)}</span> open
              </span>
              <span>
                <span className="font-semibold text-foreground tabular-nums">{formatNumber(stats.inProgress)}</span> in progress
              </span>
              <span className={cn(stats.slaBreached > 0 && 'text-rose-600 dark:text-rose-400')}>
                <span className="font-semibold tabular-nums">{formatNumber(stats.slaBreached)}</span> SLA breached
              </span>
            </span>
          ) : undefined
        }
      />

      <Card className="gap-0 overflow-hidden">
        <div className="flex flex-col gap-3 border-b p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="inline-flex w-fit rounded-lg bg-muted p-0.5" role="group" aria-label="Filter by status">
            {STATUS_TABS.map((tab) => (
              <button
                key={tab.value}
                type="button"
                aria-pressed={status === tab.value}
                onClick={() => update({ status: tab.value })}
                className={cn(
                  'rounded-md px-3 py-1.5 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none',
                  status === tab.value ? 'bg-card text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Select value={priority} onValueChange={(v) => update({ priority: v })}>
              <SelectTrigger className="w-40" aria-label="Filter by priority">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All priorities</SelectItem>
                {CASE_PRIORITIES.map((p) => (
                  <SelectItem key={p} value={p}>
                    {priorityMeta(p).label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={assignee === 'ME' ? 'ME' : ALL} onValueChange={(v) => update({ assignee: v })}>
              <SelectTrigger className="w-44" aria-label="Filter by assignee">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Anyone</SelectItem>
                <SelectItem value="ME">Assigned to me</SelectItem>
              </SelectContent>
            </Select>
            {priority !== ALL || assignee !== ALL ? (
              <Button variant="ghost" size="sm" onClick={() => update({ priority: null, assignee: null })}>
                <X aria-hidden="true" /> Clear
              </Button>
            ) : null}
          </div>
        </div>

        <DataTable
          columns={columns}
          rows={cases.data?.content}
          getRowId={(c) => c.id}
          isLoading={cases.isLoading}
          error={cases.error}
          onRetry={() => void cases.refetch()}
          onRowClick={(c) => navigate(`/analyst/cases/${c.id}`)}
          rowLabel={(c) => `Case ${shortId(c.id)}, ${c.priority} priority`}
          rowClassName={(c) => (c.slaBreached && c.status !== 'RESOLVED' ? 'bg-rose-50/50 dark:bg-rose-400/5' : undefined)}
          caption="Fraud review cases"
          empty={
            <EmptyState
              icon={Inbox}
              title={status === 'OPEN' ? 'Queue is clear' : 'No cases match these filters'}
              description={status === 'OPEN' ? 'Nothing is waiting for review. New cases appear here in real time.' : 'Try another filter.'}
              compact
            />
          }
        />
        {cases.data && cases.data.totalElements > 0 ? (
          <Pagination
            page={cases.data.page}
            size={cases.data.size}
            totalElements={cases.data.totalElements}
            totalPages={cases.data.totalPages}
            isFetching={cases.isFetching}
            onPageChange={(p) => update({ page: String(p) })}
            onSizeChange={(s) => update({ size: String(s), page: null })}
          />
        ) : null}
      </Card>
    </>
  );
}
