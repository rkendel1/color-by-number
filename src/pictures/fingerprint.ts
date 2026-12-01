import { sha256 } from "../backup/sha256.js";
import { canonicalJson, utf8 } from "../backup/canonical.js";
import { encodeGeometry } from "../conversion/assets.js";
import type { ColoringPage } from "../engine/types.js";

/**
 * Identifies a picture's exact definition: size, palette, region ids and colors, and geometry (to 1/100 unit). A backup
 * refers to a built-in picture by id, version and this fingerprint; restoring checks that this device has that exact picture.
 */
export function pageFingerprint(page: ColoringPage): string {
  const head = utf8(
    canonicalJson({
      width: page.width,
      height: page.height,
      palette: page.palette.map((c) => ({ id: c.id, hex: c.hex })),
      regions: page.regions.map((r) => ({ id: r.id, paletteId: r.paletteId })),
    }),
  );
  const geometry = encodeGeometry(page.regions.map((r) => Float64Array.from(r.polygon.flatMap((p) => [p.x, p.y]))));
  const all = new Uint8Array(head.length + geometry.length);
  all.set(head);
  all.set(geometry, head.length);
  return sha256(all);
}
