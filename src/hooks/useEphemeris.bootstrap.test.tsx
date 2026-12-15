import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PropsWithChildren } from 'react';
import fallback from '@/lib/fallback_planets.json';
import { clockRuntime } from '@/lib/time/clockRuntime';
import { useEphemeris } from './useEphemeris';

const instant = Date.parse('2026-12-15T23:30:00Z');
function live(requestedDate = '2026-12-16') {
  return Response.json({
    meta: { source: 'SPICE_KERNELS', requestedDate },
    data: fallback.data.map(body => ({
      ...body,
      trajectory: [-1, 1].map(offset => ({
        timestamp: new Date(instant + offset * 1800000).toISOString(),
        position: body.position, velocity: { x: 0, y: 0, z: 0 },
      })),
    })),
  });
}

function mount(fetcher: ReturnType<typeof vi.fn>) {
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
    expect(fetcher).toHaveBeenCalledOnce();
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
    await advance(200000);
    await act(async () => { await vi.dynamicImportSettled(); });
    expect(fetcher).toHaveBeenCalledTimes(11);
    expect(result.current.recoveryExhausted).toBe(true);
    fetcher.mockResolvedValue(live());
    act(() => result.current.retry());
    await advance(10);
    expect(result.current.source).toBe('SPICE_KERNELS');
    expect(result.current.recoveryExhausted).toBe(false);
  });
});
