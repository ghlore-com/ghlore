---
title: The .lore/ spec
type: topic
tags: [spec]
created: 2026-12-07
updated: 2026-12-07
sources: [docs/spec.md, skills/ghlore/SKILL.md]
---

# The .lore/ spec

The format is defined in [docs/spec.md](../docs/spec.md) and served at ghlore.com/spec. The agent skill in [skills/ghlore/SKILL.md](../skills/ghlore/SKILL.md) is the operational version. Keep the two consistent: a change to one needs a matching change to the other, and a bump of the spec version when it is user-visible. (2026-12-07)

## Facts
- Version 0.1. Only `index.md` and `log.md` are required. (2026-12-07)
- Wikilinks resolve in this order: same folder, path from the root, file name (shortest path wins), then alias or title. Implemented in `src/core/lore.ts`. (2026-12-07)
