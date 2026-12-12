'use client';

import { useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  ChevronLeft, ChevronRight, CircleAlert, Eye, EyeOff, Film, Globe,
  Heart, Info, Maximize, Minus, Navigation, Orbit, Plus, RotateCcw, Ruler, X,
} from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { toast } from 'sonner';
import { focusSceneBody, usePlanetInteraction } from '@/components/three/scene/usePlanetInteraction';
import { useFavorites } from '@/hooks/useFavorites';
import { useSelectedPlanet } from '@/hooks/useSelectedPlanet';
import { DEGRADED_EPHEMERIS_MESSAGE } from '@/lib/ephemerisStatus';
import { REAL_RADII_KM } from '@/lib/scales';
import { getPlanetConfig, PLANET_CONFIG, PLANET_MOONS, type PlanetConfig } from '@/lib/textureConfig';
import type { EphemerisData, PlanetSelection } from '@/lib/types';
import { useExperienceStore } from '@/store/experienceStore';
import { useSolarStore } from '@/store/solarStore';
import { useUIStore } from '@/store/uiStore';
import { PlanetInfo } from './PlanetInfo';
import { TimeTravelControls } from './TimeTravelControls';
import styles from './HUD.module.css';

const AstronomerModal = dynamic(() => import('./AstronomerModal').then(mod => mod.AstronomerModal));
const AuthModal = dynamic(() => import('./AuthModal').then(mod => mod.AuthModal));
const FavoritesModal = dynamic(() => import('./FavoritesModal').then(mod => mod.FavoritesModal));

const modes = [
  ['cinema', 'Cinema', Film],
  ['atlas', 'Atlas', Globe],
  ['flight', 'Voo', Navigation],
] as const;

const captions: Record<string, string> = {
  '199': 'Aproxime a câmera para observar as crateras de Mercúrio.',
  '299': 'Veja como as nuvens encobrem a superfície de Vênus.',
  '399': 'Gire a câmera até encontrar a linha entre o dia e a noite.',
  '499': 'Procure os grandes cânions entre as planícies de poeira vermelha.',
  '599': 'Observe as faixas de nuvens que atravessam o gigante gasoso.',
  '699': 'Arraste na vertical para ver os anéis de Saturno de perfil.',
  '799': 'Observe como o eixo de rotação de Urano fica quase deitado.',
  '899': 'Explore o planeta mais distante do Sol e procure sua lua Tritão.',
  '999': 'Procure Caronte, a maior lua deste planeta anão.',
};

const destinations = Object.values(PLANET_CONFIG)
  .filter(body => body.type === 'PLANET' || body.type === 'DWARF_PLANET')
  .sort((a, b) => a.meanDistanceAU - b.meanDistanceAU);

interface HUDProps {
  isFallback?: boolean;
  ephemerisData?: EphemerisData[];
}

function PlanetPicker({ data, selection }: { data: EphemerisData[]; selection: PlanetSelection | null }) {
  const ephemerisById = useMemo(() => Object.fromEntries(data.map(body => [body.bodyId, body])), [data]);
  const actions = useSolarStore(useShallow(state => ({
    setSelectedPlanet: state.setSelectedPlanet,
    resetTravel: state.resetTravel,
    setViewMode: state.setViewMode,
    setTravelTarget: state.setTravelTarget,
  })));
  const { handlePlanetDoubleClick } = usePlanetInteraction({ ephemerisById, ...actions });
  const available = destinations.filter(body => ephemerisById[body.bodyId]);
  const index = available.findIndex(body => body.bodyId === (selection?.parentId ?? selection?.bodyId));
  const visit = (id: string) => {
    if (!id) useExperienceStore.getState().showSystem();
    else if (!handlePlanetDoubleClick(id)) toast.warning('Sem posição disponível para esta data.');
  };
  const step = (delta: number) => {
    const start = index === -1 && delta < 0 ? 0 : index;
    visit(available[(start + delta + available.length) % available.length].bodyId);
  };

  return (
    <div className={styles.picker}>
      <button id="planet-previous" aria-label="Planeta anterior" disabled={!available.length} onClick={() => step(-1)}>
        <ChevronLeft />
      </button>
      <select aria-label="Ir para planeta" value={available[index]?.bodyId ?? ''} onChange={e => visit(e.target.value)}>
        <option value="">Sistema Solar</option>
        {available.map(body => <option key={body.bodyId} value={body.bodyId}>{body.name}</option>)}
      </select>
      <button id="planet-next" aria-label="Próximo planeta" disabled={!available.length} onClick={() => step(1)}>
        <ChevronRight />
      </button>
    </div>
  );
}

function AtlasFacts({ body }: { body: PlanetConfig }) {
  const visible = useExperienceStore(s => s.gridVisible);
  const toggle = useExperienceStore(s => s.toggleGrid);
  const orbits = useExperienceStore(s => s.orbitsVisible);
  const toggleOrbits = useExperienceStore(s => s.toggleOrbits);
  const fmt = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
  return (
    <>
      <dl className={styles.facts}>
        <div><dt>Raio</dt><dd>{fmt(REAL_RADII_KM[body.bodyId])} km</dd></div>
        <div><dt>Rotação</dt><dd>{fmt(Math.abs(body.dayLength))} h</dd></div>
        {body.orbitalPeriod > 0 && <div><dt>Órbita</dt><dd>{fmt(body.orbitalPeriod)} dias</dd></div>}
      </dl>
      {body.type !== 'MOON' && <button onClick={toggle} aria-pressed={visible}><Globe /> Grade</button>}
      {PLANET_MOONS[body.bodyId] && <button onClick={toggleOrbits} aria-pressed={orbits}><Orbit /> Órbitas</button>}
    </>
  );
}

function Telemetry() {
  const mode = useExperienceStore(s => s.mode);
  if (mode === 'atlas') {
    return (
      <div id="atlas-reticle" className={styles.reticle}>
        <svg viewBox="0 0 40 40" aria-hidden><circle cx="20" cy="20" r="9" /><path d="M0 20h13m14 0h13M20 0v13m0 14v13" /></svg>
        <span title="Coordenadas aproximadas da textura" id="atlas-coordinates" />
      </div>
    );
  }
  return mode === 'flight' && (
    <svg viewBox="0 0 190 60" className={styles.horizon} aria-hidden>
      <path d="M0 30h58l9 9m56 0 9-9h58M95 6v9m0 30v9" /><circle cx="95" cy="30" r="4" />
    </svg>
  );
}

function Selection({ isFallback, ask }: { isFallback: boolean; ask: () => void }) {
  const { planet, earthPosition, staleSampleAt, isBarycentric } = useSelectedPlanet();
  const mode = useExperienceStore(s => s.mode);
  const followId = useSolarStore(s => s.followTargetId);
  const [expanded, setExpanded] = useState(false);
  const body = planet && getPlanetConfig(planet.bodyId);
  const order = destinations.findIndex(item => item.bodyId === body?.bodyId) + 1;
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
      <section className={styles.caption} key={name} aria-label="Objeto selecionado">
        {body && (
          <div className={styles.ordinal}>
            <span aria-hidden>
              <i />
              {destinations.map(item => <i key={item.bodyId} className={item === body ? styles.current : undefined} />)}
            </span>
            {parent ? 'Lua de ' + parent.name : body.type === 'DWARF_PLANET' ? 'Planeta anão' : order ? order + 'º planeta' : 'Estrela'}
          </div>
        )}
        <h1>{name}</h1>
        {!planet && <p>Escolha um planeta para começar a explorar.</p>}
        {planet && mode === 'cinema' && <p>{captions[planet.bodyId] ?? 'Arraste para girar a câmera e use o zoom para explorar a superfície.'}</p>}
        {body && mode === 'atlas' && <AtlasFacts body={body} />}
        {planet && mode === 'flight' && (
          <dl className={styles.facts}>
            <div><dt>Altitude da câmera</dt><dd id="flight-altitude">—</dd></div>
          </dl>
        )}
        {planet && planet.bodyId !== followId && (
          <button onClick={() => {
            const solar = useSolarStore.getState();
            if (solar.selectedPlanet && !focusSceneBody(solar.selectedPlanet, solar)) toast.warning('Sem posição disponível para esta data.');
          }}><Navigation /> Focar</button>
        )}
        {planet && (
          <button onClick={() => setExpanded(!expanded)} aria-expanded={expanded} aria-label={'Detalhes de ' + name}>
            <Info /> Detalhes
          </button>
        )}
      </section>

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

export function HUD({ isFallback = false, ephemerisData = [] }: HUDProps) {
  const selection = useSolarStore(s => s.selectedPlanet);
  const viewMode = useSolarStore(s => s.viewMode);
  const toggleScale = useSolarStore(s => s.toggleViewMode);
  const { mode, setMode, hudVisible, toggleHUD, resetView, zoomBy, showSystem } = useExperienceStore();
  const openFavorites = useUIStore(s => s.openFavorites);
  const { data: favorites = [] } = useFavorites();
  const isAuthOpen = useUIStore(s => s.isAuthModalOpen);
  const isFavoritesOpen = useUIStore(s => s.isFavoritesOpen);
  // Closing a drawer must not interrupt a pending answer.
  const [chat, setChat] = useState<'unopened' | 'open' | 'closed'>('unopened');

  return (
    <>
      {hudVisible ? (
        <div className={styles.hud} data-mode={mode}>
          <header className={styles.header}>
            <button className={styles.brand} onClick={showSystem} title="Voltar ao Sistema Solar (0)" aria-label="Voltar ao Sistema Solar">
              <svg viewBox="0 0 40 40" aria-hidden>
                <circle cx="20" cy="20" r="13" />
                <ellipse cx="20" cy="20" rx="21" ry="5.2" transform="rotate(-34 20 20)" />
                <circle cx="34" cy="8" r="2.4" fill="currentColor" />
              </svg>
              <span>Explore Space</span>
            </button>
            <nav className={styles.modes} aria-label="Perspectiva">
              {modes.map(([id, label, Icon], index) => (
                <button key={id} title={label + ' (' + (index + 1) + ')'} aria-pressed={mode === id} onClick={() => setMode(id)}>
                  <Icon />{label}
                </button>
              ))}
            </nav>
            <div className={styles.tools}>
              <button onClick={toggleScale} aria-label="Escala realista" aria-pressed={viewMode === 'realistic'} title="Alternar escala">
                <Ruler /><span>{viewMode === 'realistic' ? 'Realista' : 'Didática'}</span>
              </button>
              <button onClick={openFavorites} title="Favoritos" aria-label="Favoritos"><Heart fill={favorites.length ? 'currentColor' : 'none'} /></button>
              <button onClick={toggleHUD} title="Ocultar interface (H)" aria-label="Ocultar interface"><EyeOff /></button>
              <button onClick={toggleFullscreen} title="Alternar tela cheia" aria-label="Alternar tela cheia"><Maximize /></button>
            </div>
          </header>

          {selection && <Telemetry />}
          <Selection isFallback={isFallback} ask={() => setChat('open')} />

          <div className={styles.zoom}>
            <button aria-label="Aproximar" title="Aproximar" onClick={() => zoomBy(1.22)}><Plus /></button>
            <span aria-hidden />
            <button aria-label="Afastar" title="Afastar" onClick={() => zoomBy(1 / 1.22)}><Minus /></button>
            <button aria-label="Restaurar vista" title="Restaurar vista (R)" onClick={resetView}><RotateCcw /></button>
          </div>
          <footer className={styles.footer}>
            <TimeTravelControls />
            <PlanetPicker data={ephemerisData} selection={selection} />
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
