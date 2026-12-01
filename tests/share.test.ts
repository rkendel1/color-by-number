import assert from "node:assert/strict";
import test from "node:test";
import { capabilities, copyImage, fileName, pickVideoType, shareBlob, type ShareEnv } from "../src/app/share.js";

const png = new File([new Uint8Array([137, 80, 78, 71])], "a.png", { type: "image/png" });
const mp4 = new File([new Uint8Array([0])], "a.mp4", { type: "video/mp4" });

test("capabilities: a phone with a share sheet, clipboard and recorder can do everything", () => {
  const env: ShareEnv = { navigator: { share: async () => {}, canShare: () => true, clipboard: { write: async () => {} } }, ClipboardItem: class {}, MediaRecorder: { isTypeSupported: (t) => t === "video/mp4" }, canCaptureCanvas: true };
  assert.deepEqual(capabilities(png, env), { share: true, copy: true, print: true, animation: true });
  assert.equal(capabilities(mp4, env).copy, false, "only images can be copied or printed");
  assert.equal(capabilities(mp4, env).print, false);
  assert.equal(capabilities(mp4, env).share, true);
});

test("capabilities: a desktop browser without a share sheet still saves, prints and copies", () => {
  const env: ShareEnv = { navigator: { clipboard: { write: async () => {} } }, ClipboardItem: class {} };
  assert.deepEqual(capabilities(png, env), { share: false, copy: true, print: true, animation: false });
});

test("capabilities: sharing is off when the browser refuses this file type, or canShare throws", () => {
  assert.equal(capabilities(png, { navigator: { share: async () => {}, canShare: () => false } }).share, false);
  assert.equal(capabilities(png, { navigator: { share: async () => {}, canShare: () => { throw new Error("nope"); } } }).share, false);
  assert.equal(capabilities(null, { navigator: { share: async () => {}, canShare: () => true } }).share, false);
});

test("video: MP4 is preferred, WebM is the fallback, and no recorder means no animation", () => {
  const rec = (ok: string[]) => ({ isTypeSupported: (t: string) => ok.some((o) => t.startsWith(o)) });
  assert.equal(pickVideoType({ canCaptureCanvas: true, MediaRecorder: rec(["video/mp4", "video/webm"]) }), "video/mp4;codecs=avc1.42E01E");
  assert.equal(pickVideoType({ canCaptureCanvas: true, MediaRecorder: rec(["video/webm"]) }), "video/webm;codecs=vp9");
  assert.equal(pickVideoType({ canCaptureCanvas: true, MediaRecorder: rec([]) }), null);
  assert.equal(pickVideoType({ canCaptureCanvas: false, MediaRecorder: rec(["video/mp4"]) }), null);
  assert.equal(pickVideoType({ canCaptureCanvas: true }), null);
});

test("file names are safe and say what is inside", () => {
  assert.equal(fileName("Sleepy cat", "picture", "image/png"), "sleepy-cat.png");
  assert.equal(fileName("Photo, Dec 1 (2)", "page", "image/png"), "photo-dec-1-2-coloring-page.png");
  assert.equal(fileName("../../etc/passwd", "picture", "image/png"), "etc-passwd.png");
  assert.equal(fileName("!!!", "animation", "video/webm;codecs=vp9"), "picture-animation.webm");
  assert.equal(fileName("Cat", "animation", "video/mp4"), "cat-animation.mp4");
});

test("sharing: the file goes to the share sheet; closing the sheet is not an error; real failures surface", async () => {
  const seen: Array<{ files: File[]; title: string }> = [];
  const ok: ShareEnv = { navigator: { share: async (d) => void seen.push(d as never) } };
  assert.equal(await shareBlob(new Blob(["x"], { type: "image/png" }), "cat.png", "Cat", ok), "shared");
  assert.equal(seen[0]!.files[0]!.name, "cat.png");
  assert.equal(seen[0]!.files[0]!.type, "image/png");
  const closed: ShareEnv = { navigator: { share: async () => { throw Object.assign(new Error("x"), { name: "AbortError" }); } } };
  assert.equal(await shareBlob(new Blob(["x"], { type: "image/png" }), "cat.png", "Cat", closed), "cancelled");
  const broken: ShareEnv = { navigator: { share: async () => { throw Object.assign(new Error("x"), { name: "NotAllowedError" }); } } };
  await assert.rejects(shareBlob(new Blob(["x"], { type: "image/png" }), "cat.png", "Cat", broken));
});

test("copy: the image is put on the clipboard under its own type; unsupported says so", async () => {
  const written: Array<Record<string, Blob>> = [];
  class Item { constructor(public items: Record<string, Blob>) {} }
  const env: ShareEnv = { navigator: { clipboard: { write: async (i) => void written.push((i[0] as Item).items) } }, ClipboardItem: Item };
  await copyImage(new Blob(["x"], { type: "image/png" }), env);
  assert.deepEqual(Object.keys(written[0]!), ["image/png"]);
  await assert.rejects(copyImage(new Blob(["x"], { type: "image/png" }), {}), /isn't supported/);
});
