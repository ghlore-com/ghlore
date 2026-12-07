---
title: Whole lore in one GraphQL query
type: decision
status: accepted
tags: [github, performance]
created: 2026-12-07
updated: 2026-12-07
sources: [src/worker/github.ts]
---

# Whole lore in one GraphQL query

An uncached view loads the entire `.lore/` tree, including blob text, with one GraphQL query that nests tree entries six levels deep. Backlinks and the graph need every page anyway.

## Consequences
- One API call per uncached view; refs with slashes work because the expression is `<ref>:.lore`.
- Depth is capped at 6, and limits (2000 files, 512 KiB per page, 16 MiB total) truncate rather than fail.
- GraphQL needs a token even for public repos, so anonymous viewing needs the public token configured.

## Timeline
- 2026-12-07: Accepted.
