/** The welcome shown on first launch (and again from About): four pages, swiped or stepped through. */
import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from "react";
import { Animated, Easing, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
// @ts-ignore FeltKit's build typecheck cannot see native.json modules (docs/feltkit-gaps.md, G8)
import Svg, { Circle, G, Path, Rect, Text as SvgText } from "react-native-svg";
// @ts-ignore same as above
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Logo } from "./Logo";
import { openPolicy } from "./links";
import { C } from "./theme";

const PAGES: Array<{ title: string; text: string; art(size: number, active: boolean): ReactNode }> = [
  { title: "Color Anything", text: "When you're bored, make something. Calm color-by-number, with no ads and no rush.", art: (size, active) => <Bloom size={size} active={active} /> },
  { title: "Tap a number, fill a shape", text: "Pick a color, tap where its number is, and watch the picture come to life.", art: (size, active) => <TapDemo size={size} active={active} /> },
  { title: "Make it from your art", text: "Turn a photo, flash or line drawing into a page. Study it in 3, 5 or 7 shades and send it to Procreate.", art: (size) => <ShadeDemo size={size} /> },
  { title: "Color with a friend", text: "Take turns on one picture. Your own photos never leave this device.", art: (size) => <Together size={size} /> },
];

export function Onboarding({ onDone }: { onDone(): void }) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const x = useRef(new Animated.Value(0)).current;
  const [page, setPage] = useState(0);
  const art = Math.min(width - 72, height * 0.42, 440);
  const last = page === PAGES.length - 1;
  // Keep the page in view when an iPad turns.
  useEffect(() => scroll.current?.scrollTo({ x: page * width, animated: false }), [width]); // eslint-disable-line react-hooks/exhaustive-deps
  const next = () => {
    if (last) return onDone();
    scroll.current?.scrollTo({ x: (page + 1) * width, animated: true });
    setPage(page + 1);
  };
  return (
    <View style={[styles.fill, { paddingTop: insets.top, paddingBottom: Math.max(insets.bottom, 16) }]}>
      <View style={styles.top}>
        {!last && (
          <Pressable onPress={onDone} hitSlop={12} accessibilityRole="button">
            <Text style={styles.skip}>Skip</Text>
          </Pressable>
        )}
      </View>
      <Animated.ScrollView
        ref={scroll}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        scrollEventThrottle={16}
        onScroll={Animated.event([{ nativeEvent: { contentOffset: { x } } }], { useNativeDriver: false, listener: (e: { nativeEvent: { contentOffset: { x: number } } }) => setPage(Math.round(e.nativeEvent.contentOffset.x / width)) })}
      >
        {PAGES.map((p, i) => (
          <View key={p.title} style={[styles.page, { width }]} accessibilityElementsHidden={i !== page}>
            <Animated.View style={{ transform: [{ translateX: x.interpolate({ inputRange: [(i - 1) * width, i * width, (i + 1) * width], outputRange: [width * 0.25, 0, -width * 0.25] }) }] }}>{p.art(art, i === page)}</Animated.View>
            <Text style={styles.title} accessibilityRole="header">
              {p.title}
            </Text>
            <Text style={styles.text}>{p.text}</Text>
          </View>
        ))}
      </Animated.ScrollView>
      <View style={styles.dots} accessibilityLabel={`Page ${page + 1} of ${PAGES.length}`}>
        {PAGES.map((p, i) => (
          <Animated.View key={p.title} style={[styles.dot, { width: x.interpolate({ inputRange: [(i - 1) * width, i * width, (i + 1) * width], outputRange: [8, 24, 8], extrapolate: "clamp" }), opacity: x.interpolate({ inputRange: [(i - 1) * width, i * width, (i + 1) * width], outputRange: [0.35, 1, 0.35], extrapolate: "clamp" }) }]} />
        ))}
      </View>
      <View style={styles.bottom}>
        <Pressable onPress={next} style={({ pressed }) => [styles.button, pressed && { opacity: 0.7 }]} accessibilityRole="button">
          <Text style={styles.buttonText}>{last ? "Start coloring" : "Next"}</Text>
        </Pressable>
        <Text style={styles.policy} onPress={openPolicy} accessibilityRole="link">
          Privacy &amp; user policy
        </Text>
      </View>
    </View>
  );
}

/** The logo turning open, then settling. */
function Bloom({ size, active }: { size: number; active: boolean }) {
  const t = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (active) Animated.timing(t, { toValue: 1, duration: 900, easing: Easing.out(Easing.back(1.4)), useNativeDriver: true }).start();
  }, [active, t]);
  return (
    <Animated.View style={{ transform: [{ scale: t.interpolate({ inputRange: [0, 1], outputRange: [0.3, 1] }) }, { rotate: t.interpolate({ inputRange: [0, 1], outputRange: ["-90deg", "0deg"] }) }], opacity: t.interpolate({ inputRange: [0, 0.4], outputRange: [0, 1], extrapolate: "clamp" }) }}>
      <Logo size={size} />
    </Animated.View>
  );
}

/** Counts up while its page is in view, then starts over: drives the little demonstrations. */
function useSteps(count: number, active: boolean, every = 650): number {
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (!active) return setStep(0);
    const timer = setInterval(() => setStep((s) => (s + 1) % (count + 3)), every);
    return () => clearInterval(timer);
  }, [active, count, every]);
  return step;
}

const SCENE = [
  { d: "M0 0H300V190C220 150 90 215 0 180Z", fill: "#a9d2ea", at: [58, 52], n: 1 },
  { d: "M0 180C90 215 220 150 300 190V300H0Z", fill: "#9ccb7e", at: [248, 262], n: 2 },
  { d: "M40 205L128 82L216 193C150 178 100 196 40 205Z", fill: "#6b5b95", at: [128, 160], n: 3 },
  { d: "M230 44a36 36 0 1 0 .1 0Z", fill: "#f6d065", at: [230, 80], n: 4 },
  { d: "M96 236a40 24 0 1 0 .1 0Z", fill: "#e8604c", at: [96, 260], n: 5 },
] as const;

function TapDemo({ size, active }: { size: number; active: boolean }) {
  const done = useSteps(SCENE.length, active);
  return (
    <View style={[styles.frame, { width: size, height: size }]}>
      <Svg width="100%" height="100%" viewBox="0 0 300 300">
        {SCENE.map((r, i) => (
          <G key={r.n}>
            <Path d={r.d} fill={i < done ? r.fill : C.card} stroke="#b9a893" strokeWidth={2} />
            {i >= done && (
              <SvgText x={r.at[0]} y={r.at[1] + 6} fontSize={18} fontWeight="700" fill={C.muted} textAnchor="middle">
                {String(r.n)}
              </SvgText>
            )}
          </G>
        ))}
      </Svg>
    </View>
  );
}

/** A shaded ball as a three-value study: 1 is the darkest, as in the app. */
function ShadeDemo({ size }: { size: number }) {
  return (
    <View style={[styles.frame, { width: size, height: size }]}>
      <Svg width="100%" height="100%" viewBox="0 0 300 300">
        <Rect width={300} height={300} fill="#f1ece4" />
        <Circle cx={150} cy={126} r={96} fill="#4a423c" />
        <Path d="M150 30C203 30 246 73 246 126C246 150 237 172 222 189C150 200 82 160 70 78C90 49 118 30 150 30Z" fill="#9a928a" />
        <Path d="M170 46C204 56 228 88 224 122C190 138 138 108 128 62C140 50 154 44 170 46Z" fill="#fffdf8" />
        {[
          { x: 112, y: 188, n: "1", light: true },
          { x: 118, y: 108, n: "2", light: true },
          { x: 184, y: 92, n: "3", light: false },
        ].map((l) => (
          <SvgText key={l.n} x={l.x} y={l.y} fontSize={22} fontWeight="700" fill={l.light ? "#fff" : C.ink} textAnchor="middle">
            {l.n}
          </SvgText>
        ))}
        {["#4a423c", "#9a928a", "#fffdf8"].map((fill, i) => (
          <G key={fill}>
            <Circle cx={100 + i * 50} cy={262} r={19} fill={fill} stroke="#b9a893" strokeWidth={2} />
            <SvgText x={100 + i * 50} y={268} fontSize={17} fontWeight="700" fill={i === 2 ? C.ink : "#fff"} textAnchor="middle">
              {String(i + 1)}
            </SvgText>
          </G>
        ))}
      </Svg>
    </View>
  );
}

function Together({ size }: { size: number }) {
  return (
    <View style={[styles.frame, { width: size, height: size }]}>
      <Svg width="100%" height="100%" viewBox="0 0 300 300">
        <Path d="M42 62h140a22 22 0 0 1 22 22v44a22 22 0 0 1-22 22H92l-34 28v-28H42a22 22 0 0 1-22-22V84a22 22 0 0 1 22-22Z" fill="#e8604c" />
        <Path d="M258 142H132a22 22 0 0 0-22 22v44a22 22 0 0 0 22 22h82l34 28v-28h10a22 22 0 0 0 22-22v-44a22 22 0 0 0-22-22Z" fill="#3f8f8a" />
        <SvgText x={111} y={113} fontSize={22} fontWeight="700" fill="#fff" textAnchor="middle">
          Your turn!
        </SvgText>
        <SvgText x={195} y={193} fontSize={22} fontWeight="700" fill="#fff" textAnchor="middle">
          Done. Yours!
        </SvgText>
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: C.paper },
  top: { height: 44, alignItems: "flex-end", justifyContent: "center", paddingHorizontal: 24 },
  skip: { color: C.muted, fontWeight: "600", fontSize: 16 },
  page: { alignItems: "center", justifyContent: "center", paddingHorizontal: 36, gap: 16 },
  frame: { backgroundColor: C.card, borderRadius: 32, overflow: "hidden", shadowColor: "#5a4632", shadowOpacity: 0.12, shadowRadius: 18, shadowOffset: { width: 0, height: 8 } },
  title: { fontSize: 30, fontWeight: "800", color: C.ink, textAlign: "center", marginTop: 12 },
  text: { fontSize: 17, lineHeight: 25, color: C.muted, textAlign: "center", maxWidth: 440 },
  dots: { flexDirection: "row", justifyContent: "center", gap: 8, paddingVertical: 16 },
  dot: { height: 8, borderRadius: 4, backgroundColor: C.accent },
  bottom: { paddingHorizontal: 28, gap: 14, alignItems: "center" },
  button: { backgroundColor: C.accent, borderRadius: 18, paddingVertical: 17, alignSelf: "stretch", alignItems: "center", maxWidth: 440, width: "100%", marginHorizontal: "auto" },
  buttonText: { color: C.accentInk, fontWeight: "700", fontSize: 17 },
  policy: { color: C.muted, fontSize: 13, textDecorationLine: "underline" },
});
