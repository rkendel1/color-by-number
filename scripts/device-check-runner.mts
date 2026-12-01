// Runs the device-check page automatically and saves the report. Usage: node --import tsx scripts/device-check-runner.mts chrome|ios [cpuThrottle]
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import puppeteer from "puppeteer-core";
import { startLab } from "./device-lab.mts";

const target = process.argv[2] ?? "chrome";
const lab = await startLab(0);
const OUT = new URL("../docs/evidence/device/", import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const waitReport = async (n: number, ms = 150000) => { const t = Date.now(); while (lab.reports.length < n) { if (Date.now() - t > ms) throw new Error("no report arrived"); await new Promise((r) => setTimeout(r, 500)); } return JSON.parse(readFileSync(lab.reports.at(-1)!, "utf8")); };

try {
  if (target === "chrome") {
    const throttle = Number(process.argv[3] ?? 1);
    const browser = await puppeteer.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
    const page = await browser.newPage();
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
    if (throttle > 1) await (await page.createCDPSession()).send("Emulation.setCPUThrottlingRate", { rate: throttle });
    await page.goto(`http://localhost:${lab.port}/?debug&auto#/device-check`, { waitUntil: "load" });
    await page.evaluate((l) => localStorage.setItem("ca-device-label", l), `Chrome emulating a phone (cpu throttle ${throttle}x)`);
    await page.reload({ waitUntil: "load" });
    const report = await waitReport(1);
    await browser.close();
    console.log(JSON.stringify(report, null, 2));
  } else {
    // iOS Simulator: real Safari (WebKit) on iOS, running on this Mac's CPU. Not a physical device.
    const udid = process.argv[3] ?? "01162B55-4651-4C62-98A1-C19B125F10D3"; // iPhone 16 Pro, iOS 18.4
    try { execFileSync("xcrun", ["simctl", "boot", udid]); } catch {}
    execFileSync("xcrun", ["simctl", "bootstatus", udid, "-b"], { timeout: 180000 });
    execFileSync("xcrun", ["simctl", "openurl", udid, `http://localhost:${lab.port}/?debug&auto#/device-check`]);
    const report = await waitReport(1, 170000);
    execFileSync("xcrun", ["simctl", "io", udid, "screenshot", `${OUT}ios-sim-device-check.png`]);
    console.log(JSON.stringify(report, null, 2));
  }
} finally {
  lab.close();
  process.exit(0);
}
void existsSync;
