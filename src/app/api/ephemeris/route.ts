import { NextRequest } from 'next/server';
import { proxyGet } from '@/lib/server/upstream';

export const maxDuration = 30;

export async function GET(request: NextRequest) {
  const params = new URL(request.url).searchParams;
  return proxyGet('/api/ephemeris', params, undefined, {
    signal: request.signal,
    headOnly: request.method === 'HEAD',
  });
}
