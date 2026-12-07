// The markdown renderer shared by the site and the CLI. Repo content is hostile input:
//   - raw HTML is never passed through (markdown-it `html: false` escapes it as text);
//   - only http(s), mailto and relative URLs survive; javascript:, data:, vbscript: etc. are dropped;
//   - images load only from the repo's own .lore/ folder (via the caller's raw URL), never from
//     third-party hosts, and never as SVG;
//   - no element ever carries a style attribute or an event handler;
//   - heading ids are prefixed ("h-") so content cannot clobber the page's own element ids.
// The strict CSP is a second layer on top of this, not a replacement for it.

import MarkdownIt, { type Env as MdEnv, type StateCore, type StateInline, type Token } from "markdown-it";
import { anchorSlug, escapeHtml } from "./html";
import { imageType, isMarkdown, LORE_DIR, resolveLoreLink, type LorePath } from "./paths";

/** Where rendered links point. The site and the CLI each supply their own. */
export interface LinkTargets {
  /** A page of this lore. `anchor` is already a heading id ("h-…"). */
  pageHref(path: LorePath, anchor?: string): string;
  /** Raw bytes of a non-markdown file in .lore/ (images). */
  rawHref(path: LorePath): string;
  /** A repo file outside .lore/ (path relative to the repo root), or null to render it as text. */
  repoFileHref(path: string): string | null;
}

/** What exists in this lore, for resolving links. */
export interface LinkResolver {
  /** A `[[wikilink]]` target (name, path or alias), resolved to a page, or null. */
  resolveWikilink(target: string, from: LorePath): LorePath | null;
  hasFile(path: LorePath): boolean;
}

export interface RenderedMarkdown {
  readonly html: string;
  readonly headings: readonly { readonly level: number; readonly id: string; readonly text: string }[];
}

interface Env {
  readonly from: LorePath;
  readonly resolver: LinkResolver;
  readonly links: LinkTargets | null;
  readonly outLinks: Set<LorePath>;
  /** Link targets that resolved to nothing (for lint). */
  readonly missing: Set<string>;
  readonly headingIds: Map<string, number>;
  readonly headings: { level: number; id: string; text: string }[];
}

const SAFE_SCHEME = /^(?:https?|mailto):/i;

/** True for http(s)/mailto URLs and scheme-less (relative or fragment) ones. */
export function isSafeUrl(raw: string): boolean {
  // Browsers ignore tabs/newlines and leading control/space characters inside URLs.
  // eslint-disable-next-line no-control-regex
  const url = raw.replace(/[\u0000- \u007f]/g, "");
  const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(url);
  // markdown-it decodes entities before calling this, so "javascript&#58;" arrives decoded.
  if (!scheme) return !url.startsWith("\\");
  return SAFE_SCHEME.test(url);
}

function isExternal(url: string): boolean {
  return /^(?:https?:)?\/\//i.test(url) || /^mailto:/i.test(url);
}

const md = new MarkdownIt({ html: false, linkify: true, typographer: false, breaks: false });
md.validateLink = isSafeUrl;
md.inline.ruler.before("link", "wikilink", wikilinkRule);
md.core.ruler.push("ghlore_links", rewriteTokens);

md.renderer.rules["wikilink"] = (tokens, idx, _opts, env) => renderWikilink(tokens[idx] as Token, env as unknown as Env);
md.renderer.rules["heading_open"] = (tokens, idx, _opts, envAny) => {
  const env = envAny as unknown as Env;
  const open = tokens[idx] as Token;
  const inline = tokens[idx + 1];
  const text = inline?.children?.map((t) => (t.type === "wikilink" ? String(t.meta?.label ?? "") : t.content)).join("") ?? "";
  const base = `h-${anchorSlug(text) || "section"}`;
  const n = env.headingIds.get(base) ?? 0;
  env.headingIds.set(base, n + 1);
  const id = n === 0 ? base : `${base}-${n}`;
  env.headings.push({ level: Number(open.tag.slice(1)), id, text });
  return `<${open.tag} id="${escapeHtml(id)}">`;
};

/** `[[target]]`, `[[target|label]]`, `[[target#Heading]]`, and embeds `![[image.png]]`. */
function wikilinkRule(state: StateInline, silent: boolean): boolean {
  const src = state.src;
  let pos = state.pos;
  const embed = src.charCodeAt(pos) === 0x21; /* ! */
  if (embed) pos++;
  if (src.charCodeAt(pos) !== 0x5b || src.charCodeAt(pos + 1) !== 0x5b) return false;
  const end = src.indexOf("]]", pos + 2);
  if (end < 0) return false;
  const inner = src.slice(pos + 2, end);
  if (inner.length === 0 || inner.length > 300 || /[\[\]\n]/.test(inner)) return false;
  if (!silent) {
    const bar = inner.indexOf("|");
    const targetWithAnchor = (bar >= 0 ? inner.slice(0, bar) : inner).trim();
    const hash = targetWithAnchor.indexOf("#");
    const target = hash >= 0 ? targetWithAnchor.slice(0, hash).trim() : targetWithAnchor;
    const anchor = hash >= 0 ? targetWithAnchor.slice(hash + 1).trim() : "";
    const label = (bar >= 0 ? inner.slice(bar + 1).trim() : "") || targetWithAnchor;
    const token = state.push("wikilink", "", 0);
    token.meta = { target, anchor, label, embed };
  }
  state.pos = end + 2;
  return true;
}

function renderWikilink(token: Token, env: Env): string {
  const { target, anchor, label, embed } = token.meta as { target: string; anchor: string; label: string; embed: boolean };
  const text = escapeHtml(label);
  if (embed) {
    const asset = target ? resolveLoreLink(env.from, target) : null;
    if (asset && env.resolver.hasFile(asset) && imageType(asset) && env.links) {
      return `<img src="${escapeHtml(env.links.rawHref(asset))}" alt="${text}" loading="lazy">`;
    }
  }
  const page = target ? env.resolver.resolveWikilink(target, env.from) : env.from;
  if (!page) {
    env.missing.add(`[[${target}]]`);
    return `<span class="wikilink missing" title="No page yet">${text}</span>`;
  }
  if (page !== env.from) env.outLinks.add(page);
  if (!env.links) return text;
  const id = anchor ? `h-${anchorSlug(anchor)}` : undefined;
  return `<a class="wikilink" href="${escapeHtml(env.links.pageHref(page, id))}">${text}</a>`;
}

/**
 * Post-parse pass over every inline token: rewrites link and image URLs to safe, resolved ones,
 * strips style attributes, and turns links that cannot be resolved into plain spans.
 */
function rewriteTokens(state: StateCore): void {
  const env = state.env as unknown as Env;
  for (const block of state.tokens) {
    stripStyle(block);
    if (block.type !== "inline" || !block.children) continue;
    const out: Token[] = [];
    const stack: Token[] = [];
    for (const t of block.children) {
      if (t.type === "link_open") {
        rewriteLink(t, env);
        stack.push(t);
        out.push(t);
      } else if (t.type === "link_close") {
        const open = stack.pop();
        if (open && open.tag === "span") {
          t.tag = "span";
        }
        out.push(t);
      } else if (t.type === "image") {
        out.push(...rewriteImage(t, env, state.Token));
      } else {
        out.push(t);
      }
    }
    block.children = out;
  }
}

function stripStyle(t: Token): void {
  const styleAttr = t.attrGet("style");
  const style = styleAttr === null ? null : String(styleAttr);
  if (style !== null) {
    const align = /text-align:\s*(left|right|center)/.exec(style)?.[1];
    t.attrs = (t.attrs ?? []).filter(([k]) => k !== "style");
    if (align) t.attrJoin("class", `align-${align}`);
  }
}

function demoteToSpan(t: Token, cls: string): void {
  t.tag = "span";
  t.attrs = [["class", cls]];
}

function rewriteLink(t: Token, env: Env): void {
  const href = String(t.attrGet("href") ?? "");
  if (!isSafeUrl(href)) return demoteToSpan(t, "broken-link");
  if (isExternal(href)) {
    t.attrs = [
      ["href", href],
      ["rel", "nofollow noopener noreferrer ugc"],
      ["class", "external"],
    ];
    return;
  }
  if (href.startsWith("#")) {
    t.attrs = [["href", `#h-${anchorSlug(safeDecode(href.slice(1)))}`]];
    return;
  }
  const [pathPart = "", hashPart] = href.split("#", 2);
  const target = safeDecode(pathPart.split("?")[0] ?? "");
  const lore = resolveLoreLink(env.from, target);
  if (lore && env.resolver.hasFile(lore)) {
    if (isMarkdown(lore)) {
      if (lore !== env.from) env.outLinks.add(lore);
      if (!env.links) return demoteToSpan(t, "link");
      const anchor = hashPart ? `h-${anchorSlug(safeDecode(hashPart))}` : undefined;
      t.attrs = [["href", env.links.pageHref(lore, anchor)]];
    } else {
      if (!env.links) return demoteToSpan(t, "link");
      t.attrs = [["href", env.links.rawHref(lore)]];
    }
    return;
  }
  // A link out of .lore/ into the rest of the repo (e.g. ../src/index.ts).
  const repoPath = resolveRepoPath(env.from, target);
  if (repoPath && !repoPath.startsWith(`${LORE_DIR}/`)) {
    const outside = env.links ? env.links.repoFileHref(repoPath) : null;
    if (outside) t.attrs = [["href", outside], ["class", "repo-file"]];
    else demoteToSpan(t, "repo-file");
    return;
  }
  env.missing.add(href);
  demoteToSpan(t, "broken-link");
}

function rewriteImage(t: Token, env: Env, Tok: StateCore["Token"]): Token[] {
  const src = String(t.attrGet("src") ?? "");
  const alt = t.children?.map((c) => c.content).join("") ?? t.content;
  const lore = isSafeUrl(src) && !isExternal(src) ? resolveLoreLink(env.from, safeDecode(src.split(/[?#]/)[0] ?? "")) : null;
  if (lore && env.resolver.hasFile(lore) && imageType(lore) && env.links) {
    t.attrs = [
      ["src", env.links.rawHref(lore)],
      ["alt", alt],
      ["loading", "lazy"],
    ];
    return [t];
  }
  // Third-party or unsupported images are not loaded (no tracking pixels, no SVG); show a link
  // to an external image instead, or the alt text.
  const label = new Tok("text", "", 0);
  label.content = `[image: ${alt || "untitled"}]`;
  if (/^https?:\/\//i.test(src) && isSafeUrl(src)) {
    const open = new Tok("link_open", "a", 1);
    open.attrs = [
      ["href", src],
      ["rel", "nofollow noopener noreferrer ugc"],
      ["class", "external image-link"],
    ];
    const close = new Tok("link_close", "a", -1);
    return [open, label, close];
  }
  return [label];
}

/** Resolves a relative link from a .lore page to a repo-root path, or null if it leaves the repo. */
export function resolveRepoPath(from: LorePath, target: string): string | null {
  if (!target) return null;
  const base = target.startsWith("/") ? [] : `${LORE_DIR}/${from}`.split("/").slice(0, -1);
  const out = [...base];
  for (const seg of target.replace(/^\/+/, "").split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (out.length === 0) return null;
      out.pop();
    } else out.push(seg);
  }
  const p = out.join("/");
  // eslint-disable-next-line no-control-regex
  if (!p || p.length > 500 || /[\u0000-\u001f\u007f\\]/.test(p)) return null;
  return p;
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function makeEnv(from: LorePath, resolver: LinkResolver, links: LinkTargets | null): Env {
  return { from, resolver, links, outLinks: new Set(), missing: new Set(), headingIds: new Map(), headings: [] };
}

/** Renders one page's markdown body to safe HTML. */
export function renderMarkdown(body: string, from: LorePath, resolver: LinkResolver, links: LinkTargets): RenderedMarkdown {
  const env = makeEnv(from, resolver, links);
  const html = md.render(body, env as unknown as MdEnv);
  return { html, headings: env.headings };
}

/** The pages a body links to (wikilinks and relative .md links), without rendering. */
export function extractLinks(body: string, from: LorePath, resolver: LinkResolver): Set<LorePath> {
  return scanLinks(body, from, resolver).links;
}

/** Resolved page links plus the targets that didn't resolve. */
export function scanLinks(body: string, from: LorePath, resolver: LinkResolver): { links: Set<LorePath>; missing: Set<string> } {
  const env = makeEnv(from, resolver, null);
  const tokens = md.parse(body, env as unknown as MdEnv);
  // Wikilink tokens are resolved at render time; walk them here.
  for (const block of tokens) {
    for (const t of block.children ?? []) {
      if (t.type === "wikilink") renderWikilink(t, env);
    }
  }
  return { links: env.outLinks, missing: env.missing };
}
