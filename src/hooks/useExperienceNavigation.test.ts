import { cleanup, fireEvent, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PerspectiveCamera, Vector3 } from 'three';
import { formatScale } from '@/components/three/ScaleReadout';
import { overviewPosition } from '@/lib/cameraConfig';
import { useExperienceNavigation } from './useExperienceNavigation';
import { useSolarStore } from '@/store/solarStore';
import { useExperienceStore } from '@/store/experienceStore';

describe('Free exploration', () => {
  beforeEach(() => {
    useSolarStore.setState(useSolarStore.getInitialState(), true);
    useExperienceStore.setState(useExperienceStore.getInitialState(), true);
  });
  afterEach(cleanup);

  it('opens at the Sun, with no selected body, automatic trip or date override', () => {
    const time = useSolarStore.getState().currentTime;
    const { rerender } = renderHook((ready: boolean) => useExperienceNavigation(ready), { initialProps: false });
    rerender(true);
    for (const key of ['1', '2', '3', 'ArrowLeft', 'ArrowRight']) fireEvent.keyDown(window, { key });
    expect(useSolarStore.getState()).toMatchObject({
      cameraFocusBodyId: '10', selectedPlanet: null, travelTarget: null, currentTime: time,
    });
  });

  it('returns to the system on reset, without hijacking form shortcuts', () => {
    renderHook(() => useExperienceNavigation(true));
    useSolarStore.setState({ cameraFocusBodyId: '699', cameraNavMode: 'follow', followTargetId: '699' });
    const input = document.body.appendChild(document.createElement('input'));
    fireEvent.keyDown(input, { key: 'r' });
    input.remove();
    expect(useSolarStore.getState().followTargetId).toBe('699');
    fireEvent.keyDown(window, { key: '0' });
    expect(useSolarStore.getState()).toMatchObject({ cameraFocusBodyId: '10', followTargetId: null, cameraNavMode: 'idle' });
    expect(useExperienceStore.getState().resetVersion).toBe(1);
  });

  it.each([390 / 844, 16 / 9, 1])('keeps the full outer orbit visible at aspect %f', aspect => {
    const camera = new PerspectiveCamera(45, aspect, 0.00001, 50000);
    camera.position.set(...overviewPosition(aspect, 45, 4600));
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    for (let a = 0; a < 2 * Math.PI; a += 0.05) {
      const p = new Vector3(Math.sin(a) * 4600, 0, Math.cos(a) * 4600).project(camera);
      expect(Math.abs(p.x)).toBeLessThan(0.85);
      expect(Math.abs(p.y)).toBeLessThan(0.72);
      expect(p.z).toBeLessThan(1);
    }
  });

  it('changes ruler units when zooming into planetary systems', () => {
    expect(formatScale(12000, 45, 800)).toMatch(/ UA$/);
    expect(formatScale(1, 45, 800)).toMatch(/ km$/);
  });
});
