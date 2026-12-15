'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, type MouseEvent, type PointerEvent } from 'react';
import { ExploreLinkLabel } from './ExploreLinkLabel';
import { startExploreVisit } from '@/lib/exploreStartup';

const HOVER_INTENT_DELAY_MS = 250;
const WARMUP_TIMEOUT_MS = 8_000;

function isExploreWarmupEnabled(): boolean {
  return process.env.NEXT_PUBLIC_EXPLORE_WARMUP === 'true';
}

interface ExploreLinkProps {
  className?: string;
}

export function ExploreLink({ className }: ExploreLinkProps) {
  const hasTriggeredRef = useRef(false);
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearHoverTimer = useCallback(() => {
    if (hoverTimerRef.current !== null) {
      clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  }, []);

  const triggerWarmup = useCallback(() => {
    if (hasTriggeredRef.current || !isExploreWarmupEnabled()) {
      return;
    }

    hasTriggeredRef.current = true;
    clearHoverTimer();

    const controller = new AbortController();
    const timeoutId = setTimeout(() => {
      controller.abort();
    }, WARMUP_TIMEOUT_MS);

    try {
      void Promise.resolve(
        fetch('/api/explore-warmup', {
          method: 'POST',
          keepalive: true,
          signal: controller.signal,
        }),
      )
        .catch(() => {})
        .finally(() => {
          clearTimeout(timeoutId);
        });
    } catch {
      clearTimeout(timeoutId);
    }
  }, [clearHoverTimer]);

  const scheduleHoverWarmup = useCallback(() => {
    if (hasTriggeredRef.current || !isExploreWarmupEnabled() || hoverTimerRef.current !== null) {
      return;
    }

    hoverTimerRef.current = setTimeout(() => {
      hoverTimerRef.current = null;
      triggerWarmup();
    }, HOVER_INTENT_DELAY_MS);
  }, [triggerWarmup]);

  const handlePointerEnter = useCallback(
    (event: PointerEvent<HTMLAnchorElement>) => {
      if (event.pointerType === 'touch') {
        return;
      }
      scheduleHoverWarmup();
    },
    [scheduleHoverWarmup],
  );

  const handleClick = useCallback((event: MouseEvent<HTMLAnchorElement>) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    startExploreVisit();
  }, []);

  useEffect(() => clearHoverTimer, [clearHoverTimer]);

  return (
    <Link
      className={className}
      href="/explore"
      prefetch={false}
      onMouseEnter={scheduleHoverWarmup}
      onMouseLeave={clearHoverTimer}
      onPointerEnter={handlePointerEnter}
      onPointerLeave={clearHoverTimer}
      onFocus={triggerWarmup}
      onPointerDown={triggerWarmup}
      onClick={handleClick}
    >
      <ExploreLinkLabel />
      <span aria-hidden="true">→</span>
    </Link>
  );
}
