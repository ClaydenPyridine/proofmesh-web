/* Runtime configuration.
 *
 * A static client learns deployment facts at runtime. Precedence:
 *   1. window.__PROOFMESH_CONFIG__ (injected by a reverse proxy via /bootstrap.js)
 *   2. GET /api/web/bootstrap
 *   3. endpoint probes (/api/runtime, /auth/github/session, public snapshot)
 */

import type { BootstrapResponse } from './types';

export interface InjectedConfig {
  /** Absolute Host base, e.g. "https://host.example/team". Defaults to same origin. */
  api_base?: string;
  /** Opt in to sending cookies on cross-origin `api_base` requests (requires explicit CORS). */
  api_credentials?: 'same-origin' | 'include';
  /** Pre-resolved bootstrap payload (skips network probing). */
  bootstrap?: Partial<BootstrapResponse>;
}

declare global {
  interface Window {
    __PROOFMESH_CONFIG__?: InjectedConfig;
  }
}

export function injectedConfig(): InjectedConfig {
  return (typeof window !== 'undefined' && window.__PROOFMESH_CONFIG__) || {};
}

/** Base for REST calls. Empty string means "same origin". */
export function apiBase(): string {
  return (injectedConfig().api_base || import.meta.env.VITE_API_BASE || '').replace(/\/$/, '');
}

/** Fetch credentials mode; defaults to same-origin so wildcard CORS stays usable. */
export function apiCredentials(): RequestCredentials {
  const mode = injectedConfig().api_credentials || import.meta.env.VITE_API_CREDENTIALS;
  return mode === 'include' ? 'include' : 'same-origin';
}

/** Stable localStorage key for the member token, scoped per Host. */
export function tokenStorageKey(): string {
  const scope = apiBase() || (typeof location !== 'undefined' ? location.origin : 'proofmesh');
  return `proofmesh_token_${encodeURIComponent(scope)}`;
}

export const TOKEN_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
export const POLL_INTERVAL_MS = 15_000;
export const GET_TIMEOUT_MS = 15_000;
