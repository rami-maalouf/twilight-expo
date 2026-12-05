import { View } from 'react-native';
import { useSharedValue } from 'react-native-reanimated';
import { render, screen } from '@testing-library/react-native';

import {
  lightMotion,
  maxScrollOffset,
  overscrollDistances,
  overscrollHalfDistance,
  overscrollIntensity,
  overscrollSpread,
  rubberBand,
  stepEdgePull,
} from '../overscroll-math';
import { OverscrollGlow, OverscrollProvider, OverscrollShine, OverscrollSpread, OverscrollStack } from '..';
import type { Overscroll } from '..';
import { BRAND_MOON_COLORS } from '@/theme/brand';

const metrics = { contentHeight: 1000, viewportHeight: 800, insetTop: 100, insetBottom: 34 };

describe('overscroll distances', () => {
  it('stays at zero inside the scroll range', () => {
    expect(overscrollDistances({ ...metrics, offset: -100 })).toEqual({ top: 0, bottom: 0 });
    expect(overscrollDistances({ ...metrics, offset: 100 })).toEqual({ top: 0, bottom: 0 });
    expect(overscrollDistances({ ...metrics, offset: 234 })).toEqual({ top: 0, bottom: 0 });
  });

  it('measures pulls past the top and bottom edges', () => {
    expect(overscrollDistances({ ...metrics, offset: -180 })).toEqual({ top: 80, bottom: 0 });
    expect(overscrollDistances({ ...metrics, offset: 300 })).toEqual({ top: 0, bottom: 66 });
  });

  it('treats short content as resting at the top for both edges', () => {
    const short = { ...metrics, contentHeight: 200 };
    expect(maxScrollOffset(short)).toBe(-100);
    expect(overscrollDistances({ ...short, offset: -100 })).toEqual({ top: 0, bottom: 0 });
    expect(overscrollDistances({ ...short, offset: -40 })).toEqual({ top: 0, bottom: 60 });
  });
});

describe('overscroll intensity', () => {
  it('starts subtle, grows with the pull, and never passes full strength', () => {
    expect(overscrollIntensity(0)).toBe(0);
    expect(overscrollIntensity(-20)).toBe(0);
    expect(overscrollIntensity(Number.NaN)).toBe(0);
    expect(overscrollIntensity(overscrollHalfDistance)).toBeCloseTo(0.5);
    expect(overscrollIntensity(80, 80)).toBeCloseTo(0.5);
    const small = overscrollIntensity(20);
    const large = overscrollIntensity(600);
    const rope = overscrollIntensity(5000);
    expect(small).toBeLessThan(0.15);
    expect(large).toBeGreaterThan(small);
    expect(rope).toBeGreaterThan(large);
    expect(rope).toBeLessThan(1);
  });

  it('spreads items further from the pulled edge, within a bound', () => {
    expect(overscrollSpread(1, 0)).toBe(0);
    expect(overscrollSpread(0.5, 2)).toBe(10);
    expect(overscrollSpread(1, 40)).toBe(60);
    expect(overscrollSpread(1, -3)).toBe(0);
  });
});

describe('android pull', () => {
  it('resists the finger like a rubber band and never passes the viewport', () => {
    expect(rubberBand(0, 800)).toBe(0);
    expect(rubberBand(-30, 800)).toBe(0);
    expect(rubberBand(100, 0)).toBe(0);
    const small = rubberBand(50, 800);
    const large = rubberBand(600, 800);
    expect(small).toBeGreaterThan(20);
    expect(small).toBeLessThan(50);
    expect(large).toBeGreaterThan(small);
    expect(large).toBeLessThan(600);
    expect(rubberBand(100000, 800)).toBeLessThan(800);
  });

  it('starts a pull only at the matching edge', () => {
    const rest = { top: 0, bottom: 0 };
    expect(stepEdgePull(rest, 12, false, false)).toEqual(rest);
    expect(stepEdgePull(rest, 12, true, false)).toEqual({ top: 12, bottom: 0 });
    expect(stepEdgePull(rest, -12, true, false)).toEqual(rest);
    expect(stepEdgePull(rest, -12, false, true)).toEqual({ top: 0, bottom: 12 });
    expect(stepEdgePull(rest, 12, false, true)).toEqual(rest);
  });

  it('unwinds a pull before the list scrolls again', () => {
    expect(stepEdgePull({ top: 30, bottom: 0 }, -10, false, false)).toEqual({ top: 20, bottom: 0 });
    expect(stepEdgePull({ top: 5, bottom: 0 }, -10, true, false)).toEqual({ top: 0, bottom: 0 });
    expect(stepEdgePull({ top: 0, bottom: 30 }, 50, false, true)).toEqual({ top: 0, bottom: 0 });
  });

  it('lets short content pull from both edges', () => {
    expect(stepEdgePull({ top: 0, bottom: 0 }, 8, true, true)).toEqual({ top: 8, bottom: 0 });
    expect(stepEdgePull({ top: 0, bottom: 0 }, -8, true, true)).toEqual({ top: 0, bottom: 8 });
  });
});

describe('light motion', () => {
  it('loops without a seam', () => {
    for (const index of [0, 1, 2, 3, 4]) {
      for (const time of [0, 0.3, 0.77]) {
        const now = lightMotion(time, index);
        const later = lightMotion(time + 1, index);
        expect(later.dx).toBeCloseTo(now.dx);
        expect(later.dy).toBeCloseTo(now.dy);
        expect(later.scale).toBeCloseTo(now.scale);
        expect(later.flicker).toBeCloseTo(now.flicker);
      }
    }
  });

  it('moves neighbors differently, within bounds', () => {
    const left = lightMotion(0.25, 0);
    const right = lightMotion(0.25, 1);
    expect(left.dx).not.toBeCloseTo(right.dx);
    for (let step = 0; step <= 40; step += 1) {
      const motion = lightMotion(step / 40, step % 5);
      expect(Math.abs(motion.dx)).toBeLessThanOrEqual(0.3);
      expect(Math.abs(motion.dy)).toBeLessThanOrEqual(0.2);
      expect(motion.scale).toBeGreaterThanOrEqual(0.8);
      expect(motion.flicker).toBeGreaterThanOrEqual(0.5);
      expect(motion.flicker).toBeLessThanOrEqual(1);
    }
  });
});

describe('brand colors', () => {
  it('are hex colors from the moon logo', () => {
    expect(BRAND_MOON_COLORS.length).toBeGreaterThanOrEqual(3);
    for (const color of BRAND_MOON_COLORS) expect(color).toMatch(/^#[0-9a-f]{6}$/);
  });
});

function Harness({ top, bottom, reduceMotion = false, children }: {
  top: number; bottom: number; reduceMotion?: boolean; children: React.ReactNode;
}) {
  const topValue = useSharedValue(top);
  const bottomValue = useSharedValue(bottom);
  const value: Overscroll = { top: topValue, bottom: bottomValue, shiftsContent: false, reduceMotion };
  return <OverscrollProvider value={value}>{children}</OverscrollProvider>;
}

describe('overscroll elements', () => {
  it('renders nothing extra outside an overscroll list', async () => {
    await render(
      <View>
        <OverscrollGlow edge="top" edgeInset={16} sideInset={16} contentGap={16} />
        <OverscrollShine color="#ff0000" borderRadius={22}><View testID="button" /></OverscrollShine>
        <OverscrollSpread index={1} count={3}><View testID="item" /></OverscrollSpread>
      </View>,
    );
    expect(screen.queryByTestId('overscroll-glow-top')).toBeNull();
    expect(screen.queryByTestId('overscroll-halo')).toBeNull();
    expect(screen.getByTestId('button')).toBeTruthy();
    expect(screen.getByTestId('item')).toBeTruthy();
  });

  it('lights the pulled edge and the main action inside an overscroll list', async () => {
    await render(
      <Harness top={240} bottom={0}>
        <OverscrollGlow edge="top" edgeInset={16} sideInset={16} contentGap={16} />
        <OverscrollGlow edge="bottom" edgeInset={16} sideInset={16} contentGap={16} />
        <OverscrollShine color="#ff0000" borderRadius={22} brighten><View testID="button" /></OverscrollShine>
        <OverscrollSpread index={2} count={3}><View testID="item" /></OverscrollSpread>
      </Harness>,
    );
    expect(screen.getByTestId('overscroll-glow-top')).toBeTruthy();
    expect(screen.getByTestId('overscroll-glow-bottom')).toBeTruthy();
    // five soft clouds per edge form the mesh gradient
    expect(screen.getAllByTestId('overscroll-cloud')).toHaveLength(10);
    expect(screen.getByTestId('overscroll-halo')).toBeTruthy();
  });

  it('keeps the light under reduce motion', async () => {
    await render(
      <Harness top={0} bottom={300} reduceMotion>
        <OverscrollGlow edge="bottom" edgeInset={16} sideInset={16} contentGap={16} />
        <OverscrollShine color="#ff0000" borderRadius={22}><View /></OverscrollShine>
        <OverscrollSpread index={0} count={3}><View testID="item" /></OverscrollSpread>
      </Harness>,
    );
    expect(screen.getByTestId('overscroll-glow-bottom')).toBeTruthy();
    expect(screen.getByTestId('overscroll-halo')).toBeTruthy();
  });

  it('wraps every child of a stack, through fragments and empty slots', async () => {
    const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
    await render(
      <Harness top={0} bottom={0}>
        <OverscrollStack paddingTop={60} paddingBottom={40} sideInset={16} gap={16}>
          <View testID="first" />
          {false}
          <>
            <View testID="second" />
            <View testID="third" />
          </>
        </OverscrollStack>
      </Harness>,
    );
    expect(screen.getByTestId('overscroll-glow-top')).toBeTruthy();
    expect(screen.getByTestId('overscroll-glow-bottom')).toBeTruthy();
    for (const id of ['first', 'second', 'third']) expect(screen.getByTestId(id)).toBeTruthy();
    // items from different fragments never share a key
    expect(errors.mock.calls.flat().join(' ')).not.toMatch(/same key/);
    errors.mockRestore();
  });
});
