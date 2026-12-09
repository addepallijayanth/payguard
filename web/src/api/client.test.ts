import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetTokenProvider, setTokenProvider } from '@/auth/token';
import { ApiError, api, apiRequest, isApiError, toApiError } from './client';

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': status >= 400 ? 'application/problem+json' : 'application/json', ...headers },
  });
}

function headerOf(init: RequestInit | undefined, name: string): string | null {
  return new Headers(init?.headers).get(name);
}

afterEach(() => {
  resetTokenProvider();
});

describe('toApiError', () => {
  it('maps RFC 9457 problem+json, including field errors and the correlation id', async () => {
    const error = await toApiError(
      jsonResponse(
        {
          type: 'https://payguard.dev/problems/validation',
          title: 'Validation failed',
          status: 400,
          detail: 'amount must be positive',
          instance: '/api/payments',
          correlationId: 'corr-123',
          errors: [{ field: 'amount', message: 'must be positive' }],
        },
        400,
      ),
    );
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 400,
      title: 'Validation failed',
      detail: 'amount must be positive',
      correlationId: 'corr-123',
      fieldErrors: [{ field: 'amount', message: 'must be positive' }],
    });
    expect(error.isUnexpected).toBe(false);
  });

  it('falls back to the X-Correlation-Id header and a default title for non-JSON bodies', async () => {
    const error = await toApiError(
      new Response('<html>Bad Gateway</html>', { status: 502, headers: { 'X-Correlation-Id': 'hdr-9' } }),
    );
    expect(error.title).toBe('Bad gateway');
    expect(error.correlationId).toBe('hdr-9');
    expect(error.isServerError).toBe(true);
    expect(error.isUnexpected).toBe(true);
  });
});

describe('apiRequest', () => {
  it('sends the bearer token, a correlation id and JSON, and returns the parsed body', async () => {
    setTokenProvider({ getToken: async () => 'token-1', forceRefresh: async () => true, onUnauthorized: () => undefined });
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => jsonResponse({ ok: true }, 202, { 'Idempotency-Replayed': 'true' }));
    vi.stubGlobal('fetch', fetchMock);

    const res = await apiRequest<{ ok: boolean }>('/api/payments', { method: 'POST', body: { amount: '1.00' }, query: { a: 1, skip: undefined } });

    expect(res.status).toBe(202);
    expect(res.data).toEqual({ ok: true });
    expect(res.headers.get('Idempotency-Replayed')).toBe('true');
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe('/api/payments?a=1');
    expect(headerOf(init, 'Authorization')).toBe('Bearer token-1');
    expect(headerOf(init, 'Content-Type')).toBe('application/json');
    expect(headerOf(init, 'X-Correlation-Id')).toMatch(/^[0-9a-f-]{36}$/);
    expect(init?.body).toBe('{"amount":"1.00"}');
  });

  it('refreshes the token once on 401 and retries the request', async () => {
    let token = 'expired';
    const onUnauthorized = vi.fn();
    setTokenProvider({
      getToken: async () => token,
      forceRefresh: async () => {
        token = 'fresh';
        return true;
      },
      onUnauthorized,
    });
    const fetchMock = vi
      .fn(async (_input: RequestInfo | URL, _init?: RequestInit) => jsonResponse({ ok: true }))
      .mockImplementationOnce(async () => jsonResponse({ title: 'Unauthorized', status: 401 }, 401));
    vi.stubGlobal('fetch', fetchMock);

    await expect(api.get('/api/accounts/me')).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(headerOf(fetchMock.mock.calls[1][1], 'Authorization')).toBe('Bearer fresh');
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('asks for a new login when the refresh fails', async () => {
    const onUnauthorized = vi.fn();
    setTokenProvider({ getToken: async () => 'expired', forceRefresh: async () => false, onUnauthorized });
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ title: 'Unauthorized', status: 401 }, 401)));

    const error = await api.get('/api/accounts/me').catch((e: unknown) => e);
    expect(isApiError(error) && error.status).toBe(401);
    expect(onUnauthorized).toHaveBeenCalledOnce();
  });

  it('turns network failures into ApiError(status 0) with a correlation id', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );
    const error = await api.get('/api/payments/stats').catch((e: unknown) => e);
    expect(isApiError(error)).toBe(true);
    if (isApiError(error)) {
      expect(error.status).toBe(0);
      expect(error.isNetworkError).toBe(true);
      expect(error.correlationId).toBeTruthy();
    }
  });
});
