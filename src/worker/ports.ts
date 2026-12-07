// The Worker's edges as small interfaces. Routes depend on these; adapters implement them
// (GitHub, KV, the Cache API, the rate-limit binding) and tests use in-memory fakes.

import type { Snapshot } from "../core/lore";
import type { LorePath, Owner, Ref, RepoName } from "../core/paths";
import type { Result } from "../core/result";

export type GitHubError = "not_found" | "rate_limited" | "unauthorized" | "upstream";

export interface RepoLore {
  /** Null when the repo has no .lore/ folder at this ref. */
  readonly snapshot: Snapshot | null;
  readonly isPrivate: boolean;
  readonly defaultBranch: string | null;
  /** Commit SHA the ref resolved to, if it resolved. */
  readonly commit: string | null;
}

export interface RepoId {
  readonly owner: Owner;
  readonly repo: RepoName;
}

/** Reads repo content with one caller-supplied token. The token decides what is visible. */
export interface GitHubContent {
  loadLore(token: string, id: RepoId, ref: Ref | null): Promise<Result<RepoLore, GitHubError>>;
  repoIsPrivate(token: string, id: RepoId): Promise<Result<boolean, GitHubError>>;
  readRaw(token: string, id: RepoId, ref: Ref | null, path: LorePath, maxBytes: number): Promise<Result<ArrayBuffer, GitHubError | "too_large">>;
}

export interface TokenSet {
  readonly accessToken: string;
  /** Epoch ms; null for non-expiring tokens. */
  readonly accessExpiresAt: number | null;
  readonly refreshToken: string | null;
  readonly refreshExpiresAt: number | null;
}

export interface GitHubUser {
  readonly id: number;
  readonly login: string;
}

/** The GitHub App's user-authorization (OAuth) endpoints. */
export interface GitHubOAuth {
  authorizeUrl(params: { state: string; codeChallenge: string; redirectUri: string }): string;
  exchangeCode(code: string, verifier: string, redirectUri: string): Promise<Result<TokenSet, string>>;
  refresh(refreshToken: string): Promise<Result<TokenSet, string>>;
  getUser(accessToken: string): Promise<Result<GitHubUser, GitHubError>>;
  /** Best effort: revokes the token at GitHub on sign-out. */
  revoke(accessToken: string): Promise<void>;
}

/** The subset of Workers KV the session store uses. */
export interface KeyValue {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, opts: { expirationTtl: number }): Promise<void>;
  delete(key: string): Promise<void>;
}

/** Short-lived cache of loaded lore. Keys always include the visibility scope (public / one user). */
export interface LoreCache {
  get(key: string): Promise<RepoLore | null>;
  put(key: string, value: RepoLore, ttlSeconds: number): Promise<void>;
}

export interface RateLimiter {
  /** True when the request is allowed. */
  limit(key: string): Promise<boolean>;
}

export interface Clock {
  now(): number;
}
