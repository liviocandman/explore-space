import { BASELINE_PLANET_IDS } from './trajectoryPolicy';
import {
  buildTrajectorySegments,
  hasCoverageAtTime,
  sampleTrajectoryStateAtTime,
  type TrajectorySegment,
} from './trajectoryEngine';
import {
  BODY_IDS,
  type EphemerisData,
  type EphemerisPosition,
  type EphemerisReferenceCenter,
  type EphemerisResponse,
  type EphemerisTrajectory,
} from './types';

interface CoveredPlanets {
  response: EphemerisResponse;
  segments: Map<string, TrajectorySegment[]>;
  start: number;
  end: number;
}

function finiteVector(vector?: EphemerisPosition): boolean {
  return !!vector && [vector.x, vector.y, vector.z].every(Number.isFinite);
}

function validReferenceCenter(center: EphemerisReferenceCenter | null | undefined, mixed: boolean): boolean {
  return center == null || (mixed && center === 'system_barycenter');
}

function validTrajectory(points?: EphemerisTrajectory[]): points is EphemerisTrajectory[] {
  return Array.isArray(points) && points.length > 0 && points.every(point =>
    typeof point?.timestamp === 'string' && Number.isFinite(Date.parse(point.timestamp)) &&
    finiteVector(point.position) && finiteVector(point.velocity));
}

/** Use the same gap and cadence rules that drive the scene and its telemetry. */
export function prepareCoveredPlanets(response?: EphemerisResponse): CoveredPlanets | null {
  const mixed = response?.meta?.source === 'SPICE_AND_FALLBACK';
  if (!mixed && response?.meta?.source !== 'SPICE_KERNELS' && response?.meta?.source !== 'CACHE_HIT') return null;
  if (!response) return null;
  if (!Array.isArray(response.data) || response.data.length !== BASELINE_PLANET_IDS.length + 1) return null;
  if (!response.data.every(body => typeof body?.name === 'string' && body.name.length > 0 &&
    finiteVector(body.position) && validReferenceCenter(body.referenceCenter, mixed) &&
    validTrajectory(body.trajectory) &&
    (body.additionalTrajectories == null || (
      Array.isArray(body.additionalTrajectories) &&
      (mixed || body.additionalTrajectories.length === 0) &&
      body.additionalTrajectories.every(section =>
        validReferenceCenter(section?.referenceCenter, mixed) && validTrajectory(section?.trajectory))
    )))) return null;
  const bodies = new Map(response.data.map(body => [body.bodyId, body]));
  const sun = bodies.get(BODY_IDS.SUN);
  if (!sun || Object.values(sun.position).some(value => value !== 0)) return null;

  const segments = new Map<string, TrajectorySegment[]>();
  let start = -Infinity;
  let end = Infinity;
  for (const id of BASELINE_PLANET_IDS) {
    const body = bodies.get(id);
    if (!body?.trajectory || body.trajectory.length < 2) return null;
    const sections = [
      { trajectory: body.trajectory, referenceCenter: body.referenceCenter ?? undefined },
      ...(body.additionalTrajectories ?? []).map(section => ({
        trajectory: section.trajectory,
        referenceCenter: section.referenceCenter ?? undefined,
      })),
    ];
    const bodySegments: TrajectorySegment[] = [];
    for (const section of sections) {
      if (section.trajectory.length < 2) return null;
      const parts = buildTrajectorySegments(section.trajectory, id, section.referenceCenter);
      if (parts.length !== 1) return null;
      bodySegments.push(parts[0]);
    }
    bodySegments.sort((a, b) => a.startTimeMs - b.startTimeMs);
    start = Math.max(start, bodySegments[0].startTimeMs);
    end = Math.min(end, bodySegments[bodySegments.length - 1].endTimeMs);
    segments.set(id, bodySegments);
  }
  return start < end ? { response, segments, start, end } : null;
}

export function coversInstant(
  window: { start: number; end: number; segments?: Map<string, TrajectorySegment[]> } | null,
  ms: number,
): boolean {
  if (!window || window.start > ms || ms > window.end) return false;
  if (!window.segments) return true;
  for (const parts of window.segments.values()) {
    if (!hasCoverageAtTime(parts, ms)) return false;
  }
  return true;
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
