'use client';

import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { AU_TO_UNIT, KM_TO_UNIT } from '@/lib/scales';

// Span of 100 CSS pixels in the plane through the orbit pivot.
export function formatScale(distance: number, fov: number, height: number) {
  const width = 200 * distance * Math.tan(fov * Math.PI / 360) / height;
  const au = width >= AU_TO_UNIT * 0.1;
  const value = width / (au ? AU_TO_UNIT : KM_TO_UNIT);
  return value.toLocaleString('pt-BR', { maximumSignificantDigits: 3 }) + (au ? ' UA' : ' km');
}

export function ScaleReadout() {
  const elapsed = useRef(0);
  useFrame(({ camera, size }, delta) => {
    elapsed.current += delta;
    if (elapsed.current < 0.1 || !('fov' in camera) || !size.height) return;
    elapsed.current = 0;
    const output = document.getElementById('system-scale');
    if (!output) return;
    const label = formatScale(camera.position.length(), camera.fov, size.height);
    if (label !== output.textContent) output.textContent = label;
  });
  return null;
}
