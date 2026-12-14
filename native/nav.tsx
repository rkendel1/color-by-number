/**
 * Navigation for the native app: a stack of screens with native-feeling motion. Pushing slides a screen in from the right;
 * back slides it out, from the header's back button, Android's back button, or a swipe from the left edge (iOS style).
 * Kept here, in ~150 lines, instead of adding a navigation library and its native modules.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Animated, BackHandler, Easing, PanResponder, StyleSheet, View, useWindowDimensions, type GestureResponderHandlers } from "react-native";

export type Screen =
  | { name: "tabs" }
  | { name: "color"; pictureId: string }
  | { name: "game"; gameId: string }
  | { name: "import" }
  | { name: "about" }
  // Ordering a print of one of the person's pictures, the list of their orders, and one order.
  | { name: "order"; pictureId: string }
  | { name: "orders" }
  | { name: "orderStatus"; orderId: string };

interface Nav {
  push(screen: Screen): void;
  back(): void;
  /** Go to a screen from outside (a notification or a link): on top of the tabs, replacing anything above them. */
  open(screen: Screen): void;
  depth: number;
}

const NavContext = createContext<Nav | null>(null);

export function useNav(): Nav {
  const nav = useContext(NavContext);
  if (!nav) throw new Error("useNav outside <Navigator>");
  return nav;
}

const DURATION = 260;
const EDGE = 24;

/**
 * A screen and where it is: `x` is how far it has slid off to the right, `cover` how much the screen above hides it
 * (0 to 1; a covered screen sits a quarter to the left, shaded). A screen keeps these two for as long as it exists and
 * only their values change: giving a view a different animation does not move it natively, which left the screen
 * uncovered by "back" off center.
 */
interface Entry {
  key: number;
  screen: Screen;
  x: Animated.Value;
  cover: Animated.Value;
}

const entry = (key: number, screen: Screen, x: number): Entry => ({ key, screen, x: new Animated.Value(x), cover: new Animated.Value(0) });

const to = (value: Animated.Value, toValue: number, duration: number, easing = Easing.out(Easing.cubic)) => Animated.timing(value, { toValue, duration, easing, useNativeDriver: true });

/** `children` render inside the navigator (always mounted, on top of the screens), so they can use `useNav`. */
export function Navigator({ render, children }: { render(screen: Screen): ReactNode; children?: ReactNode }) {
  const [stack, setStack] = useState<Entry[]>(() => [entry(0, { name: "tabs" }, 0)]);
  const current = useRef(stack);
  current.current = stack;
  const nextKey = useRef(1);
  const { width } = useWindowDimensions(); // follows an iPad turning or resizing
  const busy = useRef(false);

  const push = useCallback(
    (screen: Screen) => {
      if (busy.current) return;
      busy.current = true;
      const below = current.current.at(-1)!;
      const added = entry(nextKey.current++, screen, width);
      setStack((s) => [...s, added]);
      Animated.parallel([to(added.x, 0, DURATION), to(below.cover, 1, DURATION)]).start(() => (busy.current = false));
    },
    [width],
  );

  /** Slide the top screen away and drop it. */
  const pop = useCallback(
    (duration: number) => {
      const s = current.current;
      if (s.length <= 1) return;
      busy.current = true;
      const top = s.at(-1)!;
      Animated.parallel([to(top.x, width, duration, Easing.linear), to(s.at(-2)!.cover, 0, duration, Easing.linear)]).start(() => {
        setStack((cur) => cur.filter((e) => e !== top));
        busy.current = false;
      });
    },
    [width],
  );

  const back = useCallback(() => {
    if (!busy.current) pop(DURATION - 40);
  }, [pop]);

  const open = useCallback(
    (screen: Screen) => {
      const first = current.current[0]!;
      first.cover.setValue(0);
      current.current = [first];
      setStack([first]);
      push(screen);
    },
    [push],
  );

  // Android's back button goes back a screen; on the first screen it leaves the app as usual.
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (stack.length > 1) {
        back();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [stack.length, back]);

  // Swipe from the left edge to go back, following the finger.
  const swipe = useMemo(() => {
    const settle = () => {
      const s = current.current;
      Animated.parallel([to(s.at(-1)!.x, 0, 180), to(s.at(-2)!.cover, 1, 180)]).start();
    };
    return PanResponder.create({
      onMoveShouldSetPanResponderCapture: (e, g) => !busy.current && e.nativeEvent.pageX - g.dx < EDGE && g.dx > 8 && Math.abs(g.dy) < Math.abs(g.dx),
      onPanResponderTerminationRequest: () => false,
      onPanResponderMove: (_e, g) => {
        const s = current.current;
        const dx = Math.max(0, Math.min(width, g.dx));
        s.at(-1)!.x.setValue(dx);
        s.at(-2)!.cover.setValue(1 - dx / width);
      },
      onPanResponderRelease: (_e, g) => (g.dx > width / 3 || g.vx > 0.6 ? pop(160) : settle()),
      onPanResponderTerminate: settle,
    });
  }, [width, pop]);

  const nav = useMemo<Nav>(() => ({ push, back, open, depth: stack.length }), [push, back, open, stack.length]);
  const top = stack.length - 1;

  return (
    <NavContext.Provider value={nav}>
      <View style={styles.fill}>
        {stack.map((e, i) =>
          // Only the top two screens are drawn: the one in view and the one a back swipe reveals.
          i < top - 1 ? null : (
            <Layer key={e.key} entry={e} width={width} isTop={i === top} handlers={i === top && top > 0 ? swipe.panHandlers : undefined}>
              {render(e.screen)}
            </Layer>
          ),
        )}
      </View>
      {children}
    </NavContext.Provider>
  );
}

function Layer({ entry, width, isTop, handlers, children }: { entry: Entry; width: number; isTop: boolean; handlers?: GestureResponderHandlers; children: ReactNode }) {
  const [translateX, opacity] = useMemo(
    () => [Animated.add(entry.x, entry.cover.interpolate({ inputRange: [0, 1], outputRange: [0, -width * 0.25] })), entry.cover.interpolate({ inputRange: [0, 1], outputRange: [0, 0.18] })],
    [entry, width],
  );
  return (
    <Animated.View style={[StyleSheet.absoluteFill, styles.screen, { transform: [{ translateX }] }]} pointerEvents={isTop ? "auto" : "none"} {...handlers}>
      {children}
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.shade, { opacity }]} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  screen: { backgroundColor: "#f6efe3", shadowColor: "#000", shadowOpacity: 0.12, shadowRadius: 12, shadowOffset: { width: -2, height: 0 } },
  shade: { backgroundColor: "#000" },
});
