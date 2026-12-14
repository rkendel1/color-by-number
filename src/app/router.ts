import { useEffect, useState } from "react";

/** Hash routes: back button, reload and offline all work with no server involvement. */
export type Route = { name: "home" } | { name: "pictures" } | { name: "artwork" } | { name: "backup" } | { name: "device-check" } | { name: "create"; from?: string } | { name: "color"; projectId: string }
  // Play with a friend (src/friends): the lobby (optionally starting a game on a picture), one game, and a friend's landing page.
  | { name: "friends"; start?: string }
  | { name: "play"; gameId: string }
  | { name: "join" }
  // A picture sent as a link (see pictureLink).
  | { name: "shared"; pictureId: string; code: string; mono: boolean }
  // Where the payment page returns after paying for a print in the phone app.
  | { name: "print"; orderId: string; outcome: "paid" | "cancelled" };

export function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#/, "").split("/").filter(Boolean);
  if (parts[0] === "pictures") return { name: "pictures" };
  if (parts[0] === "artwork") return { name: "artwork" };
  if (parts[0] === "backup") return { name: "backup" };
  if (parts[0] === "device-check") return { name: "device-check" };
  if (parts[0] === "create") return parts[1] ? { name: "create", from: decodeURIComponent(parts[1]) } : { name: "create" };
  if (parts[0] === "friends") return parts[1] === "new" && parts[2] ? { name: "friends", start: decodeURIComponent(parts[2]) } : { name: "friends" };
  if (parts[0] === "play" && parts[1]) return { name: "play", gameId: decodeURIComponent(parts[1]) };
  if (parts[0] === "join") return { name: "join" };
  if (parts[0] === "p" && parts[1]) return { name: "shared", pictureId: decodeURIComponent(parts[1]), code: parts[2] ?? "none", mono: parts[3] === "bw" };
  if (parts[0] === "print" && parts[1]) return { name: "print", orderId: decodeURIComponent(parts[1]), outcome: parts[2] === "paid" ? "paid" : "cancelled" };
  if (parts[0] === "color" && parts[1]) return { name: "color", projectId: decodeURIComponent(parts[1]) };
  return { name: "home" };
}

export function routeHref(route: Route): string {
  switch (route.name) {
    case "pictures":
      return "#/pictures";
    case "artwork":
      return "#/artwork";
    case "backup":
      return "#/backup";
    case "device-check":
      return "#/device-check";
    case "create":
      return route.from ? `#/create/${encodeURIComponent(route.from)}` : "#/create";
    case "color":
      return `#/color/${encodeURIComponent(route.projectId)}`;
    case "friends":
      return route.start ? `#/friends/new/${encodeURIComponent(route.start)}` : "#/friends";
    case "play":
      return `#/play/${encodeURIComponent(route.gameId)}`;
    case "join":
      return "#/join";
    case "shared":
      return `#/p/${encodeURIComponent(route.pictureId)}/${route.code}${route.mono ? "/bw" : ""}`;
    case "print":
      return `#/print/${encodeURIComponent(route.orderId)}/${route.outcome}`;
    default:
      return "#/";
  }
}

export function navigate(route: Route, options: { replace?: boolean } = {}): void {
  const href = routeHref(route);
  if (location.hash === href || (route.name === "home" && !location.hash)) return;
  if (options.replace) location.replace(`${location.pathname}${location.search}${href}`);
  else location.hash = href;
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseRoute(location.hash));
  useEffect(() => {
    const on = () => setRoute(parseRoute(location.hash));
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return route;
}
