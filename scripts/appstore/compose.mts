// App Store screenshots, step 2: frames each captured screen (scripts/appstore/capture.mts) in a device with its caption
// from appstore/screenshots.json, at the exact pixel size App Store Connect asks for.
//
// Run: node --import tsx scripts/appstore/compose.mts
// Writes appstore/screenshots/<size>/NN-<scene>.png (opaque PNG, sRGB, exact pixel size), appstore/screenshots/overview.png,
// the landscape promotional images in appstore/promo/, the press kit and the website's images.
//
// Each size is laid out once per shape of screen, on a stage of fixed width (1320 px for phones, 2064 px for the rest),
// and the stage is scaled to the size's exact pixels, so every size of one shape looks the same.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import { PNG } from "pngjs";
import { DEVICES, TARGETS, type Device, type Target } from "./devices.ts";

const { chromium } = createRequire(import.meta.url)("playwright") as typeof import("playwright");
const ROOT = new URL("../../", import.meta.url).pathname;
const RAW = join(ROOT, ".feltkit/appstore/raw");
const OUT = join(ROOT, "appstore/screenshots");
const copy = JSON.parse(readFileSync(join(ROOT, "appstore/screenshots.json"), "utf8")) as {
  screens: Array<{ scene: string; headline: string; sub: string; background: string; overlay?: "photo" | "notification" }>;
};
const b64 = (path: string) => readFileSync(path).toString("base64");
const icon = b64(join(ROOT, "assets/brand/icon.png"));
const photo = b64(join(ROOT, ".feltkit/appstore/photo.jpg"));
const mark = readFileSync(join(ROOT, "assets/brand/mark.svg"), "utf8");
const petal = /<path d="([^"]+)"/.exec(mark)![1]!;

/** The colour of the screenshot's top and bottom rows: the status bar and home indicator sit on them. */
function edges(file: string): { top: string; bottom: string } {
  const png = PNG.sync.read(readFileSync(file));
  const at = (y: number) => {
    const i = (y * png.width + 4) * 4;
    return `rgb(${png.data[i]},${png.data[i + 1]},${png.data[i + 2]})`;
  };
  return { top: at(1), bottom: at(png.height - 2) };
}

const STATUS_ICONS = `<svg viewBox="0 0 78 14" height="100%"><g fill="currentColor">
<rect x="0" y="9" width="3.2" height="4.5" rx="1"/><rect x="5" y="6.5" width="3.2" height="7" rx="1"/><rect x="10" y="4" width="3.2" height="9.5" rx="1"/><rect x="15" y="1.2" width="3.2" height="12.3" rx="1"/>
<path d="M31 3.2c2.9 0 5.5 1.1 7.5 3l-1.4 1.5A8.6 8.6 0 0 0 31 5.3c-2.3 0-4.4.9-6 2.4l-1.5-1.5c2-1.9 4.6-3 7.5-3Zm0 4c1.8 0 3.4.7 4.6 1.8L34.2 10.5A4.4 4.4 0 0 0 31 9.2c-1.2 0-2.4.5-3.2 1.3l-1.4-1.5A6.5 6.5 0 0 1 31 7.2Zm0 4 1.8 1.9-1.8 1.8-1.8-1.8L31 11.2Z"/>
<rect x="45" y="1.5" width="25" height="12" rx="3.6" fill="none" stroke="currentColor" stroke-opacity=".4" stroke-width="1"/><rect x="47" y="3.5" width="21" height="8" rx="2.2"/><path d="M71.5 5.6v3.8c.8-.3 1.3-1 1.3-1.9s-.5-1.6-1.3-1.9Z" fill-opacity=".45"/></g></svg>`;

/** A screenshot with its caption at `target`'s size; or, with no target, the device alone on a transparent page (press kit). */
function html(device: Device, s: (typeof copy.screens)[number], target?: Target): string {
  const bare = !target;
  const { screen: S } = device;
  const phone = device.kind === "phone";
  const ipad = device.id.startsWith("ipad");
  const shot = join(RAW, device.id, `${s.scene}.png`);
  const edge = edges(shot);
  // Sizes in stage pixels. The screen is drawn at `k` stage pixels per point.
  const pad = phone ? 92 : 150;
  const head = phone ? 112 : 132;
  const sub = phone ? 46 : 54;
  const textTop = 150;
  const deviceTop = phone ? 690 : 640;
  const bezel = phone ? 26 : 30;
  const stageWidth = phone ? 1320 : 2064;
  const stage = target ? { width: stageWidth, height: Math.ceil((stageWidth * target.height) / target.width) } : { width: 0, height: 0 };
  // As wide as the margins allow, but never taller than the space under the caption (the device ends `bottom` px from the foot).
  const bottom = phone ? 0 : 70;
  const fit = Math.min((stage.width - 2 * (phone ? 150 : 230) - 2 * bezel) / S.width, (stage.height - deviceTop - bottom - 2 * bezel) / S.height);
  const k = bare ? device.scale : fit;
  const sw = S.width * k;
  const sh = S.height * k;
  const margin = 120;
  // The stage: the layout size, or just the device with room for its shadow. The page is the target's exact pixels.
  const O = bare ? { width: sw + 2 * bezel + 2 * margin, height: sh + 2 * bezel + 2 * margin } : stage;
  const page = target ? { width: target.width, height: target.height, scale: target.width / stage.width } : { ...O, scale: 1 };
  const r = device.corner * k;
  const overlay = bare
    ? ""
    : s.overlay === "photo"
      ? `<div class="photo" style="left:${phone ? 44 : 120}px;top:${deviceTop + (phone ? 330 : 150)}px;width:${phone ? 470 : 600}px"><img src="data:image/jpeg;base64,${photo}"><span>Your photo</span></div>
         <svg class="arrow" style="left:${phone ? 360 : 560}px;top:${deviceTop + (phone ? 720 : 610)}px;width:${phone ? 190 : 230}px" viewBox="0 0 120 80"><path d="M6 8C30 60 70 70 104 58" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round"/><path d="M88 44l18 14-20 10" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/></svg>`
      : s.overlay === "notification"
        ? `<div class="note" style="left:${(O.width - Math.min(sw - 28 * k, 420 * k)) / 2}px;width:${Math.min(sw - 28 * k, 420 * k)}px;top:${deviceTop + bezel + (device.safe.top + 6) * k}px;--k:${k}">
             <img src="data:image/png;base64,${icon}"><div><div class="nt"><b>Your turn in Sleepy cat</b><i>now</i></div><div>Maya finished their turn.</div></div></div>`
        : "";
  return `<!doctype html><html><head><meta charset="utf-8"><style>
*{box-sizing:border-box}html,body{margin:0}
body{width:${page.width}px;height:${page.height}px;overflow:hidden;background:${bare ? "transparent" : s.background}}
.stage{width:${O.width}px;height:${O.height}px;overflow:hidden;position:relative;transform:scale(${page.scale});transform-origin:0 0;font-family:"Inter Display","Inter",sans-serif;color:#fff;-webkit-font-smoothing:antialiased}
.glow{position:absolute;inset:0;background:radial-gradient(120% 70% at 50% 0%,rgba(255,255,255,.16),rgba(255,255,255,0) 60%),linear-gradient(180deg,rgba(0,0,0,0) 55%,rgba(0,0,0,.18))}
.petals{position:absolute;opacity:.10}
h1{position:absolute;left:${pad}px;right:${pad}px;top:${textTop}px;margin:0;font-weight:800;font-size:${head}px;line-height:1.04;letter-spacing:-.025em;text-align:center;white-space:pre-line}
p{position:absolute;left:${pad + (phone ? 40 : 160)}px;right:${pad + (phone ? 40 : 160)}px;top:${textTop + head * 2.08 + (phone ? 40 : 44)}px;margin:0;font-family:Inter,sans-serif;font-weight:500;font-size:${sub}px;line-height:1.3;text-align:center;opacity:.9}
.device{position:absolute;left:${(O.width - sw) / 2 - bezel}px;top:${bare ? margin : deviceTop}px;width:${sw + 2 * bezel}px;height:${sh + 2 * bezel}px;border-radius:${r + bezel}px;background:#1b1714;padding:${bezel}px;
  box-shadow:0 0 0 ${phone ? 5 : 6}px #4a423c inset,0 ${bare ? 30 : 60}px ${bare ? 80 : 120}px rgba(20,10,0,${bare ? 0.3 : 0.45}),0 18px 40px rgba(20,10,0,.25)}
.screen{position:relative;width:${sw}px;height:${sh}px;border-radius:${r}px;overflow:hidden;background:${edge.top}}
.status{height:${device.safe.top * k}px;background:${edge.top};color:#1b1714;display:flex;align-items:center;justify-content:space-between;padding:0 ${(phone ? 34 : 22) * k}px 0 ${(phone ? 52 : 22) * k}px;font-family:Inter,sans-serif;font-weight:600;font-size:${(phone ? 17 : 13) * k}px}
.status .icons{height:${(phone ? 13 : 11) * k}px;display:flex}
.island{position:absolute;left:50%;top:${11 * k}px;width:${125 * k}px;height:${37 * k}px;margin-left:${-62.5 * k}px;border-radius:${20 * k}px;background:#000}
.app{display:block;width:${sw}px;height:${device.app.height * k}px}
.home{height:${device.safe.bottom * k}px;background:${edge.bottom};position:relative}
.home:after{content:"";position:absolute;left:50%;bottom:${8 * k}px;width:${(phone ? 140 : 320) * k}px;height:${5 * k}px;margin-left:${(phone ? -70 : -160) * k}px;border-radius:${3 * k}px;background:#1b1714}
.photo{position:absolute;background:#fff;padding:${phone ? 18 : 22}px ${phone ? 18 : 22}px ${phone ? 70 : 86}px;border-radius:14px;transform:rotate(-7deg);box-shadow:0 30px 70px rgba(0,0,0,.35);z-index:3}
.photo img{display:block;width:100%;border-radius:4px}.photo span{position:absolute;left:0;right:0;bottom:${phone ? 18 : 24}px;text-align:center;color:#3f342c;font:600 ${phone ? 34 : 42}px Inter,sans-serif}
.arrow{position:absolute;z-index:4;filter:drop-shadow(0 6px 12px rgba(0,0,0,.25))}
.note{position:absolute;z-index:3;display:flex;gap:calc(12px * var(--k));align-items:center;padding:calc(13px * var(--k)) calc(15px * var(--k));border-radius:calc(22px * var(--k));
  background:rgba(250,247,242,.96);box-shadow:0 calc(10px * var(--k)) calc(30px * var(--k)) rgba(0,0,0,.28);color:#1b1714;font:400 calc(15px * var(--k))/1.3 Inter,sans-serif}
.note img{width:calc(38px * var(--k));height:calc(38px * var(--k));border-radius:calc(9px * var(--k))}.note>div{flex:1}.nt{display:flex;justify-content:space-between}.nt i{font-style:normal;color:#8a8580}
${bare ? ".glow,.petals,h1,p{display:none}" : ""}
</style></head><body><div class="stage"><div class="glow"></div>
<svg class="petals" style="right:${-O.width * 0.22}px;bottom:${-O.width * 0.18}px;width:${O.width * 0.95}px" viewBox="-420 -420 840 840">${[0, 72, 144, 216, 288].map((a) => `<path d="${petal}" transform="rotate(${a})" fill="#fff"/>`).join("")}</svg>
<h1>${s.headline}</h1><p>${s.sub}</p>
<div class="device"><div class="screen">
  <div class="status"><span>9:41${!ipad ? "" : `<span style="margin-left:${8 * k}px;font-weight:500">Tue Dec 15</span>`}</span><span class="icons">${STATUS_ICONS}</span></div>
  ${phone ? '<div class="island"></div>' : ""}
  <img class="app" src="data:image/png;base64,${b64(shot)}">
  <div class="home"></div>
</div></div>${overlay}</div></body></html>`;
}

rmSync(OUT, { recursive: true, force: true });
const KIT = join(ROOT, "appstore/media-kit");
const browser = await chromium.launch();
const written: Record<string, string[]> = {};
for (const target of TARGETS) {
  const device = DEVICES.find((d) => d.id === target.capture)!;
  mkdirSync(join(OUT, target.id), { recursive: true });
  const page = await browser.newPage({ viewport: { width: target.width, height: target.height }, deviceScaleFactor: 1 });
  for (const [i, s] of copy.screens.entries()) {
    await page.setContent(html(device, s, target));
    await page.evaluate(() => document.fonts.ready);
    const file = join(target.id, `${String(i + 1).padStart(2, "0")}-${s.scene}.png`);
    await page.screenshot({ path: join(OUT, file), omitBackground: false });
    const png = PNG.sync.read(readFileSync(join(OUT, file)));
    if (png.width !== target.width || png.height !== target.height) throw new Error(`${file} is ${png.width} × ${png.height}, not ${target.width} × ${target.height}`);
    (written[target.id] ??= []).push(file);
  }
  console.log(`${target.id}: ${copy.screens.length} × ${target.width} × ${target.height}`);
  await page.close();
}
// One sheet to review the whole set at a glance (not for upload).
const sheet = await browser.newPage({ viewport: { width: 2400, height: 800 }, deviceScaleFactor: 1 });
const row = (id: string, h: number) => `<div class="row">${written[id]!.map((f) => `<img style="height:${h}px" src="data:image/png;base64,${b64(join(OUT, f))}">`).join("")}</div>`;
await sheet.setContent(`<style>body{margin:0;padding:40px;background:#efe6d6;font:600 28px Inter,sans-serif;color:#3f342c}.row{display:flex;gap:20px;margin:14px 0 40px}img{border-radius:12px;box-shadow:0 8px 20px rgba(0,0,0,.15)}</style>
${TARGETS.filter((t) => ["iphone-6.3-1206x2622", "iphone-2007x2853", "ipad-13-2064x2752"].includes(t.id)).map((t) => `<div>${t.slot}, ${t.width} × ${t.height} (the other size for this slot looks the same)</div>${row(t.id, 330)}`).join("")}`);
await sheet.evaluate(() => document.fonts.ready);
await sheet.screenshot({ path: join(OUT, "overview.png"), fullPage: true });

// ---------------------------------------------------------------- media kit (press and website, not for upload)
rmSync(KIT, { recursive: true, force: true });
mkdirSync(join(KIT, "devices"), { recursive: true });
mkdirSync(join(KIT, "logo"), { recursive: true });
const kit = await browser.newPage({ viewport: { width: 2400, height: 3400 }, deviceScaleFactor: 1 });
const renders: Record<string, string> = {};
for (const [id, scenes] of [["iphone-6.9", ["coloring", "photo", "friend", "library", "mono", "layers", "rosette"]], ["ipad-13", ["coloring", "rosette"]]] as const) {
  const device = DEVICES.find((d) => d.id === id)!;
  for (const scene of scenes) {
    await kit.setContent(html(device, copy.screens.find((c) => c.scene === scene)!));
    const file = join("devices", `${id.split("-")[0]}-${scene}.png`);
    await kit.locator(".stage").screenshot({ path: join(KIT, file), omitBackground: true });
    renders[`${id}/${scene}`] = file;
    console.log(`media-kit/${file}`);
  }
}
// The mark and the wordmark, from assets/brand/mark.svg (the same mark as the app icon).
const INK = "#3f342c";
const markSvg = (size: number) => mark.replace("<svg ", `<svg width="${size}" height="${size}" `);
const lockup = (color: string) => `<div style="display:inline-flex;align-items:center;gap:36px;padding:40px">${markSvg(260)}<span style="font:800 150px/1 'Inter Display',Inter,sans-serif;letter-spacing:-.03em;color:${color}">Color Anything</span></div>`;
for (const [file, body] of [
  ["logo/mark-2048.png", `<div style="display:inline-block">${markSvg(2048)}</div>`],
  ["logo/lockup-ink.png", lockup(INK)],
  ["logo/lockup-white.png", lockup("#ffffff")],
] as const) {
  await kit.setContent(`<style>html,body{margin:0;background:transparent}</style><div id="x" style="display:inline-block">${body}</div>`);
  await kit.evaluate(() => document.fonts.ready);
  await kit.locator("#x").screenshot({ path: join(KIT, file), omitBackground: true });
  console.log(`media-kit/${file}`);
}
writeFileSync(join(KIT, "logo/mark.svg"), mark);
writeFileSync(join(KIT, "logo/app-icon-1024.png"), readFileSync(join(ROOT, "assets/brand/icon.png")));
// The hero: one layout, rendered at 1200 × 630 (social card) and 2400 × 1260 (press, website).
const img = (f: string, style: string) => `<img src="data:image/png;base64,${b64(join(KIT, f))}" style="position:absolute;${style}">`;
const hero = `<!doctype html><meta charset="utf-8"><style>html,body{margin:0}body{width:1200px;height:630px;overflow:hidden;position:relative;background:#f6efe3;font-family:'Inter Display',Inter,sans-serif;color:${INK}}
.bg{position:absolute;right:-120px;top:-60px;width:760px;height:760px;border-radius:50%;background:radial-gradient(circle,#2f6f6b 0,#2f6f6b 60%,rgba(47,111,107,0) 61%)}
.t{position:absolute;left:72px;top:150px;width:500px}.brand{display:flex;align-items:center;gap:16px;font:800 34px/1 'Inter Display';letter-spacing:-.02em}
h1{margin:34px 0 18px;font:800 54px/1.04 'Inter Display';letter-spacing:-.03em}p{margin:0;font:500 22px/1.4 Inter;color:#6f6255}
.tags{margin-top:28px;display:flex;gap:10px}.tags span{font:600 15px Inter;padding:8px 14px;border-radius:99px;background:#fffdf8;border:1px solid #e6dccd}</style>
<div class="bg"></div>
${img(renders["iphone-6.9/photo"]!, "height:560px;left:625px;top:120px;transform:rotate(-8deg)")}
${img(renders["iphone-6.9/rosette"]!, "height:560px;left:900px;top:130px;transform:rotate(8deg)")}
${img(renders["iphone-6.9/coloring"]!, "height:640px;left:750px;top:40px")}
<div class="t"><div class="brand">${markSvg(56)}Color Anything</div><h1>When you're bored, make something.</h1>
<p>A calm color-by-number for iPhone and iPad. Color the pictures inside, turn your own photos into pages, or take turns with a friend.</p>
<div class="tags"><span>No ads</span><span>No streaks</span><span>Colors offline</span></div></div>`;
for (const [file, scale] of [["hero-1200x630.png", 1], ["hero-2400x1260.png", 2]] as const) {
  const h = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: scale });
  await h.setContent(hero);
  await h.evaluate(() => document.fonts.ready);
  await h.screenshot({ path: join(KIT, file) });
  await h.close();
  console.log(`media-kit/${file}`);
}

// ---------------------------------------------------------------- promotional images (App Store "Product page" and "Search results" sizes)
// Landscape: the name, the line and three phones on the brand's teal, laid out on a 1920-wide stage and scaled to each
// exact size. Nothing that matters sits in the outer 5%.
const PROMO = join(ROOT, "appstore/promo");
rmSync(PROMO, { recursive: true, force: true });
mkdirSync(PROMO, { recursive: true });
const promo = (W: number, H: number) => {
  const BW = 1920;
  const BH = Math.ceil((BW * H) / W);
  // Text in the left 34%; the three phones in the right part, never over the text: the group spans 2.76 phone widths
  // around cx, and a phone is 0.51 of its height wide.
  const cx = Math.round(BW * 0.72);
  const ph = Math.round(Math.min(BH * 0.86, (cx - BW * 0.44) / 1.38 / 0.51));
  const pw = Math.round(ph * 0.51);
  const head = Math.round(Math.min(BH * 0.085, 88));
  const phoneImg = (scene: string, style: string) => img(renders[`iphone-6.9/${scene}`]!, `height:${ph}px;${style}`);
  return `<!doctype html><meta charset="utf-8"><style>html,body{margin:0}body{width:${W}px;height:${H}px;overflow:hidden;background:#2f6f6b}
.stage{width:${BW}px;height:${BH}px;position:relative;overflow:hidden;transform:scale(${W / BW});transform-origin:0 0;color:#fff;font-family:'Inter Display',Inter,sans-serif;-webkit-font-smoothing:antialiased;
  background:radial-gradient(90% 120% at 75% 10%,rgba(255,255,255,.18),rgba(255,255,255,0) 60%),#2f6f6b}
.petals{position:absolute;left:-${Math.round(BH * 0.35)}px;bottom:-${Math.round(BH * 0.45)}px;width:${Math.round(BH * 1.1)}px;opacity:.09}
.t{position:absolute;left:${Math.round(BW * 0.07)}px;top:50%;transform:translateY(-50%);width:${Math.round(BW * 0.34)}px}
.brand{display:flex;align-items:center;gap:${Math.round(head * 0.3)}px;font:800 ${Math.round(head * 0.5)}px/1 'Inter Display';letter-spacing:-.02em}
h1{margin:${Math.round(head * 0.45)}px 0 ${Math.round(head * 0.3)}px;font:800 ${head}px/1.03 'Inter Display';letter-spacing:-.03em}
p{margin:0;font:500 ${Math.round(head * 0.3)}px/1.4 Inter;opacity:.9}
.tags{margin-top:${Math.round(head * 0.4)}px;display:flex;flex-wrap:wrap;gap:${Math.round(head * 0.14)}px}
.tags span{font:600 ${Math.round(head * 0.2)}px Inter;padding:${Math.round(head * 0.1)}px ${Math.round(head * 0.2)}px;border-radius:99px;background:rgba(255,255,255,.14);border:1px solid rgba(255,255,255,.3)}</style>
<div class="stage">
<svg class="petals" viewBox="-420 -420 840 840">${[0, 72, 144, 216, 288].map((a) => `<path d="${petal}" transform="rotate(${a})" fill="#fff"/>`).join("")}</svg>
${phoneImg("photo", `left:${cx - pw * 1.38}px;top:${(BH - ph) / 2 + ph * 0.09}px;transform:rotate(-8deg) scale(.88)`)}
${phoneImg("friend", `left:${cx + pw * 0.38}px;top:${(BH - ph) / 2 + ph * 0.09}px;transform:rotate(8deg) scale(.88)`)}
${phoneImg("coloring", `left:${cx - pw / 2}px;top:${(BH - ph) / 2}px`)}
<div class="t"><div class="brand">${markSvg(Math.round(head * 0.85))}Color Anything</div><h1>When you're bored, make something.</h1>
<p>Calm color-by-number for iPhone and iPad. Color the pictures inside, turn your photos into pages, or take turns with a friend.</p>
<div class="tags"><span>No ads</span><span>No streaks</span><span>Colors offline</span></div></div></div>`;
};
for (const [W, H] of [[5244, 2950], [3840, 1646], [3840, 2560], [1920, 1280]] as const) {
  const pg = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  await pg.setContent(promo(W, H));
  await pg.evaluate(() => document.fonts.ready);
  const file = join(PROMO, `${W}x${H}.png`);
  await pg.screenshot({ path: file });
  await pg.close();
  const png = PNG.sync.read(readFileSync(file));
  if (png.width !== W || png.height !== H) throw new Error(`${file} is ${png.width} × ${png.height}`);
  console.log(`promo/${W}x${H}.png`);
}

// ---------------------------------------------------------------- website images (site/index.html)
// Web-sized copies of the device renders (the 3x renders are several megabytes each), the icon, the social card.
const SITE = join(ROOT, "site/assets");
mkdirSync(SITE, { recursive: true });
const small = await browser.newPage({ viewport: { width: 1200, height: 2000 }, deviceScaleFactor: 1 });
for (const scene of ["coloring", "photo", "friend", "library", "mono", "layers", "rosette"]) {
  await small.setContent(`<style>html,body{margin:0;background:transparent}</style><img id="x" style="display:block;width:640px" src="data:image/png;base64,${b64(join(KIT, renders[`iphone-6.9/${scene}`]!))}">`);
  await small.locator("#x").screenshot({ path: join(SITE, `phone-${scene}.png`), omitBackground: true });
}
await small.close();
writeFileSync(join(SITE, "og.png"), readFileSync(join(KIT, "hero-1200x630.png")));
writeFileSync(join(SITE, "mark.svg"), mark);
writeFileSync(join(SITE, "icon-180.png"), readFileSync(join(ROOT, "public/apple-touch-icon.png")));
writeFileSync(join(SITE, "favicon.png"), readFileSync(join(ROOT, "public/favicon.png")));
writeFileSync(join(SITE, "photo.jpg"), readFileSync(join(ROOT, ".feltkit/appstore/photo.jpg")));
console.log("site/assets/");

await browser.close();
writeFileSync(join(OUT, "files.json"), JSON.stringify(written, null, 2) + "\n");
