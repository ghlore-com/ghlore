// Cloudflare Worker entry: wires bindings and secrets into the app (see app.ts for behaviour).
// Static files (/-/assets/*, /favicon.svg) are served by the assets binding before this runs.

import { handle, type AppDeps } from "./app";
import { Sealer } from "./crypto";
import { GitHubAppOAuth, GitHubContentApi } from "./github";
import type { KeyValue, LoreCache, RateLimiter, RepoLore } from "./ports";
import { Sessions } from "./session";

export interface Env {
  /** e.g. "https://ghlore.com". */
  readonly APP_ORIGIN: string;
  readonly GITHUB_APP_SLUG?: string;
  readonly GITHUB_CLIENT_ID?: string;
  /** Secrets: set with `wrangler secret put`, or .dev.vars locally. Never in wrangler.jsonc. */
  readonly GITHUB_CLIENT_SECRET?: string;
  readonly GITHUB_PUBLIC_TOKEN?: string;
  readonly SESSION_SECRET?: string;
  readonly SESSIONS: KVNamespace;
  readonly RATE_LIMITER?: RateLimit;
}

const fetchBound = (input: string, init?: RequestInit): Promise<Response> => fetch(input, init);
const clock = { now: () => Date.now() };

/** Workers Cache API, keyed under a private hostname that never resolves. */
const cacheApi: LoreCache = {
  async get(key) {
    const res = await edgeCache().match(cacheKey(key));
    if (!res) return null;
    try {
      return (await res.json()) as RepoLore;
    } catch {
      return null;
    }
  },
  async put(key, value, ttl) {
    await edgeCache().put(
      cacheKey(key),
      new Response(JSON.stringify(value), { headers: { "content-type": "application/json", "cache-control": `max-age=${ttl}` } }),
    );
  },
};

/** Workers' default cache (typed loosely: the DOM lib's CacheStorage has no `default`). */
function edgeCache(): Cache {
  return (caches as unknown as { default: Cache }).default;
}

function cacheKey(key: string): Request {
  return new Request(`https://lore-cache.ghlore.invalid/${encodeURIComponent(key)}`);
}

function kvAdapter(ns: KVNamespace): KeyValue {
  return {
    get: (k) => ns.get(k),
    put: (k, v, o) => ns.put(k, v, o),
    delete: (k) => ns.delete(k),
  };
}

function limiter(binding: RateLimit | undefined): RateLimiter {
  return { limit: async (key) => (binding ? (await binding.limit({ key })).success : true) };
}

const ASSETS = import.meta.env.DEV
  ? { css: "/src/client/app.css", js: "/src/client/main.ts", icon: "/favicon.svg" }
  : { css: "/-/assets/styles.css", js: "/-/assets/app.js", icon: "/favicon.svg" };

export function buildDeps(env: Env): AppDeps {
  const origin = env.APP_ORIGIN.replace(/\/+$/, "");
  const sealer = env.SESSION_SECRET && env.SESSION_SECRET.length >= 32 ? new Sealer(env.SESSION_SECRET) : null;
  const oauth =
    env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET
      ? new GitHubAppOAuth(fetchBound, env.GITHUB_CLIENT_ID, env.GITHUB_CLIENT_SECRET, clock.now)
      : null;
  return {
    config: {
      appOrigin: origin,
      secureCookies: origin.startsWith("https://"),
      publicToken: env.GITHUB_PUBLIC_TOKEN || null,
      appSlug: env.GITHUB_APP_SLUG || null,
      assets: ASSETS,
    },
    github: new GitHubContentApi(fetchBound),
    oauth,
    sealer,
    sessions: sealer && oauth ? new Sessions(kvAdapter(env.SESSIONS), sealer, clock, oauth) : null,
    cache: cacheApi,
    limiter: limiter(env.RATE_LIMITER),
    clock,
  };
}

export default {
  fetch(req: Request, env: Env): Promise<Response> {
    return handle(req, buildDeps(env));
  },
} satisfies ExportedHandler<Env>;

