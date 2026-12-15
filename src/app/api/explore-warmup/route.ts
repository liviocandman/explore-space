import { NextRequest, NextResponse } from 'next/server';
import { proxyGet } from '@/lib/server/upstream';

const WARMUP_COOLDOWN_MS = 30_000;
const NO_STORE_HEADERS = { 'Cache-Control': 'no-store' };

let lastWarmupAt: number | null = null;

function getExpectedOrigin(request: NextRequest): string {
  const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  const host = forwardedHost || request.headers.get('host');
  if (host) {
    const forwardedProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
    const protocol = forwardedProto || new URL(request.url).protocol.replace(/:$/, '');
    return `${protocol}://${host}`;
  }
  return new URL(request.url).origin;
}

function isSameOriginRequest(request: NextRequest): boolean {
  const secFetchSite = request.headers.get('sec-fetch-site');
  if (secFetchSite && secFetchSite !== 'same-origin') {
    return false;
  }

  const origin = request.headers.get('origin');
  if (origin) {
    return origin === getExpectedOrigin(request);
  }

  return secFetchSite === 'same-origin';
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (process.env.NEXT_PUBLIC_EXPLORE_WARMUP !== 'true') {
    return new NextResponse(null, { status: 404, headers: NO_STORE_HEADERS });
  }

  if (!isSameOriginRequest(request)) {
    return new NextResponse(null, { status: 403, headers: NO_STORE_HEADERS });
  }

  const now = Date.now();
  if (lastWarmupAt !== null && now - lastWarmupAt < WARMUP_COOLDOWN_MS) {
    return new NextResponse(null, { status: 204, headers: NO_STORE_HEADERS });
  }
  lastWarmupAt = now;

  const upstream = await proxyGet('/ready', undefined, undefined, {
    signal: request.signal,
    wakeRetries: 0,
    headOnly: false,
  });
  await upstream.body?.cancel();

  if (upstream.status === 502 || upstream.status === 504) {
    return new NextResponse(null, { status: upstream.status, headers: NO_STORE_HEADERS });
  }

  return new NextResponse(null, { status: 204, headers: NO_STORE_HEADERS });
}
