import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Copy, Download, FileText, RefreshCw, TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import type { SarDraft } from '@/api/types';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/misc';
import { ErrorState } from '@/components/shared/states';
import { copyToClipboard, downloadTextFile } from '@/lib/clipboard';
import { formatDateTime, shortId } from '@/lib/format';
import { GeneratedByBadge } from './CopilotBadges';

interface SarDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  caseId: string;
  draft: SarDraft | undefined;
  loading: boolean;
  error: unknown;
  onRegenerate: () => void;
}

/** Suspicious Activity Report draft rendered from markdown, with copy and download. */
export function SarDialog({ open, onOpenChange, caseId, draft, loading, error, onRegenerate }: SarDialogProps) {
  const copy = async () => {
    if (!draft) return;
    const ok = await copyToClipboard(draft.narrative);
    if (ok) toast.success('SAR draft copied as markdown');
    else toast.error('Could not copy to the clipboard');
  };

  const download = () => {
    if (!draft) return;
    const header = `<!-- PayGuard SAR draft · case ${caseId} · generated ${draft.generatedAt} by ${draft.generatedBy}${draft.model ? ` (${draft.model})` : ''} -->\n\n`;
    downloadTextFile(`sar-draft-${shortId(caseId)}.md`, header + draft.narrative, 'text/markdown;charset=utf-8');
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileText className="size-5 text-primary" aria-hidden="true" />
            Suspicious Activity Report: draft
          </DialogTitle>
          <DialogDescription>
            Case {shortId(caseId)} · a starting point for the compliance team, not a filed report.
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="space-y-3" aria-busy="true" aria-label="Drafting the SAR narrative">
            <p className="text-sm text-muted-foreground">Drafting the narrative from the case evidence…</p>
            {Array.from({ length: 7 }, (_, i) => (
              <Skeleton key={i} className={i % 3 === 0 ? 'h-5 w-1/3' : 'h-4 w-full'} />
            ))}
          </div>
        ) : error ? (
          <ErrorState error={error} title="The SAR draft could not be generated" onRetry={onRegenerate} compact />
        ) : draft ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <GeneratedByBadge generatedBy={draft.generatedBy} model={draft.model} />
              <span>Generated {formatDateTime(draft.generatedAt)}</span>
            </div>
            <Alert variant="warning">
              <TriangleAlert aria-hidden="true" />
              <AlertDescription>{draft.disclaimer || 'AI-generated draft. Review every statement before filing.'}</AlertDescription>
            </Alert>
            <div className="max-h-[55vh] overflow-y-auto rounded-lg border bg-card p-5">
              <div className="markdown">
                <Markdown remarkPlugins={[remarkGfm]}>{draft.narrative}</Markdown>
              </div>
            </div>
          </div>
        ) : null}

        <DialogFooter className="sm:justify-between">
          <Button variant="ghost" onClick={onRegenerate} disabled={loading}>
            <RefreshCw aria-hidden="true" /> Regenerate
          </Button>
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <Button variant="outline" onClick={() => void copy()} disabled={!draft || loading}>
              <Copy aria-hidden="true" /> Copy markdown
            </Button>
            <Button onClick={download} disabled={!draft || loading}>
              <Download aria-hidden="true" /> Download .md
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
