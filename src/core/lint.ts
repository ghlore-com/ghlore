// `ghlore lint`: checks a lore against the spec. Errors are things that must be fixed (likely
// secrets, missing required files); warnings are hygiene (broken links, unindexed pages, PII).

import { scanLinks } from "./markdown";
import type { Lore } from "./lore";
import type { LorePath } from "./paths";

export interface LintIssue {
  readonly level: "error" | "warning";
  readonly path: string;
  readonly message: string;
}

/** High-signal secret shapes. Not exhaustive: run gitleaks too. */
const SECRET_PATTERNS: readonly [string, RegExp][] = [
  ["GitHub token", /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})\b/],
  ["AWS access key", /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/],
  ["private key", /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/],
  ["Slack token", /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/],
  ["Stripe secret key", /\b[rs]k_live_[A-Za-z0-9]{16,}\b/],
  ["API key", /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{32,}\b/],
  ["Google API key", /\bAIza[0-9A-Za-z_-]{35}\b/],
  ["JWT", /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/],
  ["URL with credentials", /\b[a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:[^/\s@]+@/i],
];

const EMAIL = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/;
const ALLOWED_EMAIL = /@(?:example\.(?:com|org|net)|users\.noreply\.github\.com)$/i;

export function lintLore(lore: Lore): LintIssue[] {
  const issues: LintIssue[] = [];
  const add = (level: LintIssue["level"], path: string, message: string): void => {
    issues.push({ level, path, message });
  };

  const index = lore.pages.get("index.md" as LorePath);
  if (!index) add("error", "index.md", "missing: every lore needs an index.md catalog");
  if (!lore.pages.has("log.md" as LorePath)) add("error", "log.md", "missing: every lore needs an append-only log.md");
  if (lore.truncated) add("warning", ".", "lore exceeds size limits; some files were skipped");

  const indexed = index ? (lore.links.get(index.path) ?? new Set()) : new Set<LorePath>();
  for (const page of lore.pages.values()) {
    if (page.tooLarge) {
      add("warning", page.path, "page is too large to render (limit 512 KiB)");
      continue;
    }
    const text = page.body;
    for (const [name, re] of SECRET_PATTERNS) {
      if (re.test(text) || [...page.frontMatter.fields.values()].some((v) => re.test(String(v)))) {
        add("error", page.path, `looks like a ${name}; lore is committed and may be public`);
      }
    }
    const emails = (text.match(new RegExp(EMAIL.source, "g")) ?? []).filter((e) => !ALLOWED_EMAIL.test(e));
    if (emails.length) add("warning", page.path, `contains an email address (${emails.length}); avoid personal data in lore`);

    const { missing } = scanLinks(text, page.path, lore.resolver);
    for (const m of missing) add("warning", page.path, `link to missing page or file: ${m}`);

    if (page.path !== "index.md" && page.path !== "log.md") {
      if (!page.frontMatter.fields.has("title") && !/^#\s/m.test(text)) add("warning", page.path, "no title (front matter `title` or a `# heading`)");
      if (!page.frontMatter.fields.has("updated")) add("warning", page.path, "no `updated:` date in front matter");
      if (index && !indexed.has(page.path)) add("warning", page.path, "not linked from index.md");
    }
  }
  return issues.sort((a, b) => (a.level === b.level ? a.path.localeCompare(b.path) : a.level === "error" ? -1 : 1));
}
