import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { Children, isValidElement, type ComponentProps, type RefObject } from 'react';
import * as THREE from 'three';
import { useFrame, useLoader, useThree, type RootState } from '@react-three/fiber';
import { CelestialBody } from './CelestialBody';
import { useSolarStore } from '@/store/solarStore';
import { buildTrajectorySegments } from '@/lib/trajectoryEngine';
import { clockRuntime } from '@/lib/time/clockRuntime';
import { useExperienceStore } from '@/store/experienceStore';
import { PlanetAtmosphere, PlanetSurface, SaturnRings } from './PlanetSurface';

vi.mock('@react-three/fiber', () => ({ useFrame: vi.fn(), useThree: vi.fn(), useLoader: vi.fn() }));
vi.mock('@react-three/drei', () => ({ Text: 'text', Billboard: 'billboard' }));
vi.mock('@/contexts/QualityTierContext', () => ({ useQualityTier: () => ({ tier: 'high' }) }));
vi.mock('@/hooks/useTexturePromotion', () => ({ useTexturePromotion: () => null }));
// The global test mock replaces useShallow with identity, which cannot cache
// object snapshots for a real Zustand store. Exercise the real selector here.
vi.mock('zustand/react/shallow', async importOriginal => importOriginal());

const START = Date.parse('2026-01-01T00:00:00Z');
const trajectory = [0, 10].map(second => ({ timestamp: new Date(START + second * 1000).toISOString(),
  position: { x: 149600000 + second * 100, y: 0, z: 0 } }));

describe('CelestialBody rotation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useExperienceStore.setState(useExperienceStore.getInitialState(), true);
    const camera = new THREE.PerspectiveCamera(45, 1.6, 0.00001, 50000);
    camera.position.z = 500; camera.updateMatrixWorld();
    const threeState = { camera, gl: {}, size: { width: 1440, height: 900 } } as RootState;
    vi.mocked(useThree).mockImplementation(((selector?: (state: RootState) => unknown) =>
      selector ? selector(threeState) : threeState) as typeof useThree);
    vi.mocked(useLoader).mockReturnValue(new THREE.Texture() as never);
    useSolarStore.setState({ renderOrigin: { x: 0, y: 0, z: 0 }, selectedPlanet: null, cameraFocusBodyId: '10',
      masterTrajectorySegments: { '399': buildTrajectorySegments(trajectory, '399') } });
    clockRuntime.setTimeMs(START);
  });

  it.each([
    ['399', 'atlas', true, true, true],
    ['399', 'atlas', false, true, false],
    ['399', 'atlas', true, false, false],
    ['699', 'atlas', true, true, false],
    ['399', 'cinema', true, true, false],
    ['399', 'flight', true, true, false],
  ] as const)('gates the surface grid by focus %s, mode %s, HUD %s and grid %s', (focus, mode, hudVisible, gridVisible, visible) => {
    useSolarStore.setState({ cameraFocusBodyId: focus });
    useExperienceStore.setState({ mode, hudVisible, gridVisible });
    const { result } = renderHook(() => CelestialBody({
      bodyId: '399', name: 'Terra', englishName: 'Earth', position: [149.6, 0, 0],
      radius: 0.006371, textureUrl: '/earth.ktx2', sunPositionKm: { x: 149600000, y: 2, z: 0 },
    }));
    const tilt = result.current.props.children[1];
    const [mesh, rings, atmosphere] = tilt.props.children;
    const surface = mesh.props.children;
    if (!isValidElement<ComponentProps<typeof PlanetSurface>>(surface) || surface.type !== PlanetSurface) {
      throw new Error('Surface missing');
    }
    expect(surface.props.grid).toBe(visible);
    expect(rings).toBe(false);
    expect(atmosphere?.type === PlanetAtmosphere).toBe(focus === '399');
    // Sun direction is derived from absolute km, independent of render origin.
    (result.current.props.ref as RefObject<THREE.Group>).current = new THREE.Group();
    const frame = vi.mocked(useFrame).mock.calls[0][0];
    for (const origin of [0, 149600000]) {
      useSolarStore.setState({ renderOrigin: { x: origin, y: 0, z: 0 } });
      frame({} as RootState, 1 / 60);
      expect(surface.props.sunlight.toArray()).toEqual([0, 1, 0]);
    }
  });

  it('keeps the shadow receiver and rings co-tilted at the current visual radius', () => {
    const { result } = renderHook(() => CelestialBody({
      bodyId: '699', name: 'Saturno', englishName: 'Saturn', position: [200, 0, 0],
      radius: 0.06, axialTilt: 26.73, textureUrl: '/saturn.ktx2',
    }));
    const tilt = result.current.props.children[1];
    const [mesh, rings] = tilt.props.children;
    expect(rings.type).toBe(SaturnRings);
    expect(rings.props.radius).toBe(mesh.props.scale);
    expect(rings.props.sunlight).toBe(mesh.props.children.props.sunlight);
    expect(tilt.props.rotation[0]).toBeCloseTo(-THREE.MathUtils.degToRad(mesh.props.children.props.axialTilt));
  });

  it.each([
    { body: 'Venus', bodyId: '299', dayLength: -5832.5, axialTilt: 177.4, expectedWorldSign: -1 },
    { body: 'Uranus', bodyId: '799', dayLength: 17.2, axialTilt: 97.77, expectedWorldSign: 1 },
    { body: 'Earth', bodyId: '399', dayLength: 24, axialTilt: 23.4, expectedWorldSign: 1 },
  ])('keeps $body spin direction consistent in world coordinates in both view modes', ({ bodyId, dayLength, axialTilt, expectedWorldSign }) => {
    for (const viewMode of ['didactic', 'realistic'] as const) {
      const { result, unmount } = renderHook(() => CelestialBody({ bodyId, name: bodyId, englishName: bodyId,
        position: [0, 0, 0], radius: 1, textureUrl: '/body_low.ktx2', dayLength, axialTilt,
        rotationSpeed: 0.001, viewMode }));
      const children = Children.toArray(result.current.props.children);
      const candidate = children.find(child => isValidElement<{ rotation?: [number, number, number]; children?: React.ReactNode }>(child)
        && child.props.rotation?.[0] !== undefined);
      if (!isValidElement<{ rotation?: [number, number, number]; children?: React.ReactNode }>(candidate)) throw new Error('Tilted group missing');
      const tiltedGroup = candidate;
      const surface = Children.toArray(tiltedGroup.props.children).find(child =>
        isValidElement<{ userData?: { selectionKind?: string } }>(child)
          && child.props.userData?.selectionKind === 'surface');
      if (!isValidElement<{ ref: RefObject<THREE.Mesh> }>(surface)) throw new Error('Planet surface missing');
      const mesh = new THREE.Mesh();
      surface.props.ref.current = mesh;
      const frame = vi.mocked(useFrame).mock.calls.at(-1)![0];
      frame({ clock: { elapsedTime: 0 } } as RootState, 1 / 60);
      const before = mesh.rotation.y;
      if (viewMode === 'realistic') clockRuntime.setTimeMs(START + 1000);
      frame({ clock: { elapsedTime: 1 } } as RootState, 1 / 60);
      const rawDelta = mesh.rotation.y - before;
      const localAngularDelta = viewMode === 'realistic'
        ? Math.atan2(Math.sin(rawDelta), Math.cos(rawDelta))
        : rawDelta;
      const worldAngularDelta = localAngularDelta * Math.cos(THREE.MathUtils.degToRad(axialTilt));
      expect(Math.sign(worldAngularDelta), `${bodyId} in ${viewMode}`).toBe(expectedWorldSign);
      unmount();
    }
  });

  it('rebases without interpolating between different render origins and snaps a time seek', () => {
    const { result } = renderHook(() => CelestialBody({ bodyId: '399', name: 'Terra', englishName: 'Earth',
      position: [149.6, 0, 0], radius: 0.006371, textureUrl: '/earth.ktx2', viewMode: 'realistic', dayLength: 24 }));
    const group = new THREE.Group();
    (result.current.props.ref as RefObject<THREE.Group>).current = group;
    const frame = vi.mocked(useFrame).mock.calls[0][0];
    const state = { clock: { elapsedTime: 0 } } as RootState;
    frame(state, 1 / 60);
    expect(group.position.x).toBeCloseTo(149.6, 8);
    useSolarStore.setState({ renderOrigin: { x: 149599000, y: 0, z: 0 } });
    frame(state, 1 / 60);
    expect(group.position.x).toBeCloseTo(0.001, 8);
    clockRuntime.setTimeMs(START + 10000);
    frame(state, 1 / 60);
    expect(group.position.x).toBeCloseTo(0.002, 8);
  });
});
