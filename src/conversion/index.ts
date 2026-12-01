/**
 * Image-to-coloring engine: public surface.
 *
 *   const { document, assets } = await convert({ image, complexity: "standard" }, { signal, onStage });
 *   const page = toColoringPage(document, assets.geometry, { id, title });   // what the Slice 1A canvas consumes
 *
 * `convertInWorker` runs the same engine in a Web Worker (recommended in the app); `decodeImage` turns a picture file into
 * the `ImageSource` the engine takes.
 */
export { convert } from "./engine";
export { convertInWorker, warmUpConversion } from "./client";
export { decodeImage } from "./decode";
export { toColoringPage, buildColoringPage } from "./adapter";
export { decodeGeometry, decodeRegionMap } from "./assets";
export { PROFILES, PAGE_WIDTH } from "./profiles";
export {
  ALGORITHMS,
  ConversionError,
  DOCUMENT_FORMAT,
  DOCUMENT_VERSION,
  STAGES,
  type Complexity,
  type ConversionDocument,
  type ConversionRequest,
  type ConversionResult,
  type ConvertOptions,
  type ImageSource,
  type Stage,
  type StageEvent,
  type ValidationReport,
} from "./types";
