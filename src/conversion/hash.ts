/** A small, fast, deterministic checksum (two FNV-1a lanes). Detects corruption and identifies inputs; not cryptographic. */
export function checksum(bytes: ArrayLike<number>, stride = 1): string {
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ 0x9e3779b9;
  for (let i = 0; i < bytes.length; i += stride) {
    const v = bytes[i]! & 255;
    a = Math.imul(a ^ v, 0x01000193);
    b = Math.imul(b ^ v, 0x85ebca6b) + 0x27d4eb2f;
  }
  const hex = (n: number) => (n >>> 0).toString(16).padStart(8, "0");
  return hex(a) + hex(b);
}
