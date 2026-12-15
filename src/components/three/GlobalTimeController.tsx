'use client';

import { useEffect, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { useSolarStore } from '@/store/solarStore';
import { clockRuntime } from '@/lib/time/clockRuntime';
import { FRAME_PRIORITIES } from '@/lib/framePriorities';

const SNAPSHOT_SYNC_INTERVAL_SEC = 0.25;

export function GlobalTimeController() {
  const lastSnapshotSyncSecRef = useRef(0);
  const resumePending = useRef(false);

  useEffect(() => {
    // A suspended tab can return a delta of several minutes on the first frame.
    const onChange = () => { resumePending.current = true; };
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, []);

  useFrame((state, delta) => {
    if (document.hidden) return;
    const resuming = resumePending.current;
    resumePending.current = false;
    const solarStore = useSolarStore.getState();
    const syncSnapshot = solarStore.syncTimeFromRuntime;
    const ensureRuntimeInitialized = solarStore.ensureRuntimeInitialized;
    const tickSimulation = solarStore.tickSimulation;

    if (!clockRuntime.isInitialized()) {
      ensureRuntimeInitialized();
      return;
    }

    const isPlaying = solarStore.isPlaying;
    const canAdvance = isPlaying;
    if (canAdvance && !resuming) {
      tickSimulation(delta);
    }

    const runtimeTimeMs = clockRuntime.getTimeMs();
    const storeTimeMs = solarStore.currentTime.getTime();
    const driftMs = Math.abs(runtimeTimeMs - storeTimeMs);
    const elapsedSinceSync = state.clock.elapsedTime - lastSnapshotSyncSecRef.current;
    const shouldSyncNow = resuming || !canAdvance || elapsedSinceSync >= SNAPSHOT_SYNC_INTERVAL_SEC;

    if (driftMs > 1 && shouldSyncNow) {
      syncSnapshot(runtimeTimeMs);
      lastSnapshotSyncSecRef.current = state.clock.elapsedTime;
    }
  }, FRAME_PRIORITIES.CLOCK);
  return null;
}
