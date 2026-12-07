// CLI build: one self-contained ESM file (markdown-it bundled in), so the published package has
// zero runtime dependencies. Client assets are copied next to it by scripts/copy-cli-assets.mjs.
import { readFileSync } from "node:fs";
import { defineConfig } from "vite";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };

export default defineConfig({
  publicDir: false,
  define: { __GHLORE_VERSION__: JSON.stringify(pkg.version) },
  ssr: { noExternal: true, target: "node" },
  build: {
    ssr: "src/cli/main.ts",
    outDir: "dist/cli",
    emptyOutDir: true,
    target: "node20",
    minify: false,
    sourcemap: false,
    rollupOptions: {
      output: { entryFileNames: "ghlore.mjs", format: "es", banner: "#!/usr/bin/env node" },
    },
  },
});
