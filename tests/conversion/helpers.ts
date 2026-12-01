import { convert } from "../../src/conversion/engine.js";
import type { Complexity, ConversionResult } from "../../src/conversion/types.js";
import { fixture } from "../../src/conversion/fixtures/synthetic.js";

const cache = new Map<string, Promise<ConversionResult>>();

/** Conversions are deterministic, so tests share them instead of paying for each again. */
export function converted(name: string, complexity: Complexity): Promise<ConversionResult> {
  const key = `${name}/${complexity}`;
  let p = cache.get(key);
  if (!p) cache.set(key, (p = convert({ image: fixture(name).image, complexity })));
  return p;
}

export const FIXTURES = ["portrait", "landscape", "animal", "flowers", "building", "illustration", "shadows", "detail"];
