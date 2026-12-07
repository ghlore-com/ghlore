---
title: Zero-dependency CLI bundle
type: decision
status: accepted
tags: [cli, supply-chain]
created: 2026-12-07
updated: 2026-12-07
sources: [vite.cli.config.ts, package.json]
---

# Zero-dependency CLI bundle

The npm package ships `dist/cli/ghlore.mjs` with markdown-it bundled in, plus static assets. It has no runtime `dependencies`, so `npx ghlore` installs nothing else.

## Consequences
- Fewer supply-chain risks for users; updating markdown-it means a new release.

## Timeline
- 2026-12-07: Accepted.
