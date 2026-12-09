import { useEffect, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { copyToClipboard } from '@/lib/clipboard';
import { cn } from '@/lib/utils';

interface CopyButtonProps {
  value: string;
  label?: string;
  className?: string;
}

export function CopyButton({ value, label = 'Copy', className }: CopyButtonProps) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return undefined;
    const timer = window.setTimeout(() => setCopied(false), 1_500);
    return () => window.clearTimeout(timer);
  }, [copied]);

  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        void copyToClipboard(value).then((ok) => setCopied(ok));
      }}
      className={cn(
        'inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none',
        className,
      )}
      aria-label={copied ? 'Copied' : label}
      title={copied ? 'Copied' : label}
    >
      {copied ? <Check className="size-3.5 text-emerald-600" aria-hidden="true" /> : <Copy className="size-3.5" aria-hidden="true" />}
    </button>
  );
}

/** Monospace short id (first 8 chars) with the full value in the tooltip and a copy button. */
export function IdText({ id, className, copy = true }: { id: string | null | undefined; className?: string; copy?: boolean }) {
  if (!id) return <span className="text-muted-foreground">—</span>;
  return (
    <span className={cn('inline-flex items-center gap-0.5', className)}>
      <code className="font-mono text-xs text-foreground/80" title={id}>
        {id.length > 8 ? id.slice(0, 8) : id}
      </code>
      {copy ? <CopyButton value={id} label="Copy full id" /> : null}
    </span>
  );
}
