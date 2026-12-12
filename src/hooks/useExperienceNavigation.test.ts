import { act, cleanup, fireEvent, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Vector2 } from 'three';
import { mapCoordinates } from '@/components/three/OrbitalReadout';
import { useExperienceNavigation } from './useExperienceNavigation';
import { useSolarStore } from '@/store/solarStore';
import { useExperienceStore } from '@/store/experienceStore';
import { explorePackage } from '@/lib/exploreEphemeris';
import type { EphemerisData } from '@/lib/types';

vi.mock('sonner', () => ({ toast: { info: vi.fn() } }));

const instant = (explorePackage.start + explorePackage.end) / 2;
const saturn: EphemerisData = {
  bodyId: '699', name: 'Saturn', timestamp: new Date(instant).toISOString(),
  position: { x: 1000, y: 0, z: 0 }, velocity: { x: 1, y: 0, z: 0 },
  trajectory: [-1000, 1000].map(delta => ({
    timestamp: new Date(instant + delta).toISOString(),
    position: { x: 1000, y: 0, z: 0 },
  })),
};

describe('Experience navigation', () => {
  beforeEach(() => {
    useSolarStore.setState(useSolarStore.getInitialState(), true);
    useExperienceStore.setState(useExperienceStore.getInitialState(), true);
  });
  afterEach(cleanup);

  it('focuses once, keeps modes independent of scale and returns to overview', () => {
    useSolarStore.getState().setCurrentTime(new Date(instant));
    const { rerender } = renderHook(() => useExperienceNavigation([saturn], true));
    expect(useSolarStore.getState().travelTarget).toEqual(saturn.position);
    fireEvent.keyDown(window, { key: '2' });
    expect(useExperienceStore.getState().mode).toBe('atlas');
    expect(useSolarStore.getState().viewMode).toBe('realistic');
    fireEvent.keyDown(window, { key: '0' });
    rerender();
    expect(useSolarStore.getState()).toMatchObject({ selectedPlanet: null, travelTarget: null, viewMode: 'didactic' });
  });

  it('loads the dated local window only once on initial service failure', () => {
    useSolarStore.setState({ currentTime: new Date(explorePackage.end + 86400000) });
    const { rerender } = renderHook(offline => useExperienceNavigation(
      offline ? [{ ...saturn, trajectory: [] }] : [saturn], true, offline
    ), { initialProps: true });
    expect(useSolarStore.getState().currentTime.getTime()).toBe(instant);
    rerender(false);
    expect(useSolarStore.getState().travelTarget).toEqual(saturn.position);
  });

  it('respects a manual seek and does not travel on uncovered fallback positions', () => {
    const requested = new Date(explorePackage.end + 86400000);
    useSolarStore.getState().setCurrentTime(requested);
    renderHook(() => useExperienceNavigation([saturn], true, true));
    expect(useSolarStore.getState()).toMatchObject({ currentTime: requested, travelTarget: null });
  });

  it('ignores input shortcuts and restores hidden controls on Escape', () => {
    renderHook(() => useExperienceNavigation([], true));
    const input = document.body.appendChild(document.createElement('input'));
    fireEvent.keyDown(input, { key: '3' });
    input.remove();
    expect(useExperienceStore.getState().mode).toBe('cinema');
    act(() => useExperienceStore.getState().toggleHUD());
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useExperienceStore.getState().hudVisible).toBe(true);
  });

  it('formats surface UVs in both hemispheres', () => {
    expect(mapCoordinates(new Vector2(.75, .25))).toBe('45,0° S  90,0° L');
    expect(mapCoordinates(new Vector2(.25, .75))).toBe('45,0° N  90,0° O');
  });
});
