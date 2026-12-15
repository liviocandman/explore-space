'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import {
  CircleAlert, Eye, EyeOff, Tags,
  Heart, Info, Maximize, Minus, Navigation, Orbit, Plus, RotateCcw, Ruler, X,
} from 'lucide-react';
import { toast } from 'sonner';
import { focusSceneBody } from '@/components/three/scene/usePlanetInteraction';
import { useFavorites } from '@/hooks/useFavorites';
import { useSelectedPlanet } from '@/hooks/useSelectedPlanet';
import { DEGRADED_EPHEMERIS_MESSAGE } from '@/lib/ephemerisStatus';
import { REAL_RADII_KM } from '@/lib/scales';
import { getPlanetConfig } from '@/lib/textureConfig';
import { useExperienceStore } from '@/store/experienceStore';
import { useSolarStore } from '@/store/solarStore';
import { useUIStore } from '@/store/uiStore';
import { PlanetInfo } from './PlanetInfo';
import { TimeTravelControls } from './TimeTravelControls';
import styles from './HUD.module.css';

const AstronomerModal = dynamic(() => import('./AstronomerModal').then(mod => mod.AstronomerModal));
const AuthModal = dynamic(() => import('./AuthModal').then(mod => mod.AuthModal));
const FavoritesModal = dynamic(() => import('./FavoritesModal').then(mod => mod.FavoritesModal));

interface HUDProps {
  isFallback?: boolean;
  onRetry?: () => void;
}

function Selection({ isFallback, ask }: { isFallback: boolean; ask: () => void }) {
  const { planet, earthPosition, staleSampleAt, isBarycentric } = useSelectedPlanet();
  const hoveredId = useSolarStore(s => s.hoveredPlanetId);
  const hovered = hoveredId && getPlanetConfig(hoveredId);
  const followId = useSolarStore(s => s.followTargetId);
  const [expanded, setExpanded] = useState(false);
  const body = planet && getPlanetConfig(planet.bodyId);
  const name = body?.name ?? planet?.name ?? planet?.englishName ?? 'Sistema Solar';
  const parent = planet?.parentId && getPlanetConfig(planet.parentId);

  return (
    <>
      {(isFallback || staleSampleAt || isBarycentric) && (
        <details className={styles.notice} role="status">
          <summary><CircleAlert />{isFallback ? 'Dados degradados' : staleSampleAt ? 'Última amostra' : 'Posição aproximada'}</summary>
          {isFallback && <p>{DEGRADED_EPHEMERIS_MESSAGE}</p>}
          {staleSampleAt && (
            <p>A cena mantém a última amostra disponível de {new Date(staleSampleAt).toLocaleString('pt-BR', { timeZone: 'UTC', timeZoneName: 'short' })} enquanto aguarda dados para o instante atual.</p>
          )}
          {isBarycentric && <p>A posição exibida usa o baricentro do sistema como aproximação.</p>}
        </details>
      )}
      {hovered && hoveredId !== planet?.bodyId && (
        <div className={styles.hover}>{hovered.name}</div>
      )}
      {planet && <section className={styles.caption} key={name} aria-label="Objeto selecionado">
        <div className={styles.identity}>
          <h1>{name}</h1>
          {parent && <span>Lua de {parent.name}</span>}
          {body && <span>Raio de {REAL_RADII_KM[body.bodyId]?.toLocaleString('pt-BR')} km</span>}
        </div>
        {planet.bodyId !== followId && (
          <button onClick={() => {
            const solar = useSolarStore.getState();
            if (solar.selectedPlanet && !focusSceneBody(solar.selectedPlanet, solar)) toast.warning('Sem posição disponível para esta data.');
          }}><Navigation /> Viajar</button>
        )}
        {planet && (
          <button onClick={() => setExpanded(!expanded)} aria-expanded={expanded} aria-label={'Detalhes de ' + name}>
            <Info /> Detalhes
          </button>
        )}
      </section>}

      {planet && expanded && (
        <aside className={styles.drawer} onKeyDown={e => { if (e.key === 'Escape') setExpanded(false); }} aria-label={'Ficha de ' + name}>
          <button autoFocus className={styles.close} onClick={() => setExpanded(false)} aria-label="Fechar detalhes"><X /></button>
          <PlanetInfo planet={planet} earthPosition={earthPosition} onAskAstronomer={ask} />
          {planet.bodyId === '399' && <a href="/experience/credits.txt" target="_blank" rel="noopener">Créditos das texturas da Terra</a>}
        </aside>
      )}
    </>
  );
}

async function toggleFullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    toast.warning('Este navegador não permite tela cheia.');
  }
}

export function HUD({ isFallback = false, onRetry }: HUDProps) {
  const selection = useSolarStore(s => s.selectedPlanet);
  const viewMode = useSolarStore(s => s.viewMode);
  const toggleScale = useSolarStore(s => s.toggleViewMode);
  const { orbitsVisible, toggleOrbits, namesVisible, toggleNames, hudVisible, toggleHUD, zoomBy, showSystem } = useExperienceStore();
  const openFavorites = useUIStore(s => s.openFavorites);
  const { data: favorites = [] } = useFavorites();
  const isAuthOpen = useUIStore(s => s.isAuthModalOpen);
  const isFavoritesOpen = useUIStore(s => s.isFavoritesOpen);
  // Closing a drawer must not interrupt a pending answer.
  const [chat, setChat] = useState<'unopened' | 'open' | 'closed'>('unopened');

  return (
    <>
      {hudVisible ? (
        <div className={styles.hud}>
          <header className={styles.header}>
            <button className={styles.brand} onClick={showSystem} title="Voltar ao Sistema Solar (0)" aria-label="Voltar ao Sistema Solar">
              <svg viewBox="0 0 40 40" aria-hidden>
                <circle cx="20" cy="20" r="13" />
                <ellipse cx="20" cy="20" rx="21" ry="5.2" transform="rotate(-34 20 20)" />
                <circle cx="34" cy="8" r="2.4" fill="currentColor" />
              </svg>
              <span>Explore Space</span>
            </button>
            <div className={styles.tools}>
              {isFallback && onRetry && (
                <button onClick={onRetry} aria-label="Reconectar" title="Reconectar ao servidor de efemérides">
                  <RotateCcw /><span>Reconectar</span>
                </button>
              )}
              <button onClick={toggleOrbits} aria-label="Órbitas" aria-pressed={orbitsVisible} title="Mostrar ou ocultar órbitas">
                <Orbit /><span>Órbitas</span>
              </button>
              <button onClick={toggleNames} aria-label="Nomes" aria-pressed={namesVisible} title="Mostrar ou ocultar nomes">
                <Tags /><span>Nomes</span>
              </button>
              <button onClick={toggleScale} aria-label="Escala realista" aria-pressed={viewMode === 'realistic'} title="Alternar escala">
                <Ruler /><span>{viewMode === 'realistic' ? 'Realista' : 'Didática'}</span>
              </button>
              <button onClick={openFavorites} title="Favoritos" aria-label="Favoritos"><Heart fill={favorites.length ? 'currentColor' : 'none'} /></button>
              <button onClick={toggleHUD} title="Ocultar interface (H)" aria-label="Ocultar interface"><EyeOff /></button>
              <button onClick={toggleFullscreen} title="Alternar tela cheia" aria-label="Alternar tela cheia"><Maximize /></button>
            </div>
          </header>

          <Selection isFallback={isFallback} ask={() => setChat('open')} />

          <div className={styles.zoom}>
            <button aria-label="Aproximar" title="Aproximar" onClick={() => zoomBy(1.22)}><Plus /></button>
            <span aria-hidden />
            <button aria-label="Afastar" title="Afastar" onClick={() => zoomBy(1 / 1.22)}><Minus /></button>
            <button aria-label="Restaurar vista" title="Restaurar vista (R)" onClick={showSystem}><RotateCcw /></button>
          </div>
          {!selection && <div className={styles.guide}>
            <span>Arraste para girar</span><span>Selecione para inspecionar</span><span>Duplo clique para viajar</span>
          </div>}
          <footer className={styles.footer}>
            <TimeTravelControls />
            <div className={styles.scale} title="Distância no plano de foco · UA equivale a uma unidade astronômica">
              <span id="system-scale">—</span>
              <i aria-hidden />
            </div>
          </footer>
        </div>
      ) : (
        <button className={styles.restore} title="Mostrar interface (H)" aria-label="Mostrar interface" onClick={toggleHUD}><Eye /></button>
      )}

      {chat !== 'unopened' && <AstronomerModal isOpen={chat === 'open'} onClose={() => setChat('closed')} planet={selection} />}
      {isAuthOpen && <AuthModal />}
      {isFavoritesOpen && <FavoritesModal />}
    </>
  );
}
