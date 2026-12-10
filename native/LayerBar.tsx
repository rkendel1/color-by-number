/**
 * Look at one shade at a time: tap a number or step with the arrows; "Build up" shows 1 through it together; "Lines"
 * turns the outlines off. On iPhone and iPad it also sends the layered file and palette to Procreate.
 */
import { useEffect, useRef, useState, type ComponentRef } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
// @ts-ignore FeltKit's build typecheck cannot see native.json modules (docs/feltkit-gaps.md, G8); `npm run typecheck:native` checks them.
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { ColoringPage } from "../src/engine/types";
import { clampStep, describeView, type LayerView } from "../src/ui/layers";
import { shades } from "../src/ui/mono";
import { sendLayeredFile, sendPalette } from "./procreate";

export function LayerBar({ page, mono, view, set, onClose }: { page: ColoringPage; mono: boolean; view: LayerView; set(view: LayerView): void; onClose(): void }) {
  const insets = useSafeAreaInsets();
  const key = shades(page.palette, mono);
  const go = (step: number) => set({ ...view, step: clampStep(step, key.length) });
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  useEffect(() => scroll.current?.scrollTo({ x: Math.max(0, (view.step - 1) * 52 - 130), animated: true }), [view.step]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const send = (work: () => Promise<void>) => () => {
    setBusy(true);
    setProblem(null);
    work()
      .catch(() => setProblem("Couldn't make the file. Try again."))
      .finally(() => setBusy(false));
  };

  return (
    <View style={[styles.bar, { paddingBottom: Math.max(insets.bottom, 8) }]}>
      <View style={styles.row}>
        <View style={styles.row}>
          <Chip label="Just one" on={!view.build} onPress={() => set({ ...view, build: false })} />
          <Chip label="Build up" on={view.build} onPress={() => set({ ...view, build: true })} />
        </View>
        <Chip label="Lines" on={view.lines} onPress={() => set({ ...view, lines: !view.lines })} />
      </View>
      <View style={styles.row}>
        <Arrow label="Previous number" text="‹" disabled={view.step <= 1} onPress={() => go(view.step - 1)} />
        <ScrollView ref={scroll} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.numbers} style={styles.fill}>
          {key.map((c) => (
            <Pressable key={c.id} onPress={() => go(c.number)} accessibilityRole="radio" accessibilityState={{ checked: c.number === view.step }} accessibilityLabel={`Number ${c.number}, ${c.name}`} style={[styles.number, view.build && c.number < view.step && styles.numberIn]}>
              <View style={[styles.dot, { backgroundColor: c.hex }, c.number === view.step && styles.dotOn]}>
                <Text style={[styles.dotText, { color: parseInt(c.hex.slice(3, 5), 16) > 150 ? "#3f342c" : "#ffffff" }]}>{c.number}</Text>
              </View>
            </Pressable>
          ))}
        </ScrollView>
        <Arrow label="Next number" text="›" disabled={view.step >= key.length} onPress={() => go(view.step + 1)} />
      </View>
      <View style={[styles.row, styles.wrap]}>
        <Text style={styles.status} accessibilityLiveRegion="polite">
          {problem ?? (busy ? "Preparing…" : describeView(view))}
        </Text>
        {Platform.OS === "ios" ? (
          <>
            <Chip label="Send to Procreate" disabled={busy} onPress={send(() => sendLayeredFile(page, mono))} />
            <Chip label="Palette" disabled={busy} onPress={send(() => sendPalette(page, mono))} />
          </>
        ) : null}
        <Chip label="Done" on onPress={onClose} />
      </View>
    </View>
  );
}

function Chip({ label, on, disabled, onPress }: { label: string; on?: boolean; disabled?: boolean; onPress(): void }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityState={{ selected: on, disabled }} style={[styles.chip, on && styles.chipOn, disabled && styles.off]}>
      <Text style={[styles.chipText, on && styles.chipTextOn]}>{label}</Text>
    </Pressable>
  );
}

function Arrow({ label, text, disabled, onPress }: { label: string; text: string; disabled: boolean; onPress(): void }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={label} style={[styles.arrow, disabled && styles.off]}>
      <Text style={styles.arrowText}>{text}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  bar: { backgroundColor: "#fffdf8", borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: "#e6dccd", paddingHorizontal: 8, paddingTop: 8, gap: 8 },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 },
  wrap: { flexWrap: "wrap", justifyContent: "flex-end" },
  status: { flex: 1, minWidth: 110, color: "#8a7b6f" },
  chip: { paddingVertical: 10, paddingHorizontal: 14, borderRadius: 999, backgroundColor: "#f1e9dc" },
  chipOn: { backgroundColor: "#5f8f6b" },
  chipText: { fontWeight: "600", color: "#3f342c" },
  chipTextOn: { color: "#ffffff" },
  off: { opacity: 0.35 },
  numbers: { gap: 6, paddingVertical: 4 },
  number: { padding: 3, borderRadius: 28 },
  numberIn: { backgroundColor: "#d9e8dc" },
  dot: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", borderWidth: 3, borderColor: "transparent" },
  dotOn: { borderColor: "#5f8f6b" },
  dotText: { fontWeight: "700", fontSize: 15 },
  arrow: { width: 36, height: 44, alignItems: "center", justifyContent: "center" },
  arrowText: { fontSize: 30, color: "#3f342c" },
});
