import { rgbToLab } from "../src/conversion/color.ts";
export { deltaE } from "../src/conversion/color.ts";
export const hexToRgbLab = (hex: string): [number, number, number] => { const v = parseInt(hex.slice(1), 16); const o = new Float64Array(3); rgbToLab((v >> 16) & 255, (v >> 8) & 255, v & 255, o, 0); return [o[0]!, o[1]!, o[2]!]; };
