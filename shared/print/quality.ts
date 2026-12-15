/**
 * Print quality and layout now lives in @feltdb/commerce (feltkit/packages/commerce), shared by every FeltKit app that sells physical
 * products. This module re-exports it so existing imports keep working.
 */
export {
  areaInches,
  assess,
  centredCrop,
  copiesFor,
  isPlainFace,
  orient,
  pictureTarget,
  PPI_GOOD,
  PPI_GREAT,
  PPI_MIN,
  type Assessment,
  type Layout,
  type PrintTarget,
  type QualityLevel,
  type Rect,
  type Size,
  type SourceKind,
} from "@feltdb/commerce";
