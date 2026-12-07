// HTML views shared by the site and the CLI. Every dynamic value is escaped here; markdown bodies
// come from renderMarkdown (already sanitized). Pages carry no inline script or style: behaviour
// lives in the built client bundle, so the CSP can stay at script-src 'self'.

import { escapeHtml, jsonForScript } from "./html";
import { homePage, linkGraph, pageTree, type Lore, type Page, type TreeNode } from "./lore";
import { renderMarkdown, type LinkTargets } from "./markdown";
import type { LorePath } from "./paths";

export const BRAND = "GhLore";

export interface Assets {
  readonly css: string;
  readonly js: string;
  readonly icon: string;
}

export interface Viewer {
  readonly login: string;
}

/** Page chrome: everything around the content. */
export interface Chrome {
  readonly assets: Assets;
  /** "site" shows the account controls; "local" (the CLI) shows none. */
  readonly mode: "site" | "local";
  readonly viewer: Viewer | null;
  /** Where "Sign in" should come back to (site only). */
  readonly signInNext?: string;
}

export interface RepoView {
  readonly label: string;
  readonly refLabel: string | null;
  readonly githubUrl: string | null;
  readonly homeHref: string;
  readonly links: LinkTargets;
}

export function shell(chrome: Chrome, title: string, body: string, opts: { bodyClass?: string; description?: string } = {}): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${escapeHtml(title)}</title>
${opts.description ? `<meta name="description" content="${escapeHtml(opts.description)}">` : ""}
<link rel="icon" href="${escapeHtml(chrome.assets.icon)}" type="image/svg+xml">
<link rel="stylesheet" href="${escapeHtml(chrome.assets.css)}">
<script type="module" src="${escapeHtml(chrome.assets.js)}"></script>
</head>
<body class="${escapeHtml(opts.bodyClass ?? "")}">
${body}
</body>
</html>`;
}

export function topBar(chrome: Chrome, repo: RepoView | null): string {
  const repoPart = repo
    ? `<a class="repo" href="${escapeHtml(repo.homeHref)}">${escapeHtml(repo.label)}</a>${
        repo.refLabel ? `<span class="ref" title="Branch, tag or commit">${escapeHtml(repo.refLabel)}</span>` : ""
      }`
    : "";
  const gh = repo?.githubUrl
    ? `<a class="gh" href="${escapeHtml(repo.githubUrl)}" rel="noopener noreferrer">View on GitHub</a>`
    : "";
  let account = "";
  if (chrome.mode === "site") {
    account = chrome.viewer
      ? `<form method="post" action="/logout" class="logout"><span class="who">${escapeHtml(chrome.viewer.login)}</span><button type="submit" class="link">Sign out</button></form>`
      : `<a class="signin" href="/login?next=${encodeURIComponent(chrome.signInNext ?? "/")}">Sign in for private repos</a>`;
  } else {
    account = `<span class="local-badge" title="Served from this machine only">local</span>`;
  }
  const brandHref = chrome.mode === "site" ? "/" : repo?.homeHref ?? "/";
  return `<header class="top">
  <a class="brand" href="${escapeHtml(brandHref)}">${LOGO_SVG}<span>${BRAND}</span></a>
  <div class="crumbs">${repoPart}</div>
  <nav class="actions">${gh}${account}</nav>
</header>`;
}

/** A lore page (or the lore home when `page` is null). */
export function renderLoreView(lore: Lore, chrome: Chrome, repo: RepoView, page: Page | null): string {
  const home = homePage(lore);
  const current = page ?? home;
  const isHome = page === null || page === home;
  let article: string;
  let headings: readonly { level: number; id: string; text: string }[] = [];
  if (current && !current.tooLarge) {
    const r = renderMarkdown(current.body, current.path, lore.resolver, repo.links);
    article = r.html;
    headings = r.headings;
  } else if (current) {
    article = `<p class="notice">This page is too large to render here.</p>`;
  } else {
    article = autoIndex(lore, repo);
  }
  const title = current ? `${current.title} · ${repo.label} · ${BRAND}` : `${repo.label} · ${BRAND}`;
  const body = `${topBar(chrome, repo)}
<div class="layout">
  <aside class="sidebar" aria-label="Pages">
    <input id="filter" type="search" placeholder="Filter pages" aria-label="Filter pages" autocomplete="off">
    <nav class="tree">${renderTree(pageTree(lore), repo, current?.path ?? null)}</nav>
  </aside>
  <main class="content">
    ${lore.truncated ? `<p class="notice">This lore is larger than ${BRAND} renders; some files were skipped.</p>` : ""}
    ${current ? pageHeader(current) : ""}
    <article class="markdown">${article}</article>
    ${isHome ? graphSection(lore) : ""}
  </main>
  <aside class="meta" aria-label="Page details">${current ? metaPanel(lore, repo, current, headings) : ""}</aside>
</div>`;
  return shell(chrome, title, body, { bodyClass: "lore" });
}

function pageHeader(page: Page): string {
  const bits = [
    page.type ? `<span class="pill type">${escapeHtml(page.type)}</span>` : "",
    ...page.tags.slice(0, 12).map((t) => `<span class="pill tag">#${escapeHtml(t)}</span>`),
    page.updated ? `<span class="updated">updated ${escapeHtml(page.updated)}</span>` : "",
  ].join("");
  return bits ? `<div class="page-meta">${bits}</div>` : "";
}

function metaPanel(lore: Lore, repo: RepoView, page: Page, headings: readonly { level: number; id: string; text: string }[]): string {
  const toc = headings.filter((h) => h.level >= 2 && h.level <= 3);
  const back = [...(lore.backlinks.get(page.path) ?? [])].sort();
  const out = [...(lore.links.get(page.path) ?? [])].filter((p) => lore.pages.has(p)).sort();
  const fields = [...page.frontMatter.fields.entries()].filter(([k]) => !["title", "tags", "type"].includes(k));
  const list = (paths: LorePath[]): string =>
    paths.length
      ? `<ul>${paths.map((p) => `<li><a href="${escapeHtml(repo.links.pageHref(p))}">${escapeHtml(lore.pages.get(p)?.title ?? p)}</a></li>`).join("")}</ul>`
      : `<p class="empty">None yet</p>`;
  return `${
    toc.length
      ? `<section><h2>On this page</h2><ul class="toc">${toc
          .map((h) => `<li class="l${h.level}"><a href="#${escapeHtml(h.id)}">${escapeHtml(h.text)}</a></li>`)
          .join("")}</ul></section>`
      : ""
  }
  <section><h2>Backlinks</h2>${list(back)}</section>
  <section><h2>Links</h2>${list(out)}</section>
  ${
    fields.length
      ? `<section><h2>Front matter</h2><dl class="fm">${fields
          .map(([k, v]) => `<dt>${escapeHtml(k)}</dt><dd>${escapeHtml(typeof v === "string" ? v : v.join(", "))}</dd>`)
          .join("")}</dl></section>`
      : ""
  }
  <section class="file"><code>.lore/${escapeHtml(page.path)}</code></section>`;
}

function renderTree(node: TreeNode, repo: RepoView, current: LorePath | null): string {
  const items = node.children.map((c) => {
    if (c.page) {
      const here = c.page.path === current;
      return `<li class="page${here ? " current" : ""}" data-path="${escapeHtml(c.page.path)}" data-filter="${escapeHtml(`${c.page.title} ${c.page.path}`.toLowerCase())}"><a href="${escapeHtml(
        repo.links.pageHref(c.page.path),
      )}"${here ? ' aria-current="page"' : ""}>${escapeHtml(c.page.title)}</a></li>`;
    }
    return `<li class="folder"><details open><summary>${escapeHtml(c.name)}/</summary>${renderTree(c, repo, current)}</details></li>`;
  });
  return `<ul>${items.join("")}</ul>`;
}

function autoIndex(lore: Lore, repo: RepoView): string {
  const pages = [...lore.pages.values()].sort((a, b) => a.path.localeCompare(b.path));
  if (pages.length === 0) return `<h1>Empty lore</h1><p>The <code>.lore/</code> folder has no pages yet.</p>`;
  return `<h1>${escapeHtml(repo.label)}</h1><p>This lore has no <code>index.md</code>. All pages:</p><ul>${pages
    .map((p) => `<li><a href="${escapeHtml(repo.links.pageHref(p.path))}">${escapeHtml(p.title)}</a> <code>${escapeHtml(p.path)}</code></li>`)
    .join("")}</ul>`;
}

function graphSection(lore: Lore): string {
  if (lore.pages.size < 2) return "";
  const g = linkGraph(lore);
  return `<section class="graph"><h2>Link graph</h2><canvas id="graph" width="900" height="420" aria-label="Graph of links between pages"></canvas><script type="application/json" id="graph-data">${jsonForScript(
    g,
  )}</script></section>`;
}

export function messagePage(chrome: Chrome, title: string, html: string, repo: RepoView | null = null): string {
  return shell(chrome, `${title} · ${BRAND}`, `${topBar(chrome, repo)}<main class="message">${html}</main>`, { bodyClass: "plain" });
}

export const LOGO_SVG = `<svg class="logo" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M4 3h11l5 5v13H4zm2 2v14h12V9h-4V5zm2 6h8v2H8zm0 4h8v2H8zm0-8h4v2H8z"/></svg>`;
