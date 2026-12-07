---
title: Glossary
type: glossary
created: 2026-12-07
updated: 2026-12-07
---

# Glossary

- **Lore**: a repo's `.lore/` folder, the codebase's curated memory. See [[spec]].
- **Page**: a markdown file in `.lore/`. Its slug is the file name without `.md`.
- **Public token**: the server's read-only GitHub token that can see public repos only. Used for anonymous visitors.
- **Scope**: the visibility key on cached lore, `public` or `u/<user id>`. See [[security-model]].
- **Snapshot**: the validated, size-limited list of files read from one `.lore/` at one ref (`src/core/lore.ts`).
- **Viewer**: the signed-in visitor. Their own GitHub user token is used for every read. See [[0001-render-with-the-viewers-own-token]].
- **Wikilink**: `[[slug]]`, `[[slug|label]]` or `[[slug#Heading]]`.
