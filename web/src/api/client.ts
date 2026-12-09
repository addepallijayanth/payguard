import { getTokenProvider } from '@/auth/token';
import { config } from '@/config';
import { uuid } from '@/lib/uuid';
import type { FieldErrorDetail, ProblemDetail } from './types';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export type QueryValue = string | number | boolean | null | undefined;

export interface RequestOptions {
  method?: HttpMethod;
  query?: Record<string, QueryValue>;
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  /** Override the Accept header (defaults to JSON + problem+json). */
  accept?: string;
}

export interface ApiResponse<T> {
  data: T;
  status: number;
  headers: Headers;
}

interface ApiErrorInit {
  status: number;
  title: string;
  detail?: string;
  type?: string;
  instance?: string;
  correlationId?: string;
  fieldErrors?: FieldErrorDetail[];
  cause?: unknown;
}

/**
 * Typed error for every failed API call. Mirrors RFC 9457 problem+json, plus `status: 0` for
 * network failures (gateway unreachable, CORS, offline).
 */
export class ApiError extends Error {
  readonly status: number;
  readonly title: string;
  readonly detail: string | undefined;
  readonly type: string | undefined;
  readonly instance: string | undefined;
  readonly correlationId: string | undefined;
  readonly fieldErrors: FieldErrorDetail[];

  constructor(init: ApiErrorInit) {
    super(init.detail ? `${init.title}: ${init.detail}` : init.title, init.cause === undefined ? undefined : { cause: init.cause });
    this.name = 'ApiError';
    this.status = init.status;
    this.title = init.title;
    this.detail = init.detail;
    this.type = init.type;
    this.instance = init.instance;
    this.correlationId = init.correlationId;
    this.fieldErrors = init.fieldErrors ?? [];
  }

  get isNetworkError(): boolean {
    return this.status === 0;
  }

  get isServerError(): boolean {
    return this.status >= 500;
  }

  /** Errors the user cannot fix by changing their input: worth a toast with the correlation id. */
  get isUnexpected(): boolean {
    return this.status === 0 || this.status === 403 || this.status === 429 || this.status >= 500;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

export function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === 'AbortError') ||
    (error instanceof Error && error.name === 'AbortError')
  );
}

const DEFAULT_TITLES: Record<number, string> = {
  0: 'Network error',
  400: 'Invalid request',
  401: 'Session expired',
  403: 'Access denied',
  404: 'Not found',
  409: 'Conflict',
  422: 'Request could not be processed',
  429: 'Too many requests',
  500: 'Server error',
  502: 'Bad gateway',
  503: 'Service unavailable',
  504: 'Gateway timeout',
};

export function defaultTitle(status: number): string {
  return DEFAULT_TITLES[status] ?? (status >= 500 ? 'Server error' : `Request failed (${status})`);
}

export function buildUrl(path: string, query?: Record<string, QueryValue>): string {
  const params = new URLSearchParams();
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null || value === '') continue;
      params.append(key, String(value));
    }
  }
  const qs = params.toString();
  return `${config.apiBaseUrl}${path}${qs ? `?${qs}` : ''}`;
}

/** Convert a non-2xx response into an {@link ApiError}, parsing problem+json when present. */
export async function toApiError(res: Response): Promise<ApiError> {
  let problem: ProblemDetail = {};
  try {
    const text = await res.text();
    if (text) {
      const parsed: unknown = JSON.parse(text);
      if (parsed && typeof parsed === 'object') problem = parsed as ProblemDetail;
    }
  } catch {
    // Not JSON (e.g. an HTML error page from a proxy): keep the defaults.
  }
  return new ApiError({
    status: res.status,
    title: problem.title || defaultTitle(res.status),
    detail: problem.detail,
    type: problem.type,
    instance: problem.instance,
    correlationId: problem.correlationId ?? res.headers.get('X-Correlation-Id') ?? undefined,
    fieldErrors: Array.isArray(problem.errors) ? problem.errors : [],
  });
}

async function readBody(res: Response): Promise<unknown> {
  if (res.status === 204 || res.status === 205) return undefined;
  const text = await res.text();
  if (!text) return undefined;
  const contentType = res.headers.get('content-type') ?? '';
  if (contentType.includes('json')) {
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
  return text;
}

/**
 * fetch() with the Bearer token, a client correlation id and a single transparent token refresh on
 * 401. Network failures become `ApiError(status 0)`; aborts are re-thrown untouched.
 */
export async function authorizedFetch(url: string, init: RequestInit & { headers?: Headers }): Promise<Response> {
  const auth = getTokenProvider();
  const headers = init.headers ?? new Headers();
  const correlationId = headers.get('X-Correlation-Id') ?? uuid();
  headers.set('X-Correlation-Id', correlationId);

  const attempt = async (): Promise<Response> => {
    const token = await auth.getToken(30);
    if (token) headers.set('Authorization', `Bearer ${token}`);
    else headers.delete('Authorization');
    try {
      return await fetch(url, { ...init, headers, cache: 'no-store' });
    } catch (error) {
      if (isAbortError(error)) throw error;
      throw new ApiError({
        status: 0,
        title: 'Network error',
        detail: 'PayGuard could not be reached. Check your connection and try again.',
        correlationId,
        cause: error,
      });
    }
  };

  let res = await attempt();
  if (res.status === 401) {
    const refreshed = await auth.forceRefresh();
    if (refreshed) res = await attempt();
    if (res.status === 401) auth.onUnauthorized();
  }
  return res;
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<ApiResponse<T>> {
  const headers = new Headers(options.headers);
  headers.set('Accept', options.accept ?? 'application/json, application/problem+json');
  let body: string | undefined;
  if (options.body !== undefined) {
    headers.set('Content-Type', 'application/json');
    body = JSON.stringify(options.body);
  }

  const res = await authorizedFetch(buildUrl(path, options.query), {
    method: options.method ?? 'GET',
    headers,
    body,
    signal: options.signal,
  });

  if (!res.ok) throw await toApiError(res);
  const data = (await readBody(res)) as T;
  return { data, status: res.status, headers: res.headers };
}

type NoBodyOptions = Omit<RequestOptions, 'method' | 'body'>;

export const api = {
  get<T>(path: string, options?: NoBodyOptions): Promise<T> {
    return apiRequest<T>(path, { ...options, method: 'GET' }).then((r) => r.data);
  },
  post<T>(path: string, body?: unknown, options?: NoBodyOptions): Promise<T> {
    return apiRequest<T>(path, { ...options, method: 'POST', body }).then((r) => r.data);
  },
  put<T>(path: string, body?: unknown, options?: NoBodyOptions): Promise<T> {
    return apiRequest<T>(path, { ...options, method: 'PUT', body }).then((r) => r.data);
  },
  delete<T>(path: string, options?: NoBodyOptions): Promise<T> {
    return apiRequest<T>(path, { ...options, method: 'DELETE' }).then((r) => r.data);
  },
};

/** Encode a single path segment (ids, topic names). */
export function seg(value: string): string {
  return encodeURIComponent(value);
}
