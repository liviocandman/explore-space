import { create } from 'zustand';
import { useSolarStore } from './solarStore';

export const experienceModes = ['cinema', 'atlas', 'flight'] as const;
export type ExperienceMode = typeof experienceModes[number];

interface ExperienceState {
  mode: ExperienceMode;
  hudVisible: boolean;
  gridVisible: boolean;
  orbitsVisible: boolean;
  toggleOrbits: () => void;
  resetVersion: number;
  zoomVersion: number;
  zoomFactor: number;
  setMode: (mode: ExperienceMode) => void;
  toggleHUD: () => void;
  toggleGrid: () => void;
  resetView: () => void;
  showSystem: () => void;
  zoomBy: (factor: number) => void;
}

// Presentation choices are independent of the simulation clock and physical scale.
export const useExperienceStore = create<ExperienceState>(set => ({
  mode: 'cinema',
  hudVisible: true,
  gridVisible: true,
  orbitsVisible: false,
  toggleOrbits: () => set(state => ({ orbitsVisible: !state.orbitsVisible })),
  resetVersion: 0,
  zoomVersion: 0,
  zoomFactor: 1,
  setMode: mode => set({ mode }),
  toggleHUD: () => set(state => ({ hudVisible: !state.hudVisible })),
  toggleGrid: () => set(state => ({ gridVisible: !state.gridVisible })),
  resetView: () => set(state => ({ resetVersion: state.resetVersion + 1 })),
  showSystem: () => {
    const solar = useSolarStore.getState();
    solar.resetRenderOrigin();
    solar.setSelectedPlanet(null);
    solar.setViewMode('didactic');
    set(state => ({ mode: 'cinema', resetVersion: state.resetVersion + 1 }));
  },
  zoomBy: factor => {
    if (Number.isFinite(factor) && factor > 0) {
      set(state => ({ zoomFactor: factor, zoomVersion: state.zoomVersion + 1 }));
    }
  },
}));
