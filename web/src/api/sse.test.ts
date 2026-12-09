import { describe, expect, it } from 'vitest';
import { createSseParser, type SseMessage } from './sse';

function collect(chunks: string[], end = true): SseMessage[] {
  const out: SseMessage[] = [];
  const parser = createSseParser((m) => out.push(m));
  for (const chunk of chunks) parser.push(chunk);
  if (end) parser.end();
  return out;
}

describe('createSseParser', () => {
  it('parses the copilot event sequence (meta, delta…, done)', () => {
    const events = collect([
      'event: meta\ndata: {"conversationId":"c-1"}\n\n',
      'event: delta\ndata: {"text":"Hel"}\n\n',
      'event: delta\ndata: {"text":"lo"}\n\n',
      'event: done\ndata: {"conversationId":"c-1","model":"llama3.2:3b","latencyMs":812}\n\n',
    ]);
    expect(events.map((e) => e.event)).toEqual(['meta', 'delta', 'delta', 'done']);
    expect(JSON.parse(events[1].data)).toEqual({ text: 'Hel' });
  });

  it('reassembles events split at arbitrary byte boundaries', () => {
    const stream = 'event: delta\ndata: {"text":"chunked"}\n\nevent: done\ndata: {}\n\n';
    const chunks = stream.match(/.{1,3}/gs) ?? [];
    const events = collect(chunks);
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({ event: 'delta', data: '{"text":"chunked"}' });
  });

  it('handles CRLF line endings, including a CR at the end of a chunk', () => {
    const events = collect(['event: delta\r\ndata: {"text":"a"}\r', '\n\r\n', 'data: tail\r\n\r\n']);
    expect(events).toEqual([
      { event: 'delta', data: '{"text":"a"}', id: undefined },
      { event: 'message', data: 'tail', id: undefined },
    ]);
  });

  it('accepts Spring-style "data:" without a space and joins multi-line data', () => {
    const events = collect(['event:delta\ndata:line one\ndata: line two\n\n']);
    expect(events[0]).toMatchObject({ event: 'delta', data: 'line one\nline two' });
  });

  it('ignores comments, keep-alives and unknown fields, and tracks ids', () => {
    const events = collect([': keep-alive\n\nretry: 3000\nid: 42\nfoo: bar\ndata: x\n\n']);
    expect(events).toEqual([{ event: 'message', data: 'x', id: '42' }]);
  });

  it('does not dispatch events without data', () => {
    expect(collect(['event: ping\n\n'])).toEqual([]);
  });

  it('flushes a trailing event that is not terminated by a blank line', () => {
    expect(collect(['event: done\ndata: {"latencyMs":1}'])).toEqual([{ event: 'done', data: '{"latencyMs":1}', id: undefined }]);
    expect(collect(['event: done\ndata: {"latencyMs":1}'], false)).toEqual([]);
  });
});
