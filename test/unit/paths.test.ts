import { describe, expect, it } from "vitest";
import { parseLorePath, parseOwner, parseRef, parseRepoName, resolveLoreLink, safeNextPath, type LorePath } from "../../src/core/paths";
import { parseRepoRoute } from "../../src/worker/repo-url";
import { goTarget } from "../../src/worker/site";

describe("validation", () => {
  it("accepts real owners, repos and refs", () => {
    expect(parseOwner("acme").ok).toBe(true);
    expect(parseOwner("acme-co").ok).toBe(true);
    expect(parseRepoName("widgets.js").ok).toBe(true);
    expect(parseRef("main").ok).toBe(true);
    expect(parseRef("feature/new-ui").ok).toBe(true);
    expect(parseRef("v1.2.3").ok).toBe(true);
  });

  it("rejects traversal and junk", () => {
    for (const s of ["-acme", "a/b", "a b", "", "a".repeat(40)]) expect(parseOwner(s).ok).toBe(false);
    for (const s of [".", "..", "a/b", "x.git", ""]) expect(parseRepoName(s).ok).toBe(false);
    for (const s of ["..", "a..b", "/main", "main/", "a//b", ".hidden", "a/.b", "x.lock", "a@{1}", "a:b", "a b"]) expect(parseRef(s).ok).toBe(false);
    for (const s of ["../x.md", "a/../../x", "/etc/passwd", "a\\b", "a//b", "./a", "a\u0000b", ""]) expect(parseLorePath(s).ok).toBe(false);
  });

  it("resolves links without escaping .lore/", () => {
    expect(resolveLoreLink("decisions/a.md" as LorePath, "b.md")).toBe("decisions/b.md");
    expect(resolveLoreLink("decisions/a.md" as LorePath, "../glossary.md")).toBe("glossary.md");
    expect(resolveLoreLink("decisions/a.md" as LorePath, "/glossary.md")).toBe("glossary.md");
    expect(resolveLoreLink("decisions/a.md" as LorePath, "../../x.md")).toBeNull();
  });

  it("keeps sign-in redirects on-site", () => {
    expect(safeNextPath("/acme/widgets")).toBe("/acme/widgets");
    for (const s of ["//evil.example", "/\\evil.example", "https://evil.example", "evil", null, "/\nx"]) expect(safeNextPath(s)).toBe("/");
  });
});

describe("repo URLs mirror GitHub's", () => {
  it("parses home, tree, blob and raw", () => {
    expect(parseRepoRoute("/acme/widgets")).toMatchObject({ kind: "home", ref: null });
    expect(parseRepoRoute("/acme/widgets/tree/main")).toMatchObject({ kind: "home", ref: "main" });
    expect(parseRepoRoute("/acme/widgets/tree/feature/x/.lore")).toMatchObject({ kind: "home", ref: "feature/x" });
    expect(parseRepoRoute("/acme/widgets/blob/feature/x/.lore/decisions/0001-a.md")).toMatchObject({
      kind: "page",
      ref: "feature/x",
      path: "decisions/0001-a.md",
    });
    expect(parseRepoRoute("/acme/widgets/raw/main/.lore/img/a.png")).toMatchObject({ kind: "raw", path: "img/a.png" });
  });

  it("redirects other GitHub paths to the lore home", () => {
    expect(parseRepoRoute("/acme/widgets/issues")).toEqual({ kind: "redirect", to: "/acme/widgets" });
    expect(parseRepoRoute("/acme/widgets.git")).toEqual({ kind: "redirect", to: "/acme/widgets" });
  });

  it("rejects traversal in any segment", () => {
    for (const p of [
      "/acme/widgets/blob/main/.lore/../../package.json",
      "/acme/widgets/blob/main/.lore/%2e%2e/x.md",
      "/acme/widgets/blob/main/.lore/a%2F..%2F..%2Fx.md",
      "/acme/widgets/blob/..%2Fmain/.lore/x.md",
      "/acme/widgets/raw/main/.lore/%00.png",
      "/../widgets",
      "/acme/%E0%A4%A",
    ]) {
      const r = parseRepoRoute(p);
      expect(r === null || r.kind === "redirect" || r.kind === "home").toBe(true);
    }
  });

  it("turns pasted GitHub URLs into lore URLs", () => {
    expect(goTarget("https://github.com/acme/widgets")).toBe("/acme/widgets");
    expect(goTarget("github.com/acme/widgets.git")).toBe("/acme/widgets");
    expect(goTarget("acme/widgets")).toBe("/acme/widgets");
    expect(goTarget("https://github.com/acme/widgets/tree/dev")).toBe("/acme/widgets/tree/dev");
    expect(goTarget("https://evil.example/acme/widgets")).toBeNull();
    expect(goTarget("javascript:alert(1)")).toBeNull();
  });
});
