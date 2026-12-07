// Copies the built client assets next to the CLI bundle and marks the CLI executable.
import { chmodSync, copyFileSync, mkdirSync } from "node:fs";

mkdirSync("dist/cli/assets", { recursive: true });
copyFileSync("dist/client/-/assets/app.js", "dist/cli/assets/app.js");
copyFileSync("dist/client/-/assets/styles.css", "dist/cli/assets/styles.css");
copyFileSync("public/favicon.svg", "dist/cli/assets/favicon.svg");
chmodSync("dist/cli/ghlore.mjs", 0o755);
console.log("copied client assets to dist/cli/assets");
