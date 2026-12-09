import { useCallback, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpen, Bot, FileText, MessageSquare, RefreshCw, ShieldAlert, Sparkles, TriangleAlert, WifiOff } from 'lucide-react';
import { isApiError } from '@/api/client';
import { draftSar, generateCaseSummary } from '@/api/copilot';
import type { CaseSummary } from '@/api/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress, Skeleton } from '@/components/ui/misc';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ErrorState } from '@/components/shared/states';
import { useCopilotStatus } from '@/hooks/queries';
import { formatDateTime, formatDuration, formatPercent } from '@/lib/format';
import { cn } from '@/lib/utils';
import { CopilotChat } from './CopilotChat';
import { GeneratedByBadge, RecommendedActionBadge } from './CopilotBadges';
import { SarDialog } from './SarDialog';
import { useCopilotChat } from './useCopilotChat';

function isUnavailableError(error: unknown): boolean {
  return isApiError(error) && (error.status === 503 || error.status === 502 || error.status === 504 || error.status === 0);
}

/** AI copilot for a case: summary with recommendation, streaming Q&A and a SAR draft. */
export function CopilotPanel({ caseId }: { caseId: string }) {
  const queryClient = useQueryClient();
  const status = useCopilotStatus();
  const [forcedOffline, setForcedOffline] = useState(false);
  const [tab, setTab] = useState('summary');
  const [sarOpen, setSarOpen] = useState(false);

  const markUnavailable = useCallback(() => setForcedOffline(true), []);
  const chat = useCopilotChat(caseId, markUnavailable);

  const summaryKey = ['copilot', 'summary', caseId] as const;
  // Generated on demand (LLM calls are slow and cost money) and cached for the session.
  const summary = useQuery({
    queryKey: summaryKey,
    queryFn: () => generateCaseSummary(caseId, false),
    enabled: false,
    staleTime: Infinity,
    gcTime: 30 * 60_000,
    retry: false,
    meta: { silent: true },
  });
  const regenerate = useMutation({
    mutationFn: () => generateCaseSummary(caseId, true),
    meta: { silent: true },
    onSuccess: (data) => queryClient.setQueryData(summaryKey, data),
    onError: (error) => {
      if (isUnavailableError(error)) setForcedOffline(true);
    },
  });
  const sar = useMutation({
    mutationFn: () => draftSar(caseId),
    meta: { silent: true },
    onError: (error) => {
      if (isUnavailableError(error)) setForcedOffline(true);
    },
  });

  const statusError = status.error;
  const offline =
    forcedOffline ||
    status.data?.available === false ||
    (isApiError(statusError) && (isUnavailableError(statusError) || statusError.status === 404)) ||
    isUnavailableError(summary.error);

  const summaryError = regenerate.error ?? summary.error;
  const summaryLoading = summary.isFetching || regenerate.isPending;

  const retryConnection = () => {
    setForcedOffline(false);
    regenerate.reset();
    sar.reset();
    // Clear a cached 503 from the summary so the panel can leave the offline state.
    void queryClient.resetQueries({ queryKey: summaryKey, exact: true });
    void status.refetch();
  };

  return (
    <Card className="overflow-hidden">
      <CardHeader className="border-b bg-linear-to-r from-indigo-50/80 to-violet-50/60 pb-4 dark:from-indigo-500/10 dark:to-violet-500/5">
        <div>
          <CardTitle className="flex items-center gap-2">
            <span className="flex size-7 items-center justify-center rounded-lg bg-linear-to-br from-indigo-500 to-violet-600 text-white shadow-sm">
              <Sparkles className="size-3.5" aria-hidden="true" />
            </span>
            AI Copilot
          </CardTitle>
          <p className="mt-1.5 text-xs text-muted-foreground">
            {status.data?.available
              ? `${status.data.provider ?? 'LLM'} · ${status.data.chatModel ?? 'model'}${
                  status.data.knowledgeChunks ? ` · ${status.data.knowledgeChunks} playbook chunks` : ''
                }`
              : 'Retrieval-augmented case assistant'}
          </p>
        </div>
        <CardAction>
          <Button
            variant="outline"
            size="sm"
            disabled={offline}
            onClick={() => {
              setSarOpen(true);
              if (!sar.data && !sar.isPending) sar.mutate();
            }}
          >
            <FileText aria-hidden="true" /> Draft SAR
          </Button>
        </CardAction>
      </CardHeader>

      <div className="flex items-start gap-2 border-b bg-amber-50/70 px-5 py-2.5 text-xs text-amber-900 dark:bg-amber-400/5 dark:text-amber-200">
        <ShieldAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
        <p>
          <span className="font-semibold">AI suggests, you decide.</span> Outputs can be wrong or incomplete. Verify against the evidence
          before acting; every decision is recorded under your name.
        </p>
      </div>

      <CardContent className="pt-4">
        {status.isLoading ? (
          <div className="space-y-3">
            <Skeleton className="h-9 w-48" />
            <Skeleton className="h-24" />
          </div>
        ) : offline ? (
          <div className="flex flex-col items-center gap-3 py-8 text-center">
            <span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <WifiOff className="size-5" aria-hidden="true" />
            </span>
            <div className="space-y-1">
              <p className="text-sm font-medium">AI assistant offline</p>
              <p className="mx-auto max-w-xs text-xs text-muted-foreground">
                The copilot service or its language model is not running (start the compose <code className="font-mono">ai</code>{' '}
                profile). You can still review and decide this case manually.
              </p>
            </div>
            <Button variant="outline" size="sm" onClick={retryConnection} loading={status.isFetching}>
              <RefreshCw aria-hidden="true" /> Check again
            </Button>
          </div>
        ) : (
          <Tabs value={tab} onValueChange={setTab}>
            <TabsList className="w-full">
              <TabsTrigger value="summary">
                <Bot aria-hidden="true" /> Summary
              </TabsTrigger>
              <TabsTrigger value="chat">
                <MessageSquare aria-hidden="true" /> Ask
                {chat.messages.length > 0 ? (
                  <span className="ml-1 rounded-full bg-primary/10 px-1.5 text-[10px] font-semibold text-primary tabular-nums">
                    {Math.ceil(chat.messages.length / 2)}
                  </span>
                ) : null}
              </TabsTrigger>
            </TabsList>
            <TabsContent value="summary">
              {summaryLoading ? (
                <div className="space-y-3" aria-busy="true" aria-label="Generating summary">
                  <p className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Sparkles className="size-3.5 animate-pulse text-primary" aria-hidden="true" />
                    Reading the case, payment history and playbooks…
                  </p>
                  <Skeleton className="h-4 w-full" />
                  <Skeleton className="h-4 w-11/12" />
                  <Skeleton className="h-4 w-4/5" />
                  <Skeleton className="h-16 w-full" />
                </div>
              ) : summaryError && !summary.data ? (
                <ErrorState error={summaryError} title="The summary could not be generated" onRetry={() => void summary.refetch()} compact />
              ) : summary.data ? (
                <SummaryView summary={summary.data} onRegenerate={() => regenerate.mutate()} />
              ) : (
                <div className="flex flex-col items-center gap-3 py-6 text-center">
                  <p className="max-w-xs text-sm text-muted-foreground">
                    Get a plain-English summary, a recommended action with confidence, and the playbooks that apply.
                  </p>
                  <Button onClick={() => void summary.refetch()}>
                    <Sparkles aria-hidden="true" /> Generate summary
                  </Button>
                </div>
              )}
            </TabsContent>
            <TabsContent value="chat">
              <CopilotChat
                messages={chat.messages}
                streaming={chat.streaming}
                onSend={(text) => void chat.send(text)}
                onStop={chat.stop}
                onReset={chat.reset}
              />
            </TabsContent>
          </Tabs>
        )}
      </CardContent>

      <SarDialog
        open={sarOpen}
        onOpenChange={setSarOpen}
        caseId={caseId}
        draft={sar.data}
        loading={sar.isPending}
        error={sar.error}
        onRegenerate={() => sar.mutate()}
      />
    </Card>
  );
}

function SummaryView({ summary, onRegenerate }: { summary: CaseSummary; onRegenerate: () => void }) {
  const confidencePct = Math.round(Math.max(0, Math.min(1, summary.confidence ?? 0)) * 100);
  // Be lenient with partially populated payloads (e.g. the rule-based fallback).
  const factors = summary.keyRiskFactors ?? [];
  const playbooks = summary.citedPlaybooks ?? [];
  const flags = summary.guardrailFlags ?? [];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <RecommendedActionBadge action={summary.recommendedAction} />
        <GeneratedByBadge generatedBy={summary.generatedBy} model={summary.model} />
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-xs">
          <span className="font-medium text-muted-foreground">Confidence</span>
          <span className="font-semibold tabular-nums">{formatPercent(summary.confidence, 0)}</span>
        </div>
        <Progress
          value={confidencePct}
          aria-label={`Model confidence ${confidencePct} percent`}
          indicatorClassName={cn(confidencePct >= 75 ? 'bg-indigo-600' : confidencePct >= 50 ? 'bg-indigo-400' : 'bg-slate-400')}
        />
      </div>

      <p className="text-sm leading-relaxed">{summary.summary}</p>

      {factors.length > 0 ? (
        <div>
          <h4 className="mb-2 text-xs font-semibold tracking-wider text-muted-foreground uppercase">Key risk factors</h4>
          <ul className="space-y-1.5">
            {factors.map((factor) => (
              <li key={factor} className="flex gap-2 text-sm">
                <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-rose-500" aria-hidden="true" />
                {factor}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {summary.rationale ? (
        <div className="rounded-lg bg-muted/50 p-3">
          <h4 className="mb-1 text-xs font-semibold tracking-wider text-muted-foreground uppercase">Rationale</h4>
          <p className="text-sm leading-relaxed text-foreground/90">{summary.rationale}</p>
        </div>
      ) : null}

      {playbooks.length > 0 ? (
        <div>
          <h4 className="mb-2 text-xs font-semibold tracking-wider text-muted-foreground uppercase">Cited playbooks</h4>
          <div className="flex flex-wrap gap-1.5">
            {playbooks.map((playbook) => (
              <Badge key={playbook} tone="outline">
                <BookOpen aria-hidden="true" /> {playbook}
              </Badge>
            ))}
          </div>
        </div>
      ) : null}

      {flags.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <TriangleAlert className="size-3.5 text-amber-600" aria-hidden="true" />
          <span className="text-xs text-muted-foreground">Guardrails:</span>
          {flags.map((flag) => (
            <Badge key={flag} tone="warning" className="font-mono text-[10px]">
              {flag}
            </Badge>
          ))}
        </div>
      ) : null}

      <div className="flex items-center justify-between gap-2 border-t pt-3 text-[11px] text-muted-foreground">
        <span>
          {formatDateTime(summary.generatedAt)} · {formatDuration(summary.latencyMs)}
        </span>
        <Button variant="ghost" size="sm" onClick={onRegenerate}>
          <RefreshCw aria-hidden="true" /> Regenerate
        </Button>
      </div>
    </div>
  );
}
