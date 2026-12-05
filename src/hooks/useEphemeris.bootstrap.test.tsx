import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PropsWithChildren } from 'react';
import type { EphemerisResponse } from '@/lib/types';
import { explorePackage } from '@/lib/exploreEphemeris';
import { useSolarStore } from '@/store/solarStore';
import { useEphemeris } from './useEphemeris';

const bytes = readFileSync(resolve('public', explorePackage.url.slice(1)));
const local: EphemerisResponse = JSON.parse(bytes.toString());
const hour = 3_600_000;
const instant = explorePackage.start + 36.5 * hour;
const baseDate = new Date(instant).toISOString().slice(0, 10);
const apiDate = new Date(instant + 24 * hour).toISOString().slice(0, 10);
const originalTime = useSolarStore.getState().currentTime;

function deferred() {
  let finish!: (value: Response) => void;
  const promise = new Promise<Response>(resolve => { finish = resolve; });
  return { finish, promise };
}

function mount() {
  const api = deferred();
  const file = deferred();
  const fetcher = vi.fn((url: string) => url === explorePackage.url ? file.promise : api.promise);
  vi.stubGlobal('fetch', fetcher);
  const client = new QueryClient();
  function Wrapper({ children }: PropsWithChildren) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  }
  const hook = renderHook(() => useEphemeris({ date: baseDate, exploreBootstrap: true }), { wrapper: Wrapper });
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual(expect.arrayContaining([
    explorePackage.url, expect.stringContaining(`/api/ephemeris?date=${apiDate}&spanDays=30`),
  ]));
  return { ...hook, api, file };
}

const live = (): EphemerisResponse => ({ ...local, meta: { ...local.meta, requestedDate: apiDate, source: 'CACHE_HIT' } });

describe('Explore ephemeris bootstrap', () => {
  beforeEach(() => useSolarStore.setState({ currentTime: new Date(instant) }));
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    useSolarStore.setState({ currentTime: originalTime });
  });

  it('opens on the published samples at the simulation instant while the API is pending', async () => {
    expect(explorePackage.url).toContain(createHash('sha256').update(bytes).digest('hex').slice(0, 16));
    const { result, api, file } = mount();
    file.finish(Response.json(local));
    await waitFor(() => expect(result.current.data).toHaveLength(9));
    const earth = result.current.data.find(body => body.bodyId === '399')!;
    expect(earth.timestamp).toBe(new Date(instant).toISOString());
    expect(earth.position).not.toEqual(earth.trajectory![0].position);
    expect(result.current.isLoading).toBe(false);
    api.finish(Response.json(live()));
    await waitFor(() => expect(result.current.source).toBe('CACHE_HIT'));
    expect(result.current.data.find(body => body.bodyId === '399')?.position).toEqual(earth.position);
  });

  it('keeps a covered API result when the JSON finishes later', async () => {
    const { result, api, file } = mount();
    api.finish(Response.json(live()));
    await waitFor(() => expect(result.current.source).toBe('CACHE_HIT'));
    await act(async () => file.finish(Response.json(local)));
    expect(result.current.source).toBe('CACHE_HIT');
  });

  it.each(['error', 'degraded', 'incomplete', 'gap', 'wrong date'])('keeps the package after an API %s', async problem => {
    const { result, api, file } = mount();
    file.finish(Response.json(local));
    await waitFor(() => expect(result.current.data).toHaveLength(9));
    const previous = result.current.data;
    const response = structuredClone(live());
    if (problem === 'degraded') response.meta.source = 'SPICE_AND_FALLBACK';
    if (problem === 'incomplete') response.data.pop();
    if (problem === 'gap') response.data[1].trajectory!.splice(8, 10);
    if (problem === 'wrong date') response.meta.requestedDate = baseDate;
    await act(async () => {
      api.finish(problem === 'error' ? new Response(null, { status: 422 }) : Response.json(response));
      await new Promise(resolve => setTimeout(resolve, 10));
    });
    expect(result.current.data).toBe(previous);
    expect(result.current.isFallback).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it.each(['missing', 'malformed'])('uses the regular API flow after a %s package', async problem => {
    const { result, api, file } = mount();
    const response = live();
    response.meta.source = 'SPICE_AND_FALLBACK';
    api.finish(Response.json(response));
    file.finish(problem === 'missing' ? new Response(null, { status: 404 }) : Response.json({ data: [] }));
    await waitFor(() => expect(result.current.source).toBe('SPICE_AND_FALLBACK'));
    expect(result.current.isFallback).toBe(true);
  });

  it('ignores a pending package after a seek outside its coverage', async () => {
    const { result, api, file } = mount();
    act(() => useSolarStore.setState({ currentTime: new Date(explorePackage.end + hour) }));
    const response = live();
    response.meta.source = 'SPICE_AND_FALLBACK';
    api.finish(Response.json(response));
    await waitFor(() => expect(result.current.source).toBe('SPICE_AND_FALLBACK'));
    await act(async () => file.finish(Response.json(local)));
    expect(result.current.source).toBe('SPICE_AND_FALLBACK');
  });
});
