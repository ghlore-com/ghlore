// Starter files for `ghlore init`: the minimum the spec requires, plus the usual core pages,
// each with a front matter skeleton and prompts for what belongs there.

export function starterFiles(today: string): [string, string][] {
  const fm = (title: string, type: string, tags: string[] = []): string =>
    `---\ntitle: ${title}\ntype: ${type}\ntags: [${tags.join(", ")}]\ncreated: ${today}\nupdated: ${today}\n---\n\n`;
  return [
    [
      "index.md",
      `${fm("Lore", "index")}# Lore\n\nTwo or three sentences: what this project is, who it is for, and how it is built.\n\n## Core\n- [[architecture]]: how the system fits together\n- [[glossary]]: terms that mean something specific here\n- [[log]]: what changed in this lore, newest last\n\n## Decisions\n\n## Personas\n`,
    ],
    ["log.md", `${fm("Log", "log")}# Log\n\nAppend-only. One line per change to the lore, newest last.\n\n- ${today}: Created the lore skeleton with \`ghlore init\`.\n`],
    [
      "architecture.md",
      `${fm("Architecture", "architecture")}# Architecture\n\nSummary of how the system fits together: main components, data flow, where it runs.\n\n## Components\n\n## Data flow\n\n## Deploy\n\n## Timeline\n- ${today}: Page created.\n`,
    ],
    ["glossary.md", `${fm("Glossary", "glossary")}# Glossary\n\nTerms with a specific meaning in this codebase. One line each, alphabetical.\n\n`],
    ["decisions/README.md", `${fm("Decisions", "topic", ["decisions"])}# Decisions\n\nOne page per decision, numbered: \`0001-short-name.md\`. Sections: Context, Options considered, Decision, Consequences, Timeline.\n`],
    ["personas/README.md", `${fm("Personas", "topic", ["personas"])}# Personas\n\nOne page per kind of user: who they are (a role, never a real person), what they need, how they use the product.\n`],
  ];
}
