// Site build: the Worker (via the Cloudflare plugin) plus the client bundle, with fixed output
// names (/-/assets/app.js, /-/assets/app.css) so server-rendered pages can reference them.
import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [cloudflare()],
  environments: {
    client: {
      build: {
        outDir: "dist/client",
        rollupOptions: {
          input: { app: "src/client/main.ts", styles: "src/client/app.css" },
          output: {
            entryFileNames: "-/assets/[name].js",
            chunkFileNames: "-/assets/[name].js",
            assetFileNames: "-/assets/[name][extname]",
          },
        },
      },
    },
  },
});
