// A deliberately tiny YAML front-matter reader. Lore front matter is flat: scalars and lists of
// scalars. Anything richer (nested maps, anchors, tags, multi-line scalars) is ignored rather than
// interpreted, so hostile front matter cannot do more than set a few strings.
//
//   ---
//   title: Use Cloudflare Workers
//   tags: [infra, hosting]
//   aliases:
//     - workers
//   ---

export type FrontValue = string | readonly string[];

export interface FrontMatter {
  /** Keys in source order. A Map, so keys like "__proto__" are just keys. */
  readonly fields: ReadonlyMap<string, FrontValue>;
  /** The markdown after the closing "---". */
  readonly body: string;
}

const MAX_FIELDS = 64;
const MAX_VALUE = 2000;
const KEY_RE = /^([A-Za-z_][A-Za-z0-9_-]{0,63}):(?:\s+(.*))?$/;

export function parseFrontMatter(source: string): FrontMatter {
  const text = source.replace(/^﻿/, "");
  const m = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!m) return { fields: new Map(), body: text };
  const fields = new Map<string, FrontValue>();
  let listKey: string | null = null;
  for (const raw of (m[1] ?? "").split(/\r?\n/)) {
    if (fields.size >= MAX_FIELDS) break;
    const line = raw.replace(/\s+#.*$/, "");
    if (line.trim() === "" || line.trimStart().startsWith("#")) continue;
    const item = /^\s+-\s+(.*)$/.exec(line) ?? /^-\s+(.*)$/.exec(line);
    if (item && listKey !== null) {
      const prev = fields.get(listKey);
      const list = Array.isArray(prev) ? [...(prev as string[])] : [];
      list.push(scalar(item[1] ?? ""));
      fields.set(listKey, list);
      continue;
    }
    const kv = KEY_RE.exec(line);
    if (!kv) {
      listKey = null;
      continue;
    }
    const key = kv[1] as string;
    const value = (kv[2] ?? "").trim();
    if (value === "") {
      fields.set(key, []);
      listKey = key;
      continue;
    }
    listKey = null;
    const inline = /^\[(.*)\]$/.exec(value);
    fields.set(key, inline ? splitInlineList(inline[1] ?? "") : scalar(value));
  }
  return { fields, body: text.slice(m[0].length) };
}

function scalar(v: string): string {
  const s = v.trim();
  const quoted = /^"(.*)"$/.exec(s) ?? /^'(.*)'$/.exec(s);
  return (quoted ? (quoted[1] ?? "") : s).slice(0, MAX_VALUE);
}

function splitInlineList(inner: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quote: string | null = null;
  for (const ch of inner) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === ",") {
      if (cur.trim()) out.push(cur.trim().slice(0, MAX_VALUE));
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim().slice(0, MAX_VALUE));
  return out.slice(0, MAX_FIELDS);
}

export function fieldString(fm: FrontMatter, key: string): string | null {
  const v = fm.fields.get(key);
  if (v === undefined) return null;
  return typeof v === "string" ? v : v.join(", ");
}

export function fieldList(fm: FrontMatter, key: string): readonly string[] {
  const v = fm.fields.get(key);
  if (v === undefined) return [];
  return typeof v === "string" ? (v ? [v] : []) : v;
}
