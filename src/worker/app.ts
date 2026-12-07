// The site's request handler, independent of Cloudflare bindings (see index.ts for wiring).
//
// Authorization model, in one place:
//   - Anonymous visitors: content is read with the public token, which must only see public
//     repos. As defence in depth, any result GitHub marks private is refused anyway.
//   - Signed-in visitors: content is read with *their own* GitHub user token, every request. No
//     installation token or other user's token is ever used, so GitHub enforces access.
//   - Caches are keyed by scope: "public" (only ever holds public repos) or "u/<github user id>".

import { escapeHtml } from "../core/html";
import { buildLore, homePage as loreHome, type Lore } from "../core/lore";
import { imageType, safeNextPath, type LorePath, type Ref } from "../core/paths";
import { CSP, RAW_CSP, securityHeaders } from "../core/headers";
import { err, ok, type Result } from "../core/result";
import { BRAND, messagePage, renderLoreView, type Assets, type Chrome, type RepoView } from "../core/render";
import { SETUP_PROMPT } from "../core/setup-prompt";
import { pkceChallenge, randomToken, safeEqual, type Sealer } from "./crypto";
import type { Clock, GitHubContent, GitHubError, GitHubOAuth, LoreCache, RateLimiter, RepoId, RepoLore } from "./ports";
import { githubUrl, homeUrl, pageUrl, parseRepoRoute, rawUrl, type RepoRoute } from "./repo-url";
import type { Session, Sessions } from "./session";
import { SESSION_TTL_SECONDS } from "./session";
import { goTarget, homePage, setupButton, SKILL_MD, specPage } from "./site";

export interface AppConfig {
  /** e.g. "https://ghlore.com" or "http://localhost:5173". */
  readonly appOrigin: string;
  readonly secureCookies: boolean;
  /** Read-only token that can see public repos only. Null disables anonymous viewing. */
  readonly publicToken: string | null;
  /** The GitHub App's URL slug, for "install" links. */
  readonly appSlug: string | null;
  readonly assets: Assets;
}

export interface AppDeps {
  readonly config: AppConfig;
  readonly github: GitHubContent;
  /** Null until the GitHub App's credentials are configured. */
  readonly oauth: GitHubOAuth | null;
  readonly sessions: Sessions | null;
  readonly sealer: Sealer | null;
  readonly cache: LoreCache;
  readonly limiter: RateLimiter;
  readonly clock: Clock;
}

export const PUBLIC_CACHE_SECONDS = 120;
export const USER_CACHE_SECONDS = 60;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const OAUTH_TTL_SECONDS = 600;

export async function handle(req: Request, deps: AppDeps): Promise<Response> {
  let res: Response;
  try {
    res = await route(req, deps);
  } catch (e) {
    console.error("unhandled", e instanceof Error ? e.message : "error");
    res = html(messagePage(chromeFor(deps, null, "/"), "Something went wrong", "<h1>Something went wrong</h1><p>Please try again.</p>"), 500);
  }
  return finalize(res, deps.config);
}

function finalize(res: Response, config: AppConfig): Response {
  const out = new Response(res.body, res);
  const isRaw = out.headers.has("x-ghlore-raw");
  out.headers.delete("x-ghlore-raw");
  const headers = securityHeaders({ hsts: config.appOrigin.startsWith("https://"), csp: isRaw ? RAW_CSP : CSP });
  for (const [k, v] of Object.entries(headers)) out.headers.set(k, v);
  out.headers.append("vary", "Cookie");
  if (!out.headers.has("cache-control")) out.headers.set("cache-control", "private, no-store");
  return out;
}

// ---------- routing ----------

async function route(req: Request, deps: AppDeps): Promise<Response> {
  const url = new URL(req.url);
  const method = req.method === "HEAD" ? "GET" : req.method;
  const ip = req.headers.get("cf-connecting-ip") ?? "local";
  if (!(await deps.limiter.limit(`ip:${ip}`))) {
    return new Response("Too many requests. Slow down a little.", { status: 429, headers: { "retry-after": "60", "content-type": "text/plain; charset=utf-8" } });
  }
  if (method === "POST" && url.pathname === "/logout") return logout(req, deps);
  if (method !== "GET") return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });

  const viewer = deps.sessions ? await deps.sessions.load(getCookie(req, sidCookie(deps.config))) : null;
  const chrome = chromeFor(deps, viewer, url.pathname);

  switch (url.pathname) {
    case "/":
      return html(homePage(chrome), 200, "public, max-age=300", viewer);
    case "/spec":
      return html(specPage(chrome), 200, "public, max-age=300", viewer);
    case "/SKILL.md":
      return text(SKILL_MD, "text/markdown; charset=utf-8", "public, max-age=300");
    case "/setup-prompt.txt":
      return text(SETUP_PROMPT, "text/plain; charset=utf-8", "public, max-age=300");
    case "/robots.txt":
      return text("User-agent: *\nAllow: /\nDisallow: /login\nDisallow: /-/\n", "text/plain; charset=utf-8", "public, max-age=86400");
    case "/.well-known/security.txt":
      return text(
        `Contact: mailto:contact@ghlore.com\nExpires: 2027-12-31T00:00:00.000Z\nPolicy: https://github.com/ghlore-com/ghlore/blob/main/SECURITY.md\nPreferred-Languages: en\n`,
        "text/plain; charset=utf-8",
        "public, max-age=86400",
      );
    case "/go": {
      const to = goTarget(url.searchParams.get("repo") ?? "");
      return to ? redirect(to) : html(messagePage(chrome, "Not a repo", "<h1>That doesn't look like a GitHub repo</h1><p>Try <code>github.com/owner/repo</code>.</p>"), 400);
    }
    case "/login":
      return login(url, deps, chrome);
    case "/-/auth/callback":
      return callback(req, url, deps, chrome);
    case "/-/installed":
      // The GitHub App's "Setup URL": where GitHub sends people after installing or updating it.
      return html(
        messagePage(
          chrome,
          "Installed",
          viewer
            ? `<h1>${BRAND} is installed</h1><p>Open any repo you gave it access to at <code>ghlore.com/owner/repo</code>.</p>`
            : `<h1>${BRAND} is installed</h1><p><a href="/login">Sign in with GitHub</a> to view lore in the repos you chose.</p>`,
        ),
        200,
        "private, no-store",
        viewer,
      );
    default: {
      const r = parseRepoRoute(url.pathname);
      if (!r) return notFound(chrome);
      return repoRoute(r, deps, viewer, chrome);
    }
  }
}

function chromeFor(deps: AppDeps, viewer: Session | null, next: string): Chrome {
  return { assets: deps.config.assets, mode: "site", viewer: viewer ? { login: viewer.login } : null, signInNext: next };
}

// ---------- repo lore ----------

type LoadError = GitHubError | "not_configured";

/**
 * Loads a repo's lore as the visitor. The ONLY place content is fetched; see the authorization
 * model at the top of this file.
 */
export async function loadAsViewer(deps: AppDeps, viewer: Session | null, id: RepoId, ref: Ref | null): Promise<Result<RepoLore, LoadError>> {
  const where = `${id.owner.toLowerCase()}/${id.repo.toLowerCase()}/${ref ?? ""}`;
  if (viewer) {
    const key = `u/${viewer.userId}/${where}`;
    const hit = await deps.cache.get(key);
    if (hit) return ok(hit);
    const r = await deps.github.loadLore(viewer.token, id, ref);
    if (r.ok) await deps.cache.put(key, r.value, USER_CACHE_SECONDS);
    return r;
  }
  if (!deps.config.publicToken) return err("not_configured");
  const key = `public/${where}`;
  const hit = await deps.cache.get(key);
  if (hit && !hit.isPrivate) return ok(hit);
  const r = await deps.github.loadLore(deps.config.publicToken, id, ref);
  if (!r.ok) return r;
  if (r.value.isPrivate) {
    // The public token must not be able to see private repos. If it can, refuse loudly.
    console.error("public token returned a private repo; check GITHUB_PUBLIC_TOKEN scope");
    return err("not_found");
  }
  await deps.cache.put(key, r.value, PUBLIC_CACHE_SECONDS);
  return r;
}

async function repoRoute(r: RepoRoute, deps: AppDeps, viewer: Session | null, chrome: Chrome): Promise<Response> {
  if (r.kind === "redirect") return redirect(r.to);
  if (r.kind === "raw") return rawFile(r.id, r.ref, r.path, deps, viewer);
  const loaded = await loadAsViewer(deps, viewer, r.id, r.ref);
  if (!loaded.ok) return loadFailed(loaded.error, r.id, deps, viewer, chrome);
  const data = loaded.value;
  const linkRef = r.ref ?? data.defaultBranch ?? "HEAD";
  const repo: RepoView = {
    label: `${r.id.owner}/${r.id.repo}`,
    refLabel: r.ref ?? data.defaultBranch,
    githubUrl: githubUrl(r.id, r.ref),
    homeHref: homeUrl(r.id, r.ref),
    links: {
      pageHref: (p, anchor) => pageUrl(r.id, linkRef, p, anchor),
      rawHref: (p) => rawUrl(r.id, linkRef, p),
      repoFileHref: (p) => githubUrl(r.id, linkRef, p),
    },
  };
  const cache = viewer || data.isPrivate ? "private, no-store" : `public, max-age=${PUBLIC_CACHE_SECONDS}`;
  if (!data.snapshot) return html(noLorePage(chrome, repo), 404, cache, viewer);
  const lore = buildLore(data.snapshot);
  if (r.kind === "home") return html(renderLoreView(lore, chrome, repo, null), 200, cache, viewer);
  const page = findPage(lore, r.path);
  if (page === "home") return redirect(repo.homeHref);
  if (!page) {
    return html(
      messagePage(chrome, "No such page", `<h1>No such page</h1><p><code>.lore/${escapeHtml(r.path)}</code> isn't in this lore. <a href="${escapeHtml(repo.homeHref)}">Back to the lore home</a>.</p>`, repo),
      404,
      cache,
      viewer,
    );
  }
  return html(renderLoreView(lore, chrome, repo, page), 200, cache, viewer);
}

function findPage(lore: Lore, path: LorePath): ReturnType<typeof loreHome> | "home" {
  const direct = lore.pages.get(path) ?? lore.pages.get(`${path}.md` as LorePath);
  if (direct) return direct;
  const asFolder = `${path.replace(/\/$/, "")}/`;
  const folderIndex = lore.pages.get(`${asFolder}index.md` as LorePath);
  if (folderIndex) return folderIndex;
  if ([...lore.pages.keys()].some((p) => p.startsWith(asFolder))) return "home";
  return null;
}

async function rawFile(id: RepoId, ref: Ref | null, path: LorePath, deps: AppDeps, viewer: Session | null): Promise<Response> {
  const type = imageType(path);
  if (!type) return new Response("Not found", { status: 404 });
  let token: string;
  if (viewer) token = viewer.token;
  else {
    if (!deps.config.publicToken) return new Response("Not found", { status: 404 });
    token = deps.config.publicToken;
    const priv = await deps.github.repoIsPrivate(token, id);
    if (!priv.ok || priv.value) return new Response("Not found", { status: 404 });
  }
  const r = await deps.github.readRaw(token, id, ref, path, MAX_IMAGE_BYTES);
  if (!r.ok) return new Response(r.error === "too_large" ? "Too large" : "Not found", { status: r.error === "too_large" ? 413 : 404 });
  return new Response(r.value, {
    headers: {
      "content-type": type,
      "cache-control": viewer ? "private, max-age=60" : "public, max-age=300",
      "content-disposition": "inline",
      "x-ghlore-raw": "1",
    },
  });
}

function loadFailed(error: LoadError, id: RepoId, deps: AppDeps, viewer: Session | null, chrome: Chrome): Response {
  const name = `${id.owner}/${id.repo}`;
  if (error === "rate_limited") {
    return html(messagePage(chrome, "Busy", `<h1>GitHub says slow down</h1><p>We hit GitHub's rate limit. Try again in a minute${viewer ? "" : ", or sign in to use your own quota"}.</p>`), 503);
  }
  if (error === "upstream") return html(messagePage(chrome, "GitHub error", "<h1>GitHub didn't answer</h1><p>Please try again.</p>"), 502);
  if (error === "not_configured") {
    return html(messagePage(chrome, "Sign in", `<h1>Sign in to view lore</h1><p>This server has no public read token configured. <a href="/login?next=${encodeURIComponent(`/${name}`)}">Sign in with GitHub</a>.</p>`), 401);
  }
  if (error === "unauthorized" && viewer) {
    return html(messagePage(chrome, "Sign in again", `<h1>Your GitHub sign-in expired</h1><p><a href="/login?next=${encodeURIComponent(`/${name}`)}">Sign in again</a>.</p>`), 401);
  }
  const install = deps.config.appSlug
    ? `<p><a class="button" href="https://github.com/apps/${encodeURIComponent(deps.config.appSlug)}/installations/new" rel="noopener noreferrer">Install ${BRAND} on your repos</a></p>`
    : "";
  const body = viewer
    ? `<h1>Can't see <code>${escapeHtml(name)}</code></h1><p>Either it doesn't exist, your GitHub account can't access it, or the ${BRAND} app isn't installed on it. Private repos need the app installed (read-only).</p>${install}`
    : `<h1>Can't find <code>${escapeHtml(name)}</code></h1><p>It doesn't exist, or it's private. If it's yours, <a href="/login?next=${encodeURIComponent(`/${name}`)}">sign in with GitHub</a> to view private lore.</p>`;
  return html(messagePage(chrome, "Not found", body), 404);
}

function noLorePage(chrome: Chrome, repo: RepoView): string {
  return messagePage(
    chrome,
    "No lore yet",
    `<h1><code>${escapeHtml(repo.label)}</code> has no <code>.lore/</code> yet</h1>
<p>Lore is memory agents keep in the repo: architecture, decisions, glossary, personas and a log. Paste this into your coding agent to start one:</p>
${setupButton()}`,
    repo,
  );
}

function notFound(chrome: Chrome): Response {
  return html(messagePage(chrome, "Not found", `<h1>Not found</h1><p><a href="/">${BRAND} home</a></p>`), 404);
}

// ---------- sign-in (GitHub App user authorization, with state + PKCE) ----------

interface OAuthState {
  readonly s: string;
  readonly v: string;
  readonly n: string;
  readonly e: number;
}

const callbackPath = "/-/auth/callback";

async function login(url: URL, deps: AppDeps, chrome: Chrome): Promise<Response> {
  if (!deps.oauth || !deps.sealer) {
    return html(messagePage(chrome, "Sign-in unavailable", "<h1>Sign-in isn't configured on this server</h1><p>Public repos work without signing in.</p>"), 503);
  }
  const state = randomToken(32);
  const verifier = randomToken(48);
  const data: OAuthState = { s: state, v: verifier, n: safeNextPath(url.searchParams.get("next")), e: deps.clock.now() + OAUTH_TTL_SECONDS * 1000 };
  const sealed = await deps.sealer.seal("oauth-state", "oauth", data);
  const to = deps.oauth.authorizeUrl({ state, codeChallenge: await pkceChallenge(verifier), redirectUri: deps.config.appOrigin + callbackPath });
  return withCookies(redirect(to), [cookie(oauthCookie(deps.config), sealed, OAUTH_TTL_SECONDS, deps.config)]);
}

async function callback(req: Request, url: URL, deps: AppDeps, chrome: Chrome): Promise<Response> {
  const fail = (msg: string): Response =>
    withCookies(
      html(messagePage(chrome, "Sign-in failed", `<h1>Sign-in didn't work</h1><p>${escapeHtml(msg)}</p><p><a href="/login">Try again</a></p>`), 400),
      [cookie(oauthCookie(deps.config), "", 0, deps.config)],
    );
  if (!deps.oauth || !deps.sealer || !deps.sessions) return fail("Sign-in isn't configured on this server.");
  if (url.searchParams.get("error")) return fail("GitHub sign-in was cancelled.");
  const sealed = getCookie(req, oauthCookie(deps.config));
  const opened = sealed ? ((await deps.sealer.open("oauth-state", "oauth", sealed)) as Partial<OAuthState> | null) : null;
  const state = url.searchParams.get("state") ?? "";
  const code = url.searchParams.get("code") ?? "";
  if (!opened || typeof opened.s !== "string" || typeof opened.v !== "string" || typeof opened.e !== "number") {
    return fail("The sign-in session expired or was started in another browser.");
  }
  if (deps.clock.now() > opened.e) return fail("The sign-in took too long.");
  if (!state || !safeEqual(state, opened.s)) return fail("The sign-in state didn't match.");
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(code)) return fail("GitHub didn't return a code.");
  const tokens = await deps.oauth.exchangeCode(code, opened.v, deps.config.appOrigin + callbackPath);
  if (!tokens.ok) return fail("GitHub refused the sign-in code.");
  const user = await deps.oauth.getUser(tokens.value.accessToken);
  if (!user.ok) return fail("Couldn't read your GitHub account.");
  const sid = await deps.sessions.create(user.value, tokens.value);
  return withCookies(redirect(safeNextPath(typeof opened.n === "string" ? opened.n : "/"), 303), [
    cookie(oauthCookie(deps.config), "", 0, deps.config),
    cookie(sidCookie(deps.config), sid, SESSION_TTL_SECONDS, deps.config),
  ]);
}

/** POST only, same-origin only (Origin check is the CSRF defence; cookies are also SameSite=Lax). */
async function logout(req: Request, deps: AppDeps): Promise<Response> {
  const origin = req.headers.get("origin");
  const site = req.headers.get("sec-fetch-site");
  if (origin !== deps.config.appOrigin || (site !== null && site !== "same-origin")) {
    return new Response("Cross-site request refused", { status: 403 });
  }
  const token = deps.sessions ? await deps.sessions.destroy(getCookie(req, sidCookie(deps.config))) : null;
  if (token && deps.oauth) await deps.oauth.revoke(token);
  return withCookies(redirect("/", 303), [cookie(sidCookie(deps.config), "", 0, deps.config)]);
}

// ---------- HTTP helpers ----------

function sidCookie(c: AppConfig): string {
  return c.secureCookies ? "__Host-ghlore_sid" : "ghlore_sid";
}

function oauthCookie(c: AppConfig): string {
  return c.secureCookies ? "__Host-ghlore_oauth" : "ghlore_oauth";
}

function cookie(name: string, value: string, maxAge: number, c: AppConfig): string {
  return [`${name}=${value}`, "Path=/", `Max-Age=${maxAge}`, "HttpOnly", "SameSite=Lax", c.secureCookies ? "Secure" : null]
    .filter((p): p is string => p !== null)
    .join("; ");
}

export function getCookie(req: Request, name: string): string | null {
  const header = req.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(/;\s*/)) {
    const eq = part.indexOf("=");
    if (eq > 0 && part.slice(0, eq) === name) return part.slice(eq + 1);
  }
  return null;
}

function withCookies(res: Response, cookies: string[]): Response {
  const out = new Response(res.body, res);
  for (const c of cookies) out.headers.append("set-cookie", c);
  return out;
}

function html(body: string, status = 200, cacheControl = "private, no-store", viewer: Session | null = null): Response {
  // Pages that show who is signed in are never shared-cacheable.
  const cc = viewer ? "private, no-store" : cacheControl;
  return new Response(body, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": cc } });
}

function text(body: string, type: string, cacheControl: string): Response {
  return new Response(body, { headers: { "content-type": type, "cache-control": cacheControl } });
}

function redirect(location: string, status: 302 | 303 = 302): Response {
  return new Response(null, { status, headers: { location } });
}
