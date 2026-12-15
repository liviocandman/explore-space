'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { Toaster, toast } from 'sonner';
import { useEphemeris } from '@/hooks/useEphemeris';
import { useLoadingProgress } from '@/hooks/useLoadingProgress';
import { useWebGLError } from '@/hooks/useWebGLError';
import { LoadingScreen } from '@/components/ui/LoadingScreen';
import { ErrorOverlay } from '@/components/ui/ErrorOverlay';
import { useExperienceNavigation } from '@/hooks/useExperienceNavigation';
import { HUD } from '@/components/ui/HUD';
import { useSessionMerge } from '@/hooks/useSessionMerge';
import type { EphemerisData } from '@/lib/types';
import type { AppError } from '@/components/ui/ErrorOverlay';
import { useSolarStore } from '@/store/solarStore';
import { StoreInitializer } from '@/components/three/StoreInitializer';
import { DEGRADED_EPHEMERIS_MESSAGE } from '@/lib/ephemerisStatus';
import { endExploreVisit, markExplore } from '@/lib/exploreStartup';

// Dynamically import SceneManager with SSR disabled
const SceneManager = dynamic(
  () => import('@/components/three/SceneManager').then(mod => mod.SceneManager),
  { ssr: false }
);

interface HomePageProps {
  initialFullOrbits: EphemerisData[];
  initialTrajectoryData?: EphemerisData[];
}

export function HomePage({ initialFullOrbits, initialTrajectoryData = [] }: HomePageProps) {
  const trajectoryBaseDate = useSolarStore((state) => state.trajectoryBaseDate);
  const [fatalSceneError, setFatalSceneError] = useState<AppError | null>(null);
  const handleRendererInitializationError = useCallback((error: unknown) => {
    setFatalSceneError({
      type: 'SCENE_RENDER_ERROR',
      message: 'The 3D renderer could not be initialized',
      technicalDetails: error instanceof Error ? error.message : String(error),
      canRetry: false,
    });
  }, []);

  // Trigger data merge if user just logged in
  useSessionMerge();

  // Use the useEphemeris hook for data fetching with error handling
  const {
    data: ephemerisData,
    isLoading,
    error: ephemerisError,
    source,
    isFallback,
    recoveryExhausted,
    retry,
    retryCount
  } = useEphemeris({ date: trajectoryBaseDate, spanDays: 30, coverBaseDate: true });

  // WebGL error detection
  const {
    error: webglError,
    isSupported: isWebGLSupported,
  } = useWebGLError();

  // Track loading progress
  const loadingProgress = useLoadingProgress({
    isApiLoading: isLoading,
    hasApiData: ephemerisData.length > 0,
    bodyIds: ephemerisData.map(body => body.bodyId),
  });

  const activeError: AppError | null = fatalSceneError ?? webglError ?? (ephemerisError ? {
    type: ephemerisError.type,
    message: ephemerisError.message,
    technicalDetails: ephemerisError.technicalDetails,
    canRetry: ephemerisError.canRetry,
  } : null);

  const showErrorOverlay = !!activeError && (!!fatalSceneError || !!webglError || !isFallback);

  useEffect(() => {
    if (!isFallback) toast.dismiss('degraded-ephemeris');
    if (isLoading || ephemerisData.length === 0) return;

    if (isFallback) {
      toast.warning('Dados degradados', {
        id: 'degraded-ephemeris',
        description: DEGRADED_EPHEMERIS_MESSAGE,
        duration: 5000,
      });
    } else if (source === 'CACHE_HIT') {
      toast.success('Dados carregados do cache', {
        duration: 2000,
      });
    } else if (source === 'NASA_LIVE') {
      toast.success('Dados ao vivo da NASA', {
        duration: 2000,
      });
    }

    console.log(`[HomePage] Ephemeris loaded - Source: ${source}, Bodies: ${ephemerisData.length}, Window: ${trajectoryBaseDate}`);
  }, [source, isFallback, isLoading, ephemerisData.length, trajectoryBaseDate]);

  const showLoadingScreen = loadingProgress.stage !== 'ready' && !showErrorOverlay;
  const showSceneControls = !showLoadingScreen && !showErrorOverlay;

  const pendingVisitEndRef = useRef<{ cancelled: boolean } | null>(null);

  useEffect(() => {
    if (pendingVisitEndRef.current) {
      pendingVisitEndRef.current.cancelled = true;
      pendingVisitEndRef.current = null;
    }
    markExplore('enter');

    return () => {
      const token = { cancelled: false };
      pendingVisitEndRef.current = token;
      queueMicrotask(() => {
        if (!token.cancelled) {
          endExploreVisit();
        }
      });
    };
  }, []);

  useEffect(() => {
    if (ephemerisData.length > 0) {
      markExplore('textures_ready', {
        texturesLoaded: loadingProgress.texturesLoaded,
        texturesTotal: loadingProgress.texturesTotal,
      });
    }
  }, [ephemerisData.length, loadingProgress.texturesLoaded, loadingProgress.texturesTotal]);

  useEffect(() => {
    if (showSceneControls) {
      markExplore('controls_unlocked', { source });
    }
  }, [showSceneControls, source]);

  useExperienceNavigation(showSceneControls);

  return (
    <>
      {/* 1. Synchronous hydration runs first during initial render pass */}
      <StoreInitializer 
        initialFullOrbits={initialFullOrbits} 
        initialTrajectoryData={initialTrajectoryData}
      />

      <Toaster
        position="top-right"
        richColors
        theme="dark"
        toastOptions={{
          style: {
            background: 'rgba(0, 0, 0, 0.8)',
            backdropFilter: 'blur(10px)',
            border: '1px solid rgba(255, 255, 255, 0.1)',
          },
        }}
      />

      {showErrorOverlay && activeError && (
        <ErrorOverlay
          error={activeError}
          onRetry={retry}
          retryCount={retryCount}
          maxRetries={3}
          isFallbackActive={isFallback}
        />
      )}

      {showLoadingScreen && (
        <LoadingScreen progress={loadingProgress} />
      )}

      {/* Keep the canvas alive so its renderer and restoration listener can recover. */}
      {isWebGLSupported && !fatalSceneError && (
        <SceneManager
          ephemerisData={ephemerisData}
          source={source}
          isFallback={isFallback}
          showLoadingFallback={showSceneControls}
          controlsUnlocked={showSceneControls}
          onRendererInitializationError={handleRendererInitializationError}
          onSceneError={setFatalSceneError}
        />
      )}

      {showSceneControls && (
        <HUD
          isFallback={isFallback}
          onRetry={recoveryExhausted ? retry : undefined}
        />
      )}
    </>
  );
}
