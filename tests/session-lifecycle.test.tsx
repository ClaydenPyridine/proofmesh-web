import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tokenStorageKey } from '../src/api/config';
import { SessionProvider, useSession, writeStoredToken } from '../src/core/session';
import { mockHost } from './helpers';

function SessionProbe({ onSession }: { onSession: (s: ReturnType<typeof useSession>) => void }) {
  const session = useSession();
  onSession(session);
  return (
    <div>
      <span data-testid="ready">{String(session.bootstrapReady)}</span>
      <span data-testid="epoch">{String(session.authEpoch)}</span>
      <span data-testid="user">{session.bootstrap.github_username ?? 'anon'}</span>
      <span data-testid="bound">{String(session.bootstrap.github_bound)}</span>
    </div>
  );
}

beforeEach(() => {
  localStorage.clear();
  delete window.__PROOFMESH_CONFIG__;
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete window.__PROOFMESH_CONFIG__;
});

describe('SessionProvider lifecycle hardening', () => {
  it('keeps authEpoch stable when refreshBootstrap returns the same GitHub identity', async () => {
    let latest!: ReturnType<typeof useSession>;
    mockHost({
      '/api/web/bootstrap': {
        body: { github_enabled: true, github_username: 'octocat', github_bound: true, installer_origin: null },
      },
      '/api/health': {
        body: { ok: true, role: 'prover', roles: ['prover'], member_id: 'octo' },
      },
    });

    render(
      <SessionProvider>
        <SessionProbe onSession={(s) => (latest = s)} />
      </SessionProvider>,
    );

    await waitFor(() => expect(screen.getByTestId('ready')).toHaveTextContent('true'));
    expect(screen.getByTestId('user')).toHaveTextContent('octocat');
    expect(screen.getByTestId('epoch')).toHaveTextContent('0');

    await act(async () => {
      await latest.refreshBootstrap();
    });

    expect(screen.getByTestId('epoch')).toHaveTextContent('0');
    expect(screen.getByTestId('bound')).toHaveTextContent('true');
  });

  it('invalidates cache on binding change without resetting authEpoch, and bumps authEpoch on user switch', async () => {
    let latest!: ReturnType<typeof useSession>;
    let call = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/web/bootstrap')) {
        call += 1;
        const body =
          call === 1
            ? { github_enabled: true, github_username: 'octocat', github_bound: false, installer_origin: null }
            : call === 2
              ? { github_enabled: true, github_username: 'octocat', github_bound: true, installer_origin: null }
              : { github_enabled: true, github_username: 'hubot', github_bound: true, installer_origin: null };
        return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({ ok: true, role: 'prover', roles: ['prover'], member_id: 'octo' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <SessionProvider>
        <SessionProbe onSession={(s) => (latest = s)} />
      </SessionProvider>,
    );

    await waitFor(() => expect(screen.getByTestId('ready')).toHaveTextContent('true'));
    expect(screen.getByTestId('bound')).toHaveTextContent('false');
    expect(screen.getByTestId('epoch')).toHaveTextContent('0');

    const invalidateSpy = vi.spyOn(latest.client, 'invalidate');
    await act(async () => {
      await latest.refreshBootstrap();
    });

    expect(screen.getByTestId('bound')).toHaveTextContent('true');
    expect(screen.getByTestId('epoch')).toHaveTextContent('0');
    expect(invalidateSpy).toHaveBeenCalledTimes(1);

    await act(async () => {
      await latest.refreshBootstrap();
    });

    expect(screen.getByTestId('user')).toHaveTextContent('hubot');
    expect(screen.getByTestId('epoch')).toHaveTextContent('1');
    expect(invalidateSpy).toHaveBeenCalledTimes(2);
  });

  it('ignores an older in-flight bootstrap resolution after a newer refreshBootstrap completes', async () => {
    let latest!: ReturnType<typeof useSession>;
    let resolveFirst!: (res: Response) => void;
    let bootCalls = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/web/bootstrap')) {
        bootCalls += 1;
        if (bootCalls === 1) {
          return new Promise<Response>((resolve) => {
            resolveFirst = resolve;
          });
        }
        return new Response(
          JSON.stringify({ github_enabled: true, github_username: 'fresh-user', github_bound: true, installer_origin: null }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ ok: true, role: 'prover', roles: ['prover'], member_id: 'fresh' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <SessionProvider>
        <SessionProbe onSession={(s) => (latest = s)} />
      </SessionProvider>,
    );

    await waitFor(() => expect(bootCalls).toBe(1));

    await act(async () => {
      await latest.refreshBootstrap();
    });
    expect(screen.getByTestId('user')).toHaveTextContent('fresh-user');
    expect(screen.getByTestId('bound')).toHaveTextContent('true');

    await act(async () => {
      resolveFirst(
        new Response(
          JSON.stringify({ github_enabled: true, github_username: 'stale-user', github_bound: false, installer_origin: null }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
      await Promise.resolve();
    });

    expect(screen.getByTestId('user')).toHaveTextContent('fresh-user');
    expect(screen.getByTestId('bound')).toHaveTextContent('true');
  });

  it('omits stale Bearer on /auth/github/session fallback and bumps authEpoch when replacing a stored token', async () => {
    writeStoredToken('stale-token-a');
    let latest!: ReturnType<typeof useSession>;
    let sessionProbeAuth: string | undefined = 'not-called';
    let resolveSession!: (res: Response) => void;
    let healthCalls = 0;

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const auth = (init?.headers as Record<string, string> | undefined)?.Authorization;
      if (url.endsWith('/api/web/bootstrap')) {
        return new Response(JSON.stringify({ error: 'not found' }), { status: 404 });
      }
      if (url.endsWith('/api/runtime')) {
        return new Response(JSON.stringify({ github_login: true }), { status: 200 });
      }
      if (url.endsWith('/auth/github/session')) {
        sessionProbeAuth = auth;
        return new Promise<Response>((resolve) => {
          resolveSession = resolve;
        });
      }
      if (url.endsWith('/api/health')) {
        healthCalls += 1;
        const body = auth === 'Bearer stale-token-a'
          ? { ok: true, role: 'admin', roles: ['admin'], member_id: 'alice' }
          : { ok: true, role: 'prover', roles: ['prover'], member_id: 'bob' };
        return new Response(JSON.stringify(body), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <SessionProvider>
        <SessionProbe onSession={(s) => (latest = s)} />
      </SessionProvider>,
    );

    // Wait for initial token-based health check (alice/admin) and fallback probe to start
    await waitFor(() => expect(healthCalls).toBe(1));
    await waitFor(() => expect(sessionProbeAuth).toBeUndefined());
    expect(latest.memberId).toBe('alice');
    expect(latest.isAdmin).toBe(true);

    // Resolve GitHub session for bob (prover): must drop token A, bump epoch, refetch health as bob
    await act(async () => {
      resolveSession(new Response(JSON.stringify({ login: 'bob-gh', bound: true }), { status: 200 }));
    });

    await waitFor(() => expect(screen.getByTestId('ready')).toHaveTextContent('true'));
    expect(screen.getByTestId('user')).toHaveTextContent('bob-gh');
    expect(screen.getByTestId('epoch')).toHaveTextContent('1');
    expect(localStorage.getItem(tokenStorageKey())).toBeNull();
    await waitFor(() => expect(latest.memberId).toBe('bob'));
    expect(latest.isAdmin).toBe(false);
  });
});
