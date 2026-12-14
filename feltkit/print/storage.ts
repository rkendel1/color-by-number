/**
 * Private, short-lived storage for print files, on any S3-compatible object store (AWS S3, Cloudflare R2, Tigris on
 * Fly). The bucket is private; every access is a presigned URL (AWS Signature Version 4, query authentication) that
 * names one object, one method, and expires:
 *
 * - the app PUTs the customer's source (their photo, or their finished picture's shapes) to a URL valid 15 minutes;
 * - the server reads it, prepares the print file and PUTs that;
 * - the vendor GETs the print file from a URL valid 7 days (the SigV4 maximum), and only that one object.
 *
 * Objects are deleted as soon as they are not needed (see prints.ts, `cleanup`): the source once the print file is
 * made, the print file once the vendor has downloaded it, or when the order is abandoned. A bucket lifecycle rule
 * (docs/print-fulfillment/onboarding.md) deletes anything left after 30 days, in case the server never gets to it.
 *
 * Implemented with node:crypto, no SDK: the signing is ~40 lines and tested against AWS's published example.
 */
import { createHash, createHmac } from "node:crypto";

export interface StorageConfig {
  /** e.g. https://fly.storage.tigris.dev or https://<account>.r2.cloudflarestorage.com */
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

const hmac = (key: string | Buffer, data: string) => createHmac("sha256", key).update(data, "utf8").digest();
const sha256hex = (data: string) => createHash("sha256").update(data, "utf8").digest("hex");
/** RFC 3986, as SigV4 wants: everything but unreserved characters escaped. */
const rfc3986 = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

export function amzDate(at: Date): { stamp: string; day: string } {
  const stamp = at.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  return { stamp, day: stamp.slice(0, 8) };
}

/**
 * A presigned URL for `method` on `key`, path-style (`<endpoint>/<bucket>/<key>`). `signedHeaders` (lower-case names)
 * must then be sent with exactly these values: for an upload, content-type, so the app cannot store another type.
 */
export function presign(
  config: StorageConfig,
  method: "GET" | "PUT" | "HEAD" | "DELETE",
  key: string,
  expiresSeconds: number,
  at: Date = new Date(),
  signedHeaders: Record<string, string> = {},
  options: { virtualHost?: boolean } = {},
): string {
  if (!(expiresSeconds >= 1 && expiresSeconds <= 604_800)) throw new Error("a presigned URL lasts 1 second to 7 days");
  const endpoint = new URL(config.endpoint);
  const host = options.virtualHost ? `${config.bucket}.${endpoint.host}` : endpoint.host;
  const path = (options.virtualHost ? "" : `/${rfc3986(config.bucket)}`) + "/" + key.split("/").map(rfc3986).join("/");
  const { stamp, day } = amzDate(at);
  const scope = `${day}/${config.region}/s3/aws4_request`;
  const headers: Record<string, string> = { host, ...Object.fromEntries(Object.entries(signedHeaders).map(([k, v]) => [k.toLowerCase(), v.trim()])) };
  const headerNames = Object.keys(headers).sort();
  const query: Record<string, string> = {
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${config.accessKeyId}/${scope}`,
    "X-Amz-Date": stamp,
    "X-Amz-Expires": String(expiresSeconds),
    "X-Amz-SignedHeaders": headerNames.join(";"),
  };
  const canonicalQuery = Object.keys(query)
    .sort()
    .map((k) => `${rfc3986(k)}=${rfc3986(query[k]!)}`)
    .join("&");
  const canonicalRequest = [method, path, canonicalQuery, headerNames.map((h) => `${h}:${headers[h]}\n`).join(""), headerNames.join(";"), "UNSIGNED-PAYLOAD"].join("\n");
  const toSign = ["AWS4-HMAC-SHA256", stamp, scope, sha256hex(canonicalRequest)].join("\n");
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${config.secretAccessKey}`, day), config.region), "s3"), "aws4_request");
  const signature = createHmac("sha256", signingKey).update(toSign, "utf8").digest("hex");
  return `${endpoint.protocol}//${host}${path}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

export const keys = {
  source: (orderId: string) => `orders/${orderId}/source`,
  print: (orderId: string, ext: "png" | "jpg") => `orders/${orderId}/print.${ext}`,
};

export const UPLOAD_SECONDS = 15 * 60;
export const VENDOR_SECONDS = 7 * 24 * 3600;
