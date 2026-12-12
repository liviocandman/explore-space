import type { EphemerisData, PlanetSelection } from '@/lib/types';
import type { ViewMode } from '@/lib/scales';
import { resolveCoveredTargetPosition } from '@/lib/simulation/trajectoryQueries';
import { buildTrajectorySegments } from '@/lib/trajectoryEngine';
import { clockRuntime } from '@/lib/time/clockRuntime';
import { getRadius } from '@/lib/scales';
import { getPlanetConfig, PLANET_MOONS } from '@/lib/textureConfig';

interface NavigationActions {
  setSelectedPlanet: (planet: PlanetSelection | null) => void;
  resetTravel: () => void;
  setViewMode: (mode: ViewMode) => void;
  setTravelTarget: (position: { x: number; y: number; z: number }, radius: number) => void;
}

export function selectSceneBody(body: PlanetSelection | null, actions: NavigationActions) {
  actions.resetTravel();
  actions.setSelectedPlanet(body);
}

export function focusSceneBody(body: PlanetSelection, actions: NavigationActions, payload?: EphemerisData) {
  selectSceneBody(body, actions);
  const id = body.bodyId;
  const fallback = buildTrajectorySegments(payload?.trajectory ?? [], id);
  const position = resolveCoveredTargetPosition(id, clockRuntime.getTimeMs(), fallback);
  if (!position) return false;

  const config = getPlanetConfig(id);
  const radius = getRadius(id, config?.bodyClass ?? 'ROCKY_PLANET', 'realistic');
  const multiplier = body.parentId ? 2 : PLANET_MOONS[id] ? 5 : 1;
  actions.setViewMode('realistic');
  actions.setTravelTarget(position, radius * multiplier);
  return true;
}

export function planetSelection(planet: EphemerisData): PlanetSelection {
  const config = getPlanetConfig(planet.bodyId);
  return {
    bodyId: planet.bodyId,
    name: config?.name || planet.name,
    englishName: config?.englishName || planet.name,
  };
}

export function usePlanetInteraction({
  ephemerisById, ...actions
}: NavigationActions & { ephemerisById: Record<string, EphemerisData> }) {
  const handlePlanetClick = (bodyId: string) => {
    const planet = ephemerisById[bodyId];
    if (planet) selectSceneBody(planetSelection(planet), actions);
    else actions.resetTravel();
  };

  const handlePlanetDoubleClick = (bodyId: string) => {
    const planet = ephemerisById[bodyId];
    return !!planet && focusSceneBody(planetSelection(planet), actions, planet);
  };

  return { handlePlanetClick, handlePlanetDoubleClick };
}
