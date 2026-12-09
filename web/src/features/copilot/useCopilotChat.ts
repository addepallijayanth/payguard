import { useCallback, useEffect, useRef, useState } from 'react';
import { isAbortError, isApiError } from '@/api/client';
import { streamChat } from '@/api/copilot';
import { uuid } from '@/lib/uuid';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  status: 'streaming' | 'done' | 'stopped' | 'error';
  model?: string;
  latencyMs?: number;
  error?: string;
}

/**
 * Streaming chat with the copilot over SSE (fetch + ReadableStream so the Bearer token can be
 * sent). Tokens are appended as `delta` events arrive; `stop()` aborts the request.
 */
export function useCopilotChat(caseId: string, onUnavailable?: () => void) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [conversationId, setConversationId] = useState<string | undefined>(undefined);
  const [streaming, setStreaming] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const conversationRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    conversationRef.current = conversationId;
  }, [conversationId]);

  // Abort an in-flight answer when the panel unmounts or the case changes.
  useEffect(() => () => abortRef.current?.abort(), [caseId]);

  const patch = useCallback((id: string, update: (message: ChatMessage) => ChatMessage) => {
    setMessages((list) => list.map((m) => (m.id === id ? update(m) : m)));
  }, []);

  const send = useCallback(
    async (text: string) => {
      const message = text.trim();
      if (!message || abortRef.current) return;
      const assistantId = uuid();
      setMessages((list) => [
        ...list,
        { id: uuid(), role: 'user', content: message, status: 'done' },
        { id: assistantId, role: 'assistant', content: '', status: 'streaming' },
      ]);
      const controller = new AbortController();
      abortRef.current = controller;
      setStreaming(true);
      try {
        await streamChat(
          { conversationId: conversationRef.current, message, caseId },
          {
            signal: controller.signal,
            onMeta: (meta) => setConversationId(meta.conversationId),
            onDelta: (delta) => patch(assistantId, (m) => ({ ...m, content: m.content + delta.text })),
            onDone: (done) => {
              if (done.conversationId) setConversationId(done.conversationId);
              patch(assistantId, (m) => ({ ...m, status: 'done', model: done.model, latencyMs: done.latencyMs }));
            },
            onError: (event) => patch(assistantId, (m) => ({ ...m, status: 'error', error: event.message })),
          },
        );
        patch(assistantId, (m) => (m.status === 'streaming' ? { ...m, status: 'done' } : m));
      } catch (error) {
        if (isAbortError(error)) {
          patch(assistantId, (m) => ({ ...m, status: 'stopped' }));
        } else if (isApiError(error) && (error.status === 503 || error.status === 502 || error.status === 504)) {
          patch(assistantId, (m) => ({ ...m, status: 'error', error: 'The AI assistant is offline right now.' }));
          onUnavailable?.();
        } else {
          const detail = isApiError(error) ? (error.detail ?? error.title) : error instanceof Error ? error.message : 'Unknown error';
          patch(assistantId, (m) => ({ ...m, status: 'error', error: detail }));
        }
      } finally {
        abortRef.current = null;
        setStreaming(false);
      }
    },
    [caseId, patch, onUnavailable],
  );

  const stop = useCallback(() => abortRef.current?.abort(), []);

  const reset = useCallback(() => {
    abortRef.current?.abort();
    setMessages([]);
    setConversationId(undefined);
  }, []);

  return { messages, streaming, conversationId, send, stop, reset };
}
