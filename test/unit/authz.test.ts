// Authorization: private lore must only ever reach people GitHub lets read the repo. Every test
// here drives the real request handler; only GitHub, KV and the cache are faked.

import { beforeEach, describe, expect, it } from "vitest";
import { handle, type AppDeps } from "../../src/worker/app";
import { FakeGitHub, FakeOAuth, makeDeps, MemoryCache, MemoryKV, ORIGIN } from "./fakes";

const SECRET_TEXT = "PRIVATE-LORE-CONTENT-7f3a";
const PUBLIC_TEXT = "Public widgets lore";

let deps: AppDeps;
let github: FakeGitHub;
let oauth: FakeOAuth;
let kv: MemoryKV;
let cache: MemoryCache;

function get(path: string, cookie?: string, headers: Record<string, string> = {}): Promise<Response> {
  return handle(new Request(`${ORIGIN}${path}`, { headers: { ...(cookie ? { cookie } : {}), ...headers } }), deps);
}

/** Runs the real sign-in flow (login → callback) and returns the session cookie pair. */
async function signIn(code: string): Promise<string> {
  const login = await get("/login?next=/acme/secret");
  expect(login.status).toBe(302);
  const state = new URL(login.headers.get("location") as string).searchParams.get("state") as string;
  const oauthCookie = (login.headers.get("set-cookie") as string).split(";")[0] as string;
  const cb = await get(`/-/auth/callback?code=${code}&state=${state}`, oauthCookie);
  expect(cb.status).toBe(303);
  const sid = cb.headers
    .getSetCookie()
    .find((c) => c.startsWith("__Host-ghlore_sid="))
    ?.split(";")[0];
  expect(sid).toBeDefined();
  return sid as string;
}

beforeEach(() => {
  ({ deps, github, oauth, kv, cache } = makeDeps());
  github.repos.set("acme/widgets", { isPrivate: false, files: { "index.md": `# ${PUBLIC_TEXT}`, "log.md": "# Log", "img/a.png": null }, readers: new Set() });
  github.repos.set("acme/secret", {
    isPrivate: true,
    files: { "index.md": `# Secret\n\n${SECRET_TEXT}`, "log.md": "# Log", "img/a.png": null },
    readers: new Set(["tok-alice"]),
  });
  oauth.users.set("code-alice", { id: 1, login: "alice" });
  oauth.users.set("code-bob", { id: 2, login: "bob" });
});

describe("anonymous visitors", () => {
  it("can read public lore", async () => {
    const res = await get("/acme/widgets");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain(PUBLIC_TEXT);
  });

  it("cannot read private lore", async () => {
    const res = await get("/acme/secret");
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain(SECRET_TEXT);
  });

  it("are refused private lore even if the public token is misconfigured to see it, and nothing is cached", async () => {
    github.publicTokenSeesPrivate = true;
    const res = await get("/acme/secret");
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain(SECRET_TEXT);
    expect([...cache.data.keys()].some((k) => k.includes("secret"))).toBe(false);
  });

  it("cannot read private lore after a signed-in user has viewed it (cache is per user)", async () => {
    const alice = await signIn("code-alice");
    expect(await (await get("/acme/secret", alice)).text()).toContain(SECRET_TEXT);
    const res = await get("/acme/secret");
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain(SECRET_TEXT);
  });

  it("cannot fetch private images", async () => {
    expect((await get("/acme/secret/raw/main/.lore/img/a.png")).status).toBe(404);
    expect((await get("/acme/widgets/raw/main/.lore/img/a.png")).status).toBe(200);
  });
});

describe("signed-in users", () => {
  it("read private lore with their own token", async () => {
    const alice = await signIn("code-alice");
    const res = await get("/acme/secret", alice);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain(SECRET_TEXT);
    expect(github.calls.at(-1)).toEqual({ token: "tok-alice", repo: "acme/secret" });
    expect(res.headers.get("cache-control")).toBe("private, no-store");
  });

  it("cannot read another user's private lore, even right after it was cached for them", async () => {
    const alice = await signIn("code-alice");
    const bob = await signIn("code-bob");
    expect((await get("/acme/secret", alice)).status).toBe(200);
    const res = await get("/acme/secret", bob);
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain(SECRET_TEXT);
    // Bob's request went to GitHub with Bob's token, never Alice's.
    expect(github.calls.filter((c) => c.token === "tok-alice" && c.repo === "acme/secret")).toHaveLength(1);
    expect(github.calls.at(-1)).toEqual({ token: "tok-bob", repo: "acme/secret" });
  });

  it("cannot fetch another user's private images", async () => {
    const alice = await signIn("code-alice");
    const bob = await signIn("code-bob");
    expect((await get("/acme/secret/raw/main/.lore/img/a.png", alice)).status).toBe(200);
    expect((await get("/acme/secret/raw/main/.lore/img/a.png", bob)).status).toBe(404);
  });

  it("never see their token in a page or a cookie", async () => {
    const alice = await signIn("code-alice");
    expect(alice).not.toContain("tok-alice");
    const res = await get("/acme/secret", alice);
    expect(await res.text()).not.toContain("tok-alice");
    for (const v of kv.data.values()) expect(v).not.toContain("tok-alice");
  });
});

describe("sessions", () => {
  it("ignores forged or random session cookies", async () => {
    for (const forged of ["__Host-ghlore_sid=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", "__Host-ghlore_sid=../../x", "__Host-ghlore_sid=tok-alice"]) {
      const res = await get("/acme/secret", forged);
      expect(res.status).toBe(404);
      expect(await res.text()).not.toContain(SECRET_TEXT);
    }
  });

  it("binds sealed session data to its own id: swapping KV values between sessions fails", async () => {
    const alice = await signIn("code-alice");
    const bob = await signIn("code-bob");
    const [kAlice, kBob] = [...kv.data.keys()];
    const vAlice = kv.data.get(kAlice as string) as string;
    kv.data.set(kBob as string, vAlice); // attacker with KV write access copies Alice's blob onto Bob's id
    const res = await get("/acme/secret", bob);
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain(SECRET_TEXT);
    expect((await get("/acme/secret", alice)).status).toBe(200);
  });

  it("sets HttpOnly, Secure, SameSite=Lax, __Host- cookies", async () => {
    const login = await get("/login");
    const c = login.headers.get("set-cookie") as string;
    expect(c).toMatch(/^__Host-ghlore_oauth=/);
    expect(c).toMatch(/HttpOnly/);
    expect(c).toMatch(/Secure/);
    expect(c).toMatch(/SameSite=Lax/);
    expect(c).toMatch(/Path=\//);
    expect(c).not.toMatch(/Domain=/);
  });
});

describe("OAuth (state + PKCE)", () => {
  it("sends an S256 PKCE challenge and uses the matching verifier", async () => {
    const login = await get("/login");
    const loc = new URL(login.headers.get("location") as string);
    expect(loc.searchParams.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const state = loc.searchParams.get("state") as string;
    const cookie = (login.headers.get("set-cookie") as string).split(";")[0] as string;
    await get(`/-/auth/callback?code=code-alice&state=${state}`, cookie);
    const verifier = oauth.verifiers.at(-1) as string;
    const challenge = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
    const b64 = Buffer.from(challenge).toString("base64url");
    expect(b64).toBe(loc.searchParams.get("code_challenge"));
  });

  it("rejects a callback without the state cookie (login CSRF)", async () => {
    const login = await get("/login");
    const state = new URL(login.headers.get("location") as string).searchParams.get("state") as string;
    const res = await get(`/-/auth/callback?code=code-alice&state=${state}`);
    expect(res.status).toBe(400);
    expect(res.headers.getSetCookie().some((c) => c.startsWith("__Host-ghlore_sid=") && !c.includes("Max-Age=0"))).toBe(false);
  });

  it("rejects a mismatched state", async () => {
    const login = await get("/login");
    const cookie = (login.headers.get("set-cookie") as string).split(";")[0] as string;
    const res = await get("/-/auth/callback?code=code-alice&state=attacker-state", cookie);
    expect(res.status).toBe(400);
  });

  it("rejects a tampered state cookie", async () => {
    const login = await get("/login");
    const state = new URL(login.headers.get("location") as string).searchParams.get("state") as string;
    const cookie = (login.headers.get("set-cookie") as string).split(";")[0] as string;
    const tampered = cookie.slice(0, -4) + (cookie.endsWith("AAAA") ? "BBBB" : "AAAA");
    expect((await get(`/-/auth/callback?code=code-alice&state=${state}`, tampered)).status).toBe(400);
  });

  it("never redirects off-site after sign-in", async () => {
    for (const next of ["//evil.example", "https://evil.example", "/\\evil.example", "javascript:alert(1)"]) {
      const login = await get(`/login?next=${encodeURIComponent(next)}`);
      const state = new URL(login.headers.get("location") as string).searchParams.get("state") as string;
      const cookie = (login.headers.get("set-cookie") as string).split(";")[0] as string;
      const cb = await get(`/-/auth/callback?code=code-alice&state=${state}`, cookie);
      expect(cb.headers.get("location")).toBe("/");
    }
  });
});

describe("logout", () => {
  it("refuses cross-site POSTs (CSRF)", async () => {
    const alice = await signIn("code-alice");
    const res = await handle(new Request(`${ORIGIN}/logout`, { method: "POST", headers: { cookie: alice, origin: "https://evil.example" } }), deps);
    expect(res.status).toBe(403);
    expect((await get("/acme/secret", alice)).status).toBe(200);
  });

  it("deletes the session and revokes the token", async () => {
    const alice = await signIn("code-alice");
    const res = await handle(new Request(`${ORIGIN}/logout`, { method: "POST", headers: { cookie: alice, origin: ORIGIN, "sec-fetch-site": "same-origin" } }), deps);
    expect(res.status).toBe(303);
    expect(oauth.revoked).toContain("tok-alice");
    expect((await get("/acme/secret", alice)).status).toBe(404);
  });

  it("does nothing on GET (no logout CSRF via links or images)", async () => {
    const alice = await signIn("code-alice");
    await get("/logout", alice);
    expect(oauth.revoked).toHaveLength(0);
    expect((await get("/acme/secret", alice)).status).toBe(200);
  });
});

describe("hardening", () => {
  it("sets strict security headers on every response", async () => {
    for (const path of ["/", "/acme/widgets", "/acme/secret", "/nope/nope/nope/x", "/SKILL.md"]) {
      const res = await get(path);
      const csp = res.headers.get("content-security-policy") as string;
      expect(csp).toContain("default-src 'none'");
      expect(csp).toContain("script-src 'self'");
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).not.toContain("unsafe-inline");
      expect(csp).not.toContain("unsafe-eval");
      expect(res.headers.get("strict-transport-security")).toMatch(/max-age=\d{7,}/);
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    }
  });

  it("serves raw images sandboxed", async () => {
    const res = await get("/acme/widgets/raw/main/.lore/img/a.png");
    expect(res.headers.get("content-security-policy")).toContain("sandbox");
    expect(res.headers.get("content-type")).toBe("image/png");
  });

  it("only proxies allowlisted image types from .lore/", async () => {
    expect((await get("/acme/widgets/raw/main/.lore/index.md")).status).toBe(404);
    expect((await get("/acme/widgets/raw/main/.lore/x.svg")).status).toBe(404);
    expect((await get("/acme/widgets/raw/main/.lore/..%2F..%2Fsecret.png")).status).toBe(404);
  });

  it("rate limits", async () => {
    ({ deps } = makeDeps({ allow: () => false }));
    expect((await get("/acme/widgets")).status).toBe(429);
  });

  it("refuses non-GET methods on content routes", async () => {
    const res = await handle(new Request(`${ORIGIN}/acme/widgets`, { method: "PUT" }), deps);
    expect(res.status).toBe(405);
  });
});
