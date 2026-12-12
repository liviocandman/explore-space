import { create } from 'zustand';
import { useSolarStore } from './solarStore';

interface ExperienceState {
  hudVisible: boolean;
  namesVisible: boolean;
  toggleNames: () => void;
  orbitsVisible: boolean;
  toggleOrbits: () => void;
  resetVersion: number;
  zoomVersion: number;
  zoomFactor: number;
  toggleHUD: () => void;
  showSystem: () => void;
  zoomBy: (factor: number) => void;
}

// Presentation choices are independent of the simulation clock and physical scale.
export const useExperienceStore = create<ExperienceState>(set => ({
  hudVisible: true,
  namesVisible: false,
  toggleNames: () => set(state => ({ namesVisible: !state.namesVisible })),
  orbitsVisible: true,
  toggleOrbits: () => set(state => ({ orbitsVisible: !state.orbitsVisible })),
  resetVersion: 0,
  zoomVersion: 0,
  zoomFactor: 1,
  toggleHUD: () => set(state => ({ hudVisible: !state.hudVisible })),
  showSystem: () => {
    const solar = useSolarStore.getState();
    solar.resetRenderOrigin();
    solar.setSelectedPlanet(null);
    solar.setViewMode('didactic');
    set(state => ({ resetVersion: state.resetVersion + 1 }));
  },
  zoomBy: factor => {
    if (Number.isFinite(factor) && factor > 0) {
      set(state => ({ zoomFactor: factor, zoomVersion: state.zoomVersion + 1 }));
    }
  },
}));
