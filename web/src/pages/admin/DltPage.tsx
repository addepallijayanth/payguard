import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ChevronDown, Eye, MailWarning, RotateCcw, TriangleAlert } from 'lucide-react';
import { listDltTopics, peekDltMessages, replayDlt } from '@/api/payments';
import { queryKeys } from '@/api/queryKeys';
import type { DltMessage, DltTopic } from '@/api/types';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Skeleton } from '@/components/ui/misc';
import { DataTable, type Column } from '@/components/shared/DataTable';
import { JsonBlock } from '@/components/shared/misc';
import { KpiCard } from '@/components/shared/KpiCard';
import { PageHeader } from '@/components/shared/PageHeader';
import { EmptyState, ErrorState } from '@/components/shared/states';
import { formatDateTime, formatNumber, shortId } from '@/lib/format';
import { cn } from '@/lib/utils';

const PEEK_LIMIT = 20;
const REPLAY_LIMIT = 100;

export default function DltPage() {
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<string | null>(null);
  const [replayTarget, setReplayTarget] = useState<DltTopic | null>(null);

  const topics = useQuery({
    queryKey: queryKeys.admin.dlt(),
    queryFn: ({ signal }) => listDltTopics(signal),
    refetchInterval: 15_000,
  });
  const messages = useQuery({
    queryKey: queryKeys.admin.dltMessages(selected ?? '', PEEK_LIMIT),
    queryFn: ({ signal }) => peekDltMessages(selected ?? '', PEEK_LIMIT, signal),
    enabled: !!selected,
  });
  const replay = useMutation({
    mutationFn: (topic: string) => replayDlt(topic, REPLAY_LIMIT),
    onSuccess: (result) => {
      toast.success(`Replayed ${formatNumber(result.replayed)} message${result.replayed === 1 ? '' : 's'}`, {
        description: `Re-published from ${result.topic} to its original topic. Consumers are idempotent, so duplicates are harmless.`,
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.admin.dlt() });
    },
  });

  const list = topics.data ?? [];
  const totalMessages = list.reduce((sum, t) => sum + t.messageCount, 0);
  const pending = list.reduce((sum, t) => sum + t.pendingReplay, 0);
  const affected = list.filter((t) => t.messageCount > 0).length;

  const columns: Column<DltTopic>[] = [
    {
      id: 'topic',
      header: 'Dead-letter topic',
      cell: (t) => (
        <div className="min-w-0">
          <span className="block truncate font-mono text-xs font-medium">{t.topic}</span>
          <span className="block truncate font-mono text-[11px] text-muted-foreground">→ {t.originalTopic}</span>
        </div>
      ),
    },
    {
      id: 'count',
      header: 'Messages',
      align: 'right',
      cell: (t) => (
        <span className={cn('font-semibold tabular-nums', t.messageCount > 0 && 'text-rose-600 dark:text-rose-400')}>
          {formatNumber(t.messageCount)}
        </span>
      ),
    },
    {
      id: 'pending',
      header: 'Pending replay',
      align: 'right',
      cell: (t) => <span className="tabular-nums">{formatNumber(t.pendingReplay)}</span>,
      hideBelow: 'sm',
    },
    {
      id: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'right',
      cell: (t) => (
        <div className="flex justify-end gap-2">
          <Button
            variant={selected === t.topic ? 'secondary' : 'outline'}
            size="sm"
            onClick={(event) => {
              event.stopPropagation();
              setSelected(selected === t.topic ? null : t.topic);
            }}
            aria-pressed={selected === t.topic}
          >
            <Eye aria-hidden="true" /> Peek
          </Button>
          <Button
            size="sm"
            disabled={t.messageCount === 0}
            loading={replay.isPending && replay.variables === t.topic}
            onClick={(event) => {
              event.stopPropagation();
              setReplayTarget(t);
            }}
          >
            <RotateCcw aria-hidden="true" /> Replay
          </Button>
        </div>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title="Dead letters"
        description="Records that failed after 3 retries with exponential back-off land in <topic>.DLT with Spring Kafka exception headers. Peek without committing, then replay once the cause is fixed."
      />

      <section className="mb-6 grid gap-4 sm:grid-cols-3" aria-label="Dead-letter summary">
        <KpiCard label="Messages in DLTs" icon={MailWarning} tone={totalMessages > 0 ? 'danger' : 'success'} loading={topics.isLoading} value={formatNumber(totalMessages)} />
        <KpiCard label="Topics affected" icon={TriangleAlert} tone="warning" loading={topics.isLoading} value={`${affected} / ${list.length}`} />
        <KpiCard label="Pending replay" icon={RotateCcw} tone="info" loading={topics.isLoading} value={formatNumber(pending)} />
      </section>

      <Card className="mb-6 gap-0 overflow-hidden">
        <DataTable
          columns={columns}
          rows={topics.data}
          getRowId={(t) => t.topic}
          isLoading={topics.isLoading}
          error={topics.error}
          onRetry={() => void topics.refetch()}
          onRowClick={(t) => setSelected(selected === t.topic ? null : t.topic)}
          rowClassName={(t) => (t.topic === selected ? 'bg-accent/50' : undefined)}
          caption="Dead-letter topics"
          empty={<EmptyState icon={MailWarning} title="No dead-letter topics" description="Nothing has failed processing." compact />}
        />
      </Card>

      {selected ? (
        <Card>
          <CardHeader>
            <div>
              <CardTitle className="font-mono text-sm">{selected}</CardTitle>
              <CardDescription>Newest {PEEK_LIMIT} records (peek only: offsets are not committed)</CardDescription>
            </div>
            <CardAction>
              <Button variant="ghost" size="sm" onClick={() => void messages.refetch()} loading={messages.isFetching}>
                Refresh
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent>
            {messages.isLoading ? (
              <div className="space-y-3">
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} className="h-20 rounded-lg" />
                ))}
              </div>
            ) : messages.error ? (
              <ErrorState error={messages.error} onRetry={() => void messages.refetch()} compact />
            ) : (messages.data ?? []).length === 0 ? (
              <EmptyState title="This dead-letter topic is empty" compact />
            ) : (
              <ul className="space-y-3">
                {(messages.data ?? []).map((m) => (
                  <DltMessageItem key={`${m.partition}-${m.offset}`} message={m} />
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      ) : null}

      <AlertDialog open={!!replayTarget} onOpenChange={(open) => !open && setReplayTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Replay dead letters?</AlertDialogTitle>
            <AlertDialogDescription>
              Up to {REPLAY_LIMIT} records from <code className="font-mono">{replayTarget?.topic}</code> will be re-published to{' '}
              <code className="font-mono">{replayTarget?.originalTopic}</code>. Make sure the original failure is fixed, or they will
              dead-letter again.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (replayTarget) replay.mutate(replayTarget.topic);
                setReplayTarget(null);
              }}
            >
              Replay {replayTarget ? formatNumber(Math.min(replayTarget.messageCount, REPLAY_LIMIT)) : ''} records
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function DltMessageItem({ message }: { message: DltMessage }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="rounded-lg border">
      <Collapsible open={open} onOpenChange={setOpen}>
        <div className="space-y-2 p-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Badge tone="primary">{message.eventType ?? 'unknown event'}</Badge>
            <span className="font-mono text-muted-foreground">
              p{message.partition} · offset {message.offset}
            </span>
            {message.key ? <span className="font-mono text-muted-foreground">key {shortId(message.key)}</span> : null}
            {message.eventId ? <span className="font-mono text-muted-foreground">event {shortId(message.eventId)}</span> : null}
            <span className="ml-auto text-muted-foreground">{formatDateTime(message.timestamp)}</span>
          </div>
          <p className="rounded-md bg-rose-50 px-3 py-2 font-mono text-xs break-words text-rose-800 dark:bg-rose-400/10 dark:text-rose-200">
            {message.exceptionMessage ?? 'No exception message recorded'}
          </p>
          <CollapsibleTrigger asChild>
            <button
              type="button"
              className="inline-flex items-center gap-1 rounded-sm text-xs font-medium text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              <ChevronDown className={cn('size-3.5 transition-transform', open && 'rotate-180')} aria-hidden="true" />
              {open ? 'Hide raw payload' : 'Show raw payload'}
            </button>
          </CollapsibleTrigger>
        </div>
        <CollapsibleContent className="border-t p-3">
          <JsonBlock value={message.value ?? ''} />
        </CollapsibleContent>
      </Collapsible>
    </li>
  );
}
