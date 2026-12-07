// The lore model: a snapshot of a .lore/ folder's files, compiled into pages, a link graph,
// backlinks and a page tree. Pure data in, pure data out; the site and the CLI build snapshots
// from GitHub and the file system respectively.

import { extractLinks, type LinkResolver } from "./markdown";
import { fieldList, fieldString, parseFrontMatter, type FrontMatter } from "./frontmatter";
import { imageType, isMarkdown, parseLorePath, type LorePath } from "./paths";

/** Limits on what one lore may contain. Larger folders are truncated, never rejected outright. */
export const LIMITS = {
  maxFiles: 2000,
  maxPageBytes: 512 * 1024,
  maxTotalBytes: 16 * 1024 * 1024,
  maxDepth: 6,
} as const;

export interface SnapshotFile {
  readonly path: LorePath;
  /** Markdown text; null for non-markdown files (images) and pages over the size limit. */
  readonly text: string | null;
  readonly size: number;
}

export interface Snapshot {
  readonly files: readonly SnapshotFile[];
  /** True when limits cut the folder short. */
  readonly truncated: boolean;
}

export interface Page {
  readonly path: LorePath;
  /** File name without ".md". */
  readonly name: string;
  readonly title: string;
  readonly type: string | null;
  readonly tags: readonly string[];
  readonly aliases: readonly string[];
  readonly created: string | null;
  readonly updated: string | null;
  readonly frontMatter: FrontMatter;
  readonly body: string;
  readonly tooLarge: boolean;
}

export interface Lore {
  readonly pages: ReadonlyMap<LorePath, Page>;
  readonly assets: ReadonlySet<LorePath>;
  readonly links: ReadonlyMap<LorePath, ReadonlySet<LorePath>>;
  readonly backlinks: ReadonlyMap<LorePath, ReadonlySet<LorePath>>;
  readonly resolver: LinkResolver;
  readonly truncated: boolean;
}

export interface TreeNode {
  readonly name: string;
  readonly page: Page | null;
  readonly children: readonly TreeNode[];
}

export interface Graph {
  readonly nodes: readonly { readonly id: string; readonly title: string; readonly type: string | null }[];
  readonly edges: readonly (readonly [number, number])[];
}

export function buildLore(snapshot: Snapshot): Lore {
  const pages = new Map<LorePath, Page>();
  const assets = new Set<LorePath>();
  for (const f of snapshot.files) {
    if (isMarkdown(f.path)) pages.set(f.path, makePage(f));
    else if (imageType(f.path)) assets.add(f.path);
  }
  const resolver = makeResolver(pages, assets);
  const links = new Map<LorePath, Set<LorePath>>();
  const backlinks = new Map<LorePath, Set<LorePath>>();
  for (const page of pages.values()) {
    const out = extractLinks(page.body, page.path, resolver);
    links.set(page.path, out);
    for (const target of out) {
      if (!pages.has(target)) continue;
      let set = backlinks.get(target);
      if (!set) backlinks.set(target, (set = new Set()));
      set.add(page.path);
    }
  }
  return { pages, assets, links, backlinks, resolver, truncated: snapshot.truncated };
}

function makePage(f: SnapshotFile): Page {
  const tooLarge = f.text === null;
  const fm = parseFrontMatter(f.text ?? "");
  const name = (f.path.split("/").pop() ?? f.path).replace(/\.md$/i, "");
  const h1 = /^#\s+(.+?)\s*#*\s*$/m.exec(fm.body)?.[1];
  return {
    path: f.path,
    name,
    title: (fieldString(fm, "title") ?? h1 ?? name).slice(0, 200),
    type: fieldString(fm, "type"),
    tags: fieldList(fm, "tags"),
    aliases: fieldList(fm, "aliases"),
    created: fieldString(fm, "created"),
    updated: fieldString(fm, "updated"),
    frontMatter: fm,
    body: fm.body,
    tooLarge,
  };
}

const norm = (s: string): string => s.trim().replace(/^\.\//, "").replace(/\.md$/i, "").toLowerCase();

function makeResolver(pages: ReadonlyMap<LorePath, Page>, assets: ReadonlySet<LorePath>): LinkResolver {
  const byPath = new Map<string, LorePath>();
  const byName = new Map<string, LorePath[]>();
  const byAlias = new Map<string, LorePath>();
  for (const p of pages.values()) {
    byPath.set(norm(p.path), p.path);
    const list = byName.get(p.name.toLowerCase()) ?? [];
    list.push(p.path);
    byName.set(p.name.toLowerCase(), list);
  }
  for (const p of pages.values()) {
    for (const a of [...p.aliases, p.title]) {
      const k = norm(a);
      if (k && !byAlias.has(k)) byAlias.set(k, p.path);
    }
  }
  for (const list of byName.values()) list.sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b));
  return {
    resolveWikilink(target: string, from: LorePath): LorePath | null {
      const t = norm(target.replace(/^\/+/, ""));
      if (!t) return null;
      const folder = from.split("/").slice(0, -1).join("/");
      return (
        (folder ? byPath.get(`${folder.toLowerCase()}/${t}`) : undefined) ??
        byPath.get(t) ??
        byName.get(t)?.[0] ??
        byAlias.get(t) ??
        null
      );
    },
    hasFile(path: LorePath): boolean {
      return pages.has(path) || assets.has(path);
    },
  };
}

/** The lore's home page: index.md, else README.md, else null (the caller lists pages). */
export function homePage(lore: Lore): Page | null {
  for (const name of ["index.md", "README.md", "readme.md"]) {
    const p = lore.pages.get(name as LorePath);
    if (p) return p;
  }
  return null;
}

/** Folders first, then pages; index.md first within each folder. */
export function pageTree(lore: Lore): TreeNode {
  interface Mut {
    name: string;
    page: Page | null;
    children: Map<string, Mut>;
  }
  const root: Mut = { name: "", page: null, children: new Map() };
  for (const page of lore.pages.values()) {
    const segs = page.path.split("/");
    let node = root;
    for (const seg of segs.slice(0, -1)) {
      let child = node.children.get(`${seg}/`);
      if (!child) node.children.set(`${seg}/`, (child = { name: seg, page: null, children: new Map() }));
      node = child;
    }
    node.children.set(segs[segs.length - 1] ?? page.path, { name: page.title, page, children: new Map() });
  }
  const freeze = (n: Mut): TreeNode => ({
    name: n.name,
    page: n.page,
    children: [...n.children.entries()]
      .sort(([ka, a], [kb, b]) => rank(ka, a) - rank(kb, b) || a.name.localeCompare(b.name))
      .map(([, c]) => freeze(c)),
  });
  const rank = (key: string, n: Mut): number =>
    /^index\.md$/i.test(key) ? 0 : /^(log)\.md$/i.test(key) ? 2 : n.page ? 3 : 1;
  return freeze(root);
}

export function linkGraph(lore: Lore): Graph {
  const ids = [...lore.pages.keys()].sort();
  const index = new Map(ids.map((id, i) => [id, i] as const));
  const nodes = ids.map((id) => {
    const p = lore.pages.get(id) as Page;
    return { id, title: p.title, type: p.type };
  });
  const edges: [number, number][] = [];
  for (const [from, targets] of lore.links) {
    const a = index.get(from);
    for (const to of targets) {
      const b = index.get(to);
      if (a !== undefined && b !== undefined && a !== b) edges.push([a, b]);
    }
  }
  return { nodes, edges };
}

/**
 * Turns raw (path, text) pairs into a Snapshot, applying every limit and dropping anything whose
 * path does not validate. Shared by the GitHub and file-system readers.
 */
export function makeSnapshot(entries: Iterable<{ path: string; text: string | null; size: number }>): Snapshot {
  const files: SnapshotFile[] = [];
  let total = 0;
  let truncated = false;
  for (const e of entries) {
    const p = parseLorePath(e.path);
    if (!p.ok) continue;
    if (p.value.split("/").length > LIMITS.maxDepth) {
      truncated = true;
      continue;
    }
    if (files.length >= LIMITS.maxFiles) {
      truncated = true;
      break;
    }
    const md = isMarkdown(p.value);
    if (!md && !imageType(p.value)) continue;
    let text = md ? e.text : null;
    if (text !== null && (e.size > LIMITS.maxPageBytes || total + e.size > LIMITS.maxTotalBytes)) {
      text = null;
      truncated = true;
    }
    if (text !== null) total += e.size;
    files.push({ path: p.value, text, size: e.size });
  }
  return { files, truncated };
}
