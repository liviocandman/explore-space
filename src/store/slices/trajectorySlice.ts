import { StateCreator } from 'zustand';
import type { DataSource, EphemerisData, EphemerisTrajectory, OrbitLineData } from '@/lib/types';
import {
  type TrajectorySegment,
  flattenTrajectorySegments,
  buildTrajectorySegments,
  upsertTrajectorySegments,
} from '@/lib/trajectoryEngine';
import { TimeSlice } from './timeSlice';

export type OrbitLoadStatus = 'idle' | 'loading' | 'ready' | 'unavailable' | 'retryable_error' | 'error';
export type FullOrbitStatus = OrbitLoadStatus;

export interface TrajectoryState {
  // Master Buffer: Maps bodyId -> Sliding window of high-precision NASA vectors
  masterTrajectory: Record<string, EphemerisTrajectory[]>;
  masterTrajectorySegments: Record<string, TrajectorySegment[]>;
  /** Current point-query trajectories, kept separately until merged into master coverage. */
  baseTrajectorySegments: Record<string, TrajectorySegment[]>;
  /** Static reference states rendered while active ephemeris source is FALLBACK_DATASET. */
  fallbackStaticBodies: Record<string, EphemerisTrajectory>;
  
  // Full Cycle Buffer: Maps bodyId -> 100% of orbital period
  fullOrbits: Record<string, EphemerisTrajectory[]>;
  orbitLines: Record<string, OrbitLineData>;
  fullOrbitStatus: Record<string, FullOrbitStatus>;
  fullOrbitRetryAt: Record<string, number>;
  orbitLineStatus: Record<string, OrbitLoadStatus>;
  orbitLineRetryAt: Record<string, number>;
}

export interface TrajectoryActions {
  appendTrajectoryData: (data: EphemerisData[]) => void;
  setBaseTrajectoryData: (data: EphemerisData[], source?: DataSource | null) => void;
  appendFullOrbits: (data: EphemerisData[]) => void;
  clearTrajectoryBuffer: () => void;
  setFullOrbitStatus: (ids: string[], status: FullOrbitStatus, retryAt?: number) => void;
  setOrbitLineStatus: (ids: string[], status: OrbitLoadStatus, retryAt?: number) => void;
}

export type TrajectorySlice = TrajectoryState & TrajectoryActions;

const MAX_SEGMENTS_PER_BODY = 3;

export const createTrajectorySlice: StateCreator<
  TimeSlice & TrajectorySlice,
  [],
  [],
  TrajectorySlice
> = (set) => ({
  masterTrajectory: {},
  masterTrajectorySegments: {},
  baseTrajectorySegments: {},
  fallbackStaticBodies: {},
  fullOrbits: {},
  orbitLines: {},
  fullOrbitStatus: {},
  fullOrbitRetryAt: {},
  orbitLineStatus: {},
  orbitLineRetryAt: {},

  setFullOrbitStatus: (ids, status, retryAt) => set((state) => {
    const nextRetryAt = status === 'retryable_error' ? retryAt : undefined;
    const changedIds = ids.filter((id) => state.fullOrbitStatus[id] !== status || state.fullOrbitRetryAt[id] !== nextRetryAt);
    if (changedIds.length === 0) return state;
    const fullOrbitStatus = { ...state.fullOrbitStatus };
    const fullOrbitRetryAt = { ...state.fullOrbitRetryAt };
    for (const id of changedIds) {
      fullOrbitStatus[id] = status;
      if (nextRetryAt === undefined) delete fullOrbitRetryAt[id];
      else fullOrbitRetryAt[id] = nextRetryAt;
    }
    return { fullOrbitStatus, fullOrbitRetryAt };
  }),

  setOrbitLineStatus: (ids, status, retryAt) => set((state) => {
    const nextRetryAt = status === 'retryable_error' ? retryAt : undefined;
    const changedIds = ids.filter((id) => state.orbitLineStatus[id] !== status || state.orbitLineRetryAt[id] !== nextRetryAt);
    if (changedIds.length === 0) return state;
    const orbitLineStatus = { ...state.orbitLineStatus };
    const orbitLineRetryAt = { ...state.orbitLineRetryAt };
    for (const id of changedIds) {
      orbitLineStatus[id] = status;
      if (nextRetryAt === undefined) delete orbitLineRetryAt[id];
      else orbitLineRetryAt[id] = nextRetryAt;
    }
    return { orbitLineStatus, orbitLineRetryAt };
  }),

  appendTrajectoryData: (data) =>
    set((state) => {
      let mergedFlat = state.masterTrajectory;
      let mergedSegments = state.masterTrajectorySegments;

      data.forEach((body) => {
        const existingSegments = mergedSegments[body.bodyId] || [];
        let nextSegments = existingSegments;
        for (const { trajectory, referenceCenter } of [body, ...(body.additionalTrajectories ?? [])]) {
          if (!trajectory?.length) continue;
          nextSegments = upsertTrajectorySegments(
            nextSegments,
            trajectory,
            state.currentTime.getTime(),
            MAX_SEGMENTS_PER_BODY,
            undefined,
            body.bodyId,
            referenceCenter ?? undefined,
          );
        }

        if (nextSegments === existingSegments) return;
        if (mergedSegments === state.masterTrajectorySegments) {
          mergedSegments = { ...mergedSegments };
          mergedFlat = { ...mergedFlat };
        }
        mergedSegments[body.bodyId] = nextSegments;
        mergedFlat[body.bodyId] = flattenTrajectorySegments(nextSegments);
      });

      if (mergedSegments === state.masterTrajectorySegments) return state;
      return {
        masterTrajectory: mergedFlat,
        masterTrajectorySegments: mergedSegments,
      };
    }),

  setBaseTrajectoryData: (data, source) => set(() => {
    const next: Record<string, TrajectorySegment[]> = {};
    const fallbackStaticBodies: Record<string, EphemerisTrajectory> = {};
    const allowStaticFallback = source === 'FALLBACK_DATASET';

    data.forEach((body) => {
      const segments = [body, ...(body.additionalTrajectories ?? [])].flatMap(({ trajectory, referenceCenter }) =>
        trajectory?.length ? buildTrajectorySegments(trajectory, body.bodyId, referenceCenter ?? undefined) : [],
      );
      if (segments.length) {
        next[body.bodyId] = segments.sort((a, b) => a.startTimeMs - b.startTimeMs);
      } else if (
        allowStaticFallback &&
        body.position &&
        Number.isFinite(body.position.x) &&
        Number.isFinite(body.position.y) &&
        Number.isFinite(body.position.z)
      ) {
        fallbackStaticBodies[body.bodyId] = {
          position: { ...body.position },
          velocity:
            body.velocity &&
            Number.isFinite(body.velocity.x) &&
            Number.isFinite(body.velocity.y) &&
            Number.isFinite(body.velocity.z)
              ? { ...body.velocity }
              : undefined,
          timestamp: body.timestamp,
        };
      }
    });
    return { baseTrajectorySegments: next, fallbackStaticBodies };
  }),

  appendFullOrbits: (data) =>
    set((state) => {
      let mergedOrbits = state.fullOrbits;
      let mergedLines = state.orbitLines;
      
      data.forEach((body) => {
        if (body.trajectory && body.trajectory.length >= 2 && !sameTrajectory(mergedOrbits[body.bodyId], body.trajectory)) {
          if (mergedOrbits === state.fullOrbits) mergedOrbits = { ...mergedOrbits };
          mergedOrbits[body.bodyId] = body.trajectory;
        }
        if (body.orbitLine && body.orbitLine.points.length >= 2 && !sameOrbitLine(mergedLines[body.bodyId], body.orbitLine)) {
          if (mergedLines === state.orbitLines) mergedLines = { ...mergedLines };
          mergedLines[body.bodyId] = body.orbitLine;
        }
      });
      if (mergedOrbits === state.fullOrbits && mergedLines === state.orbitLines) return state;
      return { 
        fullOrbits: mergedOrbits,
        orbitLines: mergedLines 
      };
    }),

  clearTrajectoryBuffer: () =>
    set(() => ({ masterTrajectory: {}, masterTrajectorySegments: {} })),
});

function sameTrajectory(a: EphemerisTrajectory[] | undefined, b: EphemerisTrajectory[]): boolean {
  if (a === b) return true;
  return a?.length === b.length && a.every((point, index) => {
    const other = b[index];
    return point.timestamp === other.timestamp &&
      point.position.x === other.position.x && point.position.y === other.position.y && point.position.z === other.position.z &&
      point.velocity?.x === other.velocity?.x && point.velocity?.y === other.velocity?.y && point.velocity?.z === other.velocity?.z;
  });
}

function sameOrbitLine(a: OrbitLineData | undefined, b: OrbitLineData): boolean {
  if (a === b) return true;
  if (!a || a.isClosed !== b.isClosed || a.profile !== b.profile ||
    a.algorithmVersion !== b.algorithmVersion || a.sourceWindowStart !== b.sourceWindowStart ||
    a.sourceWindowEnd !== b.sourceWindowEnd || a.inputPointCount !== b.inputPointCount ||
    a.outputPointCount !== b.outputPointCount || a.qualityFlags.length !== b.qualityFlags.length ||
    a.qualityFlags.some((flag, index) => flag !== b.qualityFlags[index])) return false;
  return a.points.length === b.points.length && a.points.every((point, index) => {
    const other = b.points[index];
    return point.timestamp === other.timestamp && point.x === other.x && point.y === other.y && point.z === other.z;
  });
}
