import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PropsWithChildren } from 'react';
import fallback from '@/lib/fallback_planets.json';
import { clockRuntime } from '@/lib/time/clockRuntime';
import { getExploreStartupSnapshot, resetExploreStartupForTests } from '@/lib/exploreStartup';
import { useSolarStore } from '@/store/solarStore';
import { useEphemeris } from './useEphemeris';

const initialState = useSolarStore.getState();
const instant = Date.parse('2026-12-15T23:30:00Z');
function live(requestedDate = '2026-12-16', center = instant) {
  return Response.json({
    meta: { source: 'SPICE_KERNELS', requestedDate },
    data: fallback.data.map(body => ({
      ...body,
      trajectory: [-1, 1].map(offset => ({
        timestamp: new Date(center + offset * 1800000).toISOString(),
        position: body.position, velocity: { x: 0, y: 0, z: 0 },
      })),
    })),
  });
}

function mount(fetcher: ReturnType<typeof vi.fn>) {
  useSolarStore.setState({ currentTime: new Date(instant), currentDate: '2026-12-15' });
  vi.stubGlobal('fetch', fetcher);
  vi.spyOn(clockRuntime, 'isInitialized').mockReturnValue(true);
  vi.spyOn(clockRuntime, 'getTimeMs').mockReturnValue(instant);
  const client = new QueryClient();
  function Wrapper({ children }: PropsWithChildren) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  }
  return renderHook(() => useEphemeris({ date: '2026-12-15', coverBaseDate: true, fallbackDelayMs: 30 }), { wrapper: Wrapper });
}

afterEach(() => {
  cleanup();
  resetExploreStartupForTests();
  useSolarStore.setState(initialState);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('Explore cold start', () => {
  it('opens directly on fast SPICE with tomorrow as inclusive end', async () => {
    const fetcher = vi.fn().mockResolvedValue(live());
    const { result } = mount(fetcher);
    await waitFor(() => expect(result.current.source).toBe('SPICE_KERNELS'));
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([expect.stringContaining('/api/ephemeris?date=2026-12-16')]);
    expect(result.current.isFallback).toBe(false);
  });

  it('keeps the request alive and samples the playback clock on promotion', async () => {
    let finish!: (response: Response) => void;
    const fetcher = vi.fn(() => new Promise<Response>(resolve => { finish = resolve; }));
    const { result } = mount(fetcher);
    expect(result.current.isLoading).toBe(true);
    await waitFor(() => expect(result.current.source).toBe('FALLBACK_DATASET'));
    expect(result.current.data).toEqual(fallback.data);
    expect(result.current.isLoading).toBe(false);
    expect(vi.mocked(fetch).mock.calls[0][1]?.signal?.aborted).toBe(false);
    vi.mocked(clockRuntime.getTimeMs).mockReturnValue(instant + 5000);
    finish(live());
    await waitFor(() => expect(result.current.source).toBe('SPICE_KERNELS'));
    expect(result.current.data[1].timestamp).toBe(new Date(instant + 5000).toISOString());
    expect(result.current.error).toBeNull();
    expect(getExploreStartupSnapshot().marks.api_ready).toBeDefined();
    expect(getExploreStartupSnapshot().marks.server_promoted).toBeUndefined();
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('does not publish the old request after a jump within the rebase threshold', async () => {
    let finish!: (response: Response) => void;
    const fetcher = vi.fn().mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve; }))
      .mockImplementation(() => new Promise(() => {}));
    const { result } = mount(fetcher);
    await waitFor(() => expect(result.current.isFallback).toBe(true));
    const jumped = new Date('2026-12-20T12:00:00Z');
    vi.mocked(clockRuntime.getTimeMs).mockReturnValue(jumped.getTime());
    act(() => useSolarStore.setState({ currentTime: jumped, currentDate: '2026-12-20' }));
    await act(async () => finish(live()));
    expect(fetcher.mock.calls[1]?.[0]).toContain('date=2026-12-21');
    expect(result.current.source).toBe('FALLBACK_DATASET');
  });

  it.each(['sun only', 'gap', 'outside', 'mixed incomplete', 'invalid position', 'empty'])(
    'keeps fallback and retries invalid coverage (%s)', async problem => {
      vi.useFakeTimers();
      const payload = await live().json();
      if (problem === 'sun only') payload.data = payload.data.slice(0, 1);
      if (problem === 'empty') payload.data = [];
      if (problem === 'invalid position') payload.data[1].position.x = null;
      if (problem === 'mixed incomplete') {
        payload.meta.source = 'SPICE_AND_FALLBACK';
        payload.data[1].trajectory = [];
      }
      if (problem === 'gap') {
        const points = payload.data[1].trajectory;
        points.unshift(...[-100, -99, -98, -97].map(hours => ({
          ...points[0], timestamp: new Date(instant + hours * 3600000).toISOString(),
        })));
      }
      if (problem === 'outside') payload.data[1].trajectory[1].timestamp = '2026-12-15T23:10:00Z';
      const fetcher = vi.fn(async () => Response.json(payload));
      const { result } = mount(fetcher);
      await act(async () => vi.advanceTimersByTimeAsync(200000));
      expect(result.current.source).toBe('FALLBACK_DATASET');
      expect(result.current.data).toEqual(fallback.data);
      expect(result.current.error).toMatchObject({ type: 'VALIDATION_ERROR', canRetry: true });
      expect(result.current.recoveryExhausted).toBe(true);
    },
  );

  it('keeps the mounted scene and offers recovery after a failed jump', async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn().mockResolvedValueOnce(live()).mockResolvedValue(new Response(null, { status: 503 }));
    const { result } = mount(fetcher);
    await act(async () => vi.advanceTimersByTimeAsync(10));
    const mounted = result.current.data;
    expect(mounted).toHaveLength(9);
    const jumped = new Date('2033-01-02T12:00:00Z');
    vi.mocked(clockRuntime.getTimeMs).mockReturnValue(jumped.getTime());
    act(() => useSolarStore.setState({ currentTime: jumped, currentDate: '2033-01-02' }));
    await act(async () => vi.advanceTimersByTimeAsync(220000));
    expect(result.current.data).toBe(mounted);
    expect(result.current.error?.canRetry).toBe(true);
    expect(result.current.isFallback).toBe(true);
    expect(result.current.recoveryExhausted).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(20);
    fetcher.mockResolvedValue(live('2033-01-03', jumped.getTime()));
    act(() => result.current.retry());
    await act(async () => vi.advanceTimersByTimeAsync(10));
    expect(result.current.isFallback).toBe(false);
    expect(result.current.data[1].timestamp).toBe(jumped.toISOString());
  });

  it('uses complete barycentric data without retries', async () => {
    vi.useFakeTimers();
    const payload = await live().json();
    payload.meta.source = 'SPICE_AND_FALLBACK';
    payload.data[8].referenceCenter = 'system_barycenter';
    const fetcher = vi.fn(async () => Response.json(payload));
    const { result } = mount(fetcher);
    await act(async () => vi.advanceTimersByTimeAsync(200000));
    expect(fetcher).toHaveBeenCalledOnce();
    expect(result.current.source).toBe('SPICE_AND_FALLBACK');
    expect(result.current.isFallback).toBe(true);
    expect(result.current.data).toHaveLength(9);
    expect(result.current.data[8].referenceCenter).toBe('system_barycenter');
  });

  it('stops on permanent errors without offering recovery', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 422 }));
    const { result } = mount(fetcher);
    await waitFor(() => expect(result.current.error?.canRetry).toBe(false));
    expect(result.current.recoveryExhausted).toBe(false);
    expect(result.current.isFallback).toBe(true);
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('rejects a response for another date', async () => {
    const { result } = mount(vi.fn().mockResolvedValue(live('2026-12-14')));
    await waitFor(() => expect(result.current.source).toBe('FALLBACK_DATASET'));
  });

  it('pauses after the burst, respects Retry-After, bounds recovery and permits manual retry', async () => {
    vi.useFakeTimers();
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    const fetcher = vi.fn().mockImplementation(async () => new Response(null, {
      status: 503, headers: { 'Retry-After': '5' },
    }));
    const { result } = mount(fetcher);
    const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    await advance(14999);
    expect(fetcher).toHaveBeenCalledTimes(3);
    hidden.mockReturnValue(true);
    await advance(10000);
    expect(fetcher).toHaveBeenCalledTimes(3);
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    await advance(220000);
    await act(async () => { await vi.dynamicImportSettled(); });
    expect(fetcher).toHaveBeenCalledTimes(19);
    expect(result.current.recoveryExhausted).toBe(true);
    fetcher.mockResolvedValue(live());
    act(() => result.current.retry());
    await advance(10);
    expect(result.current.source).toBe('SPICE_KERNELS');
    expect(result.current.recoveryExhausted).toBe(false);
  });

  it('promotes within 5s when Fly finishes booting at 25s during fast 503s', async () => {
    vi.useFakeTimers();
    const startedAt = Date.now();
    const fetcher = vi.fn().mockImplementation(async () => (
      Date.now() - startedAt >= 25_000 ? live() : new Response(null, { status: 503 })
    ));
    const { result } = mount(fetcher);

    await act(async () => { await vi.advanceTimersByTimeAsync(24_900); });
    expect(result.current.source).toBe('FALLBACK_DATASET');
    // Server becomes ready at t=25s; promotion must happen within 5s, not 20-30s.
    await act(async () => { await vi.advanceTimersByTimeAsync(5_100); });
    expect(result.current.source).toBe('SPICE_KERNELS');
    expect(result.current.isFallback).toBe(false);
  });

  it('treats HTTP 499 proxy aborts as retryable and recovers automatically', async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 499 }))
      .mockResolvedValue(live());
    const { result } = mount(fetcher);
    await act(async () => { await vi.advanceTimersByTimeAsync(1_500); });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(result.current.source).toBe('SPICE_KERNELS');
    expect(result.current.isFallback).toBe(false);
  });

  it('refetches immediately on tab return or online event after recovery exhaustion', async () => {
    vi.useFakeTimers();
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    const fetcher = vi.fn().mockImplementation(async () => new Response(null, { status: 503 }));
    const { result } = mount(fetcher);
    await act(async () => { await vi.advanceTimersByTimeAsync(220_000); });
    expect(result.current.recoveryExhausted).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(19);

    fetcher.mockResolvedValue(live());
    hidden.mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(fetcher).toHaveBeenCalledTimes(19);

    hidden.mockReturnValue(false);
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(fetcher).toHaveBeenCalledTimes(20);
    expect(result.current.source).toBe('SPICE_KERNELS');
    expect(result.current.recoveryExhausted).toBe(false);
  });

  it('accepts segmented barycentric additionalTrajectories covering the active instant in one request', async () => {
    const response = {
      meta: { source: 'SPICE_AND_FALLBACK', requestedDate: '2026-12-16' },
      data: fallback.data.map(body => {
        if (body.bodyId === '599') {
          return {
            ...body,
            referenceCenter: null,
            trajectory: [2, 4].map(offset => ({
              timestamp: new Date(instant + offset * 1800000).toISOString(),
              position: { x: 100, y: 0, z: 0 }, velocity: { x: 0, y: 0, z: 0 },
            })),
            additionalTrajectories: [{
              referenceCenter: 'system_barycenter',
              trajectory: [-2, 1].map(offset => ({
                timestamp: new Date(instant + offset * 1800000).toISOString(),
                position: body.position, velocity: { x: 0, y: 0, z: 0 },
              })),
            }],
          };
        }
        return {
          ...body,
          trajectory: [-2, 4].map(offset => ({
            timestamp: new Date(instant + offset * 1800000).toISOString(),
            position: body.position, velocity: { x: 0, y: 0, z: 0 },
          })),
        };
      }),
    };
    const fetcher = vi.fn().mockImplementation(async () => Response.json(response));
    const { result } = mount(fetcher);
    await waitFor(() => expect(result.current.source).toBe('SPICE_AND_FALLBACK'));
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(result.current.isFallback).toBe(true);
    expect(result.current.data).toHaveLength(9);
    expect(result.current.data.find(body => body.bodyId === '599')?.referenceCenter).toBe('system_barycenter');
  });

  it('rejects segmented additionalTrajectories when there is a coverage gap at the active instant', async () => {
    vi.useFakeTimers();
    const gapped = {
      meta: { source: 'SPICE_AND_FALLBACK', requestedDate: '2026-12-16' },
      data: fallback.data.map(body => {
        if (body.bodyId === '599') {
          return {
            ...body,
            referenceCenter: null,
            trajectory: [2, 4].map(offset => ({
              timestamp: new Date(instant + offset * 1800000).toISOString(),
              position: body.position, velocity: { x: 0, y: 0, z: 0 },
            })),
            additionalTrajectories: [{
              referenceCenter: 'system_barycenter',
              trajectory: [-4, -2].map(offset => ({
                timestamp: new Date(instant + offset * 1800000).toISOString(),
                position: body.position, velocity: { x: 0, y: 0, z: 0 },
              })),
            }],
          };
        }
        return {
          ...body,
          trajectory: [-4, 4].map(offset => ({
            timestamp: new Date(instant + offset * 1800000).toISOString(),
            position: body.position, velocity: { x: 0, y: 0, z: 0 },
          })),
        };
      }),
    };
    const fetcher = vi.fn().mockImplementation(async () => Response.json(gapped));
    const { result } = mount(fetcher);
    await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
    expect(result.current.source).toBe('FALLBACK_DATASET');
    expect(fetcher.mock.calls.length).toBeGreaterThanOrEqual(2);
  });
});
