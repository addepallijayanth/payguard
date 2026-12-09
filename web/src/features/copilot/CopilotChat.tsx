import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Bot, CircleAlert, RotateCcw, SendHorizontal, Square, User } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/input';
import { formatDuration } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { ChatMessage } from './useCopilotChat';

const SUGGESTIONS = [
  'What are the strongest fraud signals here?',
  'Is this consistent with a mule account?',
  'What should I verify with the customer?',
  'Which playbook applies to this case?',
];

interface CopilotChatProps {
  messages: ChatMessage[];
  streaming: boolean;
  onSend: (text: string) => void;
  onStop: () => void;
  onReset: () => void;
}

export function CopilotChat({ messages, streaming, onSend, onStop, onReset }: CopilotChatProps) {
  const [draft, setDraft] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (!draft.trim() || streaming) return;
    onSend(draft);
    setDraft('');
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      submit();
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div
        ref={scrollRef}
        className="max-h-[420px] min-h-48 space-y-4 overflow-y-auto rounded-lg border bg-muted/20 p-3"
        role="log"
        aria-live="polite"
        aria-label="Copilot conversation"
      >
        {messages.length === 0 ? (
          <div className="space-y-3 py-4 text-center">
            <p className="text-sm text-muted-foreground">Ask about this case. The copilot sees the case, payment and customer context.</p>
            <div className="flex flex-wrap justify-center gap-1.5">
              {SUGGESTIONS.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  onClick={() => onSend(suggestion)}
                  disabled={streaming}
                  className="rounded-full border bg-card px-3 py-1 text-xs transition-colors hover:border-primary/40 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-50"
                >
                  {suggestion}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((message) => <Message key={message.id} message={message} />)
        )}
      </div>

      <form onSubmit={submit} className="space-y-2">
        <Textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
          rows={2}
          placeholder="Ask the copilot… (Enter to send, Shift+Enter for a new line)"
          aria-label="Message to the copilot"
          className="min-h-16 resize-none"
          maxLength={2000}
        />
        <div className="flex items-center justify-between gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={onReset} disabled={messages.length === 0}>
            <RotateCcw aria-hidden="true" /> New conversation
          </Button>
          {streaming ? (
            <Button type="button" variant="outline" size="sm" onClick={onStop}>
              <Square className="fill-current" aria-hidden="true" /> Stop
            </Button>
          ) : (
            <Button type="submit" size="sm" disabled={!draft.trim()}>
              <SendHorizontal aria-hidden="true" /> Send
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}

function Message({ message }: { message: ChatMessage }) {
  const isUser = message.role === 'user';
  return (
    <div className={cn('flex gap-2.5', isUser && 'flex-row-reverse')}>
      <span
        className={cn(
          'flex size-7 shrink-0 items-center justify-center rounded-full',
          isUser ? 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200' : 'bg-linear-to-br from-indigo-500 to-violet-600 text-white',
        )}
        aria-hidden="true"
      >
        {isUser ? <User className="size-3.5" /> : <Bot className="size-3.5" />}
      </span>
      <div className={cn('max-w-[85%] min-w-0 space-y-1', isUser && 'text-right')}>
        <div
          className={cn(
            'inline-block rounded-xl px-3 py-2 text-left',
            isUser ? 'bg-primary text-primary-foreground' : 'border bg-card',
          )}
        >
          {isUser ? (
            <p className="text-sm whitespace-pre-wrap">{message.content}</p>
          ) : message.content ? (
            <div className="markdown">
              <Markdown remarkPlugins={[remarkGfm]}>{message.content}</Markdown>
              {message.status === 'streaming' ? (
                <span className="ml-0.5 inline-block h-4 w-1.5 translate-y-0.5 animate-caret bg-primary" aria-hidden="true" />
              ) : null}
            </div>
          ) : message.status === 'streaming' ? (
            <span className="flex items-center gap-1 py-1" aria-label="Thinking">
              <span className="size-1.5 animate-bounce rounded-full bg-muted-foreground [animation-delay:-0.3s]" />
              <span className="size-1.5 animate-bounce rounded-full bg-muted-foreground [animation-delay:-0.15s]" />
              <span className="size-1.5 animate-bounce rounded-full bg-muted-foreground" />
            </span>
          ) : null}
          {message.status === 'error' ? (
            <p className="mt-1 flex items-center gap-1.5 text-xs text-rose-600 dark:text-rose-400">
              <CircleAlert className="size-3.5" aria-hidden="true" /> {message.error ?? 'The assistant failed to answer.'}
            </p>
          ) : null}
        </div>
        {!isUser && (message.status === 'done' || message.status === 'stopped') ? (
          <p className="px-1 text-[10px] text-muted-foreground">
            {message.status === 'stopped' ? 'Stopped' : 'AI-generated'}
            {message.model ? ` · ${message.model}` : ''}
            {message.latencyMs !== undefined ? ` · ${formatDuration(message.latencyMs)}` : ''}
          </p>
        ) : null}
      </div>
    </div>
  );
}
