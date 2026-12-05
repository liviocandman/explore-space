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
import { coversInstant, explorePackage, fetchExplorePackage, prepareCoveredPlanets, sampleCoveredPlanets } from "@/lib/exploreEphemeris";
import { useSolarStore } from "@/store/solarStore";
import { TRAJECTORY_DAY_MS } from "@/lib/trajectoryRequestWindow";
import { toast } from "sonner";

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
  exploreBootstrap?: boolean;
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

async function loadFallbackData(): Promise<EphemerisData[]> {
  try {
    const fallback = await import("@/lib/fallback_planets.json");
    const validated = validateData(fallback.data as EphemerisData[]);
    console.log(
      `[useEphemeris] Loaded ${validated.length} bodies from fallback`,
    );
    return validated;
  } catch (error) {
    console.error("[useEphemeris] Failed to load fallback data:", error);
    return [];
  }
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
        response.status === 408 || response.status === 429 || response.status >= 500,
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
        false,
      );
    }

    const validatedData = validateData(result.data);

    if (validatedData.length === 0) {
      throw new EphemerisFetchError(
        "VALIDATION_ERROR",
        "No valid ephemeris data received",
        false,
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

// --- Hook ---

export function useEphemeris(options: UseEphemerisOptions = {}) {
  const {
    date: baseDate = new Date().toISOString().split("T")[0],
    exploreBootstrap = false,
    spanDays = 30,
    autoFetch = true,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    orbitReady = USE_BACKEND_ORBIT_READY,
    orbitProfile = "auto",
    orbitLineOnly = false,
  } = options;

  // The planetary API's date is the inclusive END of its UTC window. End
  // tomorrow so today's afternoon and evening can replace the local samples.
  const date = exploreBootstrap
    ? new Date(Date.parse(baseDate) + TRAJECTORY_DAY_MS).toISOString().slice(0, 10)
    : baseDate;
  const queryClient = useQueryClient();
  const [fallbackData, setFallbackData] = useState<EphemerisData[] | null>(
    null,
  );
  const [fallbackError, setFallbackError] = useState<EphemerisError | null>(
    null,
  );
  const [isFallbackLoading, setIsFallbackLoading] = useState(false);

  const query = useQuery<EphemerisResponse, EphemerisFetchError>({
    queryKey: ["ephemeris", date, spanDays, orbitReady, orbitProfile, orbitLineOnly],
    queryFn: ({ signal }) =>
      fetchEphemeris({ date, spanDays, timeoutMs, orbitReady, orbitProfile, orbitLineOnly, signal }),
    // Keep bodies mounted while a Jump requests a different window. Scene
    // consumers decide whether that retained window covers the current time.
    placeholderData: keepPreviousData,
    enabled: autoFetch,
    retry: (failureCount, error) =>
      error.canRetry && failureCount < MAX_RETRIES,
    retryDelay: (attempt, error) => Math.max(
      RETRY_DELAY_MS * (attempt + 1),
      (error.retryAt ?? 0) - Date.now(),
    ),
    staleTime: STALE_TIME_MS,
    networkMode: "always",
  });

  const inPackageWindow = useSolarStore(state =>
    exploreBootstrap && coversInstant(explorePackage, state.currentTime.getTime()));
  const bootstrap = useQuery({
    queryKey: ["explore-ephemeris", explorePackage.url],
    queryFn: fetchExplorePackage,
    enabled: autoFetch && inPackageWindow,
    staleTime: Infinity,
    retry: false,
    networkMode: "always",
  });
  const apiWindow = useMemo(() =>
    exploreBootstrap && !query.isPlaceholderData && query.data?.meta.requestedDate === date
      ? prepareCoveredPlanets(query.data) : null,
  [date, exploreBootstrap, query.data, query.isPlaceholderData]);
  const apiCoversTime = useSolarStore(state => coversInstant(apiWindow, state.currentTime.getTime()));
  const local = autoFetch && inPackageWindow ? bootstrap.data : undefined;
  const window = apiCoversTime ? apiWindow : local;
  // Keep scene inputs stable during playback. The existing frame loop samples
  // these trajectories continuously once the initial positions are mounted.
  const sampled = useMemo(() => window && sampleCoveredPlanets(window, useSolarStore.getState().currentTime.getTime()), [window]);
  const waitingForPackage = autoFetch && inPackageWindow && bootstrap.isPending && !apiCoversTime;
  const usingPackage = !!local && !apiCoversTime;

  const COLD_START_THRESHOLD_MS = 1000;

  useEffect(() => {
    if (!query.isFetching || usingPackage) return;

    const timer = setTimeout(() => {
      if (query.isFetching) {
        toast.info("Conectando aos servidores espaciais...", {
          id: "cold-start-toast",
          duration: 8000,
        });
      }
    }, COLD_START_THRESHOLD_MS);

    return () => {
      clearTimeout(timer);
      toast.dismiss("cold-start-toast");
    };
  }, [query.isFetching, usingPackage]);

  useEffect(() => {
    if (!query.data || query.isPlaceholderData) return;

    const timeoutId = setTimeout(() => {
      setFallbackData(null);
      setFallbackError(null);
      setIsFallbackLoading(false);
    }, 0);

    return () => clearTimeout(timeoutId);
  }, [query.data, query.isPlaceholderData]);

  useEffect(() => {
    if (!query.error || query.error.isAbort || usingPackage || waitingForPackage) return;

    let cancelled = false;
    const timeoutId = setTimeout(() => {
      if (cancelled) return;

      setIsFallbackLoading(true);

      loadFallbackData()
        .then((data) => {
          if (cancelled) return;
          setFallbackData(data);
          setFallbackError(toEphemerisError(query.error));
        })
        .finally(() => {
          if (!cancelled) {
            setIsFallbackLoading(false);
          }
        });
    }, 0);

    return () => {
      cancelled = true;
      clearTimeout(timeoutId);
    };
  }, [query.error, usingPackage, waitingForPackage]);

  const displayed = window?.response ?? (waitingForPackage ? undefined : query.data);
  const data = sampled ?? displayed?.data ?? (waitingForPackage ? null : fallbackData) ?? [];
  // Status follows the displayed payload, including successful mixed responses.
  // Keep it during retries until another response actually replaces these data.
  const source: DataSource | null = displayed?.meta.source ??
    (!waitingForPackage && fallbackData !== null ? "FALLBACK_DATASET" : null);
  const isFallback = isFallbackSource(source);
  const isLoading = waitingForPackage || (!window && (query.isFetching || isFallbackLoading));

  const retry = () => {
    setFallbackError(null);
    query.refetch();
  };

  const refresh = async () => {
    setFallbackError(null);

    try {
      await queryClient.fetchQuery({
        queryKey: ["ephemeris", date, spanDays, orbitReady, orbitProfile, orbitLineOnly],
        staleTime: 0,
        queryFn: ({ signal }) =>
          fetchEphemeris({
            date,
            spanDays,
            timeoutMs,
            force: true,
            orbitReady,
            orbitProfile,
            orbitLineOnly,
            signal,
          }),
      });
    } catch (error) {
      if (error instanceof EphemerisFetchError && error.isAbort) return;
      // Let the query error flow trigger fallback handling in the effect.
    }
  };

  return {
    data,
    isLoading,
    error: query.error && !window && !waitingForPackage ? fallbackError : null,
    source,
    isFallback,
    retry,
    refresh,
    retryCount: query.failureCount ?? 0,
  };
}
