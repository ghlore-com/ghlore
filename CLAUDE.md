# GhLore: instructions for agents

Read `.lore/index.md` first: it is this repo's memory (architecture, decisions, security model, glossary). Keep `.lore/` current with the ghlore skill (`skills/ghlore/SKILL.md`): update pages instead of duplicating them, date facts, and append to `.lore/log.md`.

## What this is

GhLore renders a repo's `.lore/` folder as a wiki: ghlore.com (a Cloudflare Worker, built with Vite) and `npx ghlore` (a Node CLI). Both share `src/core/`. It also defines the format (`docs/spec.md`) and the agent skill (`skills/ghlore/SKILL.md`). Open source, MIT.

## Commands

```bash
npm run dev        # Vite dev server with the Worker (http://localhost:5173)
npm test           # vitest unit tests
npm run typecheck
npm run check      # typecheck + tests + build; run before every commit
npm run cli        # build and serve .lore/ via the CLI
```

## Code standards

- TypeScript strict, with `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes`. No `any`.
- Expected failures are `Result`s (`src/core/result.ts`); bugs throw.
- Edges are interfaces in `src/worker/ports.ts`, and tests use the fakes in `test/unit/fakes.ts`. No network in tests.
- HTML is built as escaped template strings: every dynamic value goes through `escapeHtml` or a URL builder. No inline `<script>` or `style=` anywhere (CSP: `script-src 'self'; style-src 'self'`).
- New behaviour needs tests. Security-relevant changes need a test that proves the attack fails.

## Security rules (do not regress)

- Repo content is fetched only in `loadAsViewer` / `rawFile` (`src/worker/app.ts`), with the viewer's own token or the public token. Never an installation token, never another user's token.
- Cache keys always include the scope (`public/…` or `u/<id>/…`).
- Markdown: `html: false`, the URL allowlist, images only from `.lore/` (no SVG). See `test/unit/sanitizer.test.ts`.
- Tokens never go to the browser; sessions are sealed in KV.
- The CLI binds 127.0.0.1, checks Host, and never follows symlinks.
- Validate owner/repo/ref/path with `src/core/paths.ts` before use.

## Repo hygiene

- **No PII anywhere**: no personal names, emails, home paths, account names or private repo names in code, docs, tests, lore or commits. Use `acme/widgets`, `example.com`.
- **No secrets**: they go in `wrangler secret put` or `.dev.vars` (gitignored). Run `gitleaks git --redact && gitleaks dir . --redact` before every commit. Never `--no-verify`.
- `.local/` is private scratch space and is gitignored. Never commit it.
- Ask before pushing, deploying, publishing to npm, or touching DNS or GitHub App settings.
