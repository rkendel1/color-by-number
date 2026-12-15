// The screens the app is captured on (capture.mts), and every screenshot size App Store Connect accepts that this kit
// makes (compose.mts). Each size is framed from the capture with the same shape of screen.

/** A screen the app is captured on. */
export interface Device {
  id: string;
  /** The screen in points, and its scale. */
  screen: { width: number; height: number };
  scale: number;
  /** Status bar and home indicator, in points: the app is captured in between. */
  safe: { top: number; bottom: number };
  /** The app's own area (screen minus safe area). */
  app: { width: number; height: number };
  corner: number;
  /** How the frame is drawn: a phone with a Dynamic Island, or a tablet-style screen with a thin status bar. */
  kind: "phone" | "tablet";
}

const device = (d: Omit<Device, "app">): Device => ({ ...d, app: { width: d.screen.width, height: d.screen.height - d.safe.top - d.safe.bottom } });

export const DEVICES: Device[] = [
  // iPhone 16 Pro Max class, 440 × 956 pt at 3x. The same shape (19.5:9) as the 6.1" and 6.3" iPhones, which are framed from it.
  device({ id: "iphone-6.9", screen: { width: 440, height: 956 }, scale: 3, safe: { top: 62, bottom: 34 }, corner: 62, kind: "phone" }),
  // The roughly 7:10 iPhone screen App Store Connect asks for at 1398 × 2034 and 2007 × 2853 (669 × 951 pt at 3x).
  device({ id: "iphone-wide", screen: { width: 669, height: 951 }, scale: 3, safe: { top: 32, bottom: 20 }, corner: 34, kind: "tablet" }),
  // iPad Pro 13", 1032 × 1376 pt at 2x. Also framed at the 12.9" size.
  device({ id: "ipad-13", screen: { width: 1032, height: 1376 }, scale: 2, safe: { top: 24, bottom: 20 }, corner: 18, kind: "tablet" }),
];

/** One screenshot size to upload: its folder, the App Store Connect slot, the pixel size, and the capture it frames. */
export interface Target {
  id: string;
  slot: string;
  width: number;
  height: number;
  capture: Device["id"];
}

export const TARGETS: Target[] = [
  { id: "iphone-6.9-1320x2868", slot: 'iPhone 6.9"', width: 1320, height: 2868, capture: "iphone-6.9" },
  { id: "iphone-6.3-1206x2622", slot: 'iPhone 6.1" or 6.3"', width: 1206, height: 2622, capture: "iphone-6.9" },
  { id: "iphone-6.1-1179x2556", slot: 'iPhone 6.1" or 6.3"', width: 1179, height: 2556, capture: "iphone-6.9" },
  { id: "iphone-2007x2853", slot: "iPhone, 7:10 screen", width: 2007, height: 2853, capture: "iphone-wide" },
  { id: "iphone-1398x2034", slot: "iPhone, 7:10 screen", width: 1398, height: 2034, capture: "iphone-wide" },
  { id: "ipad-13-2064x2752", slot: 'iPad 12.9" or 13"', width: 2064, height: 2752, capture: "ipad-13" },
  { id: "ipad-12.9-2048x2732", slot: 'iPad 12.9" or 13"', width: 2048, height: 2732, capture: "ipad-13" },
];
