import { getRadius, type ViewMode } from './scales';
import { getPlanetConfig, PLANET_MOONS } from './textureConfig';
import type { ExperienceMode } from '@/store/experienceStore';

export const CAMERA_CONFIG = {
  // --- Framing ---
  DEFAULT_OFFSET: [0, 50, 150] as [number, number, number],
  MIN_FOCUS_OFFSET: 0.00005,      // Minimum distance to prevent clipping/float issues
  FOCUS_RADIUS_MULTIPLIER: 3.5,   // Framing distance relative to object radius
  MAX_DISTANCE: 50000,
};

/** Fractional offsets of the projected body centre from the middle of the canvas. */
export function getCameraComposition(mode: ExperienceMode, portrait: boolean) {
  if (mode === 'flight') return portrait
    ? { x: 0.21, y: 0.32, diameter: 1.3 }
    : { x: 0.32, y: 0.57, diameter: 1.8 };
  return portrait
    ? { x: 0, y: -0.09, diameter: 0.43 }
    : { x: 0.1, y: -0.02, diameter: 0.67 };
}

/** Solve the apparent diameter of a sphere using its tangent cone, not a
 * flat disc. At orbital distances the flat approximation clips the horizon. */
export function getCameraDistance(
  bodyId: string, radius: number, minDistance: number,
  mode: ExperienceMode, aspect: number, fov: number, portrait: boolean,
) {
  const { diameter } = getCameraComposition(mode, portrait);
  const width = portrait ? 0.82 : 0.66;
  const ringSpan = bodyId === '699' ? 2.45 : 1;
  const coverage = mode === 'flight' ? diameter : Math.min(diameter, width * aspect / ringSpan);
  const cone = Math.atan(coverage * Math.tan(fov * Math.PI / 360));
  return Math.max(minDistance, radius / Math.sin(cone));
}

/** Radius and framing are always expressed in current visual render units. */
export function getBodyCameraFraming(bodyId: string, viewMode: ViewMode, near = 0.00001) {
  const config = getPlanetConfig(bodyId);
  if (!config) return null;
  const radius = getRadius(bodyId, config.bodyClass, viewMode);
  const systemMultiplier = config.bodyClass === 'MOON' ? 2 : PLANET_MOONS[bodyId] ? 5 : 1;
  const minDistance = Math.max(CAMERA_CONFIG.MIN_FOCUS_OFFSET, radius * 1.25 + near * 2);
  return {
    radius,
    minDistance,
    distance: getCameraDistance(bodyId, radius, minDistance, 'cinema', 1, 45, false),
    // A stopped origin can drift well beyond the portrait framing distance.
    systemDistance: Math.max(minDistance, radius * systemMultiplier * CAMERA_CONFIG.FOCUS_RADIUS_MULTIPLIER),
  };
}
