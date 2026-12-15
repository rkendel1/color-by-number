/**
 * S3-compatible presigned storage now lives in @feltdb/commerce/storage (feltkit/packages/commerce), shared by every FeltKit app that sells physical
 * products. This module re-exports it so existing imports keep working.
 */
export { amzDate, keys, presign, UPLOAD_SECONDS, VENDOR_SECONDS, type StorageConfig } from "@feltdb/commerce/storage";
