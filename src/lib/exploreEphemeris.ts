import { BASELINE_PLANET_IDS } from './trajectoryPolicy';
import { buildTrajectorySegments, sampleTrajectoryStateAtTime, type TrajectorySegment } from './trajectoryEngine';
import { BODY_IDS, type EphemerisData, type EphemerisPosition, type EphemerisResponse } from './types';

interface CoveredPlanets {
  response: EphemerisResponse;
  segments: Map<string, TrajectorySegment[]>;
  start: number;
  end: number;
}

function finiteVector(vector?: EphemerisPosition): boolean {
  return !!vector && [vector.x, vector.y, vector.z].every(Number.isFinite);
}

/** Use the same gap and cadence rules that drive the scene and its telemetry. */
export function prepareCoveredPlanets(response?: EphemerisResponse): CoveredPlanets | null {
  const mixed = response?.meta?.source === 'SPICE_AND_FALLBACK';
  if (!mixed && response?.meta?.source !== 'SPICE_KERNELS' && response?.meta?.source !== 'CACHE_HIT') return null;
  if (!response) return null;
  if (!Array.isArray(response.data) || response.data.length !== BASELINE_PLANET_IDS.length + 1) return null;
  if (!response.data.every(body => typeof body?.name === 'string' && body.name.length > 0 &&
    finiteVector(body.position) && (body.referenceCenter == null ||
      (mixed && body.referenceCenter === 'system_barycenter')) && !body.additionalTrajectories?.length &&
    Array.isArray(body.trajectory) && body.trajectory.length > 0 && body.trajectory.every(point =>
      typeof point?.timestamp === 'string' && Number.isFinite(Date.parse(point.timestamp)) &&
      finiteVector(point.position) && finiteVector(point.velocity)))) return null;
  const bodies = new Map(response.data.map(body => [body.bodyId, body]));
  const sun = bodies.get(BODY_IDS.SUN);
  if (!sun || Object.values(sun.position).some(value => value !== 0)) return null;

  const segments = new Map<string, TrajectorySegment[]>();
  let start = -Infinity;
  let end = Infinity;
  for (const id of BASELINE_PLANET_IDS) {
    const body = bodies.get(id);
    if (!body?.trajectory || body.trajectory.length < 2) return null;
    const parts = buildTrajectorySegments(body.trajectory, id, body.referenceCenter ?? undefined);
    if (parts.length !== 1) return null;
    start = Math.max(start, parts[0].startTimeMs);
    end = Math.min(end, parts[0].endTimeMs);
    segments.set(id, parts);
  }
  return start < end ? { response, segments, start, end } : null;
}

export function coversInstant(window: { start: number; end: number } | null, ms: number): boolean {
  return !!window && window.start <= ms && ms <= window.end;
}

/** The first render and the trajectory-driven animation start at the same instant. */
export function sampleCoveredPlanets(window: CoveredPlanets, ms: number): EphemerisData[] {
  const timestamp = new Date(ms).toISOString();
  return window.response.data.map(body => {
    const parts = window.segments.get(body.bodyId);
    const sampled = parts && sampleTrajectoryStateAtTime(parts, ms);
    return { ...body, ...sampled, timestamp };
  });
}
