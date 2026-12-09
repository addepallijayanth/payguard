import { Bot, Cog, TriangleAlert } from 'lucide-react';
import type { GeneratedBy, RecommendedAction } from '@/api/types';
import { Badge } from '@/components/ui/badge';
import { SimpleTooltip } from '@/components/ui/tooltip';

export function GeneratedByBadge({ generatedBy, model }: { generatedBy: GeneratedBy | string; model?: string | null }) {
  if (generatedBy === 'llm') {
    return (
      <SimpleTooltip content="Written by the language model, constrained by guardrails and grounded in PayGuard playbooks.">
        <Badge tone="primary" tabIndex={0}>
          <Bot aria-hidden="true" /> LLM{model ? ` · ${model}` : ''}
        </Badge>
      </SimpleTooltip>
    );
  }
  return (
    <SimpleTooltip content="The language model was unavailable or its answer failed a guardrail, so a deterministic rule-based template produced this.">
      <Badge tone="warning" tabIndex={0}>
        <Cog aria-hidden="true" /> Rule-based fallback
      </Badge>
    </SimpleTooltip>
  );
}

const ACTION_META: Record<RecommendedAction, { label: string; tone: 'success' | 'danger' | 'warning' }> = {
  APPROVE: { label: 'Recommend approve', tone: 'success' },
  DECLINE: { label: 'Recommend decline', tone: 'danger' },
  ESCALATE: { label: 'Recommend escalation', tone: 'warning' },
};

export function RecommendedActionBadge({ action }: { action: RecommendedAction | string }) {
  const meta = (ACTION_META as Record<string, (typeof ACTION_META)[RecommendedAction] | undefined>)[action] ?? {
    label: action,
    tone: 'warning' as const,
  };
  return (
    <Badge tone={meta.tone} className="px-2.5 py-1 text-[13px]">
      {action === 'ESCALATE' ? <TriangleAlert aria-hidden="true" /> : null}
      {meta.label}
    </Badge>
  );
}
