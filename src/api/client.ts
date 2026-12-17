/* Transport layer for the web front end.
 *
 * Contract (identical semantics to the Engine's inline `api()` helper):
 *  - GET reads are cacheable via weak ETag; a 304 reuses the cached body.
 *  - GET reads have a 15s deadline (polling must not hang the view).
 *  - POST mutations have no deadline: an aborted write could be retried and
 *    applied twice.
 *  - 401/403 invalidate the cache so the next poll re-authenticates.
 *  - Non-2xx bodies are `{"error": string}` plus optional `reload_status`.
 */

import { GET_TIMEOUT_MS, apiBase, apiCredentials } from './config';

export interface ApiErrorOptions {
  status: number;
  path: string;
  reloadStatus?: string;
  body?: unknown;
}

export class ApiError extends Error {
  readonly status: number;
  readonly path: string;
  readonly reloadStatus?: string;
  readonly body?: unknown;

  constructor(message: string, options: ApiErrorOptions) {
    super(message);
    this.name = 'ApiError';
    this.status = options.status;
    this.path = options.path;
    this.reloadStatus = options.reloadStatus;
    this.body = options.body;
  }

  get unauthorized(): boolean {
    return this.status === 401 || this.status === 403;
  }

  /** Host is reloading deployment configuration or under maintenance. */
  get unavailable(): boolean {
    return this.status === 503;
  }
}

export interface RequestOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  /** Skip the ETag cache entry for this read. */
  noCache?: boolean;
  /** Skip attaching the Authorization Bearer header (e.g. cookie-only session probes). */
  omitAuth?: boolean;
}

type CacheEntry = { etag: string; value: unknown };

export class ApiClient {
  private cache = new Map<string, CacheEntry>();

  constructor(
    private readonly readToken: () => string,
    private readonly onUnauthorized?: () => void,
    private readonly base: () => string = apiBase,
    private readonly credentials: () => RequestCredentials = apiCredentials,
  ) {}

  /** Drop every cached read; called when the credential changes. */
  invalidate(): void {
    this.cache.clear();
  }

  async get<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const { signal, timeoutMs = GET_TIMEOUT_MS, noCache, omitAuth } = options;
    const headers: Record<string, string> = {};
    const token = omitAuth ? '' : this.readToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    const cached = noCache ? undefined : this.cache.get(path);
    if (cached) headers['If-None-Match'] = cached.etag;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const abort = () => controller.abort();
    if (signal) {
      if (signal.aborted) controller.abort();
      else signal.addEventListener('abort', abort, { once: true });
    }

    try {
      const response = await fetch(this.base() + path, {
        headers,
        method: 'GET',
        cache: 'no-store',
        credentials: this.credentials(),
        redirect: 'error',
        signal: controller.signal,
      });
      if (response.status === 304 && cached) return cached.value as T;
      const body = await readJson(response);
      if (response.status === 401 || response.status === 403) {
        this.cache.delete(path);
        this.onUnauthorized?.();
      }
      if (!response.ok) throw toError(response.status, path, body);
      if (response.status === 200) {
        const etag = response.headers.get('ETag');
        if (etag) this.cache.set(path, { etag, value: body });
        else this.cache.delete(path);
      }
      return body as T;
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        if (signal?.aborted) throw error;
        throw new ApiError('请求超时，请检查网络或 Host 状态', { status: 0, path });
      }
      throw error;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    }
  }

  async post<T>(path: string, data: unknown = {}, options: RequestOptions = {}): Promise<T> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const token = options.omitAuth ? '' : this.readToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetch(this.base() + path, {
      method: 'POST',
      headers,
      body: JSON.stringify(data ?? {}),
      credentials: this.credentials(),
      redirect: 'error',
      signal: options.signal,
    });
    const body = await readJson(response);
    if (response.status === 401 || response.status === 403) {
      this.cache.delete(path);
      this.onUnauthorized?.();
    }
    if (!response.ok) throw toError(response.status, path, body);
    return body as T;
  }
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { error: text.slice(0, 500) };
  }
}

function toError(status: number, path: string, body: unknown): ApiError {
  const record = (body ?? {}) as Record<string, unknown>;
  const message =
    typeof record.error === 'string' && record.error ? record.error : `HTTP ${status}`;
  return new ApiError(message, {
    status,
    path,
    reloadStatus: typeof record.reload_status === 'string' ? record.reload_status : undefined,
    body,
  });
}

/** Message helper used by views: never show "undefined". */
export function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'string') return error;
  return '操作失败，请重试';
}
