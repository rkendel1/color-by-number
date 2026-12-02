import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { captureInvite } from "./friends/invite";
import "./styles.css";

// A friend's game link (`/?guest=…&game=…`) opens the join screen. Nothing else here talks to a server.
captureInvite();

// Coloring needs no server and no session, so nothing here talks to FeltKit at startup.
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Offline: the service worker keeps the app itself on the device. Development serves unbundled modules that must not be cached.
if ("serviceWorker" in navigator) {
  if (import.meta.env.PROD) {
    window.addEventListener("load", () => void navigator.serviceWorker.register("/sw.js").catch(() => {}));
  } else {
    void navigator.serviceWorker.getRegistrations().then((rs) => rs.forEach((r) => void r.unregister()));
  }
}
