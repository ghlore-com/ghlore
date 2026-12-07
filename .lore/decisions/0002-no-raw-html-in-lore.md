---
title: No raw HTML in lore
type: decision
status: accepted
tags: [security, rendering]
created: 2026-12-07
updated: 2026-12-07
sources: [src/core/markdown.ts, test/unit/sanitizer.test.ts]
---

# No raw HTML in lore

Lore markdown is rendered with markdown-it's `html: false`: any HTML in a page shows as text. URLs are allowlisted (http, https, mailto, relative), images load only from `.lore/` (never SVG), and pages ship under `script-src 'self'; style-src 'self'`.

## Options considered
- Allow HTML plus a sanitizer (DOMPurify-style): needs a DOM in the Worker and a larger attack surface.
- **Escape all HTML**: the format is markdown, so very little is lost.

## Consequences
- `<details>`, `<kbd>` and similar don't render. That's acceptable for 0.1.
- Table alignment uses classes, not inline styles.

## Timeline
- 2026-12-07: Accepted.
