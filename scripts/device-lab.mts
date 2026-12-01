// Serves the production build and collects device reports. Run it, then open the printed URL on a device:
//   npm run build && node --import tsx scripts/device-lab.mts [port]
// NOTE: a phone reaching this over plain http on the LAN is not a "secure context": service workers, install-to-Home-Screen
// and offline do NOT work that way. For those, use https (see docs/device-acceptance.md). IndexedDB, touch, rendering,
// backup and the probes do work.
import { createServer } from "node:http";
import { mkdirSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { extname, join, normalize } from "node:path";

const ROOT = new URL("../dist/client/", import.meta.url).pathname;
const REPORTS = new URL("../docs/device-reports/", import.meta.url).pathname;
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json" };
mkdirSync(REPORTS, { recursive: true });

export function startLab(port = 0): Promise<{ port: number; close(): void; reports: string[] }> {
  const reports: string[] = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    if (req.method === "POST" && url.pathname === "/__device-report") {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        const file = join(REPORTS, `${new Date().toISOString().replace(/[:.]/g, "-")}-${(JSON.parse(body || "{}").label || "unlabelled").toString().replace(/[^A-Za-z0-9_-]+/g, "_").slice(0, 40)}.json`);
        writeFileSync(file, body);
        reports.push(file);
        res.writeHead(200).end("ok");
      });
      return;
    }
    let path = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, "");
    if (path === "/" || !existsSync(join(ROOT, path))) path = "/index.html";
    const file = join(ROOT, path);
    res.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream", "Cache-Control": path === "/sw.js" || path === "/index.html" ? "no-cache" : "public, max-age=3600" });
    res.end(readFileSync(file));
  });
  return new Promise((resolve) => server.listen(port, "0.0.0.0", () => resolve({ port: (server.address() as { port: number }).port, close: () => server.close(), reports })));
}

if (process.argv[1]?.endsWith("device-lab.mts")) {
  const lab = await startLab(Number(process.argv[2] ?? 4180));
  const ips = Object.values(networkInterfaces()).flat().filter((i) => i && i.family === "IPv4" && !i.internal).map((i) => i!.address);
  console.log(`Device lab on port ${lab.port}. Open on the device (same Wi-Fi):`);
  for (const ip of ips) console.log(`  http://${ip}:${lab.port}/?debug#/device-check`);
  console.log(`  http://localhost:${lab.port}/?debug#/device-check   (this computer; or an Android phone with USB port forwarding)`);
  console.log(`Reports are saved in docs/device-reports/.`);
}
