// Parses ghlore.com URLs that mirror GitHub's shapes:
//   /:owner/:repo                                  lore home at the default branch
//   /:owner/:repo/tree/:ref[/.lore[/folder]]       lore home at a ref
//   /:owner/:repo/blob/:ref/.lore/:path            one page
//   /:owner/:repo/raw/:ref/.lore/:path             an image from .lore/ (proxied)
// A ref may contain slashes ("feature/x"); everything between tree|blob|raw and "/.lore" is the ref.

import { LORE_DIR, parseLorePath, parseOwner, parseRef, parseRepoName, type LorePath, type Ref } from "../core/paths";
import type { RepoId } from "./ports";

export type RepoRoute =
  | { readonly kind: "home"; readonly id: RepoId; readonly ref: Ref | null }
  | { readonly kind: "page"; readonly id: RepoId; readonly ref: Ref | null; readonly path: LorePath }
  | { readonly kind: "raw"; readonly id: RepoId; readonly ref: Ref | null; readonly path: LorePath }
  | { readonly kind: "redirect"; readonly to: string };

function decode(seg: string): string | null {
  try {
    return decodeURIComponent(seg);
  } catch {
    return null;
  }
}

/** Null when the path is not a repo route at all (or fails validation). */
export function parseRepoRoute(pathname: string): RepoRoute | null {
  const segs = pathname.split("/").slice(1).map(decode);
  if (segs.length < 2 || segs.some((s) => s === null)) return null;
  const [ownerRaw, repoRaw, kind, ...rest] = segs as string[];
  const owner = parseOwner(ownerRaw ?? "");
  const repo = parseRepoName((repoRaw ?? "").replace(/\.git$/, ""));
  if (!owner.ok || !repo.ok) return null;
  const id: RepoId = { owner: owner.value, repo: repo.value };
  const base = `/${id.owner}/${id.repo}`;
  if (kind === undefined || kind === "") {
    return repoRaw !== id.repo || segs.length > 3 ? { kind: "redirect", to: base } : { kind: "home", id, ref: null };
  }
  if (kind !== "tree" && kind !== "blob" && kind !== "raw") return { kind: "redirect", to: base };
  const loreAt = rest.indexOf(LORE_DIR);
  const refSegs = loreAt >= 0 ? rest.slice(0, loreAt) : rest;
  const pathSegs = loreAt >= 0 ? rest.slice(loreAt + 1).filter((s, i, a) => s !== "" || i < a.length - 1) : [];
  const ref = parseRef(refSegs.join("/"));
  if (!ref.ok) return refSegs.length === 0 ? { kind: "redirect", to: base } : null;
  if (kind === "tree" || pathSegs.length === 0) {
    return kind === "raw" ? null : { kind: "home", id, ref: ref.value };
  }
  const path = parseLorePath(pathSegs.join("/"));
  if (!path.ok) return null;
  return { kind: kind === "raw" ? "raw" : "page", id, ref: ref.value, path: path.value };
}

const encPath = (p: string): string => p.split("/").map(encodeURIComponent).join("/");

export function pageUrl(id: RepoId, ref: string, path: LorePath, anchor?: string): string {
  return `/${id.owner}/${id.repo}/blob/${encPath(ref)}/${LORE_DIR}/${encPath(path)}${anchor ? `#${encodeURIComponent(anchor)}` : ""}`;
}

export function rawUrl(id: RepoId, ref: string, path: LorePath): string {
  return `/${id.owner}/${id.repo}/raw/${encPath(ref)}/${LORE_DIR}/${encPath(path)}`;
}

export function homeUrl(id: RepoId, ref: Ref | null): string {
  return ref ? `/${id.owner}/${id.repo}/tree/${encPath(ref)}` : `/${id.owner}/${id.repo}`;
}

export function githubUrl(id: RepoId, ref: string | null, path?: string): string {
  const base = `https://github.com/${id.owner}/${id.repo}`;
  if (path !== undefined) return `${base}/blob/${encPath(ref ?? "HEAD")}/${encPath(path)}`;
  return ref ? `${base}/tree/${encPath(ref)}` : base;
}
