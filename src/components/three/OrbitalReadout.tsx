'use client';

import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Raycaster, Vector2, Vector3, type Object3D } from 'three';
import { useSolarStore } from '@/store/solarStore';
import { useExperienceStore } from '@/store/experienceStore';
import { KM_TO_UNIT } from '@/lib/scales';

const km = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });

function coordinate(degrees: number, positive: string, negative: string) {
  return Math.abs(degrees).toFixed(1).replace('.', ',') + '° ' + (degrees < 0 ? negative : positive);
}

// Read the actual mesh UV under the crosshair. These are map coordinates,
// not a claim of SPICE body-fixed orientation.
export function mapCoordinates(uv: Vector2) {
  return coordinate((uv.y - 0.5) * 180, 'N', 'S') + '  ' + coordinate((uv.x - 0.5) * 360, 'L', 'O');
}

export function OrbitalReadout() {
  const elapsed = useRef(0);
  const ray = useRef(new Raycaster());
  const point = useRef(new Vector2());
  const center = useRef(new Vector3());
  const cached = useRef<Object3D | null>(null);
  useFrame(({ camera, scene }, delta) => {
    elapsed.current += delta;
    if (elapsed.current < 0.125) return;
    elapsed.current = 0;
    const { mode, hudVisible } = useExperienceStore.getState();
    if (mode === 'cinema' || !hudVisible) return;
    const atlas = mode === 'atlas';
    const output = document.getElementById(atlas ? 'atlas-coordinates' : 'flight-altitude');
    if (!output) return;
    const { selectedPlanet, viewMode, cameraFocusBodyId, cameraNavMode } = useSolarStore.getState();
    let text = '—';
    const id = selectedPlanet?.bodyId;
    if (id && id === cameraFocusBodyId && cameraNavMode !== 'travel') {
      const group = scene.getObjectByName(id);
      if (group && group.visible) {
        if (cached.current?.userData.celestialBodyId !== id || !cached.current?.parent || !group.getObjectById(cached.current.id)) {
          cached.current = group.getObjectsByProperty('isMesh', true).find(
            obj => obj.userData.selectionKind === 'surface' && obj.userData.celestialBodyId === id
          ) ?? null;
        }
        const mesh = cached.current;
        if (mesh?.scale.x) {
          mesh.updateWorldMatrix(true, false);
          if (atlas) {
            const reticle = document.getElementById('atlas-reticle')?.getBoundingClientRect();
            if (reticle) {
              point.current.set((reticle.left * 2 + reticle.width) / innerWidth - 1,
                1 - (reticle.top * 2 + reticle.height) / innerHeight);
              ray.current.setFromCamera(point.current, camera);
              const uv = ray.current.intersectObject(mesh, false)[0]?.uv;
              if (uv) text = mapCoordinates(uv);
            }
          } else if (viewMode === 'realistic') {
            const distance = camera.position.distanceTo(mesh.getWorldPosition(center.current));
            text = km.format(Math.max(0, distance - mesh.scale.x) / KM_TO_UNIT) + ' km';
          } else text = 'Escala didática';
        }
      }
    }
    if (output.textContent !== text) output.textContent = text;
  });
  return null;
}
