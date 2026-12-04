'use client';

import { useLinkStatus } from 'next/link';

export function ExploreLinkLabel() {
  const { pending } = useLinkStatus();

  return <span aria-live="polite">{pending ? 'Opening explorer…' : 'Open 3D explorer'}</span>;
}
