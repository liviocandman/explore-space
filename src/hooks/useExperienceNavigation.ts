import { useEffect } from 'react';
import { useExperienceStore } from '@/store/experienceStore';
import { useSolarStore } from '@/store/solarStore';
import { useUIStore } from '@/store/uiStore';

export function useExperienceNavigation(ready: boolean) {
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
      else if (key === '0' || key === 'r') controls.showSystem();
      else if (key === '+' || key === '-') controls.zoomBy(key === '+' ? 1.25 : 0.8);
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
