import type { Viewport } from 'next';
import type { ReactNode } from 'react';
import { Providers } from '../providers';

// Keep pinch gestures available to the simulator camera.
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
};

export default function ExploreLayout({ children }: { children: ReactNode }) {
  return (
    <div className="fixed inset-0 overflow-hidden">
      <Providers>{children}</Providers>
    </div>
  );
}
