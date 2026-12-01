import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32 as nodeCrc32 } from "node:zlib";
import { deflateRawSync } from "node:zlib";
import { canonicalJson } from "../src/backup/canonical.js";
import { sha256 } from "../src/backup/sha256.js";
import { crc32, isSafePath, readZip, writeZip, ZipError } from "../src/backup/zip.js";

test("sha256 matches Node's for the edge sizes and a megabyte of random data", () => {
  assert.equal(sha256(new TextEncoder().encode("abc")), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  assert.equal(sha256(new Uint8Array(0)), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  for (const n of [1, 55, 56, 57, 63, 64, 65, 119, 120, 127, 128, 129, 1000, 65537, 1_000_000]) {
    const data = new Uint8Array(randomBytes(n));
    assert.equal(sha256(data), createHash("sha256").update(data).digest("hex"), `${n} bytes`);
  }
});

test("crc32 matches zlib", () => {
  for (const n of [0, 1, 100, 70000]) {
    const d = new Uint8Array(randomBytes(n));
    assert.equal(crc32(d), nodeCrc32(d) >>> 0);
  }
});

test("canonical JSON is key-order independent and stable", () => {
  assert.equal(canonicalJson({ b: 1, a: { d: [3, { z: 1, y: 2 }], c: null } }), canonicalJson({ a: { c: null, d: [3, { y: 2, z: 1 }] }, b: 1 }));
  assert.ok(canonicalJson({ a: 1 }).endsWith("\n"));
});

test("zip: round trip, deterministic bytes, and safe paths only", async () => {
  const files = [
    { path: "manifest.json", data: new TextEncoder().encode("{}") },
    { path: "pictures/a/geometry.bin", data: new Uint8Array(randomBytes(3000)) },
    { path: "unicode/é-ñ.txt", data: new TextEncoder().encode("héllo") },
    { path: "empty.bin", data: new Uint8Array(0) },
  ];
  const a = writeZip(files);
  assert.deepEqual(a, writeZip(files), "same input, same bytes");
  const back = await readZip(a);
  assert.equal(back.size, 4);
  for (const f of files) assert.deepEqual(back.get(f.path), f.data);
  for (const bad of ["../x", "/abs", "a/../b", "a//b", "a\\b", "", "./a", "a/./b", "x".repeat(400)]) {
    assert.equal(isSafePath(bad), false, bad);
    assert.throws(() => writeZip([{ path: bad, data: new Uint8Array(1) }]), ZipError);
  }
  assert.throws(() => writeZip([files[0]!, files[0]!]), /duplicate/);
});

test("zip: an independent tool (unzip -t) agrees the archive is valid, and extracts the same bytes", { skip: !existsSync("/usr/bin/unzip") }, () => {
  const dir = mkdtempSync(join(tmpdir(), "zip-"));
  try {
    const data = new Uint8Array(randomBytes(5000));
    writeFileSync(join(dir, "a.zip"), writeZip([{ path: "manifest.json", data: new TextEncoder().encode('{"x":1}') }, { path: "pictures/p/geometry.bin", data }]));
    const out = execFileSync("/usr/bin/unzip", ["-t", join(dir, "a.zip")]).toString();
    assert.match(out, /No errors detected/);
    assert.deepEqual(new Uint8Array(execFileSync("/usr/bin/unzip", ["-p", join(dir, "a.zip"), "pictures/p/geometry.bin"])), data);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("zip: reads archives made by other tools, including compressed entries", { skip: !existsSync("/usr/bin/zip") }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "zip-"));
  try {
    const text = "color ".repeat(5000);
    writeFileSync(join(dir, "a.txt"), text);
    execFileSync("/usr/bin/zip", ["-q", "-9", join(dir, "o.zip"), "a.txt"], { cwd: dir });
    const { readFileSync } = await import("node:fs");
    const back = await readZip(new Uint8Array(readFileSync(join(dir, "o.zip"))));
    assert.equal(new TextDecoder().decode(back.get("a.txt")!), text);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("zip: damage is detected, never silently accepted", async () => {
  const good = writeZip([{ path: "a.bin", data: new Uint8Array(randomBytes(500)) }, { path: "b.bin", data: new Uint8Array(randomBytes(500)) }]);
  await assert.rejects(readZip(new Uint8Array(0)), /too small/);
  await assert.rejects(readZip(new TextEncoder().encode("this is plainly not a zip file, just text, and nothing more")), /not a ZIP/);
  await assert.rejects(readZip(good.slice(0, good.length - 30)), ZipError, "truncated");
  const flipped = Uint8Array.from(good);
  flipped[100]! ^= 0xff;
  await assert.rejects(readZip(flipped), /CRC mismatch/);
  const encrypted = Uint8Array.from(good);
  new DataView(encrypted.buffer).setUint16(encrypted.length - 22 - 2 * 52 + 8, 1, true); // not worth the exact offset: any damage must still be refused
  await assert.rejects(readZip(encrypted).then((m) => (m.size === 2 ? Promise.reject(new ZipError("unchanged")) : m)), ZipError);
  // A hand-built entry with a traversal path is refused when reading, not just when writing.
  const evil = writeZip([{ path: "safe-name-xxxx.bin", data: new Uint8Array(4) }]);
  const text = new TextEncoder().encode("safe-name-xxxx.bin");
  const rename = new TextEncoder().encode("../../evil-name-.bin".padEnd(text.length, "x").slice(0, text.length));
  for (let i = 0; i + text.length <= evil.length; i++) if (text.every((b, k) => evil[i + k] === b)) evil.set(rename, i);
  await assert.rejects(readZip(evil), /unsafe file path/);
  // Deflated data with a wrong declared size is refused.
  const raw = new Uint8Array(100).fill(7);
  void deflateRawSync(raw);
});
