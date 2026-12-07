import { describe, expect, it } from "vitest";
import { parseFrontMatter } from "../../src/core/frontmatter";
import { lintLore } from "../../src/core/lint";
import { buildLore, homePage, LIMITS, linkGraph, makeSnapshot, pageTree } from "../../src/core/lore";
import type { LorePath } from "../../src/core/paths";

const lore = (files: Record<string, string>) =>
  buildLore(makeSnapshot(Object.entries(files).map(([path, text]) => ({ path, text, size: text.length }))));

describe("front matter", () => {
  it("reads scalars, inline lists and block lists", () => {
    const fm = parseFrontMatter("---\ntitle: \"Hello: world\"\ntags: [a, 'b c']\naliases:\n  - x\n  - y\n---\n# Body");
    expect(fm.fields.get("title")).toBe("Hello: world");
    expect(fm.fields.get("tags")).toEqual(["a", "b c"]);
    expect(fm.fields.get("aliases")).toEqual(["x", "y"]);
    expect(fm.body).toBe("# Body");
  });

  it("treats __proto__ as a plain key and ignores YAML features it doesn't support", () => {
    const fm = parseFrontMatter("---\n__proto__: polluted\nconstructor: x\nanchor: &a 1\nnested:\n  key: value\n---\n");
    expect(fm.fields.get("__proto__")).toBe("polluted");
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
  });

  it("leaves documents without front matter alone", () => {
    expect(parseFrontMatter("# Title\n---\nx").body).toBe("# Title\n---\nx");
  });
});

describe("lore model", () => {
  const l = lore({
    "index.md": "---\ntitle: Home\n---\n[[architecture]] [[0001-x]] [[Glossary of terms]]",
    "log.md": "# Log",
    "architecture.md": "---\ntitle: Architecture\n---\nSee [[decisions/0001-x|the decision]] and [glossary](glossary.md).",
    "glossary.md": "---\ntitle: Glossary of terms\n---\n# Glossary",
    "decisions/0001-x.md": "---\ntitle: X\naliases: [ex]\n---\nBack to [[architecture]], [[ex]], [[missing-page]]",
  });

  it("resolves wikilinks by name, path, title and alias", () => {
    expect([...(l.links.get("index.md" as LorePath) ?? [])].sort()).toEqual(["architecture.md", "decisions/0001-x.md", "glossary.md"]);
    expect([...(l.links.get("architecture.md" as LorePath) ?? [])].sort()).toEqual(["decisions/0001-x.md", "glossary.md"]);
  });

  it("computes backlinks", () => {
    expect([...(l.backlinks.get("architecture.md" as LorePath) ?? [])].sort()).toEqual(["decisions/0001-x.md", "index.md"]);
  });

  it("builds a tree with index first and folders before pages", () => {
    const t = pageTree(l);
    expect(t.children[0]?.page?.path).toBe("index.md");
    expect(t.children[1]?.name).toBe("decisions");
    expect(homePage(l)?.title).toBe("Home");
  });

  it("builds a graph without self-loops", () => {
    const g = linkGraph(l);
    expect(g.nodes).toHaveLength(5);
    expect(g.edges.every(([a, b]) => a !== b)).toBe(true);
  });

  it("truncates instead of failing on oversized lore", () => {
    const big = makeSnapshot([
      { path: "index.md", text: "x", size: 1 },
      { path: "huge.md", text: "y", size: LIMITS.maxPageBytes + 1 },
      { path: "a/b/c/d/e/f/g.md", text: "deep", size: 4 },
      { path: "../escape.md", text: "nope", size: 4 },
      { path: "script.js", text: "alert(1)", size: 8 },
    ]);
    expect(big.truncated).toBe(true);
    expect(big.files.map((f) => f.path)).toEqual(["index.md", "huge.md"]);
    expect(big.files[1]?.text).toBeNull();
  });
});

describe("lint", () => {
  it("flags missing required files, secrets, emails and broken links", () => {
    const issues = lintLore(
      lore({
        "architecture.md": "---\ntitle: A\n---\ntoken ghp_abcdefghijklmnopqrstuvwxyz0123456789AB and someone@widgets.invalid, see [[nowhere]]",
      }),
    );
    const msgs = issues.map((i) => `${i.level}:${i.message}`);
    expect(msgs.some((m) => m.startsWith("error:missing: every lore needs an index.md"))).toBe(true);
    expect(msgs.some((m) => m.startsWith("error:missing: every lore needs an append-only log.md"))).toBe(true);
    expect(msgs.some((m) => m.includes("GitHub token"))).toBe(true);
    expect(msgs.some((m) => m.includes("email"))).toBe(true);
    expect(msgs.some((m) => m.includes("[[nowhere]]"))).toBe(true);
  });

  it("passes a clean lore", () => {
    const issues = lintLore(
      lore({
        "index.md": "# Home\n[[architecture]] [[log]]",
        "log.md": "# Log",
        "architecture.md": "---\ntitle: A\nupdated: 2026-12-07\n---\nContact: team@example.com",
      }),
    );
    expect(issues.filter((i) => i.level === "error")).toEqual([]);
    expect(issues).toEqual([]);
  });
});
