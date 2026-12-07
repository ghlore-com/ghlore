# GhLore

**Your codebase's memory, owned by you.** Agents keep a `.lore/` folder in your repo (architecture, decisions, glossary, personas and a log) as linked markdown that you review like code. GhLore renders it.

```
github.com/acme/widgets  →  ghlore.com/acme/widgets
```

Generated wikis guess: they re-derive your code each time, and nobody owns them. Lore remembers: it's curated, dated and committed next to the code.

- **[The `.lore/` spec](docs/spec.md)**: an open, Obsidian-compatible format.
- **[The agent skill](skills/ghlore/SKILL.md)**: teaches Claude Code, Codex, Cursor and others to read lore at session start and keep it current.
- **The site**: [ghlore.com](https://ghlore.com) renders any public repo's lore, and private repos once you sign in and install the GitHub App (read-only).
- **The CLI**: `npx ghlore` renders your lore locally.

## Get started

Open [ghlore.com](https://ghlore.com) and click **Copy setup prompt for your agent**, then paste it into your coding agent. Or install the skill yourself:

```bash
mkdir -p .claude/skills/ghlore && curl -fsSL https://ghlore.com/SKILL.md -o .claude/skills/ghlore/SKILL.md
```

Then ask your agent to "set up lore for this repo".

## CLI

```bash
npx ghlore              # serve ./.lore at http://127.0.0.1:4444 (read-only, loopback only)
npx ghlore build        # write a static site to .lore-site/
npx ghlore lint         # check against the spec: broken links, unindexed pages, likely secrets
npx ghlore init         # create a starter .lore/ (never overwrites)
```

The CLI makes no network requests, and the npm package has no runtime dependencies.

## Private repos

Sign in with GitHub on ghlore.com and install the GhLore app on the repos you choose. It requests **read-only Contents and Metadata**, nothing else. Every read is made with your own GitHub token, so you see exactly what GitHub already lets you see. Tokens stay server-side, encrypted, and are never sent to the browser. GhLore stores no repo content beyond a 60-second per-user cache. See [SECURITY.md](SECURITY.md) and the [threat model](docs/threat-model.md).

## Develop

```bash
npm install
cp .dev.vars.example .dev.vars   # optional: tokens for viewing GitHub repos locally
npm run dev                      # site at http://localhost:5173
npm test                         # unit tests (sanitizer, authorization, CLI, …)
npm run check                    # typecheck + tests + build
npm run cli                      # build, then serve this repo's own .lore/
```

The project is TypeScript on a Cloudflare Worker built with Vite. `src/core/` is the shared renderer, `src/worker/` the site, `src/cli/` the CLI, and `src/client/` the small browser script. This repo dogfoods its own [`.lore/`](.lore/index.md); start there. Deployment: [docs/deploy.md](docs/deploy.md).

## License

[MIT](LICENSE). Contributions welcome: see [CONTRIBUTING.md](CONTRIBUTING.md).
