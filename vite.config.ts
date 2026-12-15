import { cpSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

/** The one-page website (site/) is served by the same server, at /site/, so it never drifts from a second copy. */
function website(): Plugin {
  let out = "";
  return {
    name: "website",
    apply: "build",
    configResolved: (config) => void (out = resolve(config.root, config.build.outDir)),
    closeBundle() {
      const from = resolve("site");
      if (existsSync(from)) cpSync(from, resolve(out, "site"), { recursive: true });
    },
  };
}

export default defineConfig({
  plugins: [react(), website()],
});
