/**
 * useEphemeris Hook
 * Fetches and manages ephemeris data with error handling, validation, and fallback support
 */

"use client";

import { useEffect, useMemo, useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import type { EphemerisData, EphemerisResponse, DataSource, OrbitLineProfile } from "@/lib/types";
import { USE_BACKEND_ORBIT_READY } from "@/lib/types";
import { isFallbackSource } from "@/lib/ephemerisStatus";
import { parseRetryAfter } from "@/lib/trajectoryRequestErrors";
import { coversInstant, prepareCoveredPlanets, sampleCoveredPlanets } from "@/lib/exploreEphemeris";
import { useSolarStore } from "@/store/solarStore";
import { TRAJECTORY_DAY_MS } from "@/lib/trajectoryRequestWindow";
import fallback from "@/lib/fallback_planets.json";
import { clockRuntime } from "@/lib/time/clockRuntime";
import { markExplore } from "@/lib/exploreStartup";

// --- Types ---

export interface EphemerisState {
  data: EphemerisData[];
  isLoading: boolean;
  error: EphemerisError | null;
  source: DataSource | null;
  isFallback: boolean;
}

export interface EphemerisError {
  type: EphemerisErrorType;
  message: string;
  technicalDetails?: string;
  canRetry: boolean;
}

export type EphemerisErrorType =
  // Legacy literal kept for compatibility with existing UI handling.
  // Despite the name, upstream ephemeris is SPICE-kernel-based.
  | "NASA_API_ERROR"
  | "NETWORK_ERROR"
  | "VALIDATION_ERROR"
  | "TIMEOUT_ERROR"
  | "UNKNOWN_ERROR";

interface UseEphemerisOptions {
  coverBaseDate?: boolean;
  fallbackDelayMs?: number;
  date?: string; // YYYY-MM-DD format
  spanDays?: number;
  autoFetch?: boolean;
  timeoutMs?: number;
  orbitReady?: boolean;
  orbitProfile?: OrbitLineProfile;
  orbitLineOnly?: boolean;
}

interface FetchEphemerisParams {
  date: string;
  spanDays: number;
  timeoutMs: number;
  force?: boolean;
  coverBaseDate: boolean;
  signal?: AbortSignal;
  orbitReady?: boolean;
  orbitProfile?: OrbitLineProfile;
  orbitLineOnly?: boolean;
}

class EphemerisFetchError extends Error {
  readonly type: EphemerisErrorType;
  readonly canRetry: boolean;
  readonly technicalDetails?: string;
  readonly isAbort: boolean;
  readonly retryAt?: number;

  constructor(
    type: EphemerisErrorType,
    message: string,
    canRetry: boolean,
    technicalDetails?: string,
    isAbort = false,
    retryAt?: number,
  ) {
    super(message);
    this.type = type;
    this.canRetry = canRetry;
    this.technicalDetails = technicalDetails;
    this.isAbort = isAbort;
    this.retryAt = retryAt;
  }
}

// --- Constants ---

const DEFAULT_TIMEOUT_MS = 15000;
const MAX_RETRIES = 2;
const RETRY_DELAY_MS = 1000;
const STALE_TIME_MS = 60 * 1000; // 1 minute

// --- Helper Functions (outside hook for stability) ---

function validateData(data: EphemerisData[]): EphemerisData[] {
  return data.filter((item) => {
    if (!item.bodyId || !item.name || !item.position) {
      console.warn(`[useEphemeris] Invalid entry - missing fields:`, item);
      return false;
    }

    const { x, y, z } = item.position;
    if (!isFinite(x) || !isFinite(y) || !isFinite(z)) {
      console.warn(
        `[useEphemeris] Invalid position for ${item.name}:`,
        item.position,
      );
      return false;
    }

    return true;
  });
}

const fallbackData = validateData(fallback.data as EphemerisData[]);
// Stay responsive (2-5s) through Fly's typical 15-45s cold start, then back off
// gradually up to ~177s (aligned with Fly's 180s readiness grace_period).
const recoveryDelays = [
  2000, 3000, 3000, 4000, 4000, 5000, 5000, 5000, 5000,
  8000, 10000, 15000, 20000, 25000, 30000, 30000,
];

function waitForVisibility(signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    function resume() {
      if (document.hidden && !signal.aborted) return;
      document.removeEventListener("visibilitychange", resume);
      signal.removeEventListener("abort", resume);
      resolve();
    }
    document.addEventListener("visibilitychange", resume);
    signal.addEventListener("abort", resume);
    resume();
  });
}

function toEphemerisError(error: EphemerisFetchError): EphemerisError {
  return {
    type: error.type,
    message: error.message,
    technicalDetails: error.technicalDetails,
    canRetry: error.canRetry,
  };
}

async function fetchEphemeris({
  date,
  spanDays,
  timeoutMs,
  force = false,
  coverBaseDate,
  signal,
  orbitReady,
  orbitProfile,
  orbitLineOnly,
}: FetchEphemerisParams): Promise<EphemerisResponse> {
  const abortController = new AbortController();
  let didTimeout = false;

  const timeoutId = setTimeout(() => {
    didTimeout = true;
    abortController.abort();
  }, timeoutMs);

  const handleAbort = () => abortController.abort();
  if (signal) {
    if (signal.aborted) {
      abortController.abort();
    } else {
      signal.addEventListener("abort", handleAbort, { once: true });
    }
  }

  try {
    const params = new URLSearchParams({
      date,
      spanDays: spanDays.toString(),
    });

    if (force) params.append("force", "true");
    if (orbitReady) params.append("orbitReady", "true");
    if (orbitProfile && orbitProfile !== "auto") params.append("orbitProfile", orbitProfile);
    if (orbitLineOnly) params.append("orbitLineOnly", "true");

    const url = `/api/ephemeris?${params.toString()}`;

    const response = await fetch(url, {
      signal: abortController.signal,
    });

    if (!response.ok) {
      throw new EphemerisFetchError(
        "NASA_API_ERROR",
        `API error: ${response.status} ${response.statusText}`,
        response.status === 408 || response.status === 429 || response.status === 499 || response.status >= 500,
        undefined,
        false,
        parseRetryAfter(response.headers?.get('Retry-After') ?? null),
      );
    }

    const result: EphemerisResponse = await response.json();

    if (!result?.meta?.source || !Array.isArray(result.data)) {
      throw new EphemerisFetchError(
        "VALIDATION_ERROR",
        "Invalid API response format: missing data or source",
        coverBaseDate,
      );
    }

    const validatedData = validateData(result.data);

    if (validatedData.length === 0) {
      throw new EphemerisFetchError(
        "VALIDATION_ERROR",
        "No valid ephemeris data received",
        coverBaseDate,
      );
    }

    return {
      ...result,
      data: validatedData,
    };
  } catch (error) {
    if (error instanceof EphemerisFetchError) {
      throw error;
    }

    if (error instanceof Error && error.name === "AbortError") {
      if (didTimeout) {
        throw new EphemerisFetchError(
          "TIMEOUT_ERROR",
          "Request timed out",
          true,
          `Timeout after ${timeoutMs}ms`,
        );
      }

      throw new EphemerisFetchError(
        "UNKNOWN_ERROR",
        "Request aborted",
        false,
        undefined,
        true,
      );
    }

    if (error instanceof TypeError && error.message.includes("fetch")) {
      throw new EphemerisFetchError(
        "NETWORK_ERROR",
        "Network error while fetching ephemeris data",
        true,
        error.message,
      );
    }

    throw new EphemerisFetchError(
      "UNKNOWN_ERROR",
      "Unknown error occurred",
      true,
      error instanceof Error ? error.stack : undefined,
    );
  } finally {
    clearTimeout(timeoutId);
    if (signal) {
      signal.removeEventListener("abort", handleAbort);
    }
  }
}

function activeTimeMs() {
  return clockRuntime.isInitialized()
    ? clockRuntime.getTimeMs() : useSolarStore.getState().currentTime.getTime();
}

// --- Hook ---

export function useEphemeris(options: UseEphemerisOptions = {}) {
  const {
    date: baseDate = new Date().toISOString().split("T")[0],
    coverBaseDate = false,
    fallbackDelayMs = 1500,
    spanDays = 30,
    autoFetch = true,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    orbitReady = USE_BACKEND_ORBIT_READY,
    orbitProfile = "auto",
    orbitLineOnly = false,
  } = options;

  // The planetary API's date is the inclusive END of its UTC window. End
  // tomorrow so today's afternoon and evening can replace the local samples.
  const baseEnd = Date.parse(baseDate) + TRAJECTORY_DAY_MS;
  const date = useSolarStore(({ currentTime }) => {
    if (!coverBaseDate) return baseDate;
    const ms = currentTime.getTime();
    const end = ms > baseEnd || ms < baseEnd - spanDays * TRAJECTORY_DAY_MS
      ? ms + TRAJECTORY_DAY_MS : baseEnd;
    return new Date(end).toISOString().slice(0, 10);
  });
  const queryClient = useQueryClient();
  const [showFallback, setShowFallback] = useState(false);
  const [previous, setPrevious] = useState<EphemerisResponse>();
  const queryKey = ["ephemeris", date, spanDays, orbitReady, orbitProfile, orbitLineOnly, coverBaseDate];
  async function request(signal: AbortSignal, force = false) {
    if (coverBaseDate && document.hidden) {
      await waitForVisibility(signal);
      signal.throwIfAborted();
    }
    const response = await fetchEphemeris({
      date, spanDays, timeoutMs, orbitReady, orbitProfile, orbitLineOnly, signal, force, coverBaseDate,
    });
    if (coverBaseDate && (response.meta.requestedDate !== date || !coversInstant(prepareCoveredPlanets(response), activeTimeMs()))) {
      throw new EphemerisFetchError("VALIDATION_ERROR", "Awaiting SPICE data for the requested date", true);
    }
    return response;
  }

  const query = useQuery<EphemerisResponse, EphemerisFetchError>({
    queryKey,
    queryFn: ({ signal }) => request(signal),
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    // Keep bodies mounted while a Jump requests a different window. Scene
    // consumers decide whether that retained window covers the current time.
    placeholderData: keepPreviousData,
    enabled: autoFetch,
    retry: (failureCount, error) =>
      error.canRetry && failureCount < MAX_RETRIES + (coverBaseDate ? recoveryDelays.length : 0),
    retryDelay: (attempt, error) => Math.max(
      recoveryDelays[attempt - MAX_RETRIES] ?? RETRY_DELAY_MS * (attempt + 1),
      (error.retryAt ?? 0) - Date.now(),
    ),
    staleTime: STALE_TIME_MS,
    networkMode: "always",
  });

  const current = query.isPlaceholderData ? undefined : query.data;
  const candidate = current ?? previous;
  const window = useMemo(() => coverBaseDate ? prepareCoveredPlanets(candidate) : null,
    [coverBaseDate, candidate]);
  const covered = useSolarStore(({ currentTime }) =>
    !coverBaseDate || coversInstant(window, currentTime.getTime()));
  const sampled = useMemo(() => {
    if (!coverBaseDate) return current;
    const ms = activeTimeMs();
    if (!current || !window || !covered || !coversInstant(window, ms)) return undefined;
    return { ...current, data: sampleCoveredPlanets(window, ms) };
  }, [coverBaseDate, current, window, covered]);

  // Retain exactly the samples already mounted, independently of availability.
  if (sampled && sampled !== previous) setPrevious(sampled);
  const displayed = sampled ?? previous;
  const data = displayed?.data;
  const unavailable = coverBaseDate && !!displayed && !covered;
  // A cached, shorter-than-requested window can expire within the same query key.
  const { refetch, isFetching, isError } = query;
  useEffect(() => {
    if (autoFetch && current && !covered && !isFetching && !isError) void refetch();
  }, [autoFetch, current, covered, isFetching, isError, refetch]);

  const failed = !!query.error && !query.error.isAbort;
  const pending = coverBaseDate && autoFetch && !displayed && !showFallback;
  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => setShowFallback(true), fallbackDelayMs);
    return () => clearTimeout(timer);
  }, [pending, fallbackDelayMs]);

  if (pending && query.failureCount > 0) setShowFallback(true);
  if (failed && !displayed && !showFallback) setShowFallback(true);
  if (displayed && showFallback) setShowFallback(false);

  const source = unavailable ? null : displayed?.meta.source ?? (showFallback ? "FALLBACK_DATASET" : null);
  const isFallback = unavailable || isFallbackSource(source);
  const queryError = query.error;

  useEffect(() => {
    if (!coverBaseDate || !autoFetch || !isFallback || !isError || !queryError?.canRetry) return;
    const tryRecover = () => {
      if (document.hidden || isFetching) return;
      if ((queryError.retryAt ?? 0) > Date.now()) return;
      void refetch();
    };
    document.addEventListener("visibilitychange", tryRecover);
    globalThis.addEventListener("online", tryRecover);
    return () => {
      document.removeEventListener("visibilitychange", tryRecover);
      globalThis.removeEventListener("online", tryRecover);
    };
  }, [coverBaseDate, autoFetch, isFallback, isError, queryError, isFetching, refetch]);

  useEffect(() => {
    if (!coverBaseDate) return;

    if (showFallback && !displayed) {
      markExplore("fallback_ready", { source: "FALLBACK_DATASET" });
      return;
    }

    if (sampled) markExplore("api_ready", { source: sampled.meta.source });
  }, [coverBaseDate, showFallback, displayed, sampled]);
  const retry = () => { void query.refetch(); };
  const refresh = async () => {
    try {
      await queryClient.fetchQuery({
        queryKey,
        staleTime: 0,
        queryFn: ({ signal }) => request(signal, true),
      });
    } catch {
      // The query observer receives the error and keeps the displayed scene.
    }
  };

  return {
    data: data ?? (showFallback ? fallbackData : []),
    isLoading: !data && !showFallback && query.isFetching,
    error: isFallback && query.error && !query.error.isAbort ? toEphemerisError(query.error) : null,
    recoveryExhausted: isFallback && !!query.error?.canRetry && !query.isFetching,
    source,
    isFallback,
    retry,
    refresh,
    retryCount: query.failureCount,
  };
}
