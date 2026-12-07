import { describe, expect, it } from "vitest";
import type { Owner, RepoName } from "../../src/core/paths";
import { GitHubAppOAuth, GitHubContentApi } from "../../src/worker/github";

const id = { owner: "acme" as Owner, repo: "widgets" as RepoName };

function fakeFetch(status: number, body: unknown, seen: { url: string; init?: RequestInit }[] = []) {
  return async (url: string, init?: RequestInit): Promise<Response> => {
    seen.push({ url, ...(init ? { init } : {}) });
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  };
}

describe("GitHubContentApi", () => {
  it("flattens a nested .lore tree from one GraphQL response, passing inputs as variables", async () => {
    const seen: { url: string; init?: RequestInit }[] = [];
    const api = new GitHubContentApi(
      fakeFetch(
        200,
        {
          data: {
            repository: {
              isPrivate: false,
              defaultBranchRef: { name: "main" },
              commit: { oid: "abc" },
              lore: {
                entries: [
                  { name: "index.md", type: "blob", object: { byteSize: 5, isBinary: false, text: "# Hi\n" } },
                  { name: "decisions", type: "tree", object: { entries: [{ name: "0001-x.md", type: "blob", object: { byteSize: 3, isBinary: false, text: "# X" } }] } },
                  { name: "a.png", type: "blob", object: { byteSize: 10, isBinary: true, text: null } },
                  { name: "run.sh", type: "blob", object: { byteSize: 3, isBinary: false, text: "rm" } },
                ],
              },
            },
          },
        },
        seen,
      ),
    );
    const r = await api.loadLore("tok", id, "feature/x" as never);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.snapshot?.files.map((f) => f.path)).toEqual(["index.md", "decisions/0001-x.md", "a.png"]);
    const body = JSON.parse(String(seen[0]?.init?.body)) as { query: string; variables: Record<string, string> };
    expect(body.variables).toEqual({ owner: "acme", name: "widgets", refExpr: "feature/x", loreExpr: "feature/x:.lore" });
    expect(body.query).not.toContain("acme");
    expect((seen[0]?.init?.headers as Record<string, string>)["authorization"]).toBe("Bearer tok");
  });

  it("maps a missing .lore to a null snapshot and a missing repo to not_found", async () => {
    const none = await new GitHubContentApi(fakeFetch(200, { data: { repository: { isPrivate: false, defaultBranchRef: null, commit: null, lore: null } } })).loadLore("t", id, null);
    expect(none.ok && none.value.snapshot).toBeNull();
    const missing = await new GitHubContentApi(fakeFetch(200, { data: { repository: null }, errors: [{ type: "NOT_FOUND" }] })).loadLore("t", id, null);
    expect(missing).toEqual({ ok: false, error: "not_found" });
    const limited = await new GitHubContentApi(fakeFetch(200, { data: { repository: null }, errors: [{ type: "RATE_LIMITED" }] })).loadLore("t", id, null);
    expect(limited).toEqual({ ok: false, error: "rate_limited" });
    expect(await new GitHubContentApi(fakeFetch(401, "Bad credentials")).loadLore("t", id, null)).toEqual({ ok: false, error: "unauthorized" });
  });

  it("refuses oversized raw files", async () => {
    const api = new GitHubContentApi(async () => new Response(new Uint8Array(20), { status: 200 }));
    expect(await api.readRaw("t", id, null, "a.png" as never, 10)).toEqual({ ok: false, error: "too_large" });
  });
});

describe("GitHubAppOAuth", () => {
  it("builds an authorize URL with state and S256 PKCE", () => {
    const o = new GitHubAppOAuth(fakeFetch(200, {}), "Iv1.client", "secret", () => 0);
    const u = new URL(o.authorizeUrl({ state: "s", codeChallenge: "c", redirectUri: "https://ghlore.test/-/auth/callback" }));
    expect(u.origin + u.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(Object.fromEntries(u.searchParams)).toMatchObject({ client_id: "Iv1.client", state: "s", code_challenge: "c", code_challenge_method: "S256" });
  });

  it("exchanges a code with the verifier and reads expiring tokens", async () => {
    const seen: { url: string; init?: RequestInit }[] = [];
    const o = new GitHubAppOAuth(
      fakeFetch(200, { access_token: "ghu_x", expires_in: 28800, refresh_token: "ghr_y", refresh_token_expires_in: 15897600 }, seen),
      "Iv1.client",
      "secret",
      () => 1000,
    );
    const r = await o.exchangeCode("code", "verifier", "https://ghlore.test/-/auth/callback");
    expect(r).toEqual({ ok: true, value: { accessToken: "ghu_x", accessExpiresAt: 1000 + 28800_000, refreshToken: "ghr_y", refreshExpiresAt: 1000 + 15897600_000 } });
    expect(String(seen[0]?.init?.body)).toContain("code_verifier=verifier");
    const bad = await new GitHubAppOAuth(fakeFetch(200, { error: "bad_verification_code" }), "a", "b", () => 0).exchangeCode("c", "v", "r");
    expect(bad).toEqual({ ok: false, error: "bad_verification_code" });
  });
});
