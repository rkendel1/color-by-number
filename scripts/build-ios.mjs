// `npm run build:ios -- [feltkit build ios options]`: the photo converter page, FeltKit's iOS build, then the icon, launch
// screen and permission texts FeltKit has no setting for (docs/feltkit-gaps.md, G13). FeltKit rewrites app.json on every
// build, so they are put back after it; with --compile the native project is regenerated and compiled again so the app carries them.
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = new URL("../", import.meta.url).pathname;
const dir = join(root, ".feltkit/native");
const args = process.argv.slice(2);
// CocoaPods brings its own gems: a Ruby version manager's variables break it.
const env = { ...process.env, LANG: process.env.LANG ?? "en_US.UTF-8" };
for (const key of ["GEM_HOME", "GEM_PATH", "GEM_ROOT", "RUBYOPT", "RUBYLIB", "BUNDLE_GEMFILE"]) delete env[key];
const run = (command, argv, cwd = root) => execFileSync(command, argv, { cwd, stdio: "inherit", env });

const PLUGINS = [
  // The launch screen: the mark on the app's paper color.
  ["expo-splash-screen", { image: "../../assets/brand/splash.png", imageWidth: 200, resizeMode: "contain", backgroundColor: "#f6efe3" }],
  // The app stores its session without Face ID, and never records sound.
  ["expo-secure-store", { faceIDPermission: false }],
  [
    "expo-image-picker",
    {
      cameraPermission: "The camera is used only when you take a photo to turn into a coloring page. The photo stays on this device.",
      photosPermission: "Only the pictures you choose are read, to turn them into coloring pages. They stay on this device.",
      microphonePermission: false,
    },
  ],
];

// A release must carry the policy link the App Store asks for.
if (args.includes("--release") && !/POLICY_URL = "https:\/\//.test(readFileSync(join(root, "shared/links.ts"), "utf8"))) {
  console.error("Add the https address of the privacy and user policy to shared/links.ts before a release build.");
  process.exit(1);
}

run(process.execPath, [join(root, "scripts/build-studio.mjs")]);
run("npx", ["feltkit", "build", "ios", ...args]);

const file = join(dir, "app.json");
const app = JSON.parse(readFileSync(file, "utf8"));
const ours = new Set(PLUGINS.map(([name]) => name));
app.expo.plugins = [...app.expo.plugins.filter((p) => !ours.has(Array.isArray(p) ? p[0] : p)), ...PLUGINS];
app.expo.icon = "../../assets/brand/icon.png";
delete app.expo.splash;
writeFileSync(file, JSON.stringify(app, null, 2) + "\n");
console.log("✓ set icon, launch screen and permission texts in .feltkit/native/app.json");

if (args.includes("--compile")) {
  const mode = args.includes("--release") ? "Release" : "Debug";
  run("npx", ["expo", "prebuild", "--platform", "ios", "--no-install"], dir);
  run("pod", ["install"], join(dir, "ios")); // prebuild starts the folder afresh
  const scheme = readdirSync(join(dir, "ios")).find((f) => f.endsWith(".xcworkspace")).replace(/\.xcworkspace$/, "");
  run("xcodebuild", ["-quiet", "-workspace", `ios/${scheme}.xcworkspace`, "-scheme", scheme, "-configuration", mode, "-sdk", "iphonesimulator", "-destination", "generic/platform=iOS Simulator", "-derivedDataPath", "build/ios", "CODE_SIGNING_ALLOWED=NO", "build"], dir);
  console.log(`✓ rebuilt ${mode} simulator app with them`);
}
