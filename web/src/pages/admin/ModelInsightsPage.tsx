import { useQuery } from '@tanstack/react-query';
import { BrainCircuit, Database, RefreshCw, Target } from 'lucide-react';
import { getDrift, getModelInfo } from '@/api/fraud';
import { queryKeys } from '@/api/queryKeys';
import type { DriftStatus, ModelInfo } from '@/api/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress, Skeleton } from '@/components/ui/misc';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { DriftChart } from '@/components/charts/DriftChart';
import { DetailItem, TimeAgo } from '@/components/shared/misc';
import { PageHeader } from '@/components/shared/PageHeader';
import { EmptyState, ErrorState } from '@/components/shared/states';
import { formatDateTime, formatNumber, formatPercent } from '@/lib/format';
import { DEFAULT_THRESHOLDS, featureDescription } from '@/lib/labels';

const DRIFT_TONE: Record<DriftStatus, 'success' | 'warning' | 'danger'> = { OK: 'success', WARN: 'warning', ALERT: 'danger' };

export default function ModelInsightsPage() {
  const model = useQuery({ queryKey: queryKeys.fraud.model(), queryFn: ({ signal }) => getModelInfo(signal) });
  const drift = useQuery({ queryKey: queryKeys.fraud.drift(), queryFn: ({ signal }) => getDrift(signal), refetchInterval: 60_000 });

  const driftByFeature = new Map((drift.data?.features ?? []).map((f) => [f.feature, f]));
  const counts = { OK: 0, WARN: 0, ALERT: 0 } as Record<DriftStatus, number>;
  for (const f of drift.data?.features ?? []) counts[f.status] = (counts[f.status] ?? 0) + 1;

  return (
    <>
      <PageHeader
        title="Model insights"
        description="The deployed fraud model: offline evaluation metrics, its 18-feature vector and live population drift."
        eyebrow={model.data ? <Badge tone="primary">{model.data.version}</Badge> : undefined}
        actions={
          <Button
            variant="outline"
            onClick={() => {
              void model.refetch();
              void drift.refetch();
            }}
            loading={model.isFetching || drift.isFetching}
          >
            <RefreshCw aria-hidden="true" /> Refresh
          </Button>
        }
      />

      {model.isLoading ? (
        <div className="mb-6 grid gap-6 lg:grid-cols-3">
          <Skeleton className="h-64 rounded-xl" />
          <Skeleton className="h-64 rounded-xl lg:col-span-2" />
        </div>
      ) : model.error || !model.data ? (
        <Card className="mb-6">
          <ErrorState error={model.error} title="Model information unavailable" onRetry={() => void model.refetch()} />
        </Card>
      ) : (
        <div className="mb-6 grid gap-6 lg:grid-cols-3">
          <ModelCard model={model.data} />
          <MetricsCard model={model.data} />
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-5">
        <Card className="xl:col-span-3">
          <CardHeader>
            <div>
              <CardTitle>Feature drift (PSI)</CardTitle>
              <CardDescription>
                Population Stability Index of live traffic against the training distribution · OK &lt; 0.10 · WARN &lt; 0.25 · ALERT ≥ 0.25
              </CardDescription>
            </div>
            {drift.data ? (
              <CardAction className="flex-col items-end gap-1 text-xs text-muted-foreground">
                <span>
                  {formatNumber(drift.data.sampleSize)} samples · <TimeAgo value={drift.data.computedAt} />
                </span>
                <span className="flex gap-1">
                  <Badge tone="success">{counts.OK} OK</Badge>
                  <Badge tone="warning">{counts.WARN} warn</Badge>
                  <Badge tone="danger">{counts.ALERT} alert</Badge>
                </span>
              </CardAction>
            ) : null}
          </CardHeader>
          <CardContent>
            {drift.isLoading ? (
              <Skeleton className="h-96 rounded-lg" />
            ) : drift.error ? (
              <ErrorState error={drift.error} title="Drift report unavailable" onRetry={() => void drift.refetch()} compact />
            ) : (drift.data?.features ?? []).length === 0 ? (
              <EmptyState
                title="No drift data yet"
                description="PSI needs at least 50 scored payments, and is not computed when the engine runs rules-only (no trained model)."
                compact
              />
            ) : (
              <DriftChart features={drift.data?.features ?? []} />
            )}
          </CardContent>
        </Card>

        <Card className="gap-0 overflow-hidden xl:col-span-2">
          <CardHeader>
            <div>
              <CardTitle>Feature vector</CardTitle>
              <CardDescription>Shared by training and serving (no skew), in model order</CardDescription>
            </div>
          </CardHeader>
          <div className="max-h-[560px] overflow-y-auto">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="w-10">#</TableHead>
                  <TableHead>Feature</TableHead>
                  <TableHead className="text-right">PSI</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {model.data && (model.data.features ?? []).length === 0 ? (
                  <TableRow className="hover:bg-transparent">
                    <TableCell colSpan={3} className="py-8 text-center whitespace-normal text-muted-foreground">
                      No feature vector reported (rules-only mode).
                    </TableCell>
                  </TableRow>
                ) : null}
                {(model.data?.features ?? []).map((feature, index) => {
                  const d = driftByFeature.get(feature);
                  return (
                    <TableRow key={feature}>
                      <TableCell className="align-top text-xs text-muted-foreground tabular-nums">{index + 1}</TableCell>
                      <TableCell className="whitespace-normal">
                        <code className="font-mono text-xs font-medium">{feature}</code>
                        <p className="text-xs text-muted-foreground">{featureDescription(feature)}</p>
                      </TableCell>
                      <TableCell className="text-right align-top">
                        {d ? (
                          <Badge tone={DRIFT_TONE[d.status]} className="font-mono tabular-nums">
                            {d.psi.toFixed(3)}
                          </Badge>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </Card>
      </div>
    </>
  );
}

function ModelCard({ model }: { model: ModelInfo }) {
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle className="flex items-center gap-2">
            <BrainCircuit className="size-4 text-muted-foreground" aria-hidden="true" /> Deployed model
          </CardTitle>
          <CardDescription>Final score = 0.85 × XGBoost + 0.15 × Isolation Forest</CardDescription>
        </div>
      </CardHeader>
      <CardContent>
        <dl className="grid grid-cols-2 gap-4">
          <DetailItem label="Version" className="col-span-2">
            <code className="font-mono text-xs">{model.version}</code>
          </DetailItem>
          <DetailItem label="Algorithm" className="col-span-2">
            {model.algorithm}
          </DetailItem>
          <DetailItem label="Trained">{formatDateTime(model.trainedAt)}</DetailItem>
          <DetailItem label="Training rows">
            <span className="inline-flex items-center gap-1">
              <Database className="size-3.5 text-muted-foreground" aria-hidden="true" />
              {formatNumber(model.trainingRows)}
            </span>
          </DetailItem>
          <DetailItem label="Fraud rate">{formatPercent(model.fraudRate, 2)}</DetailItem>
          <DetailItem label="Features">{(model.features ?? []).length}</DetailItem>
          <DetailItem label="Review threshold">
            <Badge tone="warning" className="font-mono">
              ≥ {(model.thresholds?.review ?? DEFAULT_THRESHOLDS.review).toFixed(2)}
            </Badge>
          </DetailItem>
          <DetailItem label="Decline threshold">
            <Badge tone="danger" className="font-mono">
              ≥ {(model.thresholds?.decline ?? DEFAULT_THRESHOLDS.decline).toFixed(2)}
            </Badge>
          </DetailItem>
        </dl>
      </CardContent>
    </Card>
  );
}

function MetricsCard({ model }: { model: ModelInfo }) {
  // A rules-only deployment may report no metrics at all.
  const raw: Partial<ModelInfo['metrics']> = model.metrics ?? {};
  const value = (v: number | undefined | null) => (typeof v === 'number' ? v : Number.NaN);
  const metrics = [
    { key: 'prAuc', label: 'PR-AUC', value: value(raw.prAuc), help: 'Area under precision-recall: the honest metric for rare fraud' },
    { key: 'rocAuc', label: 'ROC-AUC', value: value(raw.rocAuc), help: 'Ranking quality across all thresholds' },
    { key: 'precision', label: 'Precision', value: value(raw.precision), help: 'Of flagged payments, how many were fraud' },
    { key: 'recall', label: 'Recall', value: value(raw.recall), help: 'Of fraud, how much was caught' },
    { key: 'f1', label: 'F1', value: value(raw.f1), help: 'Harmonic mean of precision and recall' },
  ];
  return (
    <Card className="lg:col-span-2">
      <CardHeader>
        <div>
          <CardTitle className="flex items-center gap-2">
            <Target className="size-4 text-muted-foreground" aria-hidden="true" /> Offline evaluation
          </CardTitle>
          <CardDescription>
            Hold-out test set at the operating threshold {typeof raw.threshold === 'number' ? raw.threshold.toFixed(2) : '—'}
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {metrics.map((m) => (
            <div key={m.key} className="space-y-2 rounded-lg border bg-muted/20 p-4">
              <div className="flex items-baseline justify-between">
                <span className="text-xs font-medium text-muted-foreground">{m.label}</span>
                <span className="text-2xl font-semibold tracking-tight tabular-nums">{Number.isFinite(m.value) ? m.value.toFixed(3) : '—'}</span>
              </div>
              <Progress
                value={Number.isFinite(m.value) ? m.value * 100 : 0}
                aria-label={`${m.label} ${Number.isFinite(m.value) ? m.value.toFixed(3) : 'unknown'}`}
                indicatorClassName={m.value >= 0.9 ? 'bg-emerald-500' : m.value >= 0.75 ? 'bg-indigo-500' : 'bg-amber-500'}
              />
              <p className="text-[11px] text-muted-foreground">{m.help}</p>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
