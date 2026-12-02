// Typechecks the native screens (native/) against every module they use, including the extra ones in native/native.json.
// FeltKit's own build typecheck maps only react, react-native and expo* to the generated Expo project, so imports of
// react-native-svg or react-native-safe-area-context are unresolved there (docs/feltkit-gaps.md, G8) and have to be
// @ts-ignore'd to let the bundle build. This check sees them, so those ignores hide nothing.
// Needs the generated project: run `npx feltkit build ios` (or `--prepare` plus its npm install) first.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = new URL("../", import.meta.url).pathname;
const dir = join(root, ".feltkit/native");
if (!existsSync(join(dir, "node_modules"))) {
  console.error("No generated native project: run `npx feltkit build ios` first.");
  process.exit(2);
}
const base = JSON.parse(readFileSync(join(dir, "tsconfig.check.json"), "utf8"));
const extra = Object.keys(JSON.parse(readFileSync(join(root, "native/native.json"), "utf8")).dependencies ?? {});
for (const name of extra) base.compilerOptions.paths[name] = [`./node_modules/${name}`];
writeFileSync(join(dir, "tsconfig.full.json"), JSON.stringify(base, null, 2));
try {
  execFileSync(join(dir, "node_modules/.bin/tsc"), ["--noEmit", "-p", "tsconfig.full.json"], { cwd: dir, stdio: "inherit" });
  console.log(`native screens typecheck with ${extra.length} native.json modules resolved: ${extra.join(", ")}`);
} catch {
  process.exit(1);
}
