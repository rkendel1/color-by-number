// The App Store's screenshot sizes this kit is made for, and the part of each screen iOS gives the app.
// App Store Connect accepts the 6.9" iPhone set for every iPhone and the 13" iPad set for every iPad.
export interface Device {
  id: string;
  label: string;
  /** Final screenshot size, in pixels (portrait). */
  output: { width: number; height: number };
  /** The phone's screen in points, and its scale. */
  screen: { width: number; height: number };
  scale: number;
  /** Status bar and home indicator, in points: the app is captured in between. */
  safe: { top: number; bottom: number };
  /** The app's own area (screen minus safe area). */
  app: { width: number; height: number };
  corner: number;
}

const device = (d: Omit<Device, "app">): Device => ({ ...d, app: { width: d.screen.width, height: d.screen.height - d.safe.top - d.safe.bottom } });

export const DEVICES: Device[] = [
  // iPhone 16 Pro Max / 17 Pro Max class: 440 × 956 pt at 3x.
  device({ id: "iphone-6.9", label: 'iPhone 6.9"', output: { width: 1320, height: 2868 }, screen: { width: 440, height: 956 }, scale: 3, safe: { top: 62, bottom: 34 }, corner: 62 }),
  // iPad Pro 13": 1032 × 1376 pt at 2x.
  device({ id: "ipad-13", label: 'iPad 13"', output: { width: 2064, height: 2752 }, screen: { width: 1032, height: 1376 }, scale: 2, safe: { top: 24, bottom: 20 }, corner: 18 }),
];
