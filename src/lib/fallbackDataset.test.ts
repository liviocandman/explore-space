import { describe, expect, it } from 'vitest';
import fallbackPlanets from './fallback_planets.json';
import fallbackOrbits from './fallback_orbits.json';

const EXPECTED_TIMESTAMP = '2026-12-16T00:00:00Z';
const EXPECTED_PLANET_IDS = ['10', '199', '299', '399', '499', '599', '699', '799', '899'];
const EXPECTED_ORBIT_IDS = ['199', '299', '399', '499', '599', '699', '799', '899', '999'];

function isFiniteVec3(vec: { x: number; y: number; z: number } | undefined): boolean {
  return (
    !!vec &&
    Number.isFinite(vec.x) &&
    Number.isFinite(vec.y) &&
    Number.isFinite(vec.z)
  );
}

describe('fallback_planets.json', () => {
  it('has valid SPICE fallback metadata for 2026-12-16', () => {
    expect(fallbackPlanets.meta.source).toBe('FALLBACK_DATASET');
    expect(fallbackPlanets.meta.timestamp).toBe(EXPECTED_TIMESTAMP);
    expect(fallbackPlanets.meta.cached).toBe(false);
    expect(typeof (fallbackPlanets.meta as { kernelVersion?: unknown }).kernelVersion).toBe('string');
  });

  it('contains 9 bodies (Sun + 8 planets) in order without trajectory fields', () => {
    expect(fallbackPlanets.data).toHaveLength(9);
    expect(fallbackPlanets.data.map((body) => body.bodyId)).toEqual(EXPECTED_PLANET_IDS);

    for (const body of fallbackPlanets.data) {
      expect(body.timestamp).toBe(EXPECTED_TIMESTAMP);
      expect(isFiniteVec3(body.position)).toBe(true);
      expect(isFiniteVec3(body.velocity)).toBe(true);
      expect('trajectory' in body).toBe(false);
    }
  });

  it('places the Sun at the origin with zero velocity', () => {
    const sun = fallbackPlanets.data[0];
    expect(sun.bodyId).toBe('10');
    expect(sun.position).toEqual({ x: 0, y: 0, z: 0 });
    expect(sun.velocity).toEqual({ x: 0, y: 0, z: 0 });
  });

  it('contains real non-collinear 3D planetary positions instead of synthetic +X alignment', () => {
    const planets = fallbackPlanets.data.slice(1);
    const allAlignedOnXAxis = planets.every(
      (body) => body.position.y === 0 && body.position.z === 0
    );
    expect(allAlignedOnXAxis).toBe(false);

    const nonZeroZCount = planets.filter((body) => Math.abs(body.position.z) > 1_000_000).length;
    expect(nonZeroZCount).toBeGreaterThanOrEqual(4);
  });
});

describe('fallback_orbits.json', () => {
  it('has valid SPICE fallback metadata for 2026-12-16', () => {
    expect(fallbackOrbits.meta.source).toBe('FALLBACK_DATASET');
    expect(fallbackOrbits.meta.timestamp).toBe(EXPECTED_TIMESTAMP);
    expect(fallbackOrbits.meta.cached).toBe(false);
    expect(typeof fallbackOrbits.meta.kernelVersion).toBe('string');
  });

  it('covers all 9 ALL_PLANET_IDS with closed trajectories of at least 120 finite points', () => {
    expect(fallbackOrbits.data).toHaveLength(9);
    expect(fallbackOrbits.data.map((body) => body.bodyId)).toEqual(EXPECTED_ORBIT_IDS);

    for (const body of fallbackOrbits.data) {
      expect(body.timestamp).toBe(EXPECTED_TIMESTAMP);
      expect(isFiniteVec3(body.position)).toBe(true);
      expect(Array.isArray(body.trajectory)).toBe(true);
      expect(body.trajectory.length).toBeGreaterThanOrEqual(120);

      let radiusSum = 0;
      for (const point of body.trajectory) {
        expect(isFiniteVec3(point.position)).toBe(true);
        expect(typeof point.timestamp).toBe('string');
        expect(Number.isNaN(Date.parse(point.timestamp))).toBe(false);
        expect('velocity' in point).toBe(false);
        radiusSum += Math.hypot(point.position.x, point.position.y, point.position.z);
      }

      const meanRadius = radiusSum / body.trajectory.length;
      expect(meanRadius).toBeGreaterThan(10_000_000);

      const first = body.trajectory[0].position;
      const last = body.trajectory[body.trajectory.length - 1].position;
      const closureGap = Math.hypot(
        last.x - first.x,
        last.y - first.y,
        last.z - first.z
      );
      expect(closureGap / meanRadius).toBeLessThan(0.15);
    }
  });
});
