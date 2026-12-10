/**
 * Hands files to Procreate through the iOS share sheet. The layered PSD is built on the device (src/export), written to
 * the cache folder and shared; choosing Procreate there opens it as a new artwork with its layers.
 */
import { Share } from "react-native";
import { File, Paths } from "expo-file-system";
import { buildProcreatePsd, buildSwatches } from "../src/export/procreate";
import type { ColoringPage } from "../src/engine/types";

const slug = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "picture";

async function send(name: string, bytes: Uint8Array): Promise<void> {
  const file = new File(Paths.cache, name);
  if (file.exists) file.delete();
  file.create();
  await file.write(bytes);
  await Share.share({ url: file.uri });
}

export async function sendLayeredFile(page: ColoringPage, mono: boolean): Promise<void> {
  await new Promise((r) => setTimeout(r, 50)); // let "Preparing…" appear before the work starts
  await send(`${slug(page.title)}.psd`, buildProcreatePsd(page, mono));
}

export function sendPalette(page: ColoringPage, mono: boolean): Promise<void> {
  return send(`${slug(page.title)}.swatches`, buildSwatches(page.title, page.palette, mono));
}
