// Validation for everything that names a repo location: owner, repo, ref and paths inside .lore/.
// These values come from URLs (the site) or the file system (the CLI) and later end up in GitHub
// API calls and page links, so they are checked against strict allowlists, never just escaped.

import { err, ok, type Result } from "./result";

export const LORE_DIR = ".lore";

export type Owner = string & { readonly __brand: "Owner" };
export type RepoName = string & { readonly __brand: "RepoName" };
export type Ref = string & { readonly __brand: "Ref" };
/** A path relative to .lore/, using "/" separators, e.g. "decisions/0001-use-workers.md". */
export type LorePath = string & { readonly __brand: "LorePath" };

const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;
const REF_CHAR_RE = /^[A-Za-z0-9._\/+-]{1,200}$/;

export function parseOwner(s: string): Result<Owner, string> {
  return OWNER_RE.test(s) ? ok(s as Owner) : err("invalid owner");
}

export function parseRepoName(s: string): Result<RepoName, string> {
  if (!REPO_RE.test(s) || s === "." || s === ".." || s.endsWith(".git")) return err("invalid repo");
  return ok(s as RepoName);
}

/** A subset of git's ref-name rules: enough for real branch/tag names and commit SHAs. */
export function parseRef(s: string): Result<Ref, string> {
  if (!REF_CHAR_RE.test(s)) return err("invalid ref");
  if (s.startsWith("/") || s.endsWith("/") || s.endsWith(".") || s.endsWith(".lock")) return err("invalid ref");
  if (s.includes("..") || s.includes("//") || s.includes("@{")) return err("invalid ref");
  if (s.split("/").some((seg) => seg.startsWith(".") || seg === "")) return err("invalid ref");
  return ok(s as Ref);
}

/**
 * A path inside .lore/. Rejects traversal ("..", "."), absolute paths, backslashes, control
 * characters and empty segments, so the result can never name anything outside the folder.
 */
export function parseLorePath(s: string): Result<LorePath, string> {
  if (s.length === 0 || s.length > 300) return err("invalid path");
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\\]/.test(s)) return err("invalid path");
  if (s.startsWith("/")) return err("invalid path");
  const segs = s.split("/");
  if (segs.some((seg) => seg === "" || seg === "." || seg === ".." || seg.length > 120)) return err("invalid path");
  return ok(s as LorePath);
}

/**
 * Resolves `target` (a relative link from the page at `from`) to a LorePath, or null when it
 * would leave .lore/. Leading "/" means the .lore/ root.
 */
export function resolveLoreLink(from: LorePath | null, target: string): LorePath | null {
  const base = target.startsWith("/") ? [] : (from ?? "").split("/").slice(0, -1);
  const out = [...base];
  for (const seg of target.replace(/^\/+/, "").split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (out.length === 0) return null;
      out.pop();
      continue;
    }
    out.push(seg);
  }
  const r = parseLorePath(out.join("/"));
  return r.ok ? r.value : null;
}

export function isMarkdown(path: string): boolean {
  return /\.md$/i.test(path);
}

/** Image types the renderer will show. SVG is deliberately absent: it can carry script. */
export const IMAGE_TYPES: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
};

export function imageType(path: string): string | null {
  const ext = /\.([A-Za-z0-9]+)$/.exec(path)?.[1]?.toLowerCase();
  return ext ? (IMAGE_TYPES[ext] ?? null) : null;
}

/** Safe "next" path after sign-in: a same-site absolute path, never "//host" or "/\host". */
export function safeNextPath(s: string | null): string {
  if (!s || !s.startsWith("/") || s.startsWith("//") || s.startsWith("/\\")) return "/";
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(s) || s.length > 1000) return "/";
  return s;
}
