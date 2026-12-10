/// <reference types="vite/client" />
/**
 * "Add your own" inside the iOS and Android app: the web app's own create screen (choose, frame, pick the detail, name,
 * save), run in a WebView because the shape finder is WebAssembly, which React Native's engine cannot run.
 * scripts/build-studio.mjs turns this into one self-contained page that is bundled with the app and may not use the
 * network, so a photo never leaves the phone. The app (native/Import.tsx) stores what is saved here.
 */
import { createRoot } from "react-dom/client";
import { AppContext, type AppServices } from "../app/AppContext";
import { Create } from "../app/Create";
import { setMono } from "../app/monoPreference";
import { setWorkerFactory, type WorkerLike } from "../conversion/client";
import ConversionWorker from "../conversion/worker?worker&inline";
import "../styles.css";

declare global {
  interface Window {
    ReactNativeWebView?: { postMessage(message: string): void };
    /** Set by the app before the page runs. */
    __studio?: { mono: boolean; titles: string[] };
    __studioReply?: (seq: number, saved: boolean) => void;
  }
}

setWorkerFactory(() => new ConversionWorker() as unknown as WorkerLike);

const init = window.__studio ?? { mono: false, titles: [] };
setMono(init.mono);

const send = (message: object) => window.ReactNativeWebView?.postMessage(JSON.stringify(message));

let seq = 0;
const waiting = new Map<number, (saved: boolean) => void>();
window.__studioReply = (n, saved) => {
  waiting.get(n)?.(saved);
  waiting.delete(n);
};

// Only what the create screen uses: saving a picture, listing titles (to suggest a new one) and opening the result.
const services = {
  store: {
    set: (_key: string, record: unknown) =>
      new Promise<void>((resolve, reject) => {
        const n = ++seq;
        waiting.set(n, (saved) => (saved ? resolve() : reject(new Error("not saved"))));
        send({ type: "save", seq: n, record });
      }),
  },
  repo: {
    openPicture: async ({ id }: { id: string }) => {
      send({ type: "open", pictureId: id });
      return { id };
    },
  },
  catalog: {
    listUser: async () => init.titles.map((title) => ({ title })),
    getUserRecord: async () => null,
    forget: () => {},
  },
  ready: Promise.resolve(),
} as unknown as AppServices;

createRoot(document.getElementById("root")!).render(
  <AppContext.Provider value={services}>
    <Create tip="From Procreate: share your artwork as a PNG or JPEG, then save it to Photos or Files." />
  </AppContext.Provider>,
);
