import type { ColoringPage } from "../engine/types.js";
import { pageFingerprint } from "../pictures/fingerprint.js";

/** Indirection so export and restore agree on one definition of "the same picture". */
export const pictureFingerprintFor = (page: ColoringPage): string => pageFingerprint(page);
