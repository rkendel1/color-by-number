// Opening a URL opens a new tab, as iOS opens Safari over the app.
export async function openURL(url: string) {
  window.open(url, "_blank");
  return true;
}
export const useURL = () => null;
export const getInitialURL = async () => null;
export const addEventListener = () => ({ remove() {} });
export const createURL = (path: string) => `coloranything://${path}`;
export function parse(url: string) {
  const m = /^[a-z]+:\/\/([^/?#]*)([^?#]*)/.exec(url);
  return { scheme: url.split(":")[0], hostname: m?.[1] ?? null, path: (m?.[2] ?? "").replace(/^\//, "") || null, queryParams: {} };
}
