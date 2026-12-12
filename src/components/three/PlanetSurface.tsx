'use client';

import { useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useQuery } from '@tanstack/react-query';
import * as THREE from 'three';
import { loadOptionalKTX2Texture } from '@/lib/SingletonKTX2Loader';
import { TEXTURE_BASE, type TextureTier } from '@/lib/textureConfig';
import { clockRuntime } from '@/lib/time/clockRuntime';
import {
  atmosphereFragment, planetVertex, RING_INNER, RING_OUTER, ringFragment, surfaceFragment,
} from './planetShaders';

const HAZE: Record<string, THREE.Color> = {
  '299': new THREE.Color(0.75, 0.47, 0.19),
  '399': new THREE.Color(0.065, 0.46, 1.45),
  '499': new THREE.Color(0.48, 0.095, 0.04),
  '599': new THREE.Color(0.29, 0.19, 0.11),
  '699': new THREE.Color(0.29, 0.22, 0.12),
  '799': new THREE.Color(0.14, 0.51, 0.6),
  '899': new THREE.Color(0.045, 0.18, 0.65),
};
const NO_HAZE = new THREE.Color(0x000000);

// A cached texture is shared by the illuminated ring and its shadow caster.
// Optional layers must never suspend scene bootstrap or replace the base map.
const optionalMap = { staleTime: Infinity, gcTime: Infinity, retry: false, throwOnError: false } as const;

function useRingMap(tier: TextureTier, enabled = true) {
  const gl = useThree(state => state.gl);
  const url = `${TEXTURE_BASE}/saturn_ring_${tier}.ktx2`;
  return useQuery({
    ...optionalMap,
    queryKey: ['ring-map', url],
    queryFn: () => loadOptionalKTX2Texture(gl, url),
    enabled,
  }).data;
}

function useEarthMap(layer: 'clouds' | 'nightmap', enabled: boolean) {
  return useQuery({
    ...optionalMap,
    queryKey: ['earth-map', layer],
    queryFn: async () => {
      const texture = await new THREE.TextureLoader().loadAsync(`/experience/${layer}.jpg`);
      // KTX2 uses a lower-left origin. TextureLoader flips the JPEG on upload.
      texture.wrapS = THREE.RepeatWrapping;
      if (layer === 'nightmap') texture.colorSpace = THREE.SRGBColorSpace;
      return texture;
    },
    enabled,
  }).data;
}

interface SurfaceProps {
  bodyId: string;
  sunlight: THREE.Vector3;
  axialTilt: number;
  tier: TextureTier;
  map: THREE.Texture;
  detailed: boolean;
  grid: boolean;
}

export function PlanetSurface({ bodyId, sunlight, axialTilt, tier, map, detailed, grid }: SurfaceProps) {
  const isEarth = bodyId === '399';
  const isSaturn = bodyId === '699';
  const rings = useRingMap(tier, isSaturn);
  const loadEarthMaps = isEarth && detailed && tier !== 'low';
  const clouds = useEarthMap('clouds', loadEarthMaps);
  const night = useEarthMap('nightmap', loadEarthMaps);
  const tilt = THREE.MathUtils.degToRad(axialTilt);
  const material = useRef<THREE.ShaderMaterial>(null);
  useFrame(() => {
    // Illustrative wind, anchored to the simulation clock so pause and seek work.
    if (isEarth && clouds && material.current) {
      material.current.uniforms.cloudDrift.value = (clockRuntime.getTimeMs() / (40 * 86400000)) % 1;
    }
  });
  return (
    <shaderMaterial
      ref={material}
      // Replace bindings when a staged texture or the grid becomes available.
      // The compiled program remains shared by all planet materials.
      key={[map.uuid, rings?.uuid, clouds?.uuid, night?.uuid, grid].join(':')}
      vertexShader={planetVertex}
      fragmentShader={surfaceFragment}
      uniforms={{
        albedo: { value: map },
        sunlight: { value: sunlight },
        haze: { value: HAZE[bodyId] ?? NO_HAZE },
        showGrid: { value: grid },
        pole: { value: new THREE.Vector3(0, Math.cos(tilt), -Math.sin(tilt)) },
        isSaturn: { value: isSaturn },
        rings: { value: rings ?? null },
        hasRingsMap: { value: !!rings },
        isEarth: { value: isEarth },
        clouds: { value: clouds ?? null },
        hasClouds: { value: !!clouds },
        night: { value: night ?? null },
        hasNight: { value: !!night },
        cloudDrift: { value: 0 },
      }}
    />
  );
}

interface LayerProps {
  radius: number;
  sunlight: THREE.Vector3;
}

export function SaturnRings({ sunlight, radius, tier }: LayerProps & { tier: TextureTier }) {
  const rings = useRingMap(tier);
  return (
    <mesh scale={radius} rotation={[-Math.PI / 2, 0, 0]}>
      <ringGeometry args={[RING_INNER, RING_OUTER, tier === 'low' ? 96 : 256]} />
      <shaderMaterial
        vertexShader={planetVertex}
        key={rings?.uuid ?? 'procedural'}
        fragmentShader={ringFragment}
        uniforms={{
          sunlight: { value: sunlight },
          rings: { value: rings ?? null },
          hasRingsMap: { value: !!rings },
        }}
        side={THREE.DoubleSide}
        transparent
        forceSinglePass
        depthWrite={false}
      />
    </mesh>
  );
}

export function PlanetAtmosphere({ sunlight, radius, bodyId }: LayerProps & { bodyId: string }) {
  const haze = HAZE[bodyId];
  if (!haze) return null;
  return (
    <mesh scale={radius * 1.052}>
      <sphereGeometry args={[1, 96, 64]} />
      <shaderMaterial
        vertexShader={planetVertex}
        fragmentShader={atmosphereFragment}
        uniforms={{ sunlight: { value: sunlight }, haze: { value: haze } }}
        blending={THREE.AdditiveBlending}
        side={THREE.BackSide}
        transparent
        depthWrite={false}
      />
    </mesh>
  );
}
