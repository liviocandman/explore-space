import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  endExploreVisit,
  getExploreStartupHistory,
  getExploreStartupSnapshot,
  markExplore,
  resetExploreStartupForTests,
  startExploreVisit,
  type Stage,
} from './exploreStartup';

describe('exploreStartup', () => {
  let now = 100;

  beforeEach(() => {
    now = 100;
    resetExploreStartupForTests();
    vi.spyOn(performance, 'now').mockImplementation(() => now);
  });

  afterEach(() => {
    resetExploreStartupForTests();
    vi.restoreAllMocks();
  });

  it('records a fast SPICE visit with Performance API marks, measures, and snapshot', () => {
    const markSpy = vi.spyOn(performance, 'mark');
    const measureSpy = vi.spyOn(performance, 'measure');

    markExplore('enter');
    now = 220;
    markExplore('api_ready', { source: 'SPICE_KERNELS' });
    now = 340;
    markExplore('textures_ready');
    now = 360;
    markExplore('controls_unlocked', { source: 'SPICE_KERNELS' });
    now = 385;
    markExplore('first_usable_frame');

    const snapshot = getExploreStartupSnapshot();
    expect(snapshot.visitId).toBe(1);
    expect(snapshot.active).toBe(true);
    expect(snapshot.marks).toEqual({
      enter: 100,
      api_ready: 220,
      textures_ready: 340,
      controls_unlocked: 360,
      first_usable_frame: 385,
    });
    expect(snapshot.durations).toEqual({
      api_ready: 120,
      textures_ready: 240,
      controls_unlocked: 260,
      first_usable_frame: 285,
      controls_unlocked_to_first_usable_frame: 25,
    });
    expect(snapshot.sources).toEqual({
      api_ready: 'SPICE_KERNELS',
      controls_unlocked: 'SPICE_KERNELS',
    });
    expect(snapshot.effectiveSource).toBe('SPICE_KERNELS');

    expect(markSpy).toHaveBeenCalledWith('explore:v1:enter');
    expect(markSpy).toHaveBeenCalledWith('explore:v1:api_ready');
    expect(markSpy).toHaveBeenCalledWith('explore:v1:textures_ready');
    expect(markSpy).toHaveBeenCalledWith('explore:v1:controls_unlocked');
    expect(markSpy).toHaveBeenCalledWith('explore:v1:first_usable_frame');

    expect(measureSpy).toHaveBeenCalledWith(
      'explore:v1:enter->api_ready',
      'explore:v1:enter',
      'explore:v1:api_ready',
    );
    expect(measureSpy).toHaveBeenCalledWith(
      'explore:v1:enter->first_usable_frame',
      'explore:v1:enter',
      'explore:v1:first_usable_frame',
    );
    expect(measureSpy).toHaveBeenCalledWith(
      'explore:v1:controls_unlocked->first_usable_frame',
      'explore:v1:controls_unlocked',
      'explore:v1:first_usable_frame',
    );

    expect(window.__EXPLORE_STARTUP__?.getSnapshot()).toEqual(snapshot);
    expect(window.__EXPLORE_STARTUP__?.latest).toEqual(snapshot);
  });

  it('waits for all essential textures even if the Sun finishes first', () => {
    markExplore('enter');
    markExplore('textures_ready', { texturesLoaded: 1, texturesTotal: 1 });
    expect(getExploreStartupSnapshot().marks.textures_ready).toBeUndefined();
    markExplore('textures_ready', { texturesLoaded: 8, texturesTotal: 9 });
    expect(getExploreStartupSnapshot().marks.textures_ready).toBeUndefined();
    markExplore('textures_ready', { texturesLoaded: 9, texturesTotal: 9 });
    expect(getExploreStartupSnapshot().marks.textures_ready).toBeDefined();
  });

  it('requires an actual fallback frame before promotion', () => {
    markExplore('enter');
    markExplore('fallback_ready', { source: 'FALLBACK_DATASET' });
    markExplore('api_ready', { source: 'SPICE_KERNELS' });
    markExplore('controls_unlocked', { source: 'SPICE_KERNELS' });
    markExplore('first_usable_frame', { source: 'SPICE_KERNELS' });
    markExplore('server_promoted', { source: 'SPICE_KERNELS' });
    expect(getExploreStartupSnapshot().marks.server_promoted).toBeUndefined();
  });

  it('clears only the evicted visit from the Performance API', () => {
    const marks = vi.spyOn(performance, 'clearMarks');
    const measures = vi.spyOn(performance, 'clearMeasures');
    for (let i = 0; i < 21; i++) {
      startExploreVisit();
      markExplore('controls_unlocked');
      markExplore('first_usable_frame');
      endExploreVisit();
    }
    expect(getExploreStartupHistory()).toHaveLength(20);
    expect(marks).toHaveBeenCalledWith('explore:v1:enter');
    expect(measures).toHaveBeenCalledWith('explore:v1:enter->controls_unlocked');
    expect(measures).toHaveBeenCalledWith('explore:v1:controls_unlocked->first_usable_frame');
    expect(marks).not.toHaveBeenCalledWith('explore:v2:enter');
    expect(measures).not.toHaveBeenCalledWith('explore:v2:enter->controls_unlocked');
  });

  it('tracks fallback readiness and server promotion latency', () => {
    const measureSpy = vi.spyOn(performance, 'measure');

    markExplore('enter');
    now = 1600;
    markExplore('fallback_ready', { source: 'FALLBACK_DATASET' });
    now = 1750;
    markExplore('textures_ready');
    now = 1780;
    markExplore('controls_unlocked', { source: 'FALLBACK_DATASET' });
    now = 1810;
    markExplore('first_usable_frame', { source: 'FALLBACK_DATASET' });
    now = 4200;
    markExplore('api_ready', { source: 'CACHE_HIT' });
    now = 4210;
    markExplore('server_promoted', { source: 'CACHE_HIT' });

    const snapshot = getExploreStartupSnapshot();
    expect(snapshot.sources).toEqual({
      fallback_ready: 'FALLBACK_DATASET',
      controls_unlocked: 'FALLBACK_DATASET',
      first_usable_frame: 'FALLBACK_DATASET',
      api_ready: 'CACHE_HIT',
      server_promoted: 'CACHE_HIT',
    });
    expect(snapshot.effectiveSource).toBe('CACHE_HIT');
    expect(snapshot.durations.fallback_ready).toBe(1500);
    expect(snapshot.durations.server_promoted).toBe(4110);
    expect(snapshot.durations.fallback_ready_to_server_promoted).toBe(2610);
    expect(snapshot.durations.api_ready_to_server_promoted).toBe(10);

    expect(measureSpy).toHaveBeenCalledWith(
      'explore:v1:fallback_ready->server_promoted',
      'explore:v1:fallback_ready',
      'explore:v1:server_promoted',
    );
  });

  it('handles out-of-order events without throwing and gates first_usable_frame on controls_unlocked', () => {
    const markSpy = vi.spyOn(performance, 'mark');

    expect(() => {
      markExplore('textures_ready');
      now = 130;
      markExplore('api_ready', { source: 'SPICE_KERNELS' });
      now = 150;
      markExplore('first_usable_frame');
      now = 180;
      markExplore('enter');
    }).not.toThrow();

    let snapshot = getExploreStartupSnapshot();
    expect(snapshot.visitId).toBe(1);
    expect(snapshot.marks.textures_ready).toBe(100);
    expect(snapshot.marks.api_ready).toBe(130);
    expect(snapshot.marks.enter).toBe(180);
    expect(snapshot.marks.first_usable_frame).toBeUndefined();
    expect(markSpy).not.toHaveBeenCalledWith('explore:v1:first_usable_frame');

    now = 240;
    markExplore('controls_unlocked', { source: 'SPICE_KERNELS' });
    now = 265;
    markExplore('first_usable_frame');

    snapshot = getExploreStartupSnapshot();
    expect(snapshot.marks.first_usable_frame).toBe(265);
    expect(snapshot.durations.controls_unlocked_to_first_usable_frame).toBe(25);
    expect(markSpy).toHaveBeenCalledWith('explore:v1:first_usable_frame');
  });

  it('preserves original enter timestamp and visitId on duplicate mounts (React StrictMode)', () => {
    const markSpy = vi.spyOn(performance, 'mark');

    markExplore('enter');
    now = 250;
    markExplore('enter');

    const snapshot = getExploreStartupSnapshot();
    expect(snapshot.visitId).toBe(1);
    expect(snapshot.marks.enter).toBe(100);
    expect(markSpy).toHaveBeenCalledTimes(1);
    expect(markSpy).toHaveBeenCalledWith('explore:v1:enter');
  });

  it('keeps each stage idempotent within the same visit without overwriting timestamp or source', () => {
    const markSpy = vi.spyOn(performance, 'mark');

    markExplore('enter');
    now = 200;
    markExplore('api_ready', { source: 'SPICE_KERNELS' });
    now = 500;
    markExplore('api_ready', { source: 'CACHE_HIT' });

    const snapshot = getExploreStartupSnapshot();
    expect(snapshot.marks.api_ready).toBe(200);
    expect(snapshot.sources.api_ready).toBe('SPICE_KERNELS');
    expect(snapshot.effectiveSource).toBe('SPICE_KERNELS');
    expect(markSpy.mock.calls.filter(([name]) => name === 'explore:v1:api_ready')).toHaveLength(1);
  });

  it('starts a clean new visit on subsequent SPA navigation in the same tab', () => {
    markExplore('enter');
    now = 300;
    markExplore('fallback_ready', { source: 'FALLBACK_DATASET' });
    now = 350;
    markExplore('controls_unlocked', { source: 'FALLBACK_DATASET' });
    now = 370;
    markExplore('first_usable_frame');
    endExploreVisit();

    expect(getExploreStartupSnapshot().active).toBe(false);
    expect(getExploreStartupHistory()).toHaveLength(1);
    expect(getExploreStartupHistory()[0].visitId).toBe(1);

    now = 5000;
    markExplore('enter');
    now = 5120;
    markExplore('api_ready', { source: 'CACHE_HIT' });

    const secondVisit = getExploreStartupSnapshot();
    expect(secondVisit.visitId).toBe(2);
    expect(secondVisit.active).toBe(true);
    expect(secondVisit.marks).toEqual({
      enter: 5000,
      api_ready: 5120,
    });
    expect(secondVisit.durations).toEqual({
      api_ready: 120,
    });
    expect(secondVisit.marks.fallback_ready).toBeUndefined();
    expect(secondVisit.marks.first_usable_frame).toBeUndefined();
    expect(secondVisit.effectiveSource).toBe('CACHE_HIT');

    now = 9000;
    const thirdVisitId = startExploreVisit();
    expect(thirdVisitId).toBe(3);

    const thirdVisit = getExploreStartupSnapshot();
    expect(thirdVisit.visitId).toBe(3);
    expect(thirdVisit.marks).toEqual({ enter: 9000 });
    expect(thirdVisit.durations).toEqual({});
    expect(getExploreStartupHistory().map((v) => v.visitId)).toEqual([1, 2]);
  });

  it('degrades safely if performance.mark or performance.measure throws or is unavailable', () => {
    vi.spyOn(performance, 'mark').mockImplementation(() => {
      throw new Error('mark unavailable');
    });
    vi.spyOn(performance, 'measure').mockImplementation(() => {
      throw new Error('measure unavailable');
    });

    const stages: Stage[] = [
      'enter',
      'fallback_ready',
      'textures_ready',
      'controls_unlocked',
      'first_usable_frame',
      'api_ready',
      'server_promoted',
    ];

    expect(() => {
      for (const stage of stages) {
        now += 10;
        markExplore(stage, {
          source: stage === 'first_usable_frame' ? 'FALLBACK_DATASET' : 'SPICE_KERNELS',
        });
      }
    }).not.toThrow();

    const snapshot = getExploreStartupSnapshot();
    expect(Object.keys(snapshot.marks)).toHaveLength(stages.length);
    expect(snapshot.durations.controls_unlocked_to_first_usable_frame).toBe(10);
  });

  it('records server_promoted for valid mixed SPICE_AND_FALLBACK and keeps it immutable on later jumps', () => {
    markExplore('enter');
    now = 1500;
    markExplore('fallback_ready', { source: 'FALLBACK_DATASET' });
    now = 1600;
    markExplore('controls_unlocked', { source: 'FALLBACK_DATASET' });
    now = 1650;
    markExplore('first_usable_frame', { source: 'FALLBACK_DATASET' });
    now = 3200;
    markExplore('api_ready', { source: 'SPICE_AND_FALLBACK' });
    now = 3230;
    markExplore('server_promoted', { source: 'SPICE_AND_FALLBACK' });
    now = 9000;
    markExplore('server_promoted', { source: 'SPICE_KERNELS' });

    const snapshot = getExploreStartupSnapshot();
    expect(snapshot.marks.server_promoted).toBe(3230);
    expect(snapshot.sources.server_promoted).toBe('SPICE_AND_FALLBACK');
    expect(snapshot.durations.fallback_ready_to_server_promoted).toBe(1730);
    expect(snapshot.durations.api_ready_to_server_promoted).toBe(30);
  });
});
