import type { DataSource } from './types';

export type Stage =
  | 'enter'
  | 'fallback_ready'
  | 'api_ready'
  | 'textures_ready'
  | 'controls_unlocked'
  | 'first_usable_frame'
  | 'server_promoted';

export interface ExploreStartupMarkDetail {
  source?: DataSource | null;
}

export interface ExploreStartupDurations {
  fallback_ready?: number;
  api_ready?: number;
  textures_ready?: number;
  controls_unlocked?: number;
  first_usable_frame?: number;
  server_promoted?: number;
  controls_unlocked_to_first_usable_frame?: number;
  fallback_ready_to_server_promoted?: number;
}

export interface ExploreStartupSnapshot {
  visitId: number;
  active: boolean;
  marks: Partial<Record<Stage, number>>;
  durations: ExploreStartupDurations;
  sources: Partial<Record<Stage, DataSource>>;
  effectiveSource: DataSource | null;
}

interface ExploreStartupGlobal {
  getSnapshot: () => ExploreStartupSnapshot;
  getHistory: () => ExploreStartupSnapshot[];
  latest: ExploreStartupSnapshot;
}

declare global {
  interface Window {
    __EXPLORE_STARTUP__?: ExploreStartupGlobal;
  }
}

interface InternalVisit {
  visitId: number;
  active: boolean;
  marks: Partial<Record<Stage, number>>;
  durations: ExploreStartupDurations;
  sources: Partial<Record<Stage, DataSource>>;
  effectiveSource: DataSource | null;
}

const MAX_HISTORY_ENTRIES = 20;

let nextVisitId = 0;
let currentVisit: InternalVisit | null = null;
let visitHistory: ExploreStartupSnapshot[] = [];

function getNow(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

function getMarkName(visitId: number, stage: Stage): string {
  return `explore:v${visitId}:${stage}`;
}

function getMeasureName(visitId: number, from: Stage, to: Stage): string {
  return `explore:v${visitId}:${from}->${to}`;
}

function safePerformanceMark(name: string): void {
  try {
    if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
      performance.mark(name);
    }
  } catch {
    // Ignore restricted/unsupported Performance API environments.
  }
}

function safePerformanceMeasure(name: string, startMark: string, endMark: string): void {
  try {
    if (typeof performance !== 'undefined' && typeof performance.measure === 'function') {
      performance.measure(name, startMark, endMark);
    }
  } catch {
    // Ignore missing marks or restricted Performance API environments.
  }
}

function cloneSnapshot(visit: InternalVisit | null): ExploreStartupSnapshot {
  if (!visit) {
    return {
      visitId: 0,
      active: false,
      marks: {},
      durations: {},
      sources: {},
      effectiveSource: null,
    };
  }

  return {
    visitId: visit.visitId,
    active: visit.active,
    marks: { ...visit.marks },
    durations: { ...visit.durations },
    sources: { ...visit.sources },
    effectiveSource: visit.effectiveSource,
  };
}

function syncBrowserGlobal(): void {
  if (typeof window === 'undefined') return;
  window.__EXPLORE_STARTUP__ = {
    getSnapshot: getExploreStartupSnapshot,
    getHistory: getExploreStartupHistory,
    latest: getExploreStartupSnapshot(),
  };
}

function archiveVisit(visit: InternalVisit): void {
  const snapshot = cloneSnapshot(visit);
  const existingIndex = visitHistory.findIndex((entry) => entry.visitId === snapshot.visitId);
  if (existingIndex >= 0) {
    visitHistory[existingIndex] = snapshot;
  } else {
    visitHistory.push(snapshot);
    if (visitHistory.length > MAX_HISTORY_ENTRIES) {
      visitHistory = visitHistory.slice(visitHistory.length - MAX_HISTORY_ENTRIES);
    }
  }
}

function createVisit(): InternalVisit {
  const visit: InternalVisit = {
    visitId: ++nextVisitId,
    active: true,
    marks: {},
    durations: {},
    sources: {},
    effectiveSource: null,
  };
  currentVisit = visit;
  syncBrowserGlobal();
  return visit;
}

function ensureActiveVisit(): InternalVisit {
  if (currentVisit && currentVisit.active) {
    return currentVisit;
  }
  return createVisit();
}

export function startExploreVisit(detail?: ExploreStartupMarkDetail): number {
  if (currentVisit && currentVisit.active) {
    currentVisit.active = false;
    archiveVisit(currentVisit);
  }
  const visit = createVisit();
  markExplore('enter', detail);
  return visit.visitId;
}

export function endExploreVisit(): void {
  if (!currentVisit || !currentVisit.active) return;
  currentVisit.active = false;
  archiveVisit(currentVisit);
  syncBrowserGlobal();
}

export function markExplore(stage: Stage, detail?: ExploreStartupMarkDetail): void {
  const visit = ensureActiveVisit();

  // Distinguish the first truly usable WebGL frame from loading screen removal.
  if (stage === 'first_usable_frame' && visit.marks.controls_unlocked === undefined) {
    return;
  }

  // Keep each stage idempotent within a visit (preserves first timestamp/source and StrictMode mounts).
  if (visit.marks[stage] !== undefined) {
    return;
  }

  const now = getNow();
  visit.marks[stage] = now;

  if (detail?.source) {
    visit.sources[stage] = detail.source;
    visit.effectiveSource = detail.source;
  }

  const stageMark = getMarkName(visit.visitId, stage);
  safePerformanceMark(stageMark);

  if (stage !== 'enter' && visit.marks.enter !== undefined) {
    visit.durations[stage] = now - visit.marks.enter;
    safePerformanceMeasure(
      getMeasureName(visit.visitId, 'enter', stage),
      getMarkName(visit.visitId, 'enter'),
      stageMark,
    );
  }

  if (stage === 'first_usable_frame' && visit.marks.controls_unlocked !== undefined) {
    visit.durations.controls_unlocked_to_first_usable_frame = now - visit.marks.controls_unlocked;
    safePerformanceMeasure(
      getMeasureName(visit.visitId, 'controls_unlocked', 'first_usable_frame'),
      getMarkName(visit.visitId, 'controls_unlocked'),
      stageMark,
    );
  }

  if (stage === 'server_promoted' && visit.marks.fallback_ready !== undefined) {
    visit.durations.fallback_ready_to_server_promoted = now - visit.marks.fallback_ready;
    safePerformanceMeasure(
      getMeasureName(visit.visitId, 'fallback_ready', 'server_promoted'),
      getMarkName(visit.visitId, 'fallback_ready'),
      stageMark,
    );
  }

  syncBrowserGlobal();
}

export function getExploreStartupSnapshot(): ExploreStartupSnapshot {
  return cloneSnapshot(currentVisit);
}

export function getExploreStartupHistory(): ExploreStartupSnapshot[] {
  return visitHistory.map((entry) => ({
    ...entry,
    marks: { ...entry.marks },
    durations: { ...entry.durations },
    sources: { ...entry.sources },
  }));
}

export function resetExploreStartupForTests(): void {
  nextVisitId = 0;
  currentVisit = null;
  visitHistory = [];
  if (typeof window !== 'undefined') {
    delete window.__EXPLORE_STARTUP__;
  }
}
