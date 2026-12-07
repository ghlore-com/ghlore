---
title: Security model
type: topic
tags: [security]
aliases: [threat model]
created: 2026-12-07
updated: 2026-12-07
sources: [docs/threat-model.md, SECURITY.md]
---

# Security model

Everything in a `.lore/` folder is attacker-controlled, and private repo content must reach only people GitHub already lets read it. The full threat model is `docs/threat-model.md`; this page is the short version agents need while coding. (2026-12-07)

## Rules that must not regress
- **Content is fetched only in `loadAsViewer` and `rawFile`** (`src/worker/app.ts`), with the viewer's own token or the public token. Never an installation token, never another user's token. See [[0001-render-with-the-viewers-own-token]].
- **Cache keys always carry the scope**: `public/…` or `u/<github user id>/…`. The public scope only ever stores results GitHub marks non-private.
- **No raw HTML, no inline script or style** in any page. See [[0002-no-raw-html-in-lore]].
- **Tokens never reach the browser.** The cookie holds a random session id; tokens are AES-GCM sealed in KV, bound to the hashed id.
- **Sign-in uses state + PKCE** and a sealed, 10-minute state cookie. Logout is POST-only with an Origin check.
- **The CLI binds 127.0.0.1 only**, checks the Host header against DNS rebinding, and never follows symlinks.

## Tests that guard this
- `test/unit/sanitizer.test.ts`: XSS and tracking vectors.
- `test/unit/authz.test.ts`: cross-user and anonymous access to private lore must fail.
