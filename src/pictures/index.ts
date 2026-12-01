import { buildCottagePage } from "../engine/fixtures/cottage.js";
import type { ColoringPage } from "../engine/types.js";
import { buildBalloonPage } from "./balloon.js";
import { buildBotanicalPage } from "./botanical.js";
import { buildCatPage } from "./cat.js";
import { buildLakePage } from "./lake.js";
import { buildRosettePage } from "./rosette.js";

/**
 * A picture is a reusable coloring template: geometry and palette, no one's progress. A *project* (see src/projects)
 * is one person's progress on a picture. Keeping them apart is what lets two people color the same picture, or one
 * person color it twice, without either touching the template.
 */
export interface Picture {
  /** Stable forever: projects refer to it. Equals the page id. */
  id: string;
  /** Bumped only if the picture's geometry or palette ever changes in a way old projects could not follow (see docs). */
  version: number;
  title: string;
  subject: string;
  blurb: string;
  build(): ColoringPage;
}

export const PICTURES: readonly Picture[] = [
  { id: "cottage-garden", version: 1, title: "Cottage garden", subject: "Cottage", blurb: "A little house, a path and a few flowers.", build: buildCottagePage },
  { id: "botanical-vase", version: 1, title: "Flowers in a vase", subject: "Botanical", blurb: "Daisies, tulips and a layered dahlia.", build: buildBotanicalPage },
  { id: "cozy-cat", version: 1, title: "Sleepy cat", subject: "Cozy animal", blurb: "Asleep on a cushion by a moonlit window.", build: buildCatPage },
  { id: "mountain-lake", version: 1, title: "Mountain lake", subject: "Landscape", blurb: "Sunset over snowy peaks and still water.", build: buildLakePage },
  { id: "balloon-village", version: 1, title: "Balloon over the village", subject: "Whimsy", blurb: "A striped balloon drifting above rooftops.", build: buildBalloonPage },
  { id: "rosette", version: 1, title: "Rosette", subject: "Pattern", blurb: "Rings and petals in repeating colors.", build: buildRosettePage },
];

const pages = new Map<string, ColoringPage>();

export function getPicture(id: string): Picture | undefined {
  return PICTURES.find((p) => p.id === id);
}

/** Building a page computes its label positions, so each is built once and shared (pages are never mutated). */
export function loadPage(id: string): ColoringPage | undefined {
  let page = pages.get(id);
  if (!page) {
    const picture = getPicture(id);
    if (!picture) return undefined;
    pages.set(id, (page = picture.build()));
  }
  return page;
}
