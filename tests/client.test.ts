import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiClient, ApiError, errorMessage } from '../src/api/client';

function respond(status: number, body: unknown, headers: Record<string, string> = {}) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (name: string) => headers[name] ?? null },
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

describe('ApiClient', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sends the bearer token and parses JSON', async () => {
    const fetchMock = vi.fn(async () => respond(200, { ok: true }, { ETag: 'W/"abc"' }));
    vi.stubGlobal('fetch', fetchMock);
    const api = new ApiClient(() => 'secret', undefined, () => '');
    await expect(api.get('/api/health')).resolves.toEqual({ ok: true });
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer secret');
    expect(init.credentials).toBe('same-origin');
    expect(init.redirect).toBe('error');
  });

  it('reuses the cached body on 304 and sends If-None-Match', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(respond(200, { tasks: [] }, { ETag: 'W/"v1"' }))
      .mockResolvedValueOnce(respond(304, {}));
    vi.stubGlobal('fetch', fetchMock);
    const api = new ApiClient(() => '', undefined, () => '');
    await api.get('/api/tasks');
    await expect(api.get('/api/tasks')).resolves.toEqual({ tasks: [] });
    const [, secondInit] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect((secondInit.headers as Record<string, string>)['If-None-Match']).toBe('W/"v1"');
  });

  it('maps error bodies onto ApiError with status and reload flag', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => respond(503, { error: 'reload pending', reload_status: 'pending' })),
    );
    const api = new ApiClient(() => '', undefined, () => '');
    const failure = (await api.get('/api/cluster/live').catch((error) => error)) as ApiError;
    expect(failure).toBeInstanceOf(ApiError);
    expect(failure.status).toBe(503);
    expect(failure.reloadStatus).toBe('pending');
    expect(failure.unavailable).toBe(true);
    expect(failure.message).toBe('reload pending');
  });

  it('drops cached reads after a 401', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(respond(200, { ok: true }, { ETag: 'W/"v1"' }))
      .mockResolvedValueOnce(respond(401, { error: 'missing bearer' }))
      .mockResolvedValueOnce(respond(200, { ok: true }));
    vi.stubGlobal('fetch', fetchMock);
    const onUnauthorized = vi.fn();
    const api = new ApiClient(() => '', onUnauthorized, () => '');
    await api.get('/api/health');
    await api.get('/api/health').catch(() => undefined);
    await api.get('/api/health');
    const [, thirdInit] = fetchMock.mock.calls[2] as unknown as [string, RequestInit];
    expect((thirdInit.headers as Record<string, string>)['If-None-Match']).toBeUndefined();
    expect(onUnauthorized).toHaveBeenCalled();
  });

  it('posts JSON without a timeout (verification can take minutes)', async () => {
    const fetchMock = vi.fn(async () => respond(200, { ok: true }));
    vi.stubGlobal('fetch', fetchMock);
    const api = new ApiClient(() => 't', undefined, () => '');
    await api.post('/api/tasks/x/policy', { priority: 5 });
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('same-origin');
    expect(init.signal).toBeUndefined();
    expect(init.body).toBe('{"priority":5}');
  });

  it('reports the engine timeouts as a friendly message', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new DOMException('aborted', 'AbortError');
      }),
    );
    const api = new ApiClient(() => '', undefined, () => '');
    await expect(api.get('/api/health')).rejects.toThrow('请求超时，请检查网络或 Host 状态');
  });

  it('sends include credentials only when explicitly opted in and omits Authorization when omitAuth is set', async () => {
    const fetchMock = vi.fn(async () => respond(200, { ok: true }));
    vi.stubGlobal('fetch', fetchMock);
    const api = new ApiClient(() => 'secret', undefined, () => 'https://api.example', () => 'include');
    await api.get('/auth/github/session', { omitAuth: true });
    await api.post('/api/tasks', { a: 1 });
    const [, getInit] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const [, postInit] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect((getInit.headers as Record<string, string>).Authorization).toBeUndefined();
    expect(getInit.credentials).toBe('include');
    expect((postInit.headers as Record<string, string>).Authorization).toBe('Bearer secret');
    expect(postInit.credentials).toBe('include');
  });
});

describe('error helpers', () => {
  it('never returns undefined messages', () => {
    expect(errorMessage(new Error('boom'))).toBe('boom');
    expect(errorMessage('text')).toBe('text');
    expect(errorMessage(undefined)).toBe('操作失败，请重试');
  });
});
