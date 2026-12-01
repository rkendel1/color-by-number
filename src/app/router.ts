import { useEffect, useState } from "react";

/** Hash routes: back button, reload and offline all work with no server involvement. */
export type Route = { name: "home" } | { name: "pictures" } | { name: "artwork" } | { name: "backup" } | { name: "device-check" } | { name: "create"; from?: string } | { name: "color"; projectId: string };

export function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#/, "").split("/").filter(Boolean);
  if (parts[0] === "pictures") return { name: "pictures" };
  if (parts[0] === "artwork") return { name: "artwork" };
  if (parts[0] === "backup") return { name: "backup" };
  if (parts[0] === "device-check") return { name: "device-check" };
  if (parts[0] === "create") return parts[1] ? { name: "create", from: decodeURIComponent(parts[1]) } : { name: "create" };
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
