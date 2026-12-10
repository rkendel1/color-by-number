import assert from "node:assert/strict";
import test from "node:test";
import { decodeFilled, encodeFilled, reach } from "../src/app/pictureLink.js";
import { parseRoute, routeHref } from "../src/app/router.js";
import { copyText, fileName } from "../src/app/share.js";
import { PICTURES, loadPage } from "../src/pictures/index.js";
import { monoPalette } from "../src/ui/mono.js";

const level = (hex: string) => parseInt(hex.slice(1, 3), 16);

test("black and white: every starter palette becomes distinct greys in the same light-to-dark order", () => {
  const lum = (hex: string) => 0.299 * level(hex) + 0.587 * parseInt(hex.slice(3, 5), 16) + 0.114 * parseInt(hex.slice(5, 7), 16);
  for (const picture of PICTURES) {
    const palette = loadPage(picture.id)!.palette;
    const greys = monoPalette(palette);
    assert.deepEqual(greys.map((c) => c.id), palette.map((c) => c.id), picture.id);
    assert.ok(greys.every((c) => /^#([0-9a-f]{2})\1\1$/.test(c.hex)), `${picture.id}: only greys`);
    assert.equal(new Set(greys.map((c) => c.hex)).size, greys.length, `${picture.id}: no two shades alike`);
    const order = [...palette].sort((a, b) => lum(a.hex) - lum(b.hex) || a.id - b.id).map((c) => level(greys.find((g) => g.id === c.id)!.hex));
    assert.deepEqual(order, [...order].sort((a, b) => a - b), `${picture.id}: order kept`);
  }
});

test("a picture link carries exactly which regions are colored", () => {
  for (const filled of [[1], [1, 8, 9, 64], [2, 3, 5, 7, 11, 13]]) assert.deepEqual(decodeFilled(encodeFilled(filled, 64), 64), filled);
  assert.equal(encodeFilled([], 5), "none");
  assert.equal(encodeFilled([1, 2, 3, 4, 5], 5), "all");
  assert.deepEqual(decodeFilled("all", 3), [1, 2, 3]);
  assert.deepEqual(decodeFilled("***", 3), [], "a damaged link opens blank");
  assert.ok(encodeFilled(Array.from({ length: 200 }, (_, i) => i * 2 + 1), 400).length < 80, "short enough to send in a message");
});

test("a picture link is a route that survives a round trip", () => {
  for (const mono of [true, false]) {
    const route = { name: "shared", pictureId: "cozy-cat", code: "AbC-_9", mono } as const;
    assert.deepEqual(parseRoute(routeHref(route)), route);
  }
});

test("links say when only this computer or network can open them", () => {
  assert.equal(reach("localhost"), "this-computer");
  assert.equal(reach("192.168.1.20"), "this-network");
  assert.equal(reach("color.example.com"), "anywhere");
});

test("copy uses the clipboard where there is one, and line art has its own file name", async () => {
  const written: string[] = [];
  await copyText("https://example.com/#/p/rosette/all", { navigator: { clipboard: { writeText: async (t) => void written.push(t) } } });
  assert.deepEqual(written, ["https://example.com/#/p/rosette/all"]);
  await assert.rejects(copyText("x", {}), /isn't supported/);
  assert.equal(fileName("Sleepy cat", "lineart", "image/png"), "sleepy-cat-line-art.png");
});
