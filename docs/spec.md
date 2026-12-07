# The `.lore/` spec

**Version 0.1 · 2026-12-07 · MIT licensed**

`.lore/` is a folder at the root of a repository that holds the codebase's **memory**: what it is, how it's built, what was decided and why, what words mean here, who it's for, and what happened. Agents write and maintain it, and the people who own the repo review it like code. It is committed, versioned and plain markdown.

Generated documentation re-derives the code every time, and nobody owns it. Lore is curated: it records the things the code can't tell you, it is kept current, and newer facts supersede older ones without erasing history.

The format is compatible with [Obsidian](https://obsidian.md) and any markdown viewer. [ghlore.com](https://ghlore.com) renders it from GitHub (`github.com/owner/repo` → `ghlore.com/owner/repo`), and `npx ghlore` renders it locally.

## Layout

```
.lore/
  index.md          the catalog: start here (required)
  log.md            append-only log of changes to the lore (required)
  architecture.md   how the system fits together
  glossary.md       terms that mean something specific here
  decisions/        one page per decision, ADR-style
    0001-use-postgres.md
  personas/         one page per kind of user
    operator.md
  topics/           anything else worth remembering (optional)
  assets/           images used by pages (optional; png, jpg, gif, webp, avif)
```

Only `index.md` and `log.md` are required. Add folders when there is something real to put in them, and add new top-level folders only when none of the above fit; when you do, list them in `index.md`.

File names are lowercase kebab-case (`release-process.md`). Decisions are numbered (`0007-drop-redis.md`) so their order is stable.

## Pages

A page is a markdown file with optional YAML front matter:

```markdown
---
title: Use Postgres for the job queue
type: decision
tags: [infra, queue]
aliases: [job queue]
status: accepted
created: 2026-11-28
updated: 2026-12-07
sources: [src/queue/worker.ts, "PR #412"]
---

# Use Postgres for the job queue

One paragraph: what this is and why it matters.

## Facts
- Jobs are claimed with `SELECT … FOR UPDATE SKIP LOCKED`. (2026-11-28, src: src/queue/worker.ts)

## Timeline
- 2026-12-07: Retries moved from 3 to 5. Previously: 3 retries. [[log]]
```

### Front matter

All fields are optional. Readers must ignore fields they don't know.

| Field | Meaning |
|---|---|
| `title` | Display title. Defaults to the first `# heading`, then the file name. |
| `type` | One of `index`, `log`, `architecture`, `glossary`, `decision`, `persona`, `topic`, `component`, `runbook`. Others are allowed. |
| `tags` | List of short tags. |
| `aliases` | Other names `[[wikilinks]]` may use for this page. |
| `status` | For decisions: `proposed`, `accepted`, `superseded`, `rejected`. |
| `superseded_by` | For decisions: the page that replaced this one, as `[[slug]]`. |
| `created`, `updated` | ISO dates (`YYYY-MM-DD`). Update `updated` whenever the page changes. |
| `sources` | Where the facts came from: repo paths, PR or issue numbers, URLs. |

Front matter is flat: scalars and lists of scalars. Renderers are not required to support nested YAML.

### Facts and time

- **Date every fact.** Write `(YYYY-MM-DD)` after it, plus `src:` when there is a source.
- **Newer facts supersede older ones.** When something changes, update the fact in place and move the old version into the page's `## Timeline` as "Previously: …", with the date it changed. Don't delete history silently.
- **Summaries are rewritten; timelines only grow.** The paragraph under the title always says what is true now.
- **One page per thing.** Update an existing page before creating a new one. Search first.

## Links

- `[[slug]]` links to a page by file name (without `.md`), by path from `.lore/` (`[[decisions/0001-use-postgres]]`), by `title` or by an alias. Resolution order: same folder, path from the `.lore/` root, file name (shortest path wins), then alias or title.
- `[[slug|label]]` sets the link text, and `[[slug#Heading]]` links to a heading.
- `![[assets/diagram.png]]` embeds an image from `.lore/`.
- Standard markdown links work too: `[text](decisions/0001-use-postgres.md)`. Relative links that leave `.lore/` point at repo files (`[worker](../src/queue/worker.ts)`).
- External links are fine. External images are **not** loaded by renderers, so keep diagrams in `.lore/assets/`.

A link to a page that doesn't exist yet is allowed: it marks something worth writing.

## `index.md`

The catalog, and the first file an agent reads. It holds a short summary of the project (two or three sentences), then one line per page, grouped by folder:

```markdown
# Acme Widgets lore

Widget inventory service for Acme's warehouse tools. TypeScript on Cloudflare Workers, Postgres.

## Core
- [[architecture]]: services, data flow, deploy
- [[glossary]]: SKU, bin, pick list…

## Decisions
- [[0001-use-postgres]]: Postgres as the job queue (accepted)
```

## `log.md`

Append-only and newest last. One line per change to the lore:

```markdown
- 2026-12-07: Added [[0007-drop-redis]]; updated [[architecture]] (queue section). (agent, PR #431)
```

## Rules

1. **No secrets.** Never write credentials, tokens, keys, internal hostnames, or connection strings.
2. **No personal data.** No personal names, emails or customer data. Describe roles ("the on-call engineer"), not people. `.lore/` is committed and may be public.
3. **Facts, not guesses.** Write what the code, docs, history or a human confirmed. Mark open questions as `## Open questions`.
4. **Small, linked pages** beat one long page. Link generously in both directions.
5. **The humans who own the repo own the lore.** Agents propose changes the way they propose code: in commits a human can review.

## Rendering

Renderers must treat `.lore/` as untrusted input. ghlore.com and the `ghlore` CLI never pass raw HTML through, allow only `http`, `https`, `mailto` and relative URLs, load images only from `.lore/` itself (never SVG), and serve pages under a strict Content Security Policy.

## Versioning

This spec follows semantic versioning. Additive changes bump the minor version. A future version may add a `version:` field to `index.md` front matter; until then, assume 0.1.
