import { useEffect, useRef, useState } from "react";
import { ColoringSession } from "../engine/session";
import { loadPage } from "../pictures";
import { CanvasController } from "../ui/controller";
import { environment, probeBackup, probeIndexedDb, probePersistence, probeRender, probeServiceWorker } from "./deviceProbes";
import { navigate } from "./router";

/**
 * Hidden acceptance page (#/device-check; not linked from the product). Runs measurements on the device it is opened on and
 * reports them. It judges nothing: the measurements, and what a person feels, go into docs/device-acceptance.md.
 */
export function DeviceCheck() {
  const [label, setLabel] = useState(() => localStorage.getItem("ca-device-label") ?? "");
  const [report, setReport] = useState<Record<string, unknown>>({});
  const [busy, setBusy] = useState("");
  const [sent, setSent] = useState("");
  const reportRef = useRef(report);
  const lab = useRef<{ controller: CanvasController; session: ColoringSession } | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [live, setLive] = useState({ frames: 0, over25: 0, over50: 0, maxGap: 0, taps: 0, wrongOrFilled: 0, tapToFrame: [] as number[] });
  const stats = useRef({ frames: 0, over25: 0, over50: 0, maxGap: 0, taps: 0, fills: 0, tapToFrame: [] as number[], last: 0, recording: false, up: 0 });

  const add = (k: string, v: unknown) => {
    reportRef.current = { ...reportRef.current, [k]: v }; // the ref is always current, even before React re-renders
    setReport(reportRef.current);
  };

  const run = async (name: string, fn: () => Promise<unknown>) => {
    setBusy(name);
    try {
      add(name, await fn());
    } catch (e) {
      add(name, { error: e instanceof Error ? `${e.name}: ${e.message}` : String(e) });
    }
    setBusy("");
  };

  const runAll = async () => {
    await run("environment", environment);
    await run("serviceWorker", probeServiceWorker);
    await run("indexedDb", () => probeIndexedDb());
    await run("persistence", probePersistence);
    await run("backup250", () => probeBackup(250));
    await run("render", probeRender);
  };

  const send = async () => {
    const body = JSON.stringify({ label, at: new Date().toISOString(), touchLab: touchSummary(), ...reportRef.current }, null, 2);
    try {
      const res = await fetch("/__device-report", { method: "POST", body, headers: { "Content-Type": "application/json" } });
      setSent(res.ok ? "Sent to the lab server." : `The lab server answered ${res.status}.`);
    } catch {
      setSent("No lab server reachable. Use Copy or Download.");
    }
    return body;
  };

  const touchSummary = () => {
    const s = stats.current;
    const t = [...s.tapToFrame].sort((a, b) => a - b);
    return { frames: s.frames, framesOver25ms: s.over25, framesOver50ms: s.over50, maxGapMs: Math.round(s.maxGap * 10) / 10, tapsRegistered: s.taps, regionsFilled: s.fills, tapToNextFrameMs: t.length ? { n: t.length, p50: Math.round(t[t.length >> 1]! * 10) / 10, max: Math.round(t[t.length - 1]! * 10) / 10 } : null };
  };

  useEffect(() => {
    const auto = new URLSearchParams(location.search).has("auto");
    if (auto) void (async () => { await runAll(); await send(); document.title = "device-check-done"; })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Touch lab: the real canvas on a real page, with frame cadence and tap latency recorded while you use it.
  useEffect(() => {
    const canvas = canvasRef.current!;
    const page = loadPage("cottage-garden")!;
    const session = new ColoringSession(page, null, { autoSelect: true, highlight: true });
    const controller = new CanvasController(canvas, session, { onTap: (r) => { const s = stats.current; s.taps++; if (r.kind === "filled") s.fills++; const t0 = s.up; requestAnimationFrame(() => s.tapToFrame.push(performance.now() - t0)); }, onViewChange: () => {} }, null);
    lab.current = { controller, session };
    const up = (e: PointerEvent) => { stats.current.up = e.timeStamp; };
    canvas.addEventListener("pointerup", up, true);
    let raf = 0;
    const loop = (t: number) => {
      const s = stats.current;
      if (s.last) {
        const gap = t - s.last;
        if (s.recording) {
          s.frames++;
          if (gap > 25) s.over25++;
          if (gap > 50) s.over50++;
          s.maxGap = Math.max(s.maxGap, gap);
        }
      }
      s.last = t;
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    const tick = setInterval(() => setLive({ frames: stats.current.frames, over25: stats.current.over25, over50: stats.current.over50, maxGap: Math.round(stats.current.maxGap), taps: stats.current.taps, wrongOrFilled: stats.current.fills, tapToFrame: [] }), 400);
    return () => { cancelAnimationFrame(raf); clearInterval(tick); canvas.removeEventListener("pointerup", up, true); controller.dispose(); };
  }, []);

  const reset = () => { Object.assign(stats.current, { frames: 0, over25: 0, over50: 0, maxGap: 0, taps: 0, fills: 0, tapToFrame: [], recording: true }); lab.current?.session.reset(); };

  return (
    <main className="screen device">
      <header className="screen-head">
        <button className="back" onClick={() => navigate({ name: "home" })} aria-label="Home">‹</button>
        <div><h1>Device check</h1><p>Measurements for real-device testing. Nothing here changes your pictures.</p></div>
      </header>
      <section className="panel">
        <h2>1. Name this device</h2>
        <input style={{ width: "100%", padding: 10, fontSize: 16 }} placeholder="e.g. iPhone 14, iOS 17.5, Safari tab" value={label} onChange={(e) => { setLabel(e.target.value); localStorage.setItem("ca-device-label", e.target.value); }} aria-label="Device label" />
      </section>
      <section className="panel">
        <h2>2. Automatic probes</h2>
        <p>About 10 seconds. Storage speed, save durability, a 250-project backup and restore, drawing speed.</p>
        <button className="primary" disabled={!!busy} onClick={() => void runAll()} data-testid="run-all">{busy ? `Running ${busy}…` : "Run all probes"}</button>
      </section>
      <section className="panel">
        <h2>3. Touch lab</h2>
        <p>Pinch, pan, double-tap and tap here for about 20 seconds. Then read the numbers below.</p>
        <div style={{ height: 380, position: "relative", background: "#f1e9dc", borderRadius: 12, overflow: "hidden" }}><canvas ref={canvasRef} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", touchAction: "none" }} /></div>
        <button className="quiet" style={{ marginTop: 8 }} onClick={reset} data-testid="touch-reset">Start recording</button>
        <p data-testid="touch-live">frames {live.frames} · over 25 ms: {live.over25} · over 50 ms: {live.over50} · worst gap {live.maxGap} ms · taps {live.taps} · filled {live.wrongOrFilled}</p>
      </section>
      <section className="panel">
        <h2>4. Report</h2>
        <button className="quiet" onClick={() => void send()} data-testid="send">Send to lab server</button>{" "}
        <button className="quiet" onClick={async () => { const b = await send(); await navigator.clipboard?.writeText(b).catch(() => {}); }}>Copy</button>{" "}
        <button className="quiet" onClick={() => { const blob = new Blob([JSON.stringify({ label, touchLab: touchSummary(), ...report }, null, 2)], { type: "application/json" }); const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `device-report-${Date.now()}.json`; a.click(); }}>Download</button>
        {sent && <p data-testid="sent">{sent}</p>}
        <pre data-testid="report" style={{ whiteSpace: "pre-wrap", fontSize: 11, userSelect: "text", maxHeight: 280, overflow: "auto" }}>{JSON.stringify(report, null, 2)}</pre>
      </section>
    </main>
  );
}
