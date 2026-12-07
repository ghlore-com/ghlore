---
title: Architecture
type: architecture
tags: [core]
created: 2026-12-07
updated: 2026-12-07
sources: [src/core, src/worker, src/cli, src/client]
---

# Architecture

One renderer, two hosts. `src/core/` turns a snapshot of `.lore/` files into safe HTML and knows nothing about where the files came from. The Worker (`src/worker/`) builds snapshots from GitHub, and the CLI (`src/cli/`) builds them from disk. Both serve the same client bundle (`src/client/`) under the same CSP. (2026-12-07)

## Modules
| Path | Role |
|---|---|
| `src/core/paths.ts` | Allowlist validation for owner, repo, ref and lore paths; link resolution that can't leave `.lore/` |
| `src/core/frontmatter.ts` | Tiny flat-YAML reader (scalars and lists only) |
| `src/core/markdown.ts` | markdown-it with raw HTML off, URL allowlist, wikilinks, image proxying. See [[0002-no-raw-html-in-lore]] |
| `src/core/lore.ts` | Snapshot, then pages, links, backlinks, tree and graph, with size limits |
| `src/core/render.ts` | HTML views shared by site and CLI |
| `src/core/lint.ts` | `ghlore lint`: spec checks, secret and PII heuristics |
| `src/worker/app.ts` | Routing, sign-in, the single content-loading function `loadAsViewer` |
| `src/worker/github.ts` | GraphQL content loader ([[0003-whole-lore-in-one-graphql-query]]) and OAuth endpoints |
| `src/worker/session.ts` | KV sessions with sealed tokens |
| `src/cli/` | `serve`, `build`, `lint`, `init` ([[0004-zero-dependency-cli-bundle]]) |

## Request flow (site)
1. `/owner/repo[/tree|blob|raw/ref/.lore/path]` is parsed by `src/worker/repo-url.ts` (mirrors GitHub URL shapes).
2. The viewer is loaded from the session cookie, if any.
3. `loadAsViewer` reads the lore with the viewer's own token, or the public token for anonymous visitors ([[0001-render-with-the-viewers-own-token]]), through a cache keyed by scope.
4. `buildLore` + `renderLoreView` produce HTML; `finalize` adds the security headers.

## Build
- `vite build`: the Worker plus client assets (Cloudflare Vite plugin), with fixed asset names under `/-/assets/`.
- `vite build -c vite.cli.config.ts`: the CLI as a single ESM file.

## Timeline
- 2026-12-07: First version.
