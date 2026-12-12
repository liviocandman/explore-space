import { useEffect, useRef } from 'react';
import { explorePackage, coversInstant } from '@/lib/exploreEphemeris';
import { toast } from 'sonner';
import { focusSceneBody, planetSelection } from '@/components/three/scene/usePlanetInteraction';
import type { EphemerisData } from '@/lib/types';
import { useExperienceStore, experienceModes } from '@/store/experienceStore';
import { useSolarStore } from '@/store/solarStore';
import { useUIStore } from '@/store/uiStore';

export function useExperienceNavigation(data: EphemerisData[], ready: boolean, offline = false) {
  const entered = useRef(false);

  useEffect(() => {
    if (!ready || entered.current || !data.length) return;
    const solar = useSolarStore.getState();
    if (solar.selectedPlanet || solar.cameraNavMode !== 'idle') {
      entered.current = true;
      return;
    }
    // Only on initial service failure, open a dated SPICE sample instead of
    // inventing a trajectory for the static fallback. Never override a seek.
    if (offline && !solar.timeSeekRevision && !coversInstant(explorePackage, solar.currentTime.getTime())) {
      const sample = new Date((explorePackage.start + explorePackage.end) / 2);
      solar.setCurrentTime(sample);
      toast.info('Sem conexão com as efemérides', {
        description: 'Abrindo o arquivo orbital de ' + sample.toLocaleDateString('pt-BR', { timeZone: 'UTC' }) + '.',
        duration: 6000,
      });
      return;
    }
    entered.current = true;
    const saturn = data.find(body => body.bodyId === '699');
    if (saturn && !focusSceneBody(planetSelection(saturn), solar, saturn)) {
      // Leave navigation available even when the bootstrap sample has expired.
      solar.setSelectedPlanet(null);
    }
  }, [ready, data, offline]);

  useEffect(() => {
    if (!ready) return;
    const shortcuts = (event: KeyboardEvent) => {
      if (event.altKey || event.metaKey || event.ctrlKey || event.defaultPrevented || event.repeat) return;
      const target = event.target;
      const ui = useUIStore.getState();
      if (ui.isAuthModalOpen || ui.isFavoritesOpen || document.querySelector('dialog[open],[role="dialog"]')
          || (target instanceof HTMLElement && (target.isContentEditable || target.closest('input,textarea,select')))) return;
      const controls = useExperienceStore.getState();
      const key = event.key.toLowerCase();
      if (key === 'h' || (key === 'escape' && !controls.hudVisible)) controls.toggleHUD();
      else if (key === '0') controls.showSystem();
      else if (key === 'r') controls.resetView();
      else if (/^[123]$/.test(key)) controls.setMode(experienceModes[Number(key) - 1]);
      else if (key === 'arrowleft' || key === 'arrowright') {
        document.getElementById(key === 'arrowleft' ? 'planet-previous' : 'planet-next')?.click();
      } else if (key === '+' || key === '-') controls.zoomBy(key === '+' ? 1.25 : 0.8);
      else if (key === ' ' && !(target instanceof HTMLElement && target.closest('button,a'))) {
        const solar = useSolarStore.getState();
        solar.togglePlaybackIntent();
      } else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', shortcuts);
    return () => window.removeEventListener('keydown', shortcuts);
  }, [ready]);
}
