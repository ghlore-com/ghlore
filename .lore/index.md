---
title: GhLore lore
type: index
created: 2026-12-07
updated: 2026-12-07
---

# GhLore lore

GhLore renders a repo's `.lore/` folder (agent-maintained, human-owned memory of a codebase) as a browsable wiki at ghlore.com, and locally with `npx ghlore`. It also defines the [[spec|.lore/ format]] and ships the agent skill that maintains it. TypeScript, a Cloudflare Worker built with Vite, and a zero-dependency Node CLI. MIT licensed.

## Core
- [[architecture]]: modules, request flow, how site and CLI share the renderer
- [[security-model]]: threats, defences and the authorization rules
- [[glossary]]: lore, snapshot, viewer token, public token…
- [[spec]]: where the format is defined and how it changes
- [[log]]: changes to this lore

## Decisions
- [[0001-render-with-the-viewers-own-token]]: GitHub enforces access, not us (accepted)
- [[0002-no-raw-html-in-lore]]: markdown-it with html off, plus a strict CSP (accepted)
- [[0003-whole-lore-in-one-graphql-query]]: one API call per uncached view (accepted)
- [[0004-zero-dependency-cli-bundle]]: the npm package ships one file (accepted)

## Personas
- [[repo-maintainer]]: owns a repo and reviews its lore
- [[coding-agent]]: reads lore at session start, keeps it current
- [[lore-reader]]: a newcomer browsing a repo's lore on ghlore.com
