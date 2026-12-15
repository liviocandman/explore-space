'use client';

import { Stars } from '@react-three/drei';
import { useQuery } from '@tanstack/react-query';
import { ContextSafeComposer } from './ContextSafeComposer';
import { useFrame } from '@react-three/fiber';
import { useRef } from 'react';
import { BackSide, MirroredRepeatWrapping, SRGBColorSpace, TextureLoader, type Group } from 'three';

interface SceneEffectsProps {
  tier: 'high' | 'mid' | 'low';
}

// Decorative sky aligned to the scene, not an astrometric star catalogue.
// The home photograph isn't panoramic. Mirroring keeps its seams continuous.
function StellarBackground({ tier }: SceneEffectsProps) {
  const sky = useRef<Group>(null);
  const low = tier === 'low';
  const { data: backdrop } = useQuery({
    queryKey: ['stellar-backdrop', low],
    queryFn: async () => {
      const map = await new TextureLoader().loadAsync(low ? '/home/milky-way-mobile.webp' : '/home/milky-way.webp');
      map.wrapS = map.wrapT = MirroredRepeatWrapping;
      map.repeat.set(4, 3);
      map.colorSpace = SRGBColorSpace;
      return map;
    },
    gcTime: Infinity,
    staleTime: Infinity,
    retry: false,
    throwOnError: false,
  });

  useFrame(({ camera }) => {
    if (sky.current) sky.current.position.copy(camera.position);
  });

  return (
    <group ref={sky}>
      {backdrop && (
        <mesh rotation={[0.38, 0.45, -0.25]} renderOrder={-1000} frustumCulled={false}>
          <sphereGeometry args={[30000, 64, 32]} />
          <meshBasicMaterial map={backdrop} side={BackSide} color="#555f78"
            depthWrite={false} depthTest={false} />
        </mesh>
      )}
      <Stars radius={20000} depth={300} count={low ? 4500 : 12500} factor={12} fade speed={0} />
    </group>
  );
}

export function SceneEffects({ tier }: SceneEffectsProps) {
  return (
    <>
      <ambientLight intensity={0.25} color="#b0b0b0" />
      <ContextSafeComposer tier={tier} />
      <StellarBackground tier={tier} />
    </>
  );
}
