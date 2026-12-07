// In-memory stand-ins for the Worker's ports. FakeGitHub models GitHub's own rule: a token sees a
// private repo only if it belongs to someone with access.

import { makeSnapshot } from "../../src/core/lore";
import type { LorePath, Ref } from "../../src/core/paths";
import { err, ok, type Result } from "../../src/core/result";
import type { AppDeps } from "../../src/worker/app";
import { Sealer } from "../../src/worker/crypto";
import type { GitHubContent, GitHubError, GitHubOAuth, GitHubUser, KeyValue, LoreCache, RepoId, RepoLore, TokenSet } from "../../src/worker/ports";
import { Sessions } from "../../src/worker/session";

export const PUBLIC_TOKEN = "public-token";
export const ORIGIN = "https://ghlore.test";

export interface FakeRepo {
  readonly isPrivate: boolean;
  readonly files: Record<string, string | null>;
  /** User tokens that GitHub would let read this repo (if private). */
  readonly readers: Set<string>;
}

export class FakeGitHub implements GitHubContent {
  readonly repos = new Map<string, FakeRepo>();
  readonly calls: { token: string; repo: string }[] = [];
  /** Simulates a misconfigured public token that can see private repos. */
  publicTokenSeesPrivate = false;

  private visible(token: string, id: RepoId): FakeRepo | null {
    const repo = this.repos.get(`${id.owner}/${id.repo}`.toLowerCase());
    if (!repo) return null;
    if (!repo.isPrivate) return repo;
    if (token === PUBLIC_TOKEN) return this.publicTokenSeesPrivate ? repo : null;
    return repo.readers.has(token) ? repo : null;
  }

  async loadLore(token: string, id: RepoId, _ref: Ref | null): Promise<Result<RepoLore, GitHubError>> {
    this.calls.push({ token, repo: `${id.owner}/${id.repo}` });
    const repo = this.visible(token, id);
    if (!repo) return err("not_found");
    const entries = Object.entries(repo.files).map(([path, text]) => ({ path, text, size: text?.length ?? 100 }));
    return ok({ snapshot: makeSnapshot(entries), isPrivate: repo.isPrivate, defaultBranch: "main", commit: "abc123" });
  }

  async repoIsPrivate(token: string, id: RepoId): Promise<Result<boolean, GitHubError>> {
    const repo = this.visible(token, id);
    return repo ? ok(repo.isPrivate) : err("not_found");
  }

  async readRaw(token: string, id: RepoId, _ref: Ref | null, path: LorePath): Promise<Result<ArrayBuffer, GitHubError | "too_large">> {
    const repo = this.visible(token, id);
    if (!repo || !(path in repo.files)) return err("not_found");
    return ok(new TextEncoder().encode(`IMAGE:${id.repo}:${path}`).buffer as ArrayBuffer);
  }
}

/** Codes map to users; each user's token is "tok-<login>". */
export class FakeOAuth implements GitHubOAuth {
  readonly users = new Map<string, GitHubUser>();
  readonly revoked: string[] = [];
  readonly verifiers: string[] = [];

  authorizeUrl(p: { state: string; codeChallenge: string; redirectUri: string }): string {
    return `https://github.com/login/oauth/authorize?state=${p.state}&code_challenge=${p.codeChallenge}&redirect_uri=${encodeURIComponent(p.redirectUri)}`;
  }

  async exchangeCode(code: string, verifier: string): Promise<Result<TokenSet, string>> {
    this.verifiers.push(verifier);
    const user = this.users.get(code);
    if (!user) return err("bad_verification_code");
    return ok({ accessToken: `tok-${user.login}`, accessExpiresAt: null, refreshToken: null, refreshExpiresAt: null });
  }

  async refresh(): Promise<Result<TokenSet, string>> {
    return err("no refresh in fake");
  }

  async getUser(token: string): Promise<Result<GitHubUser, GitHubError>> {
    for (const u of this.users.values()) if (token === `tok-${u.login}`) return ok(u);
    return err("unauthorized");
  }

  async revoke(token: string): Promise<void> {
    this.revoked.push(token);
  }
}

export class MemoryKV implements KeyValue {
  readonly data = new Map<string, string>();
  async get(k: string): Promise<string | null> {
    return this.data.get(k) ?? null;
  }
  async put(k: string, v: string): Promise<void> {
    this.data.set(k, v);
  }
  async delete(k: string): Promise<void> {
    this.data.delete(k);
  }
}

export class MemoryCache implements LoreCache {
  readonly data = new Map<string, RepoLore>();
  async get(k: string): Promise<RepoLore | null> {
    return this.data.get(k) ?? null;
  }
  async put(k: string, v: RepoLore): Promise<void> {
    this.data.set(k, v);
  }
}

export function makeDeps(overrides: { publicToken?: string | null; allow?: () => boolean } = {}): {
  deps: AppDeps;
  github: FakeGitHub;
  oauth: FakeOAuth;
  kv: MemoryKV;
  cache: MemoryCache;
} {
  const github = new FakeGitHub();
  const oauth = new FakeOAuth();
  const kv = new MemoryKV();
  const cache = new MemoryCache();
  const sealer = new Sealer("test-secret-that-is-at-least-32-characters-long");
  const clock = { now: () => 1_800_000_000_000 };
  const deps: AppDeps = {
    config: {
      appOrigin: ORIGIN,
      secureCookies: true,
      publicToken: overrides.publicToken === undefined ? PUBLIC_TOKEN : overrides.publicToken,
      appSlug: "ghlore-test",
      assets: { css: "/-/assets/styles.css", js: "/-/assets/app.js", icon: "/favicon.svg" },
    },
    github,
    oauth,
    sealer,
    sessions: new Sessions(kv, sealer, clock, oauth),
    cache,
    limiter: { limit: async () => (overrides.allow ? overrides.allow() : true) },
    clock,
  };
  return { deps, github, oauth, kv, cache };
}
