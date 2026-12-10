/**
 * The coloring page on a phone: vector regions drawn with react-native-svg, pinch to zoom, drag to pan, tap to fill,
 * double-tap to zoom in. All of the rules are the web app's own, imported unchanged: the session (engine/session), hit
 * testing (engine/geometry), viewport math (engine/viewport) and the tap-vs-pan-vs-pinch recognizer (engine/gestures).
 * This file only turns touches into those calls and draws the result.
 */
import { forwardRef, memo, useCallback, useImperativeHandle, useMemo, useRef, useState, useSyncExternalStore, type ComponentRef } from "react";
import { StyleSheet, View, type GestureResponderEvent, type LayoutChangeEvent } from "react-native";
// @ts-ignore FeltKit's build typecheck cannot see native.json modules (docs/feltkit-gaps.md, G8); `npm run typecheck:native` checks them.
import Svg, { G, Path, Text as SvgText } from "react-native-svg";
import { RegionIndex } from "../src/engine/geometry";
import { shownColors, type LayerView } from "../src/ui/layers";
import { monoPalette, shades } from "../src/ui/mono";
import { GestureRecognizer } from "../src/engine/gestures";
import type { ColoringSession, TapResult } from "../src/engine/session";
import type { ColoringPage } from "../src/engine/types";
import { applyPinch, clampViewport, fitViewport, focusOn, pan, screenToImage, zoomPreset, type Size, type Viewport } from "../src/engine/viewport";

export interface BoardHandle {
  fit(): void;
  /** Zoom to a region still to color (of the selected color first). */
  findRemaining(): void;
}

const PAPER = "#fffdf8";
const LINE = "#5a4a3f";

interface BoardProps {
  session: ColoringSession;
  onTap(result: TapResult): void;
  mono: boolean;
  /** Looking at one shade at a time: taps don't color. */
  layers?: LayerView | null;
}

export const Board = forwardRef<BoardHandle, BoardProps>(function Board({ session, onTap, mono, layers = null }, ref) {
  useSyncExternalStore(session.subscribe, () => session.version);
  const page = session.page;
  const content = useMemo<Size>(() => ({ width: page.width, height: page.height }), [page]);
  const index = useMemo(() => new RegionIndex(page.regions), [page]);
  const size = useRef<Size | null>(null);
  const origin = useRef({ x: 0, y: 0 });
  const view = useRef<ComponentRef<typeof View>>(null);
  const [vp, setVp] = useState<Viewport | null>(null);

  const setView = useCallback((next: (v: Viewport, s: Size) => Viewport) => {
    const s = size.current;
    if (s) setVp((v) => (v ? clampViewport(next(v, s), s, content) : v));
  }, [content]);

  const tap = useCallback(
    (x: number, y: number) => {
      setVp((v) => {
        if (v && !layers) {
          const p = screenToImage(v, x, y);
          onTap(session.tapRegion(index.hitTest(p.x, p.y)));
        }
        return v;
      });
    },
    [index, onTap, session, layers],
  );

  const recognizer = useMemo(
    () =>
      new GestureRecognizer({
        onTap: tap,
        onDoubleTap: (x, y) => setView((v, s) => zoomPreset(v, x, y, s, content)),
        onPan: (dx, dy) => setView((v, s) => pan(v, dx, dy, s, content)),
        onPinch: (prev, next) => setView((v, s) => applyPinch(v, prev, next, s, content)),
      }),
    [tap, setView, content],
  );

  // React Native's responder gives every finger on the view; tell the recognizer which went down, moved or lifted.
  const down = useRef(new Set<string>());
  const feed = useCallback(
    (e: GestureResponderEvent, ending: boolean) => {
      const t = e.nativeEvent.timestamp;
      const now = new Set<string>();
      for (const touch of e.nativeEvent.touches) {
        const id = String(touch.identifier);
        const x = touch.pageX - origin.current.x;
        const y = touch.pageY - origin.current.y;
        now.add(id);
        if (!down.current.has(id)) recognizer.pointerDown(Number(id), x, y, t);
        else recognizer.pointerMove(Number(id), x, y, t);
      }
      for (const touch of e.nativeEvent.changedTouches) {
        const id = String(touch.identifier);
        if (!now.has(id) || ending) {
          if (down.current.has(id)) recognizer.pointerUp(Number(id), touch.pageX - origin.current.x, touch.pageY - origin.current.y, t);
          now.delete(id);
        }
      }
      down.current = now;
    },
    [recognizer],
  );

  const onLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const { width, height } = e.nativeEvent.layout;
      size.current = { width, height };
      view.current?.measureInWindow((x: number, y: number) => (origin.current = { x, y }));
      setVp((v) => (v ? clampViewport(v, size.current!, content) : fitViewport(size.current!, content)));
    },
    [content],
  );

  useImperativeHandle(
    ref,
    () => ({
      fit: () => size.current && setVp(fitViewport(size.current, content)),
      findRemaining: () => {
        const s = size.current;
        if (!s) return;
        const sel = session.selectedColorId;
        const region = (sel !== null ? session.remainingRegions(sel)[0] : undefined) ?? page.regions.find((r) => !session.isFilled(r.id));
        if (region) setVp(focusOn(region.bbox, s, content));
      },
    }),
    [content, page, session],
  );

  // Labels are drawn only where they would be readable at this zoom; bucket the scale so panning doesn't redraw them.
  const scaleBucket = vp ? Math.round(Math.log2(vp.scale) * 4) / 4 : 0;
  return (
    <View
      ref={view}
      style={styles.board}
      onLayout={onLayout}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      onResponderTerminationRequest={() => false}
      onResponderGrant={(e) => feed(e, false)}
      onResponderMove={(e) => feed(e, false)}
      onResponderRelease={(e) => feed(e, true)}
      onResponderTerminate={(e) => feed(e, true)}
      accessible
      accessibilityLabel={`${page.title}: ${session.progress().done} of ${page.regions.length} colored`}
    >
      {vp && (
        <Svg width="100%" height="100%" pointerEvents="none">
          <G transform={`translate(${vp.tx}, ${vp.ty}) scale(${vp.scale})`}>
            {layers ? <Study page={page} mono={mono} view={layers} /> : <Regions page={page} session={session} version={session.version} mono={mono} />}
            {layers ? null : <Labels page={page} session={session} version={session.version} scale={2 ** scaleBucket} mono={mono} />}
          </G>
        </Svg>
      )}
    </View>
  );
});

function pathOf(points: ReadonlyArray<{ x: number; y: number }>): string {
  return `M${points.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join("L")}Z`;
}

/** Only the shades being looked at, painted in order so hidden lines stay hidden. */
const Study = memo(function Study({ page, mono, view }: { page: ColoringPage; mono: boolean; view: LayerView }) {
  const paths = useMemo(() => page.regions.map((r) => pathOf(r.polygon)), [page]);
  const hex = new Map((mono ? monoPalette(page.palette) : page.palette).map((c) => [c.id, c.hex]));
  const shown = shownColors(page.palette, mono, view);
  const paper = mono ? "#ffffff" : PAPER;
  return (
    <>
      {page.regions.map((r, i) => {
        const fill = shown.has(r.paletteId) ? hex.get(r.paletteId)! : paper;
        return <Path key={r.id} d={paths[i]} fill={fill} stroke={view.lines ? (mono ? "#141414" : LINE) : fill} strokeWidth={1} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />;
      })}
    </>
  );
});

const Regions = memo(function Regions({ page, session, mono }: { page: ColoringPage; session: ColoringSession; version: number; mono: boolean }) {
  const paths = useMemo(() => page.regions.map((r) => pathOf(r.polygon)), [page]);
  const hex = useMemo(() => new Map((mono ? monoPalette(page.palette) : page.palette).map((c) => [c.id, c.hex])), [page, mono]);
  const selected = session.selectedColorId;
  const highlight = session.settings.highlight;
  return (
    <>
      {page.regions.map((r, i) => {
        const filled = session.isFilled(r.id);
        const fill = filled ? hex.get(r.paletteId)! : highlight && r.paletteId === selected ? (mono ? "#e8e8e8" : "#ece3d3") : mono ? "#ffffff" : PAPER;
        return <Path key={r.id} d={paths[i]} fill={fill} stroke={mono ? "#141414" : LINE} strokeWidth={1} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />;
      })}
    </>
  );
});

const Labels = memo(function Labels({ page, session, scale, mono }: { page: ColoringPage; session: ColoringSession; version: number; scale: number; mono: boolean }) {
  const numbers = new Map(shades(page.palette, mono).map((c) => [c.id, c.number]));
  return (
    <>
      {page.regions.map((r) => {
        if (session.isFilled(r.id)) return null;
        const size = Math.min(r.clearance * 1.2, 48);
        if (size * scale < 7) return null; // unreadable at this zoom: zoom in to see it
        return (
          <SvgText key={r.id} x={r.labelPosition.x} y={r.labelPosition.y + size * 0.35} fontSize={size} fill="#7a6a5e" textAnchor="middle">
            {String(numbers.get(r.paletteId))}
          </SvgText>
        );
      })}
    </>
  );
});

const styles = StyleSheet.create({
  board: { flex: 1, backgroundColor: "#f3eadb", overflow: "hidden" },
});
