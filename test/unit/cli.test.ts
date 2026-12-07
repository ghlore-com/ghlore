import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { findLoreRoot, readLoreDir } from "../../src/cli/fs-lore";
import { buildStatic, handleLocal, type LocalContext } from "../../src/cli/local";

let root: string;
let ctx: LocalContext;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "ghlore-test-"));
  const outside = mkdtempSync(join(tmpdir(), "ghlore-outside-"));
  writeFileSync(join(outside, "secret.md"), "OUTSIDE-SECRET");
  writeFileSync(join(outside, "secret.png"), "OUTSIDE-IMAGE");
  mkdirSync(join(root, ".git"));
  mkdirSync(join(root, ".lore", "decisions"), { recursive: true });
  mkdirSync(join(root, ".lore", ".obsidian"));
  writeFileSync(join(root, ".lore", "index.md"), "# Home\n[[0001-a]] <script>alert(1)</script>");
  writeFileSync(join(root, ".lore", "log.md"), "# Log");
  writeFileSync(join(root, ".lore", "decisions", "0001-a.md"), "# A\n![d](../d.png)");
  writeFileSync(join(root, ".lore", "d.png"), "PNG");
  writeFileSync(join(root, ".lore", ".obsidian", "workspace.md"), "HIDDEN");
  symlinkSync(join(outside, "secret.md"), join(root, ".lore", "linked.md"));
  symlinkSync(join(outside, "secret.png"), join(root, ".lore", "linked.png"));
  mkdirSync(join(root, "src", "deep"), { recursive: true });
  ctx = { root, assetsDir: join(root, "no-assets"), allowedHosts: new Set(["127.0.0.1:4444", "localhost:4444"]) };
});

const req = (path: string, host = "127.0.0.1:4444", method = "GET") => handleLocal(method, path, host, ctx);

describe("ghlore CLI", () => {
  it("finds .lore/ from a subdirectory, stopping at the repo root", async () => {
    expect(await findLoreRoot(join(root, "src", "deep"))).toBe(root);
  });

  it("never follows symlinks or reads dotfiles", async () => {
    const snap = await readLoreDir(join(root, ".lore"));
    const paths = snap.files.map((f) => f.path).sort();
    expect(paths).toEqual(["d.png", "decisions/0001-a.md", "index.md", "log.md"]);
  });

  it("serves pages with the shared sanitizer and headers", async () => {
    const res = await req("/");
    expect(res.status).toBe(200);
    expect(String(res.body)).not.toContain("<script>alert");
    expect(res.headers["content-security-policy"]).toContain("script-src 'self'");
    expect((await req("/p/decisions/0001-a.md")).status).toBe(200);
    expect((await req("/raw/d.png")).status).toBe(200);
  });

  it("rejects other Host headers (DNS rebinding)", async () => {
    expect((await req("/", "evil.example")).status).toBe(421);
    expect((await req("/", "127.0.0.1:9999")).status).toBe(421);
    expect((await handleLocal("GET", "/", undefined, ctx)).status).toBe(421);
  });

  it("is read-only and refuses traversal and symlinked files", async () => {
    expect((await req("/", undefined, "POST")).status).toBe(405);
    for (const p of ["/raw/..%2F..%2Fetc%2Fpasswd", "/raw/linked.png", "/p/linked.md", "/raw/%2e%2e/x.png", "/p/..%2Fsrc"]) {
      const r = await req(p);
      expect(r.status).toBe(404);
      expect(String(r.body)).not.toContain("OUTSIDE");
    }
  });

  it("builds a static site with relative links", async () => {
    const { files } = await buildStatic(root);
    expect([...files.keys()].sort()).toEqual(["d.png", "decisions/0001-a.html", "index.html", "log.html"]);
    const page = String(files.get("decisions/0001-a.html"));
    expect(page).toContain('href="../-/assets/styles.css"');
    expect(page).toContain('src="../d.png"');
  });
});
