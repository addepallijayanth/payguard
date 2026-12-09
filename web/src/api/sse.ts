import { ApiError, authorizedFetch, buildUrl, toApiError } from './client';

/** One Server-Sent Event as defined by the WHATWG HTML spec. */
export interface SseMessage {
  event: string;
  data: string;
  id?: string;
}

export interface SseParser {
  /** Feed the next decoded text chunk (may split lines and events anywhere). */
  push(chunk: string): void;
  /** Flush a trailing event that was not terminated by a blank line. */
  end(): void;
}

/**
 * Incremental SSE parser. Handles LF, CRLF and CR line endings (including a CRLF split across
 * chunks), multi-line `data:` fields, comments (`:` lines) and the optional space after the colon.
 */
export function createSseParser(onMessage: (message: SseMessage) => void): SseParser {
  let buffer = '';
  let eventName = '';
  let dataLines: string[] = [];
  let lastEventId: string | undefined;

  const dispatch = () => {
    if (dataLines.length > 0) {
      onMessage({ event: eventName || 'message', data: dataLines.join('\n'), id: lastEventId });
    }
    eventName = '';
    dataLines = [];
  };

  const processLine = (line: string) => {
    if (line === '') {
      dispatch();
      return;
    }
    if (line.startsWith(':')) return; // comment / keep-alive
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    switch (field) {
      case 'event':
        eventName = value;
        break;
      case 'data':
        dataLines.push(value);
        break;
      case 'id':
        if (!value.includes('\u0000')) lastEventId = value;
        break;
      default:
        // `retry` and unknown fields are ignored.
        break;
    }
  };

  return {
    push(chunk: string) {
      buffer += chunk;
      for (;;) {
        const lf = buffer.indexOf('\n');
        const cr = buffer.indexOf('\r');
        if (lf === -1 && cr === -1) break;
        let end: number;
        let skip: number;
        if (cr !== -1 && (lf === -1 || cr < lf)) {
          // A trailing CR might be the first half of CRLF: wait for the next chunk.
          if (cr === buffer.length - 1) break;
          end = cr;
          skip = buffer[cr + 1] === '\n' ? 2 : 1;
        } else {
          end = lf;
          skip = 1;
        }
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + skip);
        processLine(line);
      }
    },
    end() {
      if (buffer.length > 0) {
        const rest = buffer.replace(/\r$/, '');
        buffer = '';
        processLine(rest);
      }
      dispatch();
    },
  };
}

export interface StreamOptions {
  signal?: AbortSignal;
  onMessage: (message: SseMessage) => void;
}

/**
 * POST a JSON body and consume a `text/event-stream` response with fetch + ReadableStream.
 * (EventSource cannot send an Authorization header or a request body, so it is not used.)
 */
export async function streamSse(path: string, body: unknown, options: StreamOptions): Promise<void> {
  const headers = new Headers({
    Accept: 'text/event-stream',
    'Content-Type': 'application/json',
  });
  const res = await authorizedFetch(buildUrl(path), {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: options.signal,
  });
  if (!res.ok) throw await toApiError(res);
  if (!res.body) {
    throw new ApiError({ status: 0, title: 'Streaming unsupported', detail: 'This browser cannot read streamed responses.' });
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const parser = createSseParser(options.onMessage);
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) parser.push(decoder.decode(value, { stream: true }));
    }
    parser.push(decoder.decode());
    parser.end();
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // The stream may already be errored or cancelled.
    }
  }
}
