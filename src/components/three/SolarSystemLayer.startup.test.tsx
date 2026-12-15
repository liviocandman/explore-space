import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fallback from '@/lib/fallback_planets.json';
import {
  getExploreStartupSnapshot,
  markExplore,
  resetExploreStartupForTests,
} from '@/lib/exploreStartup';
import type { EphemerisData } from '@/lib/types';

let activeFrameCallback: ((state: unknown, delta: number) => void) | null = null;

vi.mock('@react-three/fiber', () => ({
  useFrame: (callback: (state: unknown, delta: number) => void) => {
    activeFrameCallback = callback;
  },
}));

// The global test setup mocks useShallow as identity; restore real shallow caching for Zustand.
vi.mock('zustand/react/shallow', async importOriginal => importOriginal());

vi.mock('@/hooks/useFullOrbits', () => ({
  useFullOrbits: vi.fn(),
}));

vi.mock('@/contexts/QualityTierContext', () => ({
  useQualityTier: () => ({ tier: 'mid' }),
}));

vi.mock('./Sun', () => ({
  Sun: () => null,
}));

vi.mock('./CelestialBody', () => ({
  CelestialBody: () => null,
}));

vi.mock('./MoonSystem', () => ({
  MoonSystem: () => null,
}));

vi.mock('./SelectionRing', () => ({
  SelectionRing: () => null,
}));

vi.mock('./PlanetTrajectoryGroup', () => ({
  PlanetTrajectoryGroup: () => null,
}));

import { SolarSystemLayer } from './SolarSystemLayer';

const planets = fallback.data as EphemerisData[];

describe('SolarSystemLayer startup frame promotion', () => {
  let rafQueue: FrameRequestCallback[] = [];
  let now = 1000;

  beforeEach(() => {
    activeFrameCallback = null;
    rafQueue = [];
    now = 1000;
    resetExploreStartupForTests();
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
  });

  afterEach(() => {
    cleanup();
    resetExploreStartupForTests();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function stepRenderedFrame(stepMs = 16) {
    act(() => {
      activeFrameCallback?.({}, stepMs / 1000);
      now += stepMs;
      const callbacks = rafQueue.splice(0, rafQueue.length);
      for (const cb of callbacks) cb(now);
    });
  }

  it('promotes from FALLBACK_DATASET to SPICE_AND_FALLBACK on the next rendered frame and locks out later jumps', () => {
    markExplore('enter');
    now = 1500;
    markExplore('fallback_ready', { source: 'FALLBACK_DATASET' });
    now = 1600;
    markExplore('controls_unlocked', { source: 'FALLBACK_DATASET' });

    const { rerender } = render(
      <SolarSystemLayer
        ephemerisData={planets}
        controlsUnlocked={true}
        source="FALLBACK_DATASET"
        isFallback={true}
      />,
    );

    stepRenderedFrame(16);
    expect(getExploreStartupSnapshot().sources.first_usable_frame).toBe('FALLBACK_DATASET');
    expect(getExploreStartupSnapshot().marks.server_promoted).toBeUndefined();

    now = 3200;
    markExplore('api_ready', { source: 'SPICE_AND_FALLBACK' });
    rerender(
      <SolarSystemLayer
        ephemerisData={planets}
        controlsUnlocked={true}
        source="SPICE_AND_FALLBACK"
        isFallback={true}
      />,
    );

    stepRenderedFrame(16);
    const afterMixedPromotion = getExploreStartupSnapshot();
    expect(afterMixedPromotion.marks.server_promoted).toBe(3216);
    expect(afterMixedPromotion.sources.server_promoted).toBe('SPICE_AND_FALLBACK');

    now = 9500;
    rerender(
      <SolarSystemLayer
        ephemerisData={planets}
        controlsUnlocked={true}
        source="SPICE_KERNELS"
        isFallback={false}
      />,
    );

    stepRenderedFrame(16);
    const afterLaterJump = getExploreStartupSnapshot();
    expect(afterLaterJump.marks.server_promoted).toBe(3216);
    expect(afterLaterJump.sources.server_promoted).toBe('SPICE_AND_FALLBACK');
  });
});
