/**
 * Small pieces shared by the app's screens (App.tsx) and the print-ordering screens (Order.tsx). Moved here unchanged
 * from App.tsx so both can use them without importing each other.
 */
import { memo, useEffect, useRef, type ReactNode } from "react";
import { Animated, Pressable, StyleSheet, Text, View } from "react-native";
// @ts-ignore FeltKit's build typecheck cannot see native.json modules (docs/feltkit-gaps.md, G8); `npm run typecheck:native` checks them.
import { useSafeAreaInsets } from "react-native-safe-area-context";
// @ts-ignore see above
import Svg, { Path } from "react-native-svg";
import type { ColoringPage } from "../src/engine/types";
import { monoPalette } from "../src/ui/mono";
import { useNav } from "./nav";
import { isMono } from "./prefs";
import { C } from "./theme";

export function Header({ title, subtitle, progress, children }: { title: string; subtitle?: string; progress?: number; children?: ReactNode }) {
  const nav = useNav();
  const insets = useSafeAreaInsets();
  const width = useRef(new Animated.Value(progress ?? 0)).current;
  useEffect(() => {
    Animated.timing(width, { toValue: progress ?? 0, duration: 300, useNativeDriver: false }).start();
  }, [progress, width]);
  return (
    <View style={[styles.header, { paddingTop: insets.top + 4 }]}>
      <View style={styles.headerRow}>
        {nav.depth > 1 ? <IconButton label="Back" path="m15 5-7 7 7 7" onPress={nav.back} /> : <View style={{ width: 44 }} />}
        <View style={styles.fill}>
          <Text style={styles.headerTitle} numberOfLines={1} accessibilityRole="header">
            {title}
          </Text>
          {subtitle ? (
            <Text style={styles.headerSub} numberOfLines={1} accessibilityLiveRegion="polite">
              {subtitle}
            </Text>
          ) : null}
        </View>
        {children}
      </View>
      {progress !== undefined ? (
        <View style={styles.progressTrack}>
          <Animated.View style={[styles.progressFill, { width: width.interpolate({ inputRange: [0, 1], outputRange: ["0%", "100%"] }) }]} />
        </View>
      ) : null}
    </View>
  );
}

export function IconButton({ label, path, onPress, disabled }: { label: string; path: string; onPress(): void; disabled?: boolean }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} hitSlop={8} style={({ pressed }) => [styles.iconButton, pressed && styles.pressed, disabled && styles.disabled]} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: !!disabled }}>
      <Svg width={22} height={22} viewBox="0 0 24 24">
        <Path d={path} stroke={C.ink} strokeWidth={2} fill="none" strokeLinecap="round" strokeLinejoin="round" />
      </Svg>
    </Pressable>
  );
}

/** The picture drawn small: finished colors where filled (all of them when `filled` is null, i.e. not started). */
export const Thumbnail = memo(function Thumbnail({ page, filled, width, mono = isMono() }: { page: ColoringPage; filled: readonly number[] | null; width: number; mono?: boolean }) {
  const hex = new Map((mono ? monoPalette(page.palette) : page.palette).map((c) => [c.id, c.hex]));
  const done = filled ? new Set(filled) : null;
  return (
    <Svg width={width} height={(width * page.height) / page.width} viewBox={`0 0 ${page.width} ${page.height}`} style={styles.thumb}>
      {page.regions.map((r) => (
        <Path key={r.id} d={`M${r.polygon.map((p) => `${p.x.toFixed(0)} ${p.y.toFixed(0)}`).join("L")}Z`} fill={!done || done.has(r.id) ? hex.get(r.paletteId)! : "#fffdf8"} stroke={done ? "#cdbfae" : "none"} strokeWidth={done ? 2 : 0} />
      ))}
    </Svg>
  );
});

export function PrimaryButton({ label, onPress, disabled, compact }: { label: string; onPress(): void; disabled?: boolean; compact?: boolean }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} style={({ pressed }) => [styles.primary, compact && styles.primaryCompact, pressed && styles.pressed, disabled && styles.disabled]} accessibilityRole="button" accessibilityState={{ disabled: !!disabled }}>
      <Text style={styles.primaryText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  thumb: { borderRadius: 12, backgroundColor: C.paper },
  header: { backgroundColor: C.card, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
  headerRow: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 6, paddingBottom: 6 },
  headerTitle: { fontSize: 17, fontWeight: "600", color: C.ink, textAlign: "center" },
  headerSub: { fontSize: 13, color: C.muted, textAlign: "center" },
  progressTrack: { height: 3, backgroundColor: C.line },
  progressFill: { height: 3, backgroundColor: C.accent },
  iconButton: { width: 44, height: 44, alignItems: "center", justifyContent: "center", borderRadius: 22 },
  pressed: { opacity: 0.6 },
  disabled: { opacity: 0.35 },
  primary: { backgroundColor: C.accent, borderRadius: 16, paddingVertical: 15, paddingHorizontal: 20, alignItems: "center" },
  primaryCompact: { paddingVertical: 11, paddingHorizontal: 16, borderRadius: 14 },
  primaryText: { color: C.accentInk, fontWeight: "700", fontSize: 16 },
});
