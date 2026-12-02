/**
 * "It's your turn" in a browser. The page watches the game live; when the turn comes back to you it shows a system
 * notification (through the service worker, which Android Chrome requires), vibrates, and marks the tab's title.
 *
 * This works while the page is open, including in a background tab. It cannot reach a closed tab or a phone with the
 * browser closed: that needs Web Push, which FeltKit does not have (docs/feltkit-gaps.md, G2).
 */

export type NotifyPermission = NotificationPermission | "unsupported";

export function notifyPermission(): NotifyPermission {
  return typeof Notification === "undefined" ? "unsupported" : Notification.permission;
}

/** Ask once, from a tap (browsers only allow asking from a gesture). */
export async function askToNotify(): Promise<NotifyPermission> {
  if (typeof Notification === "undefined") return "unsupported";
  if (Notification.permission !== "default") return Notification.permission;
  return Notification.requestPermission();
}

const baseTitle = typeof document === "undefined" ? "" : document.title;

/** Tell the person it's their turn, in every way this browser allows. Safe to call when nothing is allowed. */
export async function tellYourTurn(title: string, body: string, gameId: string): Promise<void> {
  navigator.vibrate?.([30, 60, 30]);
  if (document.visibilityState === "hidden") {
    document.title = `● Your turn · ${baseTitle}`;
    const restore = () => {
      if (document.visibilityState === "visible") (document.title = baseTitle), document.removeEventListener("visibilitychange", restore);
    };
    document.addEventListener("visibilitychange", restore);
  }
  if (notifyPermission() !== "granted" || document.visibilityState === "visible") return;
  const options: NotificationOptions = { body, tag: `turn:${gameId}`, icon: "/icon-192.png", badge: "/icon-192.png", data: { url: `/#/play/${encodeURIComponent(gameId)}` } };
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    if (registration) return void (await registration.showNotification(title, options));
    new Notification(title, options);
  } catch {
    // A browser that refuses (e.g. no service worker in development) still got the title and the vibration.
  }
}
