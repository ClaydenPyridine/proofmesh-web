/* Session: credential, deployment facts and caller identity.
 *
 * Two sign-in modes, both decided by the Host:
 *   - GitHub OAuth (cookie session). `/auth/github/start` begins the flow and the
 *     Host lands the browser on `GET /auth/github/account#welcome`.
 *   - Member token (Hosts with GitHub login disabled), stored per Host in
 *     localStorage for at most TOKEN_LIFETIME_MS and sent as a Bearer header.
 *
 * Deployment facts are resolved once at boot from GET /api/web/bootstrap, with
 * public endpoint probes as a fallback for Hosts that do not serve it.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { ApiClient } from '@/api/client';
import { TOKEN_LIFETIME_MS, POLL_INTERVAL_MS, apiBase, injectedConfig, tokenStorageKey } from '@/api/config';
import { commands, reads } from '@/api/endpoints';
import type { BootstrapResponse, HostHealth } from '@/api/types';
import { useQuery } from './hooks';

export interface SessionValue {
  bootstrap: BootstrapResponse;
  /** False until the deployment facts are known; auth UI waits for it (#66). */
  bootstrapReady: boolean;
  token: string;
  /** Signed in through a bound GitHub session or a member token. */
  connected: boolean;
  /** Alias of `connected`: the caller has a member identity on this Host. */
  isAuthenticated: boolean;
  /** Bumps on every credential change the user makes. */
  authEpoch: number;
  client: ApiClient;
  /** Caller identity from GET /api/health (only fetched while connected). */
  health: HostHealth | null;
  /** Roles of the caller (empty while anonymous or before /api/health answers). */
  roles: string[];
  memberId: string | null;
  isAdmin: boolean;
  /** Planner or admin: may manage tasks, nodes and proposals. */
  isPlanner: boolean;
  isVerifier: boolean;
  /** Connected callers, or anyone when the Host allows a tokenless workbench. */
  canOpenWorkbench: boolean;
  setToken: (value: string) => void;
  signOutGithub: () => Promise<void>;
  githubLogoutFailed: boolean;
  /** Re-resolves the deployment facts in place (no reset of `bootstrapReady`, #66). */
  refreshBootstrap: () => Promise<void>;
}

const VERIFIER_ROLES = ['verifier', 'trusted_verifier', 'draft_verifier'];

const SessionContext = createContext<SessionValue | null>(null);

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error('useSession must be used inside <SessionProvider>');
  return value;
}

export function readStoredToken(): string {
  try {
    const raw = localStorage.getItem(tokenStorageKey());
    if (!raw) return '';
    const record = JSON.parse(raw) as { token?: unknown; expiresAt?: unknown };
    const now = Date.now();
    if (
      record &&
      typeof record.token === 'string' &&
      Number.isSafeInteger(record.expiresAt) &&
      (record.expiresAt as number) > now &&
      (record.expiresAt as number) <= now + TOKEN_LIFETIME_MS
    ) {
      return record.token;
    }
    localStorage.removeItem(tokenStorageKey());
  } catch {
    /* storage may be disabled */
  }
  return '';
}

export function writeStoredToken(value: string): void {
  try {
    if (value) {
      localStorage.setItem(
        tokenStorageKey(),
        JSON.stringify({ token: value, expiresAt: Date.now() + TOKEN_LIFETIME_MS }),
      );
    } else {
      localStorage.removeItem(tokenStorageKey());
    }
  } catch {
    /* the site also works with storage disabled */
  }
}

/** Development convenience: `?token=…` seeds the credential before first paint.
 *  Production builds ignore it. */
export function seedDevToken(): void {
  if (!import.meta.env.DEV || typeof location === 'undefined') return;
  const url = new URL(location.href);
  const seeded = url.searchParams.get('token');
  if (!seeded) return;
  writeStoredToken(seeded);
  url.searchParams.delete('token');
  history.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`);
}

export const BOOTSTRAP_DEFAULTS: BootstrapResponse = {
  github_enabled: false,
  github_username: null,
  github_bound: false,
  installer_origin: null,
};

export async function resolveBootstrap(client: ApiClient): Promise<BootstrapResponse> {
  const injected = injectedConfig().bootstrap;
  if (injected) return { ...BOOTSTRAP_DEFAULTS, ...injected };
  try {
    return { ...BOOTSTRAP_DEFAULTS, ...(await reads.bootstrap(client)) };
  } catch {
    /* The Host does not serve /api/web/bootstrap to this caller: probe instead. */
  }
  const runtime = await reads.runtime(client).catch(() => null);
  /* Skip /auth/github/session when /api/runtime explicitly reports GitHub login disabled. */
  const session =
    runtime?.github_login === false ? null : await reads.githubSession(client).catch(() => null);
  const installerOrigin = runtime?.client_artifacts_hosted
    ? apiBase() || (typeof location !== 'undefined' ? location.origin : null)
    : null;
  return {
    github_enabled: runtime ? Boolean(runtime.github_login) : session !== null,
    github_username: session?.login ?? null,
    github_bound: Boolean(session?.bound),
    installer_origin: installerOrigin,
    version: runtime?.version,
    remote_verifier: runtime?.verifier_mode === 'remote',
    tokenless_workbench: runtime ? runtime.auth_required === false : false,
    metacognition: Boolean(runtime?.metacognition),
  };
}

/** Roles reported by /api/health, tolerating Hosts that only send `role`. */
export function healthRoles(health: HostHealth | null | undefined): string[] {
  if (!health) return [];
  if (Array.isArray(health.roles) && health.roles.length) return health.roles;
  return health.role ? [health.role] : [];
}

/** Whether proposal review controls apply (admins, the Host itself, or planners when allowed). */
export function canApproveProposals(health: HostHealth | null | undefined): boolean {
  if (!health) return false;
  const roles = healthRoles(health);
  return Boolean(
    roles.includes('admin') ||
      health.member_id === null ||
      (roles.includes('planner') && (health.planner_can_approve_replan ?? health.allow_agent_approve_replan ?? false)),
  );
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const initialInjected = injectedConfig().bootstrap;
  const initialBootstrap: BootstrapResponse = {
    ...BOOTSTRAP_DEFAULTS,
    ...(initialInjected || {}),
  };
  const [token, setTokenState] = useState<string>(() => {
    /* An injected GitHub session supersedes a leftover member token on the
       very first render (#66); waiting for applyBootstrap would flash token UI. */
    if (initialBootstrap.github_username) {
      writeStoredToken('');
      return '';
    }
    return readStoredToken();
  });
  const [authEpoch, setAuthEpoch] = useState(0);
  const [bootstrap, setBootstrap] = useState<BootstrapResponse>(initialBootstrap);
  const [bootstrapReady, setBootstrapReady] = useState(Boolean(initialInjected));

  const tokenRef = useRef(token);
  tokenRef.current = token;
  const identityRef = useRef<{ user: string | null; bound: boolean } | null>(
    initialInjected
      ? { user: initialBootstrap.github_username ?? null, bound: Boolean(initialBootstrap.github_bound) }
      : null,
  );
  const bootstrapSeqRef = useRef(0);

  /* 401 on a stored token keeps the token so the visitor sees the error. */
  const client = useMemo(() => new ApiClient(() => tokenRef.current), []);

  const applyBootstrap = useCallback(
    (resolved: BootstrapResponse) => {
      const next = {
        user: resolved.github_username ?? null,
        bound: Boolean(resolved.github_bound),
      };
      const prev = identityRef.current;
      const hadToken = Boolean(tokenRef.current);
      const replacedToken = hadToken && Boolean(resolved.github_username);
      identityRef.current = next;
      setBootstrap(resolved);
      /* A GitHub session supersedes any stored member token. */
      if (resolved.github_username) {
        writeStoredToken('');
        tokenRef.current = '';
        setTokenState('');
      }
      if (replacedToken) {
        client.invalidate();
        setAuthEpoch((epoch) => epoch + 1);
      } else if (prev !== null) {
        if (prev.user !== next.user || prev.bound !== next.bound) {
          client.invalidate();
        }
        /* Only bump authEpoch when the GitHub principal itself changes; binding the
           same user flips `connected` in place without resetting AccountPage state. */
        if (prev.user !== next.user) {
          setAuthEpoch((epoch) => epoch + 1);
        }
      }
    },
    [client],
  );

  useEffect(() => {
    let cancelled = false;
    const seq = ++bootstrapSeqRef.current;
    resolveBootstrap(client)
      .then((resolved) => {
        if (!cancelled && seq === bootstrapSeqRef.current) {
          applyBootstrap(resolved);
        }
      })
      .catch(() => {
        /* resolveBootstrap only rejects on programming errors; keep defaults. */
      })
      .finally(() => {
        if (!cancelled && seq === bootstrapSeqRef.current) {
          setBootstrapReady(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [client, applyBootstrap]);

  const refreshBootstrap = useCallback(async () => {
    const seq = ++bootstrapSeqRef.current;
    const resolved = await resolveBootstrap(client);
    if (seq === bootstrapSeqRef.current) {
      applyBootstrap(resolved);
      setBootstrapReady(true);
    }
  }, [client, applyBootstrap]);

  const setToken = useCallback(
    (value: string) => {
      const trimmed = value.trim();
      if (trimmed === tokenRef.current) return;
      tokenRef.current = trimmed;
      setTokenState(trimmed);
      writeStoredToken(trimmed);
      client.invalidate();
      setAuthEpoch((epoch) => epoch + 1);
    },
    [client],
  );

  const [githubLogoutFailed, setGithubLogoutFailed] = useState(false);
  const signOutGithub = useCallback(async () => {
    setGithubLogoutFailed(false);
    try {
      await commands.logoutGithub(client);
    } catch {
      setGithubLogoutFailed(true);
      return;
    }
    writeStoredToken('');
    location.assign('/');
  }, [client]);

  const connected = Boolean(bootstrap.github_bound || token);

  const { data: health } = useQuery<HostHealth>({
    key: `health:${connected ? 'auth' : 'anon'}:${authEpoch}`,
    enabled: connected,
    interval: POLL_INTERVAL_MS,
    fetcher: () => reads.health(client),
  });

  const currentHealth = connected ? health : null;
  const roles = useMemo(() => healthRoles(currentHealth), [currentHealth]);

  const value = useMemo<SessionValue>(() => {
    // Host credentials have primary role planner and no named member.
    const hostAdmin = currentHealth?.role === 'planner' && currentHealth.member_id === null;
    const isAdmin = roles.includes('admin') || hostAdmin;
    return {
      bootstrap,
      bootstrapReady,
      token,
      connected,
      isAuthenticated: connected,
      authEpoch,
      client,
      health: currentHealth,
      roles,
      memberId: currentHealth?.member_id ?? null,
      isAdmin,
      isPlanner: isAdmin || roles.includes('planner'),
      isVerifier: roles.some((role) => VERIFIER_ROLES.includes(role)),
      canOpenWorkbench: connected || Boolean(bootstrap.tokenless_workbench),
      setToken,
      signOutGithub,
      githubLogoutFailed,
      refreshBootstrap,
    };
  }, [bootstrap, bootstrapReady, token, connected, authEpoch, client, currentHealth, roles, setToken, signOutGithub, githubLogoutFailed, refreshBootstrap]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}
