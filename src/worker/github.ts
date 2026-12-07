// GitHub adapters. Content is read with whatever token the caller passes: the visitor's own
// user-to-server token when signed in, or the public read-only token when anonymous. No other
// credential is ever used for content, so GitHub itself enforces who can see what.
//
// A whole .lore/ folder is fetched in one GraphQL query (nested tree entries with blob text),
// which keeps a page view to a single API call.

import { LIMITS, makeSnapshot } from "../core/lore";
import { LORE_DIR, type LorePath, type Ref } from "../core/paths";
import { err, ok, type Result } from "../core/result";
import type { GitHubContent, GitHubError, GitHubOAuth, GitHubUser, RepoId, RepoLore, TokenSet } from "./ports";

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

const API = "https://api.github.com";
const USER_AGENT = "ghlore (+https://ghlore.com)";

function treeSelection(depth: number): string {
  const blob = "... on Blob { byteSize isBinary text }";
  if (depth <= 1) return `entries { name type object { ${blob} } }`;
  return `entries { name type object { ${blob} ... on Tree { ${treeSelection(depth - 1)} } } }`;
}

const LORE_QUERY = `query($owner: String!, $name: String!, $loreExpr: String!, $refExpr: String!) {
  repository(owner: $owner, name: $name) {
    isPrivate
    defaultBranchRef { name }
    commit: object(expression: $refExpr) { oid }
    lore: object(expression: $loreExpr) { ... on Tree { ${treeSelection(LIMITS.maxDepth)} } }
  }
}`;

interface TreeEntry {
  name: string;
  type: string;
  object: { byteSize?: number; isBinary?: boolean | null; text?: string | null; entries?: TreeEntry[] } | null;
}

interface LoreQueryData {
  repository: {
    isPrivate: boolean;
    defaultBranchRef: { name: string } | null;
    commit: { oid: string } | null;
    lore: { entries?: TreeEntry[] } | null;
  } | null;
}

function flatten(entries: readonly TreeEntry[], prefix: string, out: { path: string; text: string | null; size: number }[]): void {
  for (const e of entries) {
    const path = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.type === "tree" && e.object?.entries) flatten(e.object.entries, path, out);
    else if (e.type === "blob" && e.object) {
      out.push({ path, text: e.object.isBinary ? null : (e.object.text ?? null), size: e.object.byteSize ?? 0 });
    }
  }
}

function classify(status: number, body: string): GitHubError {
  if (status === 401) return "unauthorized";
  if (status === 404) return "not_found";
  if (status === 403 || status === 429) return /rate limit/i.test(body) || status === 429 ? "rate_limited" : "not_found";
  return "upstream";
}

export class GitHubContentApi implements GitHubContent {
  constructor(private readonly fetch: Fetch) {}

  private headers(token: string, accept = "application/vnd.github+json"): HeadersInit {
    return {
      authorization: `Bearer ${token}`,
      accept,
      "user-agent": USER_AGENT,
      "x-github-api-version": "2022-11-28",
    };
  }

  async loadLore(token: string, id: RepoId, ref: Ref | null): Promise<Result<RepoLore, GitHubError>> {
    const refExpr = ref ?? "HEAD";
    const res = await this.fetch(`${API}/graphql`, {
      method: "POST",
      headers: { ...this.headers(token), "content-type": "application/json" },
      body: JSON.stringify({
        query: LORE_QUERY,
        variables: { owner: id.owner, name: id.repo, refExpr, loreExpr: `${refExpr}:${LORE_DIR}` },
      }),
    });
    const text = await res.text();
    if (!res.ok) return err(classify(res.status, text));
    let body: { data?: LoreQueryData; errors?: { type?: string; message?: string }[] };
    try {
      body = JSON.parse(text) as typeof body;
    } catch {
      return err("upstream");
    }
    const repo = body.data?.repository;
    if (!repo) {
      const type = body.errors?.[0]?.type;
      if (type === "RATE_LIMITED") return err("rate_limited");
      return err("not_found");
    }
    const files: { path: string; text: string | null; size: number }[] = [];
    if (repo.lore?.entries) flatten(repo.lore.entries, "", files);
    return ok({
      snapshot: repo.lore ? makeSnapshot(files) : null,
      isPrivate: repo.isPrivate,
      defaultBranch: repo.defaultBranchRef?.name ?? null,
      commit: repo.commit?.oid ?? null,
    });
  }

  async repoIsPrivate(token: string, id: RepoId): Promise<Result<boolean, GitHubError>> {
    const res = await this.fetch(`${API}/repos/${id.owner}/${id.repo}`, { headers: this.headers(token) });
    const text = await res.text();
    if (!res.ok) return err(classify(res.status, text));
    try {
      return ok((JSON.parse(text) as { private?: boolean }).private !== false);
    } catch {
      return err("upstream");
    }
  }

  async readRaw(token: string, id: RepoId, ref: Ref | null, path: LorePath, maxBytes: number): Promise<Result<ArrayBuffer, GitHubError | "too_large">> {
    const encPath = `${LORE_DIR}/${path}`.split("/").map(encodeURIComponent).join("/");
    const q = ref ? `?ref=${encodeURIComponent(ref)}` : "";
    const res = await this.fetch(`${API}/repos/${id.owner}/${id.repo}/contents/${encPath}${q}`, {
      headers: this.headers(token, "application/vnd.github.raw"),
    });
    if (!res.ok) return err(classify(res.status, await res.text()));
    const declared = Number(res.headers.get("content-length") ?? "0");
    if (declared > maxBytes) return err("too_large");
    const buf = await res.arrayBuffer();
    if (buf.byteLength > maxBytes) return err("too_large");
    return ok(buf);
  }
}

export class GitHubAppOAuth implements GitHubOAuth {
  constructor(
    private readonly fetch: Fetch,
    private readonly clientId: string,
    private readonly clientSecret: string,
    private readonly now: () => number,
  ) {}

  authorizeUrl(p: { state: string; codeChallenge: string; redirectUri: string }): string {
    const q = new URLSearchParams({
      client_id: this.clientId,
      redirect_uri: p.redirectUri,
      state: p.state,
      code_challenge: p.codeChallenge,
      code_challenge_method: "S256",
      allow_signup: "true",
    });
    return `https://github.com/login/oauth/authorize?${q}`;
  }

  private async tokenRequest(params: Record<string, string>): Promise<Result<TokenSet, string>> {
    const res = await this.fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded", "user-agent": USER_AGENT },
      body: new URLSearchParams({ client_id: this.clientId, client_secret: this.clientSecret, ...params }),
    });
    if (!res.ok) return err(`token endpoint ${res.status}`);
    let body: Record<string, unknown>;
    try {
      body = (await res.json()) as Record<string, unknown>;
    } catch {
      return err("token endpoint returned non-JSON");
    }
    if (typeof body["error"] === "string") return err(body["error"]);
    const at = body["access_token"];
    if (typeof at !== "string" || !at) return err("no access token");
    const now = this.now();
    const num = (k: string): number | null => (typeof body[k] === "number" ? (body[k] as number) : null);
    const exp = num("expires_in");
    const rexp = num("refresh_token_expires_in");
    const rt = body["refresh_token"];
    return ok({
      accessToken: at,
      accessExpiresAt: exp ? now + exp * 1000 : null,
      refreshToken: typeof rt === "string" && rt ? rt : null,
      refreshExpiresAt: rexp ? now + rexp * 1000 : null,
    });
  }

  exchangeCode(code: string, verifier: string, redirectUri: string): Promise<Result<TokenSet, string>> {
    return this.tokenRequest({ code, code_verifier: verifier, redirect_uri: redirectUri });
  }

  refresh(refreshToken: string): Promise<Result<TokenSet, string>> {
    return this.tokenRequest({ grant_type: "refresh_token", refresh_token: refreshToken });
  }

  async getUser(accessToken: string): Promise<Result<GitHubUser, GitHubError>> {
    const res = await this.fetch(`${API}/user`, {
      headers: { authorization: `Bearer ${accessToken}`, accept: "application/vnd.github+json", "user-agent": USER_AGENT },
    });
    const text = await res.text();
    if (!res.ok) return err(classify(res.status, text));
    try {
      const u = JSON.parse(text) as { id?: unknown; login?: unknown };
      if (typeof u.id !== "number" || typeof u.login !== "string") return err("upstream");
      return ok({ id: u.id, login: u.login });
    } catch {
      return err("upstream");
    }
  }

  async revoke(accessToken: string): Promise<void> {
    try {
      await this.fetch(`${API}/applications/${encodeURIComponent(this.clientId)}/token`, {
        method: "DELETE",
        headers: {
          authorization: `Basic ${btoa(`${this.clientId}:${this.clientSecret}`)}`,
          accept: "application/vnd.github+json",
          "content-type": "application/json",
          "user-agent": USER_AGENT,
        },
        body: JSON.stringify({ access_token: accessToken }),
      });
    } catch {
      // Sign-out still succeeds locally; the token also expires on its own.
    }
  }
}
