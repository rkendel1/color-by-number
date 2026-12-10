// Builds src/studio (the photo converter the phone app runs in a WebView) into one self-contained HTML page, written as
// a TypeScript string to native/studio.generated.ts. Run it before `feltkit build ios|android`; `npm run build:ios` does.
import { writeFileSync } from "node:fs";
import react from "@vitejs/plugin-react";
import { build } from "vite";

const root = new URL("../", import.meta.url).pathname;
const result = await build({
  root,
  configFile: false,
  logLevel: "warn",
  publicDir: false,
  plugins: [react()],
  define: { "process.env.NODE_ENV": '"production"' },
  build: {
    write: false,
    modulePreload: false,
    cssCodeSplit: false,
    assetsInlineLimit: 100_000_000, // the WebAssembly goes inside the page
    rolldownOptions: { input: `${root}src/studio/main.tsx`, output: { codeSplitting: false } },
  },
});

const output = (Array.isArray(result) ? result[0] : result).output;
const js = output.find((o) => o.type === "chunk" && o.isEntry).code;
const css = output.filter((o) => o.type === "asset" && o.fileName.endsWith(".css")).map((o) => o.source).join("\n");

// Nothing may be fetched or sent: only what is inside the page, and the photo the person picks.
const policy = "default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval' blob: data:; worker-src blob: data:; style-src 'unsafe-inline'; img-src data: blob:; connect-src data: blob:";
const html = [
  "<!doctype html>",
  '<html lang="en"><head><meta charset="utf-8">',
  `<meta http-equiv="Content-Security-Policy" content="${policy}">`,
  '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">',
  // The app draws its own header with the back button.
  `<style>${css}\n.screen{height:auto;min-height:100dvh;padding-top:14px}.screen-head .back,.screen-head .home-link,.screen-head h1{display:none}.screen-head{grid-template-columns:1fr}</style>`,
  '</head><body><div id="root"></div>',
  `<script type="module">${js.replace(/<\/script/gi, "<\\/script")}</script>`,
  "</body></html>",
].join("\n");

writeFileSync(`${root}native/studio.generated.ts`, `// Built by scripts/build-studio.mjs from src/studio. Do not edit.\nexport const STUDIO_HTML: string = ${JSON.stringify(html)};\n`);
console.log(`native/studio.generated.ts: ${(html.length / 1e6).toFixed(1)} MB page`);
