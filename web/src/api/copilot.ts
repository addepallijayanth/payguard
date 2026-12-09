import { api, seg } from './client';
import { streamSse } from './sse';
import type {
  CaseSummary,
  ChatDeltaEvent,
  ChatDoneEvent,
  ChatErrorEvent,
  ChatMetaEvent,
  ChatRequest,
  CopilotStatus,
  KnowledgeHit,
  SarDraft,
} from './types';

export function getCopilotStatus(signal?: AbortSignal): Promise<CopilotStatus> {
  return api.get<CopilotStatus>('/api/copilot/status', { signal });
}

export function generateCaseSummary(caseId: string, refresh = false): Promise<CaseSummary> {
  return api.post<CaseSummary>(`/api/copilot/cases/${seg(caseId)}/summary`, undefined, { query: { refresh } });
}

export function draftSar(caseId: string): Promise<SarDraft> {
  return api.post<SarDraft>(`/api/copilot/cases/${seg(caseId)}/sar`);
}

export function searchKnowledge(query: string, topK = 5): Promise<KnowledgeHit[]> {
  return api.post<KnowledgeHit[]>('/api/copilot/knowledge/search', { query, topK });
}

export interface ChatStreamHandlers {
  onMeta?: (event: ChatMetaEvent) => void;
  onDelta: (event: ChatDeltaEvent) => void;
  onDone?: (event: ChatDoneEvent) => void;
  onError?: (event: ChatErrorEvent) => void;
  signal?: AbortSignal;
}

function parseJson<T>(data: string): T | null {
  try {
    return JSON.parse(data) as T;
  } catch {
    return null;
  }
}

/**
 * Streams a copilot answer: `meta` {conversationId}, repeated `delta` {text}, then `done`
 * {conversationId, model, latencyMs} or `error` {message}. Data is always JSON (contracts 6.5).
 */
export function streamChat(request: ChatRequest, handlers: ChatStreamHandlers): Promise<void> {
  return streamSse('/api/copilot/chat', request, {
    signal: handlers.signal,
    onMessage: ({ event, data }) => {
      switch (event) {
        case 'meta': {
          const meta = parseJson<ChatMetaEvent>(data);
          if (meta) handlers.onMeta?.(meta);
          break;
        }
        case 'delta':
        case 'message': {
          const delta = parseJson<ChatDeltaEvent>(data);
          // Be lenient: treat non-JSON payloads as raw text tokens.
          handlers.onDelta(delta && typeof delta.text === 'string' ? delta : { text: data });
          break;
        }
        case 'done': {
          const done = parseJson<ChatDoneEvent>(data);
          if (done) handlers.onDone?.(done);
          break;
        }
        case 'error': {
          const error = parseJson<ChatErrorEvent>(data);
          handlers.onError?.(error ?? { message: data || 'The assistant failed to answer.' });
          break;
        }
        default:
          break;
      }
    },
  });
}
