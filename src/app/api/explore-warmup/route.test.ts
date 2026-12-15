// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const proxyGetMock = vi.fn();

vi.mock('@/lib/server/upstream', () => ({
  proxyGet: (...args: unknown[]) => proxyGetMock(...args),
}));

function createWarmupRequest(headers: Record<string, string> = {}) {
  return new NextRequest('https://solar-explore.example/api/explore-warmup', {
    method: 'POST',
    headers: {
      origin: 'https://solar-explore.example',
      'sec-fetch-site': 'same-origin',
      ...headers,
    },
  });
}

describe('POST /api/explore-warmup', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    vi.unstubAllEnvs();
    proxyGetMock.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it('does not expose a GET handler', async () => {
    const routeModule = await import('./route');
    expect('GET' in routeModule).toBe(false);
  });

  it('returns 404 without calling upstream when NEXT_PUBLIC_EXPLORE_WARMUP is disabled', async () => {
    const { POST } = await import('./route');
    const response = await POST(createWarmupRequest());

    expect(response.status).toBe(404);
    expect(proxyGetMock).not.toHaveBeenCalled();
  });

  it('rejects cross-site requests with 403 without calling upstream', async () => {
    vi.stubEnv('NEXT_PUBLIC_EXPLORE_WARMUP', 'true');
    const { POST } = await import('./route');

    const crossSiteFetch = await POST(
      createWarmupRequest({
        origin: 'https://evil.example',
        'sec-fetch-site': 'cross-site',
      }),
    );
    expect(crossSiteFetch.status).toBe(403);

    const mismatchedOrigin = await POST(
      createWarmupRequest({
        origin: 'https://evil.example',
        'sec-fetch-site': 'same-origin',
      }),
    );
    expect(mismatchedOrigin.status).toBe(403);

    const noOriginOrFetchSite = await POST(
      new NextRequest('https://solar-explore.example/api/explore-warmup', {
        method: 'POST',
      }),
    );
    expect(noOriginOrFetchSite.status).toBe(403);

    expect(proxyGetMock).not.toHaveBeenCalled();
  });

  it('calls upstream /ready without retries and returns 204 with empty body, never leaking diagnostics', async () => {
    vi.stubEnv('NEXT_PUBLIC_EXPLORE_WARMUP', 'true');
    const cancel = vi.fn();
    const diagnosticPayload = JSON.stringify({
      status: 'ready',
      manifestSha256: 'abc123secret',
      loadedKernelCount: 42,
      errors: ['internal detail'],
    });
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(diagnosticPayload));
        controller.close();
      },
      cancel,
    });
    proxyGetMock.mockResolvedValueOnce(
      new NextResponse(stream, {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    const { POST } = await import('./route');
    const request = createWarmupRequest();
    const response = await POST(request);

    expect(proxyGetMock).toHaveBeenCalledTimes(1);
    expect(proxyGetMock).toHaveBeenCalledWith(
      '/ready',
      undefined,
      undefined,
      expect.objectContaining({
        signal: request.signal,
        wakeRetries: 0,
        headOnly: false,
      }),
    );
    expect(response.status).toBe(204);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.text()).toBe('');
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('returns 204 immediately without calling upstream again during cooldown, then resumes after cooldown', async () => {
    vi.stubEnv('NEXT_PUBLIC_EXPLORE_WARMUP', 'true');
    proxyGetMock.mockImplementation(() =>
      Promise.resolve(new NextResponse(JSON.stringify({ status: 'ready' }), { status: 200 })),
    );

    const { POST } = await import('./route');

    const first = await POST(createWarmupRequest());
    expect(first.status).toBe(204);
    expect(proxyGetMock).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(15_000);
    const second = await POST(createWarmupRequest());
    expect(second.status).toBe(204);
    expect(second.headers.get('cache-control')).toBe('no-store');
    expect(await second.text()).toBe('');
    expect(proxyGetMock).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(15_000);
    const third = await POST(createWarmupRequest());
    expect(third.status).toBe(204);
    expect(proxyGetMock).toHaveBeenCalledTimes(2);
  });

  it('returns generic 502/504 without leaking upstream body on proxy errors', async () => {
    vi.stubEnv('NEXT_PUBLIC_EXPLORE_WARMUP', 'true');
    proxyGetMock.mockResolvedValueOnce(
      NextResponse.json({ error: 'UPSTREAM_TIMEOUT', secret: 'leak' }, { status: 504 }),
    );

    const { POST } = await import('./route');
    const timeoutRes = await POST(createWarmupRequest());
    expect(timeoutRes.status).toBe(504);
    expect(timeoutRes.headers.get('cache-control')).toBe('no-store');
    expect(await timeoutRes.text()).toBe('');

    vi.advanceTimersByTime(30_000);
    proxyGetMock.mockResolvedValueOnce(
      NextResponse.json({ error: 'UPSTREAM_ERROR', detail: 'internal' }, { status: 502 }),
    );
    const badGatewayRes = await POST(createWarmupRequest());
    expect(badGatewayRes.status).toBe(502);
    expect(badGatewayRes.headers.get('cache-control')).toBe('no-store');
    expect(await badGatewayRes.text()).toBe('');
  });
});
