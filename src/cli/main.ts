// ghlore CLI: browse, build, lint and start a repo's .lore/ locally. No network access, ever.
//
//   ghlore [serve] [dir] [--port 4444]   serve the lore at http://127.0.0.1:4444 (read-only)
//   ghlore build [dir] [--out dir]       write a static HTML site
//   ghlore lint [dir]                    check the lore against the spec
//   ghlore init [dir]                    create a starter .lore/ (never overwrites)

import { createServer } from "node:http";
import { mkdir, writeFile, access } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildLore } from "../core/lore";
import { lintLore } from "../core/lint";
import { LORE_DIR } from "../core/paths";
import { findLoreRoot, readLoreDir } from "./fs-lore";
import { buildStatic, handleLocal } from "./local";
import { starterFiles } from "./starter";

declare const __GHLORE_VERSION__: string;
const VERSION = typeof __GHLORE_VERSION__ === "string" ? __GHLORE_VERSION__ : "dev";

const HELP = `ghlore ${VERSION}: render a repo's .lore/ (https://ghlore.com)

Usage:
  ghlore [serve] [dir] [--port N]   Serve the lore read-only at http://127.0.0.1:N (default 4444)
  ghlore build [dir] [--out DIR]    Write a static HTML site (default: .lore-site/)
  ghlore lint [dir]                 Check the lore against the spec (exit 1 on errors)
  ghlore init [dir]                 Create a starter .lore/ (never overwrites files)
  ghlore --help | --version

[dir] defaults to the current directory; ghlore looks upward for a .lore/ folder.
Spec: https://ghlore.com/spec`;

interface Args {
  cmd: string;
  dir: string;
  port: number;
  out: string | null;
}

function parseArgs(argv: string[]): Args | string {
  const args: Args = { cmd: "serve", dir: ".", port: 4444, out: null };
  const rest: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    if (a === "--help" || a === "-h") return "help";
    if (a === "--version" || a === "-v") return "version";
    if (a === "--port" || a === "-p") {
      const n = Number(argv[++i]);
      if (!Number.isInteger(n) || n < 1 || n > 65535) return "error:--port needs a number from 1 to 65535";
      args.port = n;
    } else if (a === "--out" || a === "-o") {
      const v = argv[++i];
      if (!v) return "error:--out needs a directory";
      args.out = v;
    } else if (a.startsWith("-")) return `error:unknown option ${a}`;
    else rest.push(a);
  }
  if (rest[0] && ["serve", "build", "lint", "init"].includes(rest[0])) args.cmd = rest.shift() as string;
  if (rest[0]) args.dir = rest[0];
  return args;
}

async function exists(p: string): Promise<boolean> {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

async function rootOrExit(dir: string): Promise<string> {
  const root = await findLoreRoot(dir);
  if (!root) {
    console.error(`No ${LORE_DIR}/ folder found in ${resolve(dir)} or above.\nRun \`ghlore init\` to start one, or paste the setup prompt from https://ghlore.com into your agent.`);
    process.exit(1);
  }
  return root;
}

async function serve(args: Args): Promise<void> {
  const root = await rootOrExit(args.dir);
  const assetsDir = fileURLToPath(new URL("./assets/", import.meta.url));
  const hosts = new Set([`127.0.0.1:${args.port}`, `localhost:${args.port}`]);
  const server = createServer((req, res) => {
    handleLocal(req.method ?? "GET", req.url ?? "/", req.headers.host, { root, assetsDir, allowedHosts: hosts })
      .then((r) => {
        res.writeHead(r.status, r.headers);
        res.end(req.method === "HEAD" ? undefined : r.body);
      })
      .catch((e: unknown) => {
        console.error(e instanceof Error ? e.message : e);
        res.writeHead(500, { "content-type": "text/plain" });
        res.end("Internal error");
      });
  });
  // Loopback only: the lore is never exposed to the network.
  server.listen(args.port, "127.0.0.1", () => {
    console.log(`ghlore: serving ${relative(process.cwd(), join(root, LORE_DIR)) || LORE_DIR} at http://127.0.0.1:${args.port}  (Ctrl-C to stop)`);
  });
  server.on("error", (e: NodeJS.ErrnoException) => {
    console.error(e.code === "EADDRINUSE" ? `Port ${args.port} is in use; try --port ${args.port + 1}` : e.message);
    process.exit(1);
  });
}

async function build(args: Args): Promise<void> {
  const root = await rootOrExit(args.dir);
  const out = resolve(args.out ?? join(root, ".lore-site"));
  const { files } = await buildStatic(root);
  const assetsDir = fileURLToPath(new URL("./assets/", import.meta.url));
  const { readFile } = await import("node:fs/promises");
  for (const [name, target] of [
    ["app.js", "-/assets/app.js"],
    ["styles.css", "-/assets/styles.css"],
    ["favicon.svg", "favicon.svg"],
  ] as const) {
    try {
      files.set(target, await readFile(join(assetsDir, name)));
    } catch {
      // running from source without a build: pages still work without script/styles
    }
  }
  for (const [rel, body] of files) {
    const dest = join(out, ...rel.split("/"));
    if (!dest.startsWith(out)) continue;
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, body);
  }
  console.log(`ghlore: wrote ${files.size} files to ${relative(process.cwd(), out) || "."}`);
}

async function lint(args: Args): Promise<void> {
  const root = await rootOrExit(args.dir);
  const lore = buildLore(await readLoreDir(join(root, LORE_DIR)));
  const issues = lintLore(lore);
  for (const i of issues) console.log(`${i.level === "error" ? "error  " : "warning"}  ${LORE_DIR}/${i.path}: ${i.message}`);
  const errors = issues.filter((i) => i.level === "error").length;
  console.log(`\n${lore.pages.size} pages, ${errors} errors, ${issues.length - errors} warnings`);
  if (errors > 0) process.exit(1);
}

async function init(args: Args): Promise<void> {
  const root = resolve(args.dir);
  const loreDir = join(root, LORE_DIR);
  const today = new Date().toISOString().slice(0, 10);
  let created = 0;
  for (const [rel, body] of starterFiles(today)) {
    const dest = join(loreDir, ...rel.split("/"));
    if (await exists(dest)) continue;
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, body, { flag: "wx" });
    created++;
    console.log(`created ${LORE_DIR}/${rel}`);
  }
  console.log(created ? `\nNext: have your agent fill these in (see https://ghlore.com/SKILL.md), then run \`ghlore\`.` : `${LORE_DIR}/ already has the starter files.`);
}

async function main(): Promise<void> {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed === "help") return void console.log(HELP);
  if (parsed === "version") return void console.log(VERSION);
  if (typeof parsed === "string") {
    console.error(`${parsed.slice(6)}\n\n${HELP}`);
    process.exit(2);
  }
  if (parsed.cmd === "build") return build(parsed);
  if (parsed.cmd === "lint") return lint(parsed);
  if (parsed.cmd === "init") return init(parsed);
  return serve(parsed);
}

void main();
