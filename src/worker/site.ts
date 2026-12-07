// Site pages that are not a repo's lore: the homepage, the spec, the skill file, legal-ish bits.

import specSource from "../../docs/spec.md?raw";
import skillSource from "../../skills/ghlore/SKILL.md?raw";
import { escapeHtml } from "../core/html";
import { buildLore, makeSnapshot } from "../core/lore";
import { renderMarkdown } from "../core/markdown";
import type { LorePath } from "../core/paths";
import { BRAND, shell, topBar, type Chrome } from "../core/render";
import { SETUP_PROMPT, SOURCE_REPO } from "../core/setup-prompt";

export const SKILL_MD = skillSource;
export const SPEC_MD = specSource;

/** The three small agent marks on the setup button: neutral shapes, no third-party logos. */
const AGENT_ICONS = `<span class="agent-icons" aria-hidden="true">
<svg viewBox="0 0 16 16" width="18" height="18" class="i1"><path fill="currentColor" d="M3 4h10v2h1v3h-1v3h-2v-2H5v2H3V9H2V6h1zm2 2v2h2V6zm4 0v2h2V6z"/></svg>
<svg viewBox="0 0 16 16" width="18" height="18" class="i2"><circle cx="8" cy="8" r="7" fill="currentColor"/><path d="M5 6l2 2-2 2M8.5 10.5h3" stroke="#1c1d1f" stroke-width="1.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>
<svg viewBox="0 0 16 16" width="18" height="18" class="i3"><path fill="currentColor" d="M8 1l6 3.4v7.2L8 15l-6-3.4V4.4zm0 1.7L3.9 5 8 7.3 12.1 5zM3.5 6.3v4.5l3.8 2.2V8.4zm9 0L8.7 8.4V13l3.8-2.2z"/></svg>
</span>`;

/** The "Copy setup prompt for your agent" button; the prompt text rides along in a <template>. */
export function setupButton(): string {
  return `<div class="cta">
      <button type="button" class="setup-button" data-copy-from="setup-prompt">${AGENT_ICONS}<span class="label">Copy setup prompt for your agent</span></button>
      <span class="copied" data-copy-status role="status" aria-live="polite"></span>
    </div>
    <template id="setup-prompt">${escapeHtml(SETUP_PROMPT)}</template>
    <p class="alt"><a href="/setup-prompt.txt">View the prompt</a></p>`;
}

export function homePage(chrome: Chrome): string {
  const body = `${topBar(chrome, null)}
<main class="home">
  <section class="hero">
    <p class="eyebrow">Open source · MIT · free</p>
    <h1>Your codebase's memory, <em>owned by you</em>.</h1>
    <p class="lede">Agents keep a <code>.lore/</code> folder in your repo: architecture, decisions, glossary, personas and a log, written as linked markdown and reviewed like code. ${BRAND} renders it. Swap <code>github.com</code> for <code>ghlore.com</code> in any repo URL.</p>
    ${setupButton()}
    <form class="go" method="get" action="/go" role="search">
      <label for="go-url" class="visually-hidden">GitHub repository</label>
      <input id="go-url" name="repo" type="text" placeholder="github.com/acme/widgets" autocomplete="off" spellcheck="false" required>
      <button type="submit">Open lore</button>
    </form>
  </section>

  <section class="tagline"><p><strong>Generated wikis guess. ${BRAND} remembers.</strong> Auto-generated docs re-derive your code every time and nobody owns them. Lore is curated memory: what was decided and why, what words mean here, who the users are. It's committed next to the code, so it is versioned, reviewed and yours.</p></section>

  <section class="steps">
    <div><h2>1. Set up</h2><p>Paste the setup prompt into Claude Code, Codex, Cursor or any coding agent. It installs the <a href="/SKILL.md">ghlore skill</a> and writes a first <code>.lore/</code> from your code and history.</p></div>
    <div><h2>2. Keep it current</h2><p>Every session, agents read <code>.lore/index.md</code> first and update pages as they learn: dated facts, newer facts supersede older ones, every change goes in the log.</p></div>
    <div><h2>3. Read it anywhere</h2><p>Open <code>ghlore.com/owner/repo</code>, or run <code>npx ghlore</code> to browse it locally. Wikilinks, backlinks, a page tree and a link graph.</p></div>
  </section>

  <section class="details">
    <div>
      <h2>Private repos</h2>
      <p>Sign in with GitHub and install the ${BRAND} app on the repos you choose. It asks for read-only access to contents and metadata, nothing else. Every request is made with <em>your</em> GitHub token, so you only ever see what GitHub already lets you see. Tokens stay on the server, encrypted, and are never sent to your browser.</p>
    </div>
    <div>
      <h2>Local first</h2>
      <p><code>npx ghlore</code> serves the current repo's lore at <code>127.0.0.1</code>, read-only, with the same renderer as this site. <code>npx ghlore build</code> writes static HTML.</p>
    </div>
    <div>
      <h2>An open format</h2>
      <p><code>.lore/</code> is plain markdown with front matter and <code>[[wikilinks]]</code>, compatible with Obsidian. Read the <a href="/spec">spec</a>. No lock-in: it's just files in your repo.</p>
    </div>
  </section>
</main>
${footer()}`;
  return shell(chrome, `${BRAND}: your codebase's memory, rendered`, body, {
    bodyClass: "plain",
    description: "Agents keep a .lore/ folder of linked markdown memory in your repo. GhLore renders it: swap github.com for ghlore.com.",
  });
}

export function specPage(chrome: Chrome): string {
  return documentPage(chrome, `The .lore/ spec · ${BRAND}`, SPEC_MD);
}

/** Renders a trusted markdown document of this site with the same sanitizing renderer. */
function documentPage(chrome: Chrome, title: string, source: string): string {
  const lore = buildLore(makeSnapshot([{ path: "doc.md", text: source, size: source.length }]));
  const html = renderMarkdown(source, "doc.md" as LorePath, lore.resolver, {
    pageHref: () => "#",
    rawHref: () => "#",
    repoFileHref: (p) => `https://github.com/${SOURCE_REPO}/blob/main/${p.split("/").map(encodeURIComponent).join("/")}`,
  }).html;
  return shell(chrome, title, `${topBar(chrome, null)}<main class="doc"><article class="markdown">${html}</article></main>${footer()}`, {
    bodyClass: "plain",
  });
}

function footer(): string {
  return `<footer class="foot"><a href="https://github.com/${SOURCE_REPO}" rel="noopener noreferrer">Source (MIT)</a><a href="/spec">Spec</a><a href="/SKILL.md">Skill</a><a href="https://github.com/${SOURCE_REPO}/blob/main/SECURITY.md" rel="noopener noreferrer">Security</a><a href="mailto:contact@ghlore.com">contact@ghlore.com</a></footer>`;
}

/** Accepts "github.com/o/r", "https://github.com/o/r/tree/x", "o/r" and returns the ghlore path. */
export function goTarget(input: string): string | null {
  const s = input.trim().replace(/^https?:\/\//i, "").replace(/^(?:www\.)?(?:github\.com|ghlore\.com)\//i, "");
  const m = /^([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})(\/.*)?$/.exec(s);
  if (!m) return null;
  const repo = (m[2] ?? "").replace(/\.git$/, "");
  const rest = m[3] && /^\/(?:tree|blob)\//.test(m[3]) ? m[3] : "";
  return `/${m[1]}/${repo}${rest.split("/").map((seg) => encodeURIComponent(decodeSafe(seg))).join("/")}`;
}

function decodeSafe(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
