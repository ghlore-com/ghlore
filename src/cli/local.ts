// The CLI's request handler and static builder, kept free of node:http so they are testable.
// Same renderer as the site. Read-only: there is no route that writes anything.

import { lstat, readFile, realpath } from "node:fs/promises";
import { basename, join, sep } from "node:path";
import { CSP, RAW_CSP, securityHeaders } from "../core/headers";
import { buildLore, type Lore } from "../core/lore";
import { imageType, LORE_DIR, parseLorePath, type LorePath } from "../core/paths";
import { messagePage, renderLoreView, type Assets, type Chrome, type RepoView } from "../core/render";
import { readLoreDir } from "./fs-lore";

export interface LocalContext {
  /** Repo root: the directory that contains .lore/. */
  readonly root: string;
  /** Directory holding app.js, styles.css and favicon.svg. */
  readonly assetsDir: string;
  /** Host headers we answer to (DNS-rebinding defence). */
  readonly allowedHosts: ReadonlySet<string>;
}

export interface LocalResponse {
  readonly status: number;
  readonly headers: Record<string, string>;
  readonly body: string | Uint8Array;
}

const ASSET_FILES: Readonly<Record<string, string>> = {
  "/-/assets/app.js": "text/javascript; charset=utf-8",
  "/-/assets/styles.css": "text/css; charset=utf-8",
  "/favicon.svg": "image/svg+xml",
};

const SERVER_ASSETS: Assets = { css: "/-/assets/styles.css", js: "/-/assets/app.js", icon: "/favicon.svg" };

function encPath(p: string): string {
  return p.split("/").map(encodeURIComponent).join("/");
}

function repoView(root: string, prefix: string): RepoView {
  return {
    label: basename(root),
    refLabel: null,
    githubUrl: null,
    homeHref: prefix || "/",
    links: {
      pageHref: (p, anchor) => `${prefix}/p/${encPath(p)}${anchor ? `#${encodeURIComponent(anchor)}` : ""}`,
      rawHref: (p) => `${prefix}/raw/${encPath(p)}`,
      repoFileHref: () => null,
    },
  };
}

const chrome = (assets: Assets): Chrome => ({ assets, mode: "local", viewer: null });

function respond(status: number, body: string | Uint8Array, type: string, csp = CSP): LocalResponse {
  return {
    status,
    body,
    headers: { ...securityHeaders({ hsts: false, csp }), "content-type": type, "cache-control": "no-store" },
  };
}

export async function handleLocal(method: string, rawUrl: string, host: string | undefined, ctx: LocalContext): Promise<LocalResponse> {
  if (!host || !ctx.allowedHosts.has(host.toLowerCase())) return respond(421, "Unknown host", "text/plain; charset=utf-8");
  if (method !== "GET" && method !== "HEAD") return respond(405, "Read-only", "text/plain; charset=utf-8");
  let pathname: string;
  try {
    pathname = new URL(rawUrl, "http://localhost").pathname;
  } catch {
    return respond(400, "Bad request", "text/plain; charset=utf-8");
  }

  const assetType = ASSET_FILES[pathname];
  if (assetType) {
    const file = pathname.split("/").pop() as string;
    try {
      return respond(200, await readFile(join(ctx.assetsDir, file)), assetType);
    } catch {
      return respond(404, "Missing asset (run `npm run build`)", "text/plain; charset=utf-8");
    }
  }

  const loreDir = join(ctx.root, LORE_DIR);
  const lore = buildLore(await readLoreDir(loreDir));
  const repo = repoView(ctx.root, "");
  const html = (status: number, body: string): LocalResponse => respond(status, body, "text/html; charset=utf-8");

  if (pathname === "/") return html(200, renderLoreView(lore, chrome(SERVER_ASSETS), repo, null));

  const m = /^\/(p|raw)\/(.+)$/.exec(pathname);
  const decoded = m ? safeDecode(m[2] ?? "") : null;
  const path = decoded ? parseLorePath(decoded) : null;
  if (!m || !path || !path.ok) return html(404, messagePage(chrome(SERVER_ASSETS), "Not found", "<h1>Not found</h1>", repo));

  if (m[1] === "raw") {
    const type = imageType(path.value);
    if (!type || !lore.assets.has(path.value)) return respond(404, "Not found", "text/plain; charset=utf-8");
    const bytes = await readInside(loreDir, path.value);
    return bytes ? respond(200, bytes, type, RAW_CSP) : respond(404, "Not found", "text/plain; charset=utf-8");
  }
  const page = lore.pages.get(path.value) ?? lore.pages.get(`${path.value}.md` as LorePath);
  if (!page) return html(404, messagePage(chrome(SERVER_ASSETS), "No such page", "<h1>No such page</h1>", repo));
  return html(200, renderLoreView(lore, chrome(SERVER_ASSETS), repo, page));
}

/** Reads a file only if its real path is inside the lore folder (no symlink escapes). */
async function readInside(loreDir: string, path: LorePath): Promise<Uint8Array | null> {
  try {
    const base = await realpath(loreDir);
    const abs = join(loreDir, ...path.split("/"));
    if ((await lstat(abs)).isSymbolicLink()) return null;
    const real = await realpath(abs);
    if (!real.startsWith(base + sep)) return null;
    return await readFile(real);
  } catch {
    return null;
  }
}

function safeDecode(s: string): string | null {
  try {
    return decodeURIComponent(s);
  } catch {
    return null;
  }
}

/** Static site: one HTML file per page, relative links throughout. Returns files to write. */
export async function buildStatic(root: string): Promise<{ lore: Lore; files: Map<string, string | Uint8Array> }> {
  const loreDir = join(root, LORE_DIR);
  const lore = buildLore(await readLoreDir(loreDir));
  const files = new Map<string, string | Uint8Array>();
  const render = (outPath: string, page: Parameters<typeof renderLoreView>[3]): void => {
    const depth = outPath.split("/").length - 1;
    const up = depth === 0 ? "." : Array(depth).fill("..").join("/");
    const assets: Assets = { css: `${up}/-/assets/styles.css`, js: `${up}/-/assets/app.js`, icon: `${up}/favicon.svg` };
    const view: RepoView = {
      label: basename(root),
      refLabel: null,
      githubUrl: null,
      homeHref: `${up}/index.html`,
      links: {
        pageHref: (p, anchor) => `${up}/${encPath(p.replace(/\.md$/i, ".html"))}${anchor ? `#${encodeURIComponent(anchor)}` : ""}`,
        rawHref: (p) => `${up}/${encPath(p)}`,
        repoFileHref: () => null,
      },
    };
    files.set(outPath, renderLoreView(lore, chrome(assets), view, page));
  };
  render("index.html", null);
  for (const page of lore.pages.values()) {
    const out = page.path.replace(/\.md$/i, ".html");
    if (out !== "index.html") render(out, page);
  }
  for (const asset of lore.assets) {
    const bytes = await readInside(loreDir, asset);
    if (bytes) files.set(asset, bytes);
  }
  return { lore, files };
}
