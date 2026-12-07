// Reads a .lore/ folder from disk into a Snapshot. Symlinks are never followed and dotfiles
// (.DS_Store, .obsidian/) are skipped, so nothing outside the folder can be read or served.

import { lstat, readdir, readFile, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { LIMITS, makeSnapshot, type Snapshot } from "../core/lore";
import { imageType, isMarkdown, LORE_DIR } from "../core/paths";

/** Finds the nearest directory at or above `start` that contains .lore/, or null. */
export async function findLoreRoot(start: string): Promise<string | null> {
  let dir = resolve(start);
  for (;;) {
    try {
      const s = await lstat(join(dir, LORE_DIR));
      if (s.isDirectory()) return dir;
    } catch {
      // keep walking up
    }
    try {
      if ((await stat(join(dir, ".git"))).isDirectory()) return null; // stop at the repo root
    } catch {
      // not a repo root
    }
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export async function readLoreDir(loreDir: string): Promise<Snapshot> {
  const entries: { path: string; text: string | null; size: number }[] = [];
  let truncated = false;
  const walk = async (abs: string, rel: string, depth: number): Promise<void> => {
    if (depth > LIMITS.maxDepth) {
      truncated = true;
      return;
    }
    const names = (await readdir(abs)).sort();
    for (const name of names) {
      if (name.startsWith(".")) continue;
      if (entries.length >= LIMITS.maxFiles) {
        truncated = true;
        return;
      }
      const childAbs = join(abs, name);
      const childRel = rel ? `${rel}/${name}` : name;
      const s = await lstat(childAbs);
      if (s.isSymbolicLink()) continue;
      if (s.isDirectory()) await walk(childAbs, childRel, depth + 1);
      else if (s.isFile()) {
        if (isMarkdown(name)) {
          const text = s.size <= LIMITS.maxPageBytes ? await readFile(childAbs, "utf8") : null;
          entries.push({ path: childRel, text, size: s.size });
        } else if (imageType(name)) {
          entries.push({ path: childRel, text: null, size: s.size });
        }
      }
    }
  };
  await walk(loreDir, "", 1);
  const snap = makeSnapshot(entries);
  return { files: snap.files, truncated: snap.truncated || truncated };
}
