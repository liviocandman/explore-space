/**
 * useLoadingProgress Hook
 * Tracks loading progress across API and texture loading stages
 */

'use client';

import { useSyncExternalStore } from 'react';
import { getTextureReadiness, getEssentialTextureIds, subscribeTextureReadiness } from '@/lib/textureReadiness';

type LoadingStage = 'initializing' | 'fetching_data' | 'loading_textures' | 'ready';

export interface LoadingProgress {
  stage: LoadingStage;
  progress: number | null;
  texturesLoaded: number;
  texturesTotal: number;
}

interface UseLoadingProgressOptions {
  isApiLoading: boolean;
  hasApiData: boolean;
  bodyIds?: readonly string[];
}

export function useLoadingProgress({
  isApiLoading,
  hasApiData,
  bodyIds,
}: UseLoadingProgressOptions): LoadingProgress {
  const requiredIds = getEssentialTextureIds(bodyIds);
  const texturesTotal = requiredIds.length;
  const texturesLoaded = useSyncExternalStore(subscribeTextureReadiness, () => getTextureReadiness(requiredIds), () => 0);
  const textureLoadingComplete = texturesLoaded >= texturesTotal;

  // Derive stage from props (no setState in effect needed)
  const stage: LoadingStage = (() => {
    if (hasApiData && textureLoadingComplete) return 'ready';
    if (hasApiData) return 'loading_textures';
    if (isApiLoading) return 'fetching_data';
    return 'initializing';
  })();

  let progress: number | null = null;
  if (stage === 'loading_textures') progress = Math.round((texturesLoaded / texturesTotal) * 100);
  if (stage === 'ready') progress = 100;

  return {
    stage,
    progress,
    texturesLoaded,
    texturesTotal,
  };
}
