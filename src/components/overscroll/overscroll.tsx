// overscroll makes the app feel alive: pulling a list past its top or bottom
// edge opens a drifting mesh gradient in the moon logo colors behind the
// content, makes the main action glow, and lets the content spread a little
// like a stretched rope. everything runs on the ui thread; react never
// re-renders during a pull.
//
// ios lists bounce past their edges, so the scroll offset gives the pull.
// android lists stop at their edges, so a pan gesture that runs together with
// the list measures the finger travel past an edge, resists it like the ios
// rubber band, and shifts the content by that amount to open the same gap.
import type { ReactElement, ReactNode } from 'react';
import { Children, createContext, Fragment, isValidElement, useContext, useMemo } from 'react';
import type { ColorValue, LayoutChangeEvent, StyleProp, ViewStyle } from 'react-native';
import { Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Canvas, Circle, Group, RadialGradient, vec } from '@shopify/react-native-skia';
import { GestureDetector, useNativeGesture, usePanGesture, useSimultaneousGestures } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedReaction,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { BRAND_MOON_COLORS } from '@/theme/brand';
import { useFixedColor } from '@/theme/ThemeProvider';

import {
  lightMotion,
  maxScrollOffset,
  overscrollDistances,
  overscrollIntensity,
  overscrollSpread,
  rubberBand,
  stepEdgePull,
} from './overscroll-math';

export type Overscroll = {
  // points past the top and bottom edges, written on the ui thread
  top: SharedValue<number>;
  bottom: SharedValue<number>;
  // android only: true when the app shifts the content itself to open the
  // gap a pull makes (ios scroll views bounce on their own)
  shiftsContent: boolean;
  // reduce motion keeps the light and drops every movement
  reduceMotion: boolean;
};

const OverscrollContext = createContext<Overscroll | null>(null);

// shares a pull with the reacting elements; OverscrollArea uses it, and
// tests use it to set a pull directly
export function OverscrollProvider({ value, children }: { value: Overscroll; children: ReactNode }) {
  return <OverscrollContext.Provider value={value}>{children}</OverscrollContext.Provider>;
}

export function useOverscrollContext(): Overscroll | null {
  return useContext(OverscrollContext);
}

const isAndroid = Platform.OS === 'android';

// how quickly an android pull settles back after the finger lifts
const releaseMs = 320;

// tracks the pull on one scroll view. spread `listProps` on the
// Animated.ScrollView or Animated.FlatList and wrap it in <OverscrollArea>.
export function useOverscroll() {
  const top = useSharedValue(0);
  const bottom = useSharedValue(0);
  const reduceMotion = useReducedMotion();
  const { height: windowHeight } = useWindowDimensions();

  // android: where the list rests and how far the finger has travelled past
  // an edge in the current drag
  const scrollY = useSharedValue(0);
  const contentHeight = useSharedValue(0);
  const viewport = useSharedValue(windowHeight);
  const pullTop = useSharedValue(0);
  const pullBottom = useSharedValue(0);
  const lastTranslation = useSharedValue(0);

  const onScroll = useAnimatedScrollHandler({
    onScroll: (event) => {
      if (isAndroid) {
        scrollY.value = event.contentOffset.y;
        return;
      }
      const distances = overscrollDistances({
        offset: event.contentOffset.y,
        contentHeight: event.contentSize.height,
        viewportHeight: event.layoutMeasurement.height,
        insetTop: event.contentInset?.top ?? 0,
        insetBottom: event.contentInset?.bottom ?? 0,
      });
      // skip writes inside the range so idle scrolling wakes nothing
      if (top.value !== distances.top) top.value = distances.top;
      if (bottom.value !== distances.bottom) bottom.value = distances.bottom;
    },
  });

  // android: the list's own scrolling stops while a pull is active, so a
  // move back unwinds the pull instead of also scrolling the list
  const nativeEnabled = useSharedValue(true);
  const native = useNativeGesture({ enabled: nativeEnabled });
  const pan = usePanGesture({
    enabled: isAndroid,
    // vertical drags only, so row swipes and chart scrubs keep working
    activeOffsetY: [-6, 6],
    failOffsetX: [-14, 14],
    simultaneousWith: native,
    onActivate: (event) => {
      lastTranslation.value = event.translationY;
    },
    onUpdate: (event) => {
      const dy = event.translationY - lastTranslation.value;
      lastTranslation.value = event.translationY;
      const maxY = maxScrollOffset({
        contentHeight: contentHeight.value, viewportHeight: viewport.value, insetTop: 0, insetBottom: 0,
      });
      const pull = stepEdgePull(
        { top: pullTop.value, bottom: pullBottom.value },
        dy,
        scrollY.value <= 0.5,
        scrollY.value >= maxY - 0.5,
      );
      pullTop.value = pull.top;
      pullBottom.value = pull.bottom;
      top.value = rubberBand(pull.top, viewport.value);
      bottom.value = rubberBand(pull.bottom, viewport.value);
      // while pulled, the list holds still at its edge
      const pulled = pull.top > 0 || pull.bottom > 0;
      if (nativeEnabled.value === pulled) nativeEnabled.value = !pulled;
    },
    onFinalize: () => {
      nativeEnabled.value = true;
      pullTop.value = 0;
      pullBottom.value = 0;
      const settle = { duration: releaseMs, easing: Easing.out(Easing.cubic) };
      if (top.value > 0) top.value = withTiming(0, settle);
      if (bottom.value > 0) bottom.value = withTiming(0, settle);
    },
  });
  const gesture = useSimultaneousGestures(native, pan);

  const overscroll = useMemo<Overscroll>(
    () => ({ top, bottom, shiftsContent: isAndroid, reduceMotion }),
    [top, bottom, reduceMotion],
  );
  const listProps = {
    onScroll,
    scrollEventThrottle: 16,
    // android's own stretch effect would fight the app's bounce
    overScrollMode: 'never',
    // android: the list's size tells where its bottom edge rests before the
    // first scroll event; these run on layout, never during a pull
    onLayout: (event: LayoutChangeEvent) => { viewport.value = event.nativeEvent.layout.height; },
    onContentSizeChange: (_width: number, height: number) => { contentHeight.value = height; },
  } as const;
  return { overscroll, gesture, listProps };
}

type OverscrollAreaProps = {
  value: Overscroll;
  gesture: ReturnType<typeof useOverscroll>['gesture'];
  children: ReactNode;
};

// shares the pull with the reacting elements and, on android, attaches the
// pull gesture to the scroll view inside
export function OverscrollArea({ value, gesture, children }: OverscrollAreaProps) {
  return (
    <OverscrollContext.Provider value={value}>
      {isAndroid ? <GestureDetector gesture={gesture}>{children as ReactElement}</GestureDetector> : children}
    </OverscrollContext.Provider>
  );
}

// android: how far the app shifts the content to open the pulled gap
function contentShift(overscroll: Overscroll): number {
  'worklet';
  return overscroll.shiftsContent ? overscroll.top.value - overscroll.bottom.value : 0;
}

// keeps the light behind the content. a list wraps its header and footer in
// its own view, so pass this as ListHeaderComponentStyle and
// ListFooterComponentStyle too; otherwise the bottom light, which renders
// after the items, covers the last rows.
export const overscrollGlowLayer = { zIndex: -1 } as const;

type OverscrollGlowProps = {
  edge: 'top' | 'bottom';
  // the scroll content padding on this edge and at the sides, so the light
  // starts at the content edge and reaches the screen edges
  edgeInset: number;
  sideInset: number;
  // the gap between content items, so the light adds no extra space
  contentGap: number;
  maxOpacity?: number;
};

// one full loop of the drifting clouds
const lightLoopMs = 12000;

// a mesh gradient: a few very large, very soft clouds of the moon colors
// that overlap and blend into each other, with no edges or lines. x is the
// center as a fraction of the width, distance is points from the content
// edge, rx and ry are the half width and half height as fractions of the
// width, and tone picks a moon color.
const lights = [
  { x: 0.05, distance: 40, rx: 0.75, ry: 0.85, tone: 0 },
  { x: 0.7, distance: 20, rx: 0.65, ry: 0.7, tone: 2 },
  { x: 1.0, distance: 200, rx: 0.8, ry: 0.95, tone: 1 },
  { x: 0.25, distance: 340, rx: 0.85, ry: 0.9, tone: 3 },
  { x: 0.6, distance: 520, rx: 0.9, ry: 1, tone: 0 },
] as const;

// the mesh gradient in the gap a pull opens. it sits inside the scroll
// content at the content edge, behind the content. the clouds drift only
// while the list is pulled, climb further out as the pull grows, and stand
// still under reduce motion.
export function OverscrollGlow({ edge, edgeInset, sideInset, contentGap, maxOpacity = 1 }: OverscrollGlowProps) {
  const overscroll = useOverscrollContext();
  const { width } = useWindowDimensions();
  const isTop = edge === 'top';
  const time = useSharedValue(0);

  useAnimatedReaction(
    () => {
      if (!overscroll || overscroll.reduceMotion) return false;
      return (isTop ? overscroll.top.value : overscroll.bottom.value) > 0;
    },
    (pulled, wasPulled) => {
      if (pulled === wasPulled) return;
      if (pulled) {
        // each repeat starts again from here; the waves are whole loops, so
        // the jump back is seamless and a new pull resumes where the last ended
        time.value = withRepeat(
          withTiming(time.value + 1, { duration: lightLoopMs, easing: Easing.linear }), -1, false,
        );
      } else {
        cancelAnimation(time);
      }
    },
  );

  const containerStyle = useAnimatedStyle(() => {
    if (!overscroll) return { opacity: 0 };
    const intensity = overscrollIntensity(isTop ? overscroll.top.value : overscroll.bottom.value);
    // faint at a small pull, full well before the pull ends
    return {
      opacity: Math.min(1, 1.5 * intensity) * maxOpacity,
      transform: [{ translateY: contentShift(overscroll) }],
    };
  });

  if (!overscroll) return null;
  return (
    <View pointerEvents="none" style={[overscrollGlowLayer, { height: 0, [isTop ? 'marginBottom' : 'marginTop']: -contentGap }]}>
      <Animated.View
        testID={`overscroll-glow-${edge}`}
        // a zero-height line at the content edge; the clouds hang off it
        style={[{
          position: 'absolute', left: -sideInset, width, height: 0,
          ...(isTop ? { bottom: edgeInset } : { top: edgeInset }),
        }, containerStyle]}
      >
        {lights.map((light, index) => (
          <Cloud key={index} index={index} light={light} isTop={isTop} width={width} time={time} />
        ))}
      </Animated.View>
    </View>
  );
}

type CloudProps = {
  index: number;
  light: (typeof lights)[number];
  isTop: boolean;
  width: number;
  time: SharedValue<number>;
};

// opacity stops of each cloud: a long, gentle falloff, so neighbors blend
// with no edge
const cloudStops = [0, 0.4, 0.75, 1];
const cloudAlpha = [1, 0.85, 0.35, 0];

function withAlpha(hex: string, alpha: number): string {
  const value = parseInt(hex.slice(1), 16);
  return `rgba(${(value >> 16) & 0xff}, ${(value >> 8) & 0xff}, ${value & 0xff}, ${alpha})`;
}

function Cloud({ index, light, isTop, width, time }: CloudProps) {
  const overscroll = useOverscrollContext();
  // the clouds gray out with the rest of the app while asleep
  const fixed = useFixedColor();
  const color = fixed(BRAND_MOON_COLORS[light.tone % BRAND_MOON_COLORS.length]);
  const colors = useMemo(() => cloudAlpha.map((alpha) => withAlpha(color, alpha)), [color]);
  const rx = light.rx * width;
  const ry = light.ry * width;
  const style = useAnimatedStyle(() => {
    const motion = lightMotion(time.value, index);
    const intensity = !overscroll || overscroll.reduceMotion
      ? 0
      : overscrollIntensity(isTop ? overscroll.top.value : overscroll.bottom.value);
    // the clouds climb away from the content as the pull grows. a third of
    // each cloud's height is kept clear, so the clouds stay in the opened
    // gap and do not reach far in behind the cards.
    const away = ry / 3 + light.distance * (0.6 + 0.8 * intensity) + motion.dy * ry;
    return {
      opacity: motion.flicker,
      transform: [
        { translateX: motion.dx * rx },
        { translateY: isTop ? -away : away },
        { scale: motion.scale },
      ],
    };
  });
  return (
    <Animated.View
      testID="overscroll-cloud"
      style={[{ position: 'absolute', width: rx * 2, height: ry * 2, left: light.x * width - rx, top: -ry }, style]}
    >
      {/* a soft circle stretched to the cloud's width and height */}
      <Canvas style={StyleSheet.absoluteFill}>
        <Group transform={[{ scaleX: rx / 50 }, { scaleY: ry / 50 }]}>
          <Circle cx={50} cy={50} r={50}>
            <RadialGradient c={vec(50, 50)} r={50} colors={colors} positions={cloudStops} />
          </Circle>
        </Group>
      </Canvas>
    </Animated.View>
  );
}

type OverscrollSpreadProps = {
  index: number;
  count: number;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
};

// moves a list item a little further than the content while the list is
// pulled, so the gaps between items open up. on android it also carries the
// item into the opened gap. no spreading under reduce motion.
export function OverscrollSpread({ index, count, style, children }: OverscrollSpreadProps) {
  const overscroll = useOverscrollContext();
  const animated = useAnimatedStyle(() => {
    if (!overscroll) return { transform: [{ translateY: 0 }] };
    const shift = contentShift(overscroll);
    if (overscroll.reduceMotion) return { transform: [{ translateY: shift }] };
    const down = overscrollSpread(overscrollIntensity(overscroll.top.value), index);
    const up = overscrollSpread(overscrollIntensity(overscroll.bottom.value), count - 1 - index);
    return { transform: [{ translateY: shift + down - up }] };
  });
  return <Animated.View style={[style, animated]}>{children}</Animated.View>;
}

// flattens fragments and drops empty slots, so conditional children count
// as the items they render. keys carry the fragment path, so items from
// different fragments never share a key.
function flattenChildren(children: ReactNode, prefix = ''): { key: string; node: ReactNode }[] {
  const items: { key: string; node: ReactNode }[] = [];
  Children.toArray(children).forEach((child, index) => {
    const key = `${prefix}${isValidElement(child) && child.key != null ? child.key : index}`;
    if (isValidElement<{ children?: ReactNode }>(child) && child.type === Fragment) {
      items.push(...flattenChildren(child.props.children, `${key}/`));
    } else {
      items.push({ key, node: child });
    }
  });
  return items;
}

type OverscrollStackProps = {
  // the scroll content padding and gap, see OverscrollGlow
  paddingTop: number;
  paddingBottom: number;
  sideInset: number;
  gap: number;
  maxOpacity?: number;
  children: ReactNode;
};

// the content of a scroll view: the light at both edges, and every child
// spreading apart while the list is pulled. render it as the only child of
// a scroll view whose content container has the given padding and gap.
export function OverscrollStack({ paddingTop, paddingBottom, sideInset, gap, maxOpacity, children }: OverscrollStackProps) {
  const items = flattenChildren(children);
  return (
    <>
      <OverscrollGlow edge="top" edgeInset={paddingTop} sideInset={sideInset} contentGap={gap} maxOpacity={maxOpacity} />
      {items.map((item, index) => (
        <OverscrollSpread key={item.key} index={index} count={items.length}>
          {item.node}
        </OverscrollSpread>
      ))}
      <OverscrollGlow edge="bottom" edgeInset={paddingBottom} sideInset={sideInset} contentGap={gap} maxOpacity={maxOpacity} />
    </>
  );
}

type OverscrollShineProps = {
  color: ColorValue;
  borderRadius: number;
  // 1 for the main action buttons, lower for large surfaces
  strength?: number;
  // a white wash over a filled control; off for translucent controls
  brighten?: boolean;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
};

// a pull from either edge makes the wrapped action glow and brighten
export function OverscrollShine({ color, borderRadius, strength = 1, brighten = false, style, children }: OverscrollShineProps) {
  const overscroll = useOverscrollContext();
  const haloStyle = useAnimatedStyle(() => {
    if (!overscroll) return { opacity: 0 };
    const intensity = overscrollIntensity(Math.max(overscroll.top.value, overscroll.bottom.value));
    const scale = overscroll.reduceMotion ? 1 : 1 + 0.08 * intensity * strength;
    return { opacity: Math.min(1, intensity * strength * 1.2), transform: [{ scale }] };
  });
  const washStyle = useAnimatedStyle(() => {
    if (!overscroll) return { opacity: 0 };
    const intensity = overscrollIntensity(Math.max(overscroll.top.value, overscroll.bottom.value));
    return { opacity: intensity * strength * 0.3 };
  });
  if (!overscroll) return <View style={style}>{children}</View>;
  return (
    <View style={style}>
      <Animated.View
        pointerEvents="none"
        testID="overscroll-halo"
        style={[StyleSheet.absoluteFill, {
          borderRadius, borderCurve: 'continuous', backgroundColor: color,
          // android draws no colored shadow from the shadow props
          ...(isAndroid && typeof color === 'string'
            ? { boxShadow: `0px 0px 14px ${color}` }
            : { shadowColor: color, shadowOpacity: 1, shadowRadius: 14, shadowOffset: { width: 0, height: 0 } }),
        }, haloStyle]}
      />
      {children}
      {brighten ? (
        <Animated.View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, { borderRadius, borderCurve: 'continuous', backgroundColor: '#ffffff' }, washStyle]}
        />
      ) : null}
    </View>
  );
}
