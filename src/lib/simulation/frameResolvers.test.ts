import { beforeEach, describe, expect, it } from 'vitest';
import { useSolarStore } from '@/store/solarStore';
import { buildTrajectorySegments } from '@/lib/trajectoryEngine';
import { resolveGeneralTargetFrame, resolvePlanetFrame } from './frameResolvers';
import { resolveCoveredTargetPosition } from './trajectoryQueries';
import { createTemporalLookupCache } from '../temporalLookup';
import * as THREE from 'three';

const START = Date.parse('2026-01-01T00:00:00Z');
function segments(seconds: number[], offset = 0, bodyId = '399') {
  return buildTrajectorySegments(seconds.map((second) => ({
    timestamp: new Date(START + second * 1000).toISOString(),
    position: { x: offset + second, y: 0, z: 0 },
  })), bodyId);
}

describe('covered travel targets', () => {
  beforeEach(() => useSolarStore.setState({
    masterTrajectorySegments: {},
    baseTrajectorySegments: {},
    fallbackStaticBodies: {},
  }));

  it.each([
    ['missing', []], ['before coverage', [10, 20]],
    ['after coverage', [-20, -10]], ['gap', [0, 1, 2, 8, 9, 10]],
  ] as const)('rejects an absolute moon destination when parent data is %s', (_, seconds) => {
    useSolarStore.setState({ masterTrajectorySegments: {
      '301': segments([0, 10], 100, '301'), '399': segments([...seconds], 1000),
    } });
    expect(resolveCoveredTargetPosition('301', START + 5000)).toBeNull();
  });

  it.each([
    ['missing', []], ['before coverage', [10, 20]],
    ['after coverage', [-20, -10]], ['gap', [0, 1, 2, 8, 9, 10]],
  ] as const)('rejects a moon destination when its own data is %s', (_, seconds) => {
    useSolarStore.setState({ masterTrajectorySegments: {
      '301': segments([...seconds], 100, '301'), '399': segments([0, 10], 1000),
    } });
    expect(resolveCoveredTargetPosition('301', START + 5000)).toBeNull();
  });

  it.each([0, 5, 10])('composes parent and moon at the same covered instant, second %i', (second) => {
    useSolarStore.setState({ masterTrajectorySegments: {
      '301': segments([0, 10], 100, '301'), '399': segments([0, 10], 1000),
    } });
    expect(resolveCoveredTargetPosition('301', START + second * 1000)).toEqual({ x: 1100 + 2 * second, y: 0, z: 0 });
  });

  it('accepts a covered zero coordinate without confusing it with absent parent data', () => {
    useSolarStore.setState({ masterTrajectorySegments: {
      '301': segments([0, 10], 100, '301'), '399': segments([0, 10]),
    } });
    expect(resolveCoveredTargetPosition('301', START)).toEqual({ x: 100, y: 0, z: 0 });
  });

  it('resolves static fallback planet positions only when no trajectory segments exist', () => {
    const fallbackPos = { x: -127_058_005.8, y: 7_495_586.3, z: -209_014_726.6 };
    useSolarStore.setState({
      fallbackStaticBodies: {
        '499': { position: fallbackPos, timestamp: '2026-12-16T00:00:00Z' },
        '301': { position: { x: 384_400, y: 0, z: 0 }, timestamp: '2026-12-16T00:00:00Z' },
      },
    });

    expect(resolveCoveredTargetPosition('499', START + 5000)).toEqual(fallbackPos);
    // Moons must never resolve as absolute coordinates from static fallback.
    expect(resolveCoveredTargetPosition('301', START + 5000)).toBeNull();

    // Once a trajectory segment exists, uncovered instants must not fall back to static positions.
    useSolarStore.setState({ masterTrajectorySegments: { '499': segments([10, 20], 1000, '499') } });
    expect(resolveCoveredTargetPosition('499', START + 5000)).toBeNull();
  });
});

describe('position source precedence after a seek', () => {
  beforeEach(() => useSolarStore.setState({
    masterTrajectorySegments: {},
    baseTrajectorySegments: {},
    fallbackStaticBodies: {},
  }));

  it('uses a covered base response while the stale master buffer has no coverage', () => {
    useSolarStore.setState({ masterTrajectorySegments: { '399': segments([0, 1], 1000) } });
    const out = new THREE.Vector3();
    const status = resolvePlanetFrame('399', START + 10_000, out, null, segments([9, 11], 2000));
    expect(status).toBe('ok');
    expect(out.x).toBe(2010);
  });

  it('uses the shared base buffer when a stale master endpoint cannot cover the seek', () => {
    useSolarStore.setState({
      masterTrajectorySegments: { '399': segments([0, 1], 1000) },
      baseTrajectorySegments: { '399': segments([9, 11], 2000) },
    });
    const out = new THREE.Vector3();
    expect(resolvePlanetFrame('399', START + 10_000, out)).toBe('ok');
    expect(out.x).toBe(2010);
  });

  it('resolves static fallback positions in frame and camera target resolvers until live segments arrive', () => {
    const fallbackPos = { x: 16_273_743.4, y: -9_375, z: -146_338_433.3 };
    useSolarStore.setState({
      fallbackStaticBodies: { '399': { position: fallbackPos, timestamp: '2026-12-16T00:00:00Z' } },
    });
    const out = new THREE.Vector3();
    expect(resolvePlanetFrame('399', START + 10_000, out)).toBe('ok');
    expect(out.toArray()).toEqual([fallbackPos.x, fallbackPos.y, fallbackPos.z]);

    const targetOut = new THREE.Vector3();
    expect(resolveGeneralTargetFrame('399', START + 10_000, targetOut, createTemporalLookupCache(), createTemporalLookupCache())).toBe(true);
    expect(targetOut.toArray()).toEqual([fallbackPos.x, fallbackPos.y, fallbackPos.z]);
  });
});
