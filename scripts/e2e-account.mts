// Deleting an account, end to end: sign up in real Chrome, start a game, delete the account from the lobby, and check
// that the server no longer knows the person. It runs on a throwaway copy of the app, so no development state is touched.
//   node --import tsx scripts/e2e-account.mts      (CHROME=/path/to/chrome overrides the browser)
import { cpSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import puppeteer from "puppeteer-core";
import { startDev } from "@feltdb/feltkit/server";

const CHROME = process.env.CHROME ?? (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "/opt/pw-browsers/chromium");
const PORT = Number(process.env.PORT ?? 4189);
const ROOT = new URL("../", import.meta.url).pathname;
const BASE = `http://localhost:${PORT}`;
const dir = mkdtempSync(join(tmpdir(), "e2e-account-"));
for (const name of ["feltkit", "shared", "src", "public", "index.html", "package.json", "tsconfig.json", "vite.config.ts"]) cpSync(join(ROOT, name), join(dir, name), { recursive: true });
symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"));

let failed = 0;
const check = (name: string, ok: unknown, detail = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const dev = await startDev({ projectDir: dir, port: PORT, logger: { info() {}, warn() {}, error: (...a: unknown[]) => console.error(...a), debug() {} } as never });
for (let i = 0; i < 100; i++) {
  try {
    if ((await fetch(`${BASE}/`)).ok) break;
  } catch {}
  await sleep(300);
}

const credentials = { email: "delete-me@example.com", password: "a long test password" };
const post = async (path: string, body: unknown, headers: Record<string, string> = {}) => {
  const r = await fetch(`${BASE}${path}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  return { status: r.status, body: (await r.json().catch(() => null)) as any };
};

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-sandbox"] });
try {
  const created = await post("/api/auth/signup", credentials);
  check("an account can be made", created.status === 201 && created.body?.token, String(created.status));

  const page = await browser.newPage();
  await page.evaluateOnNewDocument("window.__name = (f) => f");
  await page.setViewport({ width: 390, height: 844 });
  await page.goto(`${BASE}/#/friends`);
  await page.waitForSelector('input[type="email"]', { timeout: 30000 });
  await page.type('input[type="email"]', credentials.email);
  await page.type('input[type="password"]', credentials.password);
  await page.keyboard.press("Enter");
  await page.waitForSelector('[data-testid="friends-new"]', { timeout: 15000 });
  await page.click('[data-testid="friends-new"]');
  await page.waitForSelector('.dialog.pick [data-picture="rosette"]');
  await page.click('.dialog.pick [data-picture="rosette"]');
  await page.waitForSelector('[data-testid="invite-dialog"]');
  await page.reload();
  await page.waitForSelector('[data-testid="friends-games"] [data-game]', { timeout: 15000 });
  check("the account has a game", true);

  const button = () => page.evaluateHandle(() => [...document.querySelectorAll("button")].find((b) => b.textContent === "Delete account"));
  page.once("dialog", (d) => void d.dismiss());
  await ((await button()) as any).click();
  await sleep(500);
  check("saying no keeps it", (await post("/api/auth/signin", credentials)).status === 200);

  page.once("dialog", (d) => void d.accept());
  await ((await button()) as any).click();
  await page.waitForSelector('input[type="email"]', { timeout: 15000 });
  check("the page is signed out", !(await page.$('[data-testid="friends-new"]')));

  const gone = await post("/api/auth/signin", credentials);
  check("the password no longer signs in", gone.status === 401, String(gone.status));
  const old = await post("/api/auth/delete", {}, { authorization: `Bearer ${created.body.token}` });
  check("an earlier session is ended", old.status === 401, String(old.status));
  check("deleting needs a session", (await post("/api/auth/delete", {})).status === 401);

  const again = await post("/api/auth/signup", credentials);
  check("the address is free again", again.status === 201, String(again.status));
  const games = await post("/api/query/games:list", { args: {} }, { authorization: `Bearer ${again.body.token}` });
  const list = games.body?.result ?? games.body?.data ?? games.body?.value;
  check("a new account starts with no games", Array.isArray(list) && list.length === 0, JSON.stringify(games.body).slice(0, 120));
} finally {
  await browser.close();
  await dev.close();
  rmSync(dir, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
