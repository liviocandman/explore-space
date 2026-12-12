"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame, useThree, useLoader } from "@react-three/fiber";
import type { Mesh } from "three";
import * as THREE from "three";
import "../../app/globals.css";
import { type ViewMode, KM_TO_UNIT } from "@/lib/scales";
import { useSolarStore } from "@/store/solarStore";
import { toRelativeRenderUnitsInto } from "@/lib/renderFrame";
import type { EphemerisTrajectory } from "@/lib/types";
import { buildTrajectorySegments } from "@/lib/trajectoryEngine";
import { createTemporalLookupCache } from "@/lib/temporalLookup";
import { calculateAbsoluteRotation } from "@/lib/rotationUtils";
import { clockRuntime } from "@/lib/time/clockRuntime";
import { bodySelectionData } from '@/lib/bodyPresentation';
import { resolvePlanetFrame } from "@/lib/simulation/frameResolvers";
import { FRAME_PRIORITIES } from '@/lib/framePriorities';
import { useExperienceStore } from '@/store/experienceStore';
import { PlanetAtmosphere, PlanetSurface, SaturnRings } from './PlanetSurface';

// --- Types ---

interface CelestialBodyProps {
  name: string;
  englishName: string;
  bodyId: string;
  position: [number, number, number];
  sunPositionKm?: THREE.Vector3Like;
  trajectory?: EphemerisTrajectory[];
  radius: number;
  textureUrl: string;
  rotationSpeed?: number;
  axialTilt?: number;
  dayLength?: number;
  segments?: number;
  onClick?: (bodyId: string) => void;
  onDoubleClick?: (bodyId: string) => void;
  viewMode?: ViewMode;
  children?: React.ReactNode;
}

// --- Constants ---

const DEFAULT_ROTATION_SPEED = 0.002;


import { SPHERE_HIGH, SPHERE_MID, SPHERE_LOW, HITBOX_SPHERE } from '@/lib/geometryPool';

// --- Shared Resources (Static) ---
// (Removed localized constants as they are now in geometryPool)

import { SingletonKTX2Loader, getSharedKTX2Loader } from "@/lib/SingletonKTX2Loader";

import { markEssentialTextureReady } from '@/lib/textureReadiness';
import { useQualityTier } from '@/contexts/QualityTierContext';
import { getPlanetConfig, type TextureTier } from '@/lib/textureConfig';
import { useTexturePromotion } from '@/hooks/useTexturePromotion';

export function CelestialBody({
  bodyId,
  position: initialPosition,
  sunPositionKm,
  trajectory,
  radius,
  textureUrl,
  rotationSpeed,
  axialTilt = 0,
  dayLength,
  segments = 64,
  onClick,
  onDoubleClick,
  viewMode = "didactic",
  children,
}: CelestialBodyProps) {
  const meshRef = useRef<Mesh>(null);
  const groupRef = useRef<THREE.Group>(null);
  const gl = useThree((state) => state.gl);
  const { tier } = useQualityTier();
  const focused = useSolarStore(state => state.cameraFocusBodyId === bodyId);
  const hudVisible = useExperienceStore(state => state.hudVisible);
  const sunlight = useMemo(() => new THREE.Vector3(1, 0, 0), []);

  // KTX2 VRAM Optimized Loader
  const texture = useLoader(SingletonKTX2Loader as unknown as typeof THREE.Loader, textureUrl, () => {
    getSharedKTX2Loader(gl);
  }) as THREE.Texture;
  useEffect(() => markEssentialTextureReady(bodyId), [bodyId]);
  const promotedTexture = useTexturePromotion(meshRef, textureUrl, tier as TextureTier);


  const marker = useRef<THREE.Mesh>(null);
  const hitbox = useRef<THREE.Mesh>(null);
  const [isHovered, setIsHovered] = useState(false);
  const { camera, size } = useThree();

  const absPositionKmRef = useRef(new THREE.Vector3());
  const lookupCacheRef = useRef(createTemporalLookupCache());
  const hoverTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  const setHoveredPlanetId = useSolarStore(state => state.setHoveredPlanetId);

  const fallbackSegments = useMemo(() => {
    if (!trajectory || trajectory.length === 0) return [];
    return buildTrajectorySegments(trajectory, bodyId);
  }, [trajectory, bodyId]);

  // Dispose of material on unmount (geometry is shared)
  useEffect(() => {
    const currentMesh = meshRef.current;
    return () => {
      if (currentMesh?.material) {
        if (Array.isArray(currentMesh.material)) {
          currentMesh.material.forEach(m => m.dispose());
        } else {
          currentMesh.material.dispose();
        }
      }
    };
  }, []);

  // Selection of shared geometry based on requested segments
  const sharedGeometry = useMemo(() => {
    if (focused || segments >= 64) return SPHERE_HIGH;
    if (segments >= 32) return SPHERE_MID;
    return SPHERE_LOW;
  }, [segments, focused]);

  // Animation loop
  useFrame((state) => {
    const solarState = useSolarStore.getState();
    const simTime = clockRuntime.getTimeMs();

    // 1. Resolve position using the simulation layer
    const status = resolvePlanetFrame(
      bodyId,
      simTime,
      absPositionKmRef.current,
      lookupCacheRef.current,
      fallbackSegments
    );

    if (groupRef.current) {
      const renderOrigin = solarState.renderOrigin;

      if (status !== 'no-data') {
        // Convert absolute KM to relative render units (Zero allocation)
        toRelativeRenderUnitsInto(
          groupRef.current.position,
          absPositionKmRef.current,
          renderOrigin,
          KM_TO_UNIT
        );
      } else {
        // Fallback bodies without trajectory: keep coherent with camera-relative origin
        const invScale = 1 / KM_TO_UNIT;
        absPositionKmRef.current.set(initialPosition[0] * invScale, initialPosition[1] * invScale, initialPosition[2] * invScale);

        toRelativeRenderUnitsInto(
          groupRef.current.position,
          absPositionKmRef.current,
          renderOrigin,
          KM_TO_UNIT
        );
      }

      // Absolute coordinates cancel the moving render origin, even during travel.
      sunlight.set(sunPositionKm?.x ?? 0, sunPositionKm?.y ?? 0, sunPositionKm?.z ?? 0)
        .sub(absPositionKmRef.current).normalize();
    }

    // 2. Planet rotation (Absolute orientation + Optional didactic spin)
    if (meshRef.current) {
      const axisHemisphere = Math.cos(THREE.MathUtils.degToRad(axialTilt)) < 0 ? -1 : 1;
      if (viewMode === "realistic" && dayLength !== undefined) {
        // Deterministic period-based orientation; not a full SPICE attitude model.
        meshRef.current.rotation.y = calculateAbsoluteRotation(dayLength, simTime) * axisHemisphere;
      } else {
        // Didactic mode: absolute orientation (boosted) + real-time spin
        const baseRotation = dayLength !== undefined
          ? calculateAbsoluteRotation(dayLength, simTime) * axisHemisphere
          : 0;

        const direction = (dayLength !== undefined && dayLength < 0 ? -1 : 1) * axisHemisphere;
        const speed = rotationSpeed ?? DEFAULT_ROTATION_SPEED;
        const visualSpin = state.clock.elapsedTime * speed * 60 * direction;

        meshRef.current.rotation.y = baseRotation + visualSpin;
      }
    }

    // Keep the true position and radius. Add a small locator for distant
    // planets in didactic scale only and a wider, invisible picking area.
    if (groupRef.current && camera instanceof THREE.PerspectiveCamera && size.height) {
      const distance = camera.position.distanceTo(groupRef.current.position);
      const unitsPerPixel = distance * 2 / (camera.projectionMatrix.elements[5] * size.height);
      if (marker.current) {
        marker.current.visible = radius < unitsPerPixel * 3;
        marker.current.scale.setScalar(unitsPerPixel * (isHovered ? 5 : 3));
      }
      if (hitbox.current) {
        hitbox.current.scale.setScalar(Math.max(radius * 1.2, unitsPerPixel * 8));
      }
    }
  }, FRAME_PRIORITIES.BODIES);

  // Click handler - show info only (no travel)
  const handleClick = () => {
    onClick?.(bodyId);
  };

  // Double-click handler - travel to planet
  const handleDoubleClick = () => {
    onDoubleClick?.(bodyId);
  };

  const handlePointerEnter = () => {
    setIsHovered(true);
    // Micro-debounce to prevent 'mouse sweep' spam
    hoverTimeoutRef.current = setTimeout(() => {
      setHoveredPlanetId(bodyId);
    }, 100);
  };

  const handlePointerLeave = () => {
    setIsHovered(false);
    if (hoverTimeoutRef.current) {
      clearTimeout(hoverTimeoutRef.current);
    }
    setHoveredPlanetId(null);
  };

  // In realistic mode, planets are very small - use a minimum hitbox size for interaction
  const hitboxRadius =
    viewMode === "realistic"
      ? Math.max(5, radius * 500) // At least 2 units, or 100x the tiny radius
      : radius * 1.2; // Slightly larger than visual in didactic

  // Ring size scales with radius
  const ringInnerRadius = radius * 1.15;
  const ringOuterRadius = radius * 1.25;

  return (
    <group name={bodyId} ref={groupRef}>
      {/* Invisible hitbox for interaction - always large enough to click */}
      <mesh
        onClick={handleClick}
        onDoubleClick={handleDoubleClick}
        onPointerEnter={handlePointerEnter}
        onPointerLeave={handlePointerLeave}
        ref={hitbox}
        renderOrder={-1}
        userData={bodySelectionData(bodyId, 'hitbox')}
        geometry={HITBOX_SPHERE}
        scale={hitboxRadius}
        dispose={null}
      >
        <meshBasicMaterial visible={false} />
      </mesh>

      {/* Axial tilt is applied around scene X because the canonical scene frame is
          (spice.x, spice.z, -spice.y). Tilting around Z belonged to the old mirrored frame. */}
      <group rotation={[-THREE.MathUtils.degToRad(axialTilt), 0, 0]}>
        {/* Visible planet mesh */}
        <mesh
          ref={meshRef}
          userData={bodySelectionData(bodyId, 'surface')}
          onClick={handleClick}
          onDoubleClick={handleDoubleClick}
          onPointerEnter={handlePointerEnter}
          onPointerLeave={handlePointerLeave}
          geometry={sharedGeometry}
          scale={radius}
          dispose={null}
        >
          <PlanetSurface
            bodyId={bodyId}
            map={promotedTexture ?? texture}
            sunlight={sunlight}
            axialTilt={axialTilt}
            detailed={focused}
            tier={tier}
          />
        </mesh>
        {bodyId === '699' && <SaturnRings radius={radius} sunlight={sunlight} tier={tier} />}
        {focused && <PlanetAtmosphere bodyId={bodyId} radius={radius} sunlight={sunlight} />}
      </group>

      {/* Hover Ring - white elliptical border around planet */}
      {isHovered && !focused && hudVisible && (
        <mesh rotation={[Math.PI / 2, 0, 0]}>
          <ringGeometry args={[ringInnerRadius, ringOuterRadius, 64]} />
          <meshBasicMaterial
            color="#ffffff"
            transparent
            opacity={0.9}
            side={THREE.DoubleSide}
          />
        </mesh>
      )}


      {hudVisible && viewMode === 'didactic' && (
        <mesh ref={marker} visible={false} geometry={HITBOX_SPHERE} dispose={null}>
          <meshBasicMaterial color={isHovered ? '#ffffff' : getPlanetConfig(bodyId)?.fallbackColor} toneMapped={false} />
        </mesh>
      )}
      {children}
    </group>
  );
}
