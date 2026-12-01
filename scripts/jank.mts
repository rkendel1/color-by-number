// Measures main-thread disturbance of a conversion, inline vs in a Web Worker, in real Chrome; also checks that the
// browser produces exactly the same document as Node. Usage: node --import tsx scripts/jank.mts
import { writeFileSync } from "node:fs";
import puppeteer from "puppeteer-core";
import { createServer } from "vite";
import { checksum } from "../src/conversion/hash.ts";
import { convert } from "../src/conversion/engine.ts";
import { fixture, largeImage } from "../src/conversion/fixtures/synthetic.ts";
import { encodePng, decodePng } from "./lib/png.mts";

const server = await createServer({ server: { port: 0 }, logLevel: "silent" });
await server.listen();
const base = server.resolvedUrls!.local[0]!;
const browser = await puppeteer.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
const page = await browser.newPage();
page.on("pageerror", (e) => console.error("page error:", e.message));
await page.goto(`${base}scripts/gallery/jank.html`, { waitUntil: "load" });
await page.waitForFunction(() => typeof (window as never as { runJank?: unknown }).runJank === "function", { timeout: 30000 });

const rows: any[] = [];
const cases: Array<[string, string, string, boolean?]> = [
  ["flowers", "standard", "inline", false],
  ["flowers", "standard", "inline", true],
  ["flowers", "standard", "worker"],
  ["flowers", "detailed", "inline", true],
  ["flowers", "detailed", "worker"],
  ["large4000x3000", "standard", "inline", true],
  ["large4000x3000", "standard", "worker"],
];
for (const [kind, complexity, mode, yields] of cases) {
  const row = await page.evaluate((k, c, m, y) => (window as any).runJank(k, c, m, y), kind, complexity, mode, yields ?? true);
  rows.push(row);
  console.log(JSON.stringify(row));
}

// Same input, Node vs Chrome: identical output?
const node = await convert({ image: fixture("flowers").image, complexity: "standard" });
const nodeChecksum = checksum(new TextEncoder().encode(JSON.stringify(node.document)));
const browserRow = rows.find((r) => r.kind === "flowers" && r.complexity === "standard" && r.mode === "worker");
const sameAsNode = browserRow.docChecksum === nodeChecksum;
console.log(`document checksum Node ${nodeChecksum} vs Chrome worker ${browserRow.docChecksum}: ${sameAsNode ? "IDENTICAL" : "DIFFERENT"}`);

// Browser decoding of a real PNG matches the pixels we encoded, and a non-image is refused with a clear error.
const f = fixture("portrait").image;
const dataUrl = `data:image/png;base64,${encodePng(f.width, f.height, f.data).toString("base64")}`;
const dec = await page.evaluate((u) => (window as any).decodeCheck(u), dataUrl);
const roundtrip = decodePng(encodePng(f.width, f.height, f.data));
console.log(`browser decode: ${dec.width}x${dec.height}, pixels ${checksum(roundtrip.data, 4) === dec.checksum ? "match" : "DIFFER"}, non-image refused as ${dec.badFile}`);
void largeImage;
writeFileSync(new URL("../docs/conversion/jank.json", import.meta.url), JSON.stringify({ rows, sameAsNode, browserDecode: dec }, null, 2));
await browser.close();
await server.close();
