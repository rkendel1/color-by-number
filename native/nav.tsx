/**
 * Navigation for the native app: a stack of screens with native-feeling motion. Pushing slides a screen in from the right;
 * back slides it out, from the header's back button, Android's back button, or a swipe from the left edge (iOS style).
 * Kept here, in ~150 lines, instead of adding a navigation library and its native modules.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Animated, BackHandler, Dimensions, Easing, PanResponder, StyleSheet, View } from "react-native";

export type Screen = { name: "tabs" } | { name: "color"; pictureId: string } | { name: "game"; gameId: string } | { name: "import" };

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

/** `children` render inside the navigator (always mounted, on top of the screens), so they can use `useNav`. */
export function Navigator({ render, children }: { render(screen: Screen): ReactNode; children?: ReactNode }) {
  const [stack, setStack] = useState<Array<{ key: number; screen: Screen }>>([{ key: 0, screen: { name: "tabs" } }]);
  const nextKey = useRef(1);
  const width = Dimensions.get("window").width;
  const x = useRef(new Animated.Value(0)).current; // the top screen's offset: 0 = in place, width = off to the right
  const busy = useRef(false);

  const push = useCallback(
    (screen: Screen) => {
      if (busy.current) return;
      busy.current = true;
      x.setValue(width);
      setStack((s) => [...s, { key: nextKey.current++, screen }]);
      Animated.timing(x, { toValue: 0, duration: DURATION, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start(() => (busy.current = false));
    },
    [x, width],
  );

  const back = useCallback(() => {
    if (busy.current) return;
    setStack((s) => {
      if (s.length <= 1) return s;
      busy.current = true;
      Animated.timing(x, { toValue: width, duration: DURATION - 40, easing: Easing.in(Easing.cubic), useNativeDriver: true }).start(() => {
        setStack((cur) => cur.slice(0, -1));
        x.setValue(0);
        busy.current = false;
      });
      return s;
    });
  }, [x, width]);

  const open = useCallback(
    (screen: Screen) => {
      setStack((s) => [s[0]!]);
      setTimeout(() => push(screen), 0);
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
  const swipe = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponderCapture: (e, g) => e.nativeEvent.pageX - g.dx < EDGE && g.dx > 8 && Math.abs(g.dy) < Math.abs(g.dx),
        onPanResponderMove: (_e, g) => x.setValue(Math.max(0, g.dx)),
        onPanResponderRelease: (_e, g) => {
          if (g.dx > width / 3 || g.vx > 0.6) {
            Animated.timing(x, { toValue: width, duration: 160, useNativeDriver: true }).start(() => {
              setStack((cur) => cur.slice(0, -1));
              x.setValue(0);
            });
          } else Animated.spring(x, { toValue: 0, useNativeDriver: true, bounciness: 0 }).start();
        },
        onPanResponderTerminate: () => Animated.spring(x, { toValue: 0, useNativeDriver: true }).start(),
      }),
    [x, width],
  );

  const nav = useMemo<Nav>(() => ({ push, back, open, depth: stack.length }), [push, back, open, stack.length]);
  const top = stack.length - 1;
  const under = x.interpolate({ inputRange: [0, width], outputRange: [-width * 0.25, 0], extrapolate: "clamp" });
  const shade = x.interpolate({ inputRange: [0, width], outputRange: [0.18, 0], extrapolate: "clamp" });

  return (
    <NavContext.Provider value={nav}>
      <View style={styles.fill}>
        {stack.map((entry, i) => {
          // Only the top two screens are drawn: the one in view and the one a back swipe reveals.
          if (i < top - 1) return null;
          const isTop = i === top;
          const style = top === 0 ? null : isTop ? { transform: [{ translateX: x }] } : { transform: [{ translateX: under }] };
          return (
            <Animated.View key={entry.key} style={[StyleSheet.absoluteFill, styles.screen, style]} pointerEvents={isTop ? "auto" : "none"} {...(isTop && top > 0 ? swipe.panHandlers : {})}>
              {render(entry.screen)}
              {!isTop && <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.shade, { opacity: shade }]} />}
            </Animated.View>
          );
        })}
      </View>
      {children}
    </NavContext.Provider>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  screen: { backgroundColor: "#f6efe3", shadowColor: "#000", shadowOpacity: 0.12, shadowRadius: 12, shadowOffset: { width: -2, height: 0 } },
  shade: { backgroundColor: "#000" },
});
