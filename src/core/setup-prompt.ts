// The prompt behind the homepage's "Copy setup prompt for your agent" button. Plain text, written
// for any coding agent (Claude Code, Codex, Cursor, Gemini CLI, …).

export const SITE_ORIGIN = "https://ghlore.com";
export const SOURCE_REPO = "ghlore-com/ghlore";

export const SETUP_PROMPT = `Set up GhLore for this repository: a committed .lore/ folder that holds this codebase's memory (architecture, decisions, glossary, personas, a log), maintained by agents and owned by the humans who review it. Spec: ${SITE_ORIGIN}/spec

1. Install the GhLore skill. Download ${SITE_ORIGIN}/SKILL.md and save it as .claude/skills/ghlore/SKILL.md in this repo (or in your agent's skills folder; \`npx skills add ${SOURCE_REPO}\` also works). If your agent has no skills support, save it as .lore/SKILL.md instead.
2. Follow the skill to create .lore/: index.md, log.md, architecture.md, glossary.md, plus decisions/ and personas/ where there is something real to record. Build it from the code, docs, README and git history. Record facts, not guesses; date every fact; link pages with [[wikilinks]].
3. Add this line to AGENTS.md (create it if missing; also CLAUDE.md if the repo has one): "Read .lore/index.md at the start of every session. Keep .lore/ current with the ghlore skill: update pages instead of duplicating them, date facts, and append to .lore/log.md."
4. .lore/ is committed and may be public. Never write secrets, credentials, tokens, internal URLs, or personal data (names, emails, customer data) into it.
5. Show me a summary of what you wrote, then commit it as "lore: initial .lore/" once I approve.

Preview it locally with \`npx ghlore\`. Once pushed to GitHub, view it at ${SITE_ORIGIN}/OWNER/REPO.`;
