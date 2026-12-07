# Contributing to GhLore

Thanks for helping. GhLore is small on purpose; keep changes focused.

## Setup

```bash
npm install
npm run dev        # site at http://localhost:5173
npm run check      # typecheck + tests + build: must pass before a PR
npm run cli        # build and serve this repo's own .lore/
```

Start with [`.lore/index.md`](.lore/index.md): it is this project's memory (architecture, decisions, glossary). If your change makes something there untrue, update the lore in the same PR, and append a line to `.lore/log.md`.

## Rules

- **Security first.** Read [SECURITY.md](SECURITY.md) and [docs/threat-model.md](docs/threat-model.md). Changes to rendering, routing, sessions or GitHub access need tests (see `test/unit/sanitizer.test.ts` and `test/unit/authz.test.ts`).
- **No new runtime dependencies** without discussion. The CLI ships with zero.
- **No inline scripts or styles** in any HTML. The CSP forbids them.
- **No personal data** in code, tests, fixtures, lore or commit messages. Use `acme/widgets`-style examples and `example.com` addresses.
- **Never commit secrets.** Run `gitleaks git --redact` before you push.
- The spec ([docs/spec.md](docs/spec.md)) and the skill ([skills/ghlore/SKILL.md](skills/ghlore/SKILL.md)) must agree. Change both together.

## Reporting security issues

Privately, please: see [SECURITY.md](SECURITY.md).
