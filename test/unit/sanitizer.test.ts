// The renderer treats every byte of .lore/ as hostile. These cases are the XSS and tracking vectors
// it must neutralise; each asserts on the produced HTML, which the strict CSP then backs up.

import { describe, expect, it } from "vitest";
import { buildLore, makeSnapshot } from "../../src/core/lore";
import { isSafeUrl, renderMarkdown, type LinkTargets } from "../../src/core/markdown";
import type { LorePath } from "../../src/core/paths";

const links: LinkTargets = {
  pageHref: (p, a) => `/acme/widgets/blob/main/.lore/${p}${a ? `#${a}` : ""}`,
  rawHref: (p) => `/acme/widgets/raw/main/.lore/${p}`,
  repoFileHref: (p) => `https://github.com/acme/widgets/blob/main/${p}`,
};

function render(body: string, extra: Record<string, string> = {}, imgs: string[] = []): string {
  const lore = buildLore(
    makeSnapshot([
      { path: "page.md", text: body, size: body.length },
      { path: "other.md", text: "# Other", size: 7 },
      ...Object.entries(extra).map(([path, text]) => ({ path, text, size: text.length })),
      ...imgs.map((path) => ({ path, text: null, size: 10 })),
    ]),
  );
  return renderMarkdown(body, "page.md" as LorePath, lore.resolver, links).html;
}

/** No executable surface may survive: tags, handlers, dangerous URL schemes, inline styles. */
function expectInert(html: string): void {
  expect(html).not.toMatch(/<script/i);
  expect(html).not.toMatch(/<iframe|<object|<embed|<svg|<math|<form|<input|<style|<link|<meta|<base/i);
  // Real tags only: escaped text ("&#60;img onerror=…") is inert and may contain anything.
  expect(html).not.toMatch(/<[a-z][^>]*\son[a-z]+\s*=/i);
  expect(html).not.toMatch(/(?:href|src)\s*=\s*"\s*(?:javascript|vbscript|data|file):/i);
  expect(html).not.toMatch(/<[a-z][^>]*\sstyle\s*=/i);
}

describe("sanitizer: raw HTML", () => {
  const cases = [
    "<script>alert(1)</script>",
    '<img src=x onerror="alert(1)">',
    '<a href="javascript:alert(1)">x</a>',
    "<iframe src=https://evil.example></iframe>",
    "<svg><script>alert(1)</script></svg>",
    "<style>body{display:none}</style>",
    '<div style="background:url(javascript:alert(1))">x</div>',
    "<form action=https://evil.example><input name=p></form>",
    '<meta http-equiv="refresh" content="0;url=https://evil.example">',
    "<base href=https://evil.example/>",
    "<!-- <script>alert(1)</script> -->",
    "<details open ontoggle=alert(1)>",
    "<math><mtext><table><mglyph><style><img src=x onerror=alert(1)>",
  ];
  for (const c of cases) {
    it(`escapes ${JSON.stringify(c).slice(0, 50)}`, () => {
      const html = render(c);
      expectInert(html);
      expect(html).toContain("&lt;");
    });
  }

  it("escapes HTML inside code, front matter-like text and tables", () => {
    expectInert(render("```html\n<script>alert(1)</script>\n```"));
    expectInert(render("| a | b |\n|---|--:|\n| <img src=x onerror=alert(1)> | x |"));
    expectInert(render("`<script>`"));
  });
});

describe("sanitizer: URLs", () => {
  const bad = [
    "[x](javascript:alert(1))",
    "[x](JaVaScRiPt:alert(1))",
    "[x](java\tscript:alert(1))",
    "[x]( javascript:alert(1))",
    "[x](javascript&#58;alert(1))",
    "[x](&#106;avascript:alert(1))",
    "[x](vbscript:msgbox(1))",
    "[x](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==)",
    "[x](file:///etc/passwd)",
    "<javascript:alert(1)>",
    "[x][ref]\n\n[ref]: javascript:alert(1)",
    "![x](javascript:alert(1))",
    "![x](data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=)",
  ];
  for (const c of bad) {
    it(`drops ${JSON.stringify(c).slice(0, 50)}`, () => expectInert(render(c)));
  }

  it("keeps https links, with rel=noopener noreferrer nofollow", () => {
    const html = render("[site](https://example.com/a?b=1)");
    expect(html).toContain('href="https://example.com/a?b=1"');
    expect(html).toMatch(/rel="nofollow noopener noreferrer ugc"/);
  });

  it("isSafeUrl allows only http(s), mailto and relative", () => {
    expect(isSafeUrl("https://x.y")).toBe(true);
    expect(isSafeUrl("mailto:a@example.com")).toBe(true);
    expect(isSafeUrl("decisions/x.md")).toBe(true);
    expect(isSafeUrl("#anchor")).toBe(true);
    expect(isSafeUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeUrl(" \tjavascript:alert(1)")).toBe(false);
    expect(isSafeUrl("data:text/html,x")).toBe(false);
    expect(isSafeUrl("blob:https://x/y")).toBe(false);
  });
});

describe("sanitizer: images", () => {
  it("never loads third-party images (no tracking pixels); shows a link instead", () => {
    const html = render("![pixel](https://tracker.example/p.gif)");
    expect(html).not.toMatch(/<img/);
    expect(html).toContain('href="https://tracker.example/p.gif"');
  });

  it("proxies images that live in .lore/", () => {
    const html = render("![diagram](img/arch.png)", {}, ["img/arch.png"]);
    expect(html).toContain('<img src="/acme/widgets/raw/main/.lore/img/arch.png"');
  });

  it("never renders SVG, even from .lore/", () => {
    const html = render("![x](logo.svg)", {}, ["logo.svg"]);
    expect(html).not.toMatch(/<img/);
  });

  it("does not let an image path escape .lore/", () => {
    const html = render("![x](../../secret.png)", {}, []);
    expect(html).not.toMatch(/<img/);
  });

  it("embeds ![[image]] from .lore/ only", () => {
    expect(render("![[img/arch.png]]", {}, ["img/arch.png"])).toContain('src="/acme/widgets/raw/main/.lore/img/arch.png"');
    expect(render("![[https://evil.example/x.png]]")).not.toMatch(/<img/);
  });
});

describe("sanitizer: wikilinks and heading ids", () => {
  it("escapes wikilink labels and targets", () => {
    const html = render('[[other|<img src=x onerror=alert(1)>]] [["><script>alert(1)</script>]]');
    expectInert(html);
    expect(html).toContain('class="wikilink"');
  });

  it("prefixes heading ids so content cannot clobber page element ids", () => {
    const html = render("# graph\n## filter");
    expect(html).toContain('id="h-graph"');
    expect(html).toContain('id="h-filter"');
    expect(html).not.toMatch(/id="graph"/);
  });

  it("strips table alignment styles (CSP forbids inline style) into classes", () => {
    const html = render("| a |\n|--:|\n| 1 |");
    expect(html).not.toMatch(/style=/);
    expect(html).toContain('class="align-right"');
  });

  it("resolves relative links inside .lore and refuses to escape it", () => {
    expect(render("[o](other.md)")).toContain('href="/acme/widgets/blob/main/.lore/other.md"');
    expect(render("[src](../src/index.ts)")).toContain('href="https://github.com/acme/widgets/blob/main/src/index.ts"');
    const html = render("[x](../../../etc/passwd)");
    expect(html).not.toContain("etc/passwd\"");
    expect(html).toContain('class="broken-link"');
  });
});
