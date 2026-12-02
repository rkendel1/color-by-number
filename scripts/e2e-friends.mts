// Play with a friend, end to end, in real Chrome against a running FeltKit instance: the starter signs in, starts a game,
// gets the link and plays turn 1; a friend with a fresh browser (no account, no app) opens the link, picks a name, plays a
// turn, is stopped at the turn limit and sends it; the starter's open page sees it's their turn live and is notified.
//
// It starts the development instance in this process (`startDev`), so it runs on the Node this repo has; `feltkit dev`
// itself refuses Node < 26 (docs/feltkit-gaps.md). Run: node --import tsx scripts/e2e-friends.mts
// CHROME=/path/to/chrome overrides the browser.
import { mkdirSync, rmSync } from "node:fs";
import puppeteer, { type Page } from "puppeteer-core";
import { startDev } from "@feltdb/feltkit/server";

const CHROME = process.env.CHROME ?? (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "/opt/pw-browsers/chromium");
const PORT = Number(process.env.PORT ?? 4188);
const ROOT = new URL("../", import.meta.url).pathname;
const OUT = new URL("../docs/evidence/", import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const results: Array<{ name: string; ok: boolean; detail: string }> = [];
const check = (name: string, ok: unknown, detail = "") => {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// A clean development state, so the run is repeatable.
rmSync(`${ROOT}.feltkit/development`, { recursive: true, force: true });
const dev = await startDev({ projectDir: ROOT, port: PORT, logger: { info() {}, warn() {}, error: (...a: unknown[]) => console.error(...a), debug() {} } as never });
const BASE = `http://localhost:${PORT}`;
for (let i = 0; i < 100; i++) {
  try {
    if ((await fetch(`${BASE}/`)).ok) break;
  } catch {}
  await sleep(300);
}

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-sandbox"] });
const errors: string[] = [];

async function phone() {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await page.evaluateOnNewDocument("window.__name = (f) => f");
  // A recording stand-in for system notifications and the share sheet; everything else is the real page.
  await page.evaluateOnNewDocument(`
    window.__notes = []; window.__shared = [];
    window.Notification = class { static permission = "granted"; static requestPermission = async () => "granted"; constructor(t, o) { window.__notes.push({ title: t, body: o && o.body }); } };
    navigator.share = async (d) => { window.__shared.push(d); };
  `);
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  page.on("pageerror", (e) => errors.push(e.message));
  return page;
}

/** Taps the next `n` unfilled regions with their right color, as a person would: select the swatch, tap the region. */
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
const text = (page: Page, sel: string) => page.$eval(sel, (e) => e.textContent ?? "").catch(() => "");

try {
  // ---- the starter
  const host = await phone();
  await host.goto(`${BASE}/?debug#/`);
  await host.waitForSelector('[data-testid="home-friends"]');
  await host.click('[data-testid="home-friends"]');
  await host.waitForSelector('[data-testid="dev-ada"]', { timeout: 15000 });
  await host.screenshot({ path: `${OUT}friends-1-signin.png` });
  await host.click('[data-testid="dev-ada"]');
  await host.waitForSelector('[data-testid="friends-new"]');
  await host.click('[data-testid="friends-new"]');
  await host.waitForSelector('.dialog.pick [data-picture="rosette"]');
  await host.click('.dialog.pick [data-picture="rosette"]');
  await host.waitForSelector('[data-testid="invite-link"]');
  const link = await host.$eval('[data-testid="invite-link"]', (e) => (e as HTMLInputElement).value);
  check("starting a game gives a link with a guest token and the game", /\/\?guest=fkg_[^&]+&game=/.test(link), link.replace(/fkg_[^&]+/, "fkg_…"));
  await host.screenshot({ path: `${OUT}friends-2-link.png` });
  await host.click('[data-testid="invite-share"]');
  await sleep(200);
  const shared = await host.evaluate(() => (window as any).__shared as Array<{ url: string }>);
  check("Send the link hands the link to the share sheet", shared[0]?.url === link);
  await host.evaluate(() => [...document.querySelectorAll(".dialog button")].find((b) => b.textContent?.includes("Take my turn"))!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
  await host.waitForSelector('[data-testid="game"][data-your-turn="true"]');
  const hostColored = await colorRegions(host, 3);
  check("the starter colors on their turn", hostColored === 3 && (await text(host, '[data-testid="turn-count"]')) === "3 of 10", await text(host, '[data-testid="turn-count"]'));
  await host.click('[data-testid="turn-send"]');
  await host.waitForSelector('[data-testid="game"][data-your-turn="false"]');
  check("after sending, it's the friend's turn", (await text(host, '[data-testid="game-status"]')).includes("Waiting for your friend"), await text(host, '[data-testid="game-status"]'));
  const blocked = await host.evaluate(() => {
    const { session } = (window as any).__game;
    const r = session.page.regions.find((x: { id: number }) => !session.isFilled(x.id));
    session.selectColor(r.paletteId);
    return session.tapRegion(r.id).kind;
  });
  check("the starter can't color on the friend's turn", blocked === "blocked");
  await host.screenshot({ path: `${OUT}friends-3-waiting.png` });
  // The starter switches to another tab: the turn coming back must still reach them.
  await host.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    Object.defineProperty(navigator, "serviceWorker", { value: undefined, configurable: true });
  });

  // ---- the friend: a different browser, no account, no app
  const friend = await phone();
  await friend.goto(link.replace(/^https?:\/\/[^/]+/, BASE));
  await friend.waitForSelector('[data-testid="friends-join"]');
  check("the link opens the join page and removes the token from the address", !friend.url().includes("guest="), friend.url());
  await friend.screenshot({ path: `${OUT}friends-4-join.png` });
  await friend.type('[data-testid="join-name"]', "Bea");
  await friend.click('[data-testid="join-go"]');
  await friend.waitForSelector('[data-testid="game"][data-your-turn="true"]', { timeout: 15000 });
  check("the friend is in the game, on their turn", (await text(friend, '[data-testid="game-status"]')) === "Your turn");
  // The board exposes itself only with ?debug: reload with it (the session is a cookie, so the friend stays in).
  await friend.goto(`${BASE}/?debug${new URL(friend.url()).hash}`);
  await friend.waitForSelector('[data-testid="game"][data-your-turn="true"]');
  const friendColored = await colorRegions(friend, 11);
  check("a turn stops at 10 regions", friendColored === 10 && (await text(friend, '[data-testid="turn-count"]')) === "10 of 10", `${friendColored}`);
  await friend.screenshot({ path: `${OUT}friends-5-friend-turn.png` });
  await friend.click('[data-testid="turn-send"]');
  await friend.waitForSelector('[data-testid="game"][data-your-turn="false"]');
  check("after the friend sends, it's the starter's turn", (await text(friend, '[data-testid="game-status"]')).includes("Ada Lovelace's turn"), await text(friend, '[data-testid="game-status"]'));

  // ---- back on the starter's open page, with nothing reloaded
  await host.waitForSelector('[data-testid="game"][data-your-turn="true"]', { timeout: 15000 });
  const filled = await host.evaluate(() => (window as any).__game.game.filled.length);
  check("the starter's page shows the friend's turn live", filled === 13, `${filled} filled`);
  const notes = await host.evaluate(() => (window as any).__notes as Array<{ title: string; body: string }>);
  check("the starter is notified it's their turn", notes.some((n) => n.title.includes("Your turn") && n.body.includes("Bea")), JSON.stringify(notes));
  check("the tab title says it's your turn", (await host.title()).startsWith("● Your turn"));
  await host.evaluate(() => Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true }));
  await host.screenshot({ path: `${OUT}friends-6-your-turn.png` });

  // ---- the lobby lists it
  await host.goto(`${BASE}/#/friends`);
  await host.waitForSelector('[data-testid="friends-games"] [data-your-turn="true"]', { timeout: 15000 });
  check("the lobby shows the game with Bea, your turn", (await text(host, '[data-testid="friends-games"]')).includes("with Bea"));
  await host.screenshot({ path: `${OUT}friends-7-lobby.png` });

  check("no page errors", errors.length === 0, errors.join(" | "));
} catch (e) {
  check("run", false, (e as Error).stack ?? String(e));
} finally {
  await browser.close();
  await dev.close();
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
