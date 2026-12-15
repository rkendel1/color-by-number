// App Store screenshots, step 1: the REAL iOS screens (native/App.tsx rendered with react-native-web, the same browser
// host as scripts/print-flow), seeded with coloring progress, captured at the App Store's device sizes.
//
// Run: node --import tsx scripts/appstore/capture.mts      Writes .feltkit/appstore/raw/<device>/<scene>.png and scenes.json
// Then: node --import tsx scripts/appstore/compose.mts     Frames them with captions into appstore/screenshots/
//
// Needs the generated native project (`npm run build:ios`, or `npm run build:studio && npx feltkit build ios`); installs
// react-native-web into .feltkit/print-flow on first run, as the print flow does. Nothing is faked on screen: every pixel
// inside the phone is the app. The only harness-side change is the safe area (status bar and home indicator), which a
// browser does not have: the screen is captured at the size iOS leaves the app, and compose.mts draws the status bar.
import { execSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createRequire } from "node:module";
import type { Page } from "playwright";
import jpeg from "jpeg-js";
import { startDev } from "@feltdb/feltkit/server";
import { bundle } from "../print-flow/bundle.mts";
import { converted } from "../../tests/conversion/helpers.ts";
import { fixture } from "../../src/conversion/fixtures/synthetic.ts";
import { buildUserRecord } from "../../src/pictures/userPictures.ts";
import { loadPage } from "../../src/pictures/index.ts";
import type { ColoringPage } from "../../src/engine/types.ts";
import { DEVICES, type Device } from "./devices.ts";

const { chromium } = createRequire(import.meta.url)("playwright") as typeof import("playwright");
const ROOT = new URL("../../", import.meta.url).pathname;
const WORK = join(ROOT, ".feltkit/print-flow");
const OUT = join(ROOT, ".feltkit/appstore/raw");
const DEV_PORT = Number(process.env.PORT ?? 4288);
const HARNESS_PORT = DEV_PORT + 2;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

if (!existsSync(join(ROOT, ".feltkit/native/node_modules"))) throw new Error("No generated native project: run `npm run build:ios` first.");
if (!existsSync(join(WORK, "node_modules/react-native-web"))) {
  mkdirSync(WORK, { recursive: true });
  writeFileSync(join(WORK, "package.json"), '{"name":"print-flow-harness","private":true}\n');
  execSync("npm install --no-audit --no-fund --legacy-peer-deps react-native-web@0.21 react-dom@19.3.0", { cwd: WORK, stdio: "inherit" });
}
await bundle(join(WORK, "app.js"));

// ---------------------------------------------------------------- the person's own picture, made from a "photo"
// The repository has no real photographs (docs/conversion: synthetic pictures only), so the photo is the synthetic
// "flowers" image, converted by the real converter. compose.mts shows the same image as the "before".
const result = await converted("flowers", "simple");
const OWN = "u_garden";
const ownRecord = buildUserRecord({ id: OWN, title: "Garden flowers", result, original: null, crop: { preset: "whole", zoom: 1, cx: 0.5, cy: 0.5, x: 0, y: 0, width: 1, height: 1 }, createdAt: "2026-12-14T09:00:00Z" });
const photo = (() => {
  const src = fixture("flowers").image;
  const [W, H] = [1200, 900];
  const data = Buffer.alloc(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = ((Math.floor((y * src.height) / H) * src.width + Math.floor((x * src.width) / W)) * 4) as number;
      data.set([src.data[i]!, src.data[i + 1]!, src.data[i + 2]!, 255], (y * W + x) * 4);
    }
  return jpeg.encode({ width: W, height: H, data }, 92).data as Buffer;
})();
mkdirSync(join(ROOT, ".feltkit/appstore"), { recursive: true });
writeFileSync(join(ROOT, ".feltkit/appstore/photo.jpg"), photo);

// ---------------------------------------------------------------- progress, as the app saves it
type Regions = Array<{ id: number; paletteId: number }>;
/** Every region of the given colors, plus a share of the next one (in reading order), as a person part-way through. */
function partial(regions: Regions, colors: number[], next: number | null, share: number): number[] {
  const done = regions.filter((r) => colors.includes(r.paletteId)).map((r) => r.id);
  const more = next === null ? [] : regions.filter((r) => r.paletteId === next);
  return [...done, ...more.slice(0, Math.round(more.length * share)).map((r) => r.id)];
}
const all = (regions: Regions) => regions.map((r) => r.id);
const page = (id: string) => loadPage(id) as ColoringPage;
function progress(pageId: string, filled: number[], selected: number | null, complete = false) {
  return { path: `/doc/progress-${pageId}.json`, text: JSON.stringify({ v: 1, pageId, filled, selectedColorId: selected, undo: [], redo: [], completedAt: complete ? "2026-12-14T10:00:00Z" : null, updatedAt: "2026-12-14T10:00:00Z" }) };
}
const ownFiles = (filled: number[], selected: number | null, complete = false) => [
  { path: `/doc/pictures/${OWN}.json`, text: JSON.stringify({ ...ownRecord, source: { type: "image/jpeg", data: "" } }) },
  { path: `/doc/pictures/${OWN}.original`, url: "/fixture/photo.jpg" },
  progress(OWN, filled, selected, complete),
];
const prefs = (p: object) => ({ path: "/doc/preferences.json", text: JSON.stringify({ welcomed: true, ...p }) });
const ownRegions = result.document.regions as Regions;

// A library someone has been enjoying: two finished, two under way, two new, and their own photo picture.
const library = [
  ...ownFiles(all(ownRegions), null, true),
  progress("cottage-garden", all(page("cottage-garden").regions), null, true),
  progress("botanical-vase", all(page("botanical-vase").regions), null, true),
  progress("cozy-cat", partial(page("cozy-cat").regions, [1, 2, 3, 4, 6], 5, 0.5), 5),
  progress("mountain-lake", partial(page("mountain-lake").regions, [1, 2, 3], 4, 0.4), 4),
  prefs({}),
];

interface Scene {
  name: string;
  files: Array<{ path: string; text?: string; url?: string }>;
  /** Drives the app from the picture grid to the screen to capture. */
  go?(page: Page, device: Device): Promise<void>;
}
const open = (title: string) => async (p: Page) => {
  await p.getByText(title, { exact: true }).first().click();
  await sleep(1200);
};
const SCENES: Scene[] = [
  { name: "library", files: library },
  {
    name: "coloring",
    files: [progress("cozy-cat", partial(page("cozy-cat").regions, [1, 2, 3, 4, 6, 9], 5, 0.45), 5), prefs({})],
    go: open("Sleepy cat"),
  },
  {
    name: "finished",
    files: [progress("balloon-village", all(page("balloon-village").regions), null, true), prefs({})],
    go: open("Balloon over the village"),
  },
  {
    name: "photo",
    files: [...ownFiles(partial(ownRegions, [1, 2, 3, 5], 4, 0.5), 4), prefs({})],
    go: open("Garden flowers"),
  },
  {
    name: "mono",
    files: [progress("mountain-lake", partial(page("mountain-lake").regions, [1, 2, 3, 4, 5, 6, 7, 9, 10], 12, 0.5), 12), prefs({ mono: true })],
    go: open("Mountain lake"),
  },
  {
    name: "layers",
    files: [progress("botanical-vase", all(page("botanical-vase").regions), null, true), prefs({})],
    go: async (p) => {
      await open("Flowers in a vase")(p);
      await p.getByRole("button", { name: "View one number at a time, or send to Procreate" }).first().click();
      await sleep(600);
      await p.getByText("Build up", { exact: true }).first().click();
      await sleep(300);
      await p.getByRole("radio", { name: /^Number 8,/ }).first().click();
      await sleep(900);
    },
  },
  { name: "friend", files: [prefs({})], go: (p) => friendGame(p) },
  {
    name: "rosette",
    files: [progress("rosette", partial(page("rosette").regions, [1, 2, 3, 5, 7], 4, 0.6), 4), prefs({})],
    go: open("Rosette"),
  },
];

// ---------------------------------------------------------------- a game with a friend, played for real
// The person on the phone (the dev user Ada) starts a game in the iOS screens; the friend, "Maya", opens the link in the
// web app in another browser, with no account, as a friend would. Turns are colored through the web app's own board
// (?debug exposes it, as in scripts/e2e-friends.mts) and every turn is checked by the real server. The phone is shown
// when Maya's turn has come back to it.
const FRIEND_PICTURE = "Sleepy cat";
async function colorRegions(page: Page, n: number): Promise<number> {
  return page.evaluate(async (n) => {
    const { session, controller } = (window as any).__game;
    let done = 0;
    const canvas = document.querySelector("canvas")!;
    const box = canvas.getBoundingClientRect();
    for (const r of session.page.regions) {
      if (done >= n) break;
      if (session.isFilled(r.id)) continue;
      controller.zoomToRegion(r.id);
      await new Promise((res) => setTimeout(res, 380));
      session.selectColor(r.paletteId);
      const vp = controller.viewport;
      const x = box.left + r.labelPosition.x * vp.scale + vp.tx;
      const y = box.top + r.labelPosition.y * vp.scale + vp.ty;
      for (const type of ["pointerdown", "pointerup"]) canvas.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, pointerId: 1, pointerType: "touch", isPrimary: true, bubbles: true }));
      await new Promise((res) => setTimeout(res, 30));
      if (session.isFilled(r.id)) done++;
    }
    return done;
  }, n);
}
async function friendGame(app: Page) {
  await app.evaluate(() => {
    (navigator as any).share = async (d: { url?: string; text?: string }) => void ((window as any).__shared = d);
  });
  await app.getByRole("tab", { name: "With a friend" }).click();
  await app.getByText(/^Continue as Ada/).first().click();
  await app.getByText("Start a game", { exact: true }).first().click();
  await sleep(500);
  await app.getByRole("button", { name: `Start a game on ${FRIEND_PICTURE}` }).first().click();
  await app.waitForFunction(() => (window as any).__shared, undefined, { timeout: 20_000 });
  const shared = await app.evaluate(() => (window as any).__shared as { url?: string; message?: string; text?: string });
  const link = (shared.url ?? /https?:\/\/\S+/.exec(shared.message ?? shared.text ?? "")?.[0])!;
  await sleep(1500);

  const ctx = () => browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  const friend = await (await ctx()).newPage();
  await friend.goto(link.replace(/^https?:\/\/[^/]+/, BASE));
  await friend.waitForSelector('[data-testid="friends-join"]');
  await friend.type('[data-testid="join-name"]', "Maya");
  await friend.click('[data-testid="join-go"]');
  await friend.waitForSelector('[data-testid="game"]', { timeout: 15_000 });
  const hash = new URL(friend.url()).hash;
  await friend.goto(`${BASE}/?debug${hash}`);
  await friend.waitForSelector('[data-testid="game"]');

  const host = await (await ctx()).newPage();
  await host.goto(`${BASE}/?debug#/`);
  await host.click('[data-testid="home-friends"]');
  await host.click('[data-testid="dev-ada"]');
  await host.waitForSelector('[data-testid="friends-new"]');
  await host.goto(`${BASE}/?debug${hash}`);
  await host.waitForSelector('[data-testid="game"]');

  // Ada, Maya, Ada, Maya: the phone then has the next turn.
  for (const [who, other] of [[host, friend], [friend, host], [host, friend], [friend, host]] as const) {
    await who.waitForSelector('[data-testid="game"][data-your-turn="true"]', { timeout: 15_000 });
    await colorRegions(who, 10);
    await who.click('[data-testid="turn-send"]');
    await other.waitForSelector('[data-testid="game"][data-your-turn="true"]', { timeout: 15_000 });
  }
  await host.context().close();
  await friend.context().close();
  await app.getByText("Your turn", { exact: true }).first().waitFor({ timeout: 20_000 });
  await sleep(800);
}

// ---------------------------------------------------------------- server and harness (as in scripts/print-flow/run.mts)
rmSync(join(ROOT, ".feltkit/development"), { recursive: true, force: true });
const dev = await startDev({ projectDir: ROOT, port: DEV_PORT, logger: { info() {}, warn() {}, error: (...a: unknown[]) => console.error(...a), debug() {} } as never });
const BASE = `http://localhost:${DEV_PORT}`;
for (let i = 0; i < 100; i++) {
  try {
    if ((await fetch(`${BASE}/`)).ok) break;
  } catch {}
  await sleep(300);
}
let current: Scene["files"] = [];
const HTML = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Color Anything</title>
<style>html,body,#root{height:100%;margin:0}body{background:#f6efe3;font-family:-apple-system,"SF Pro Text","Inter",system-ui,sans-serif}#root{display:flex}</style></head>
<body><div id="root"></div><script>window.__PLATFORM_OS="ios"</script><script type="module" src="/app.js"></script></body></html>`;
const harness = createServer(async (req, res) => {
  const url = new URL(req.url!, `http://localhost:${HARNESS_PORT}`);
  if (url.pathname === "/") return res.writeHead(200, { "content-type": "text/html" }).end(HTML);
  if (url.pathname === "/app.js") return res.writeHead(200, { "content-type": "text/javascript" }).end(await readFile(join(WORK, "app.js")));
  if (url.pathname === "/fixture/files.json") return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(current));
  if (url.pathname === "/fixture/photo.jpg") return res.writeHead(200, { "content-type": "image/jpeg" }).end(photo);
  const upstream = await fetch(`${BASE}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, body: req.method === "GET" || req.method === "HEAD" ? undefined : (req as unknown as BodyInit), duplex: "half" } as RequestInit);
  res.writeHead(upstream.status, Object.fromEntries([...upstream.headers].filter(([k]) => !["content-encoding", "content-length", "transfer-encoding"].includes(k))));
  if (!upstream.body) return res.end();
  for await (const chunk of upstream.body as unknown as AsyncIterable<Uint8Array>) res.write(chunk);
  res.end();
});
await new Promise<void>((r) => harness.listen(HARNESS_PORT, "127.0.0.1", r));

// ---------------------------------------------------------------- capture
const browser = await chromium.launch();
const errors: string[] = [];
const only = process.env.SCENES?.split(",");
const onlyDevices = process.env.DEVICES?.split(",");
try {
  for (const device of DEVICES.filter((d) => !onlyDevices || onlyDevices.includes(d.id))) {
    mkdirSync(join(OUT, device.id), { recursive: true });
    for (const scene of SCENES.filter((s) => !only || only.includes(s.name))) {
      current = scene.files;
      const context = await browser.newContext({ viewport: { width: device.app.width, height: device.app.height }, deviceScaleFactor: device.scale, isMobile: true, hasTouch: true });
      const p = await context.newPage();
      p.on("pageerror", (e) => errors.push(`${device.id}/${scene.name}: ${e.message}`));
      p.on("dialog", (d) => void d.dismiss());
      await p.goto(`http://localhost:${HARNESS_PORT}/`);
      await p.waitForFunction(() => (window as unknown as { __ready?: boolean }).__ready === true, undefined, { timeout: 30_000 });
      await sleep(1200);
      await scene.go?.(p, device);
      await sleep(600);
      await p.screenshot({ path: join(OUT, device.id, `${scene.name}.png`) });
      console.log(`${device.id}/${scene.name}.png`);
      await context.close();
    }
  }
} finally {
  console.log(errors.length ? `page errors:\n${errors.join("\n")}` : "no page errors");
  await browser.close();
  harness.close();
  await dev.stop?.();
}
process.exit(errors.length ? 1 : 0);
