/** The mark (assets/brand/mark.svg), drawn: a flower with one petal still waiting for its color. */
// @ts-ignore FeltKit's build typecheck cannot see native.json modules (docs/feltkit-gaps.md, G8)
import Svg, { Circle, G, Path } from "react-native-svg";

const PETAL = "M0-96C-78-150-186-236-150-326C-120-398-36-398 0-338C36-398 120-398 150-326C186-236 78-150 0-96Z";
const FILLS = ["#e8604c", "#fffdf8", "#3f8f8a", "#6b5b95", "#f2a93b"];
const LINE = "#33261f";

export function Logo({ size, filled = false }: { size: number; filled?: boolean }) {
  return (
    <Svg width={size} height={size} viewBox="-410 -430 820 820" accessibilityLabel="Color Anything logo">
      <G stroke={LINE} strokeWidth={30} strokeLinejoin="round">
        {FILLS.map((fill, i) => (
          <Path key={i} d={PETAL} rotation={i * 72} origin="0, 0" fill={filled && i === 1 ? "#a8d3ea" : fill} />
        ))}
        <Circle r={104} fill="#f6d065" />
      </G>
      {!filled && <Path d="M214-112L250-140V-16" stroke={LINE} strokeWidth={30} fill="none" strokeLinecap="round" strokeLinejoin="round" />}
    </Svg>
  );
}
