"use client";

import { useState, useEffect } from "react";
import dynamic from "next/dynamic";
import { PlanetInfo } from "./PlanetInfo";
import { useSolarStore } from "@/store/solarStore";
import { useUIStore } from "@/store/uiStore";
import { useShallow } from "zustand/react/shallow";
import { ChevronLeft, ChevronRight, Heart } from "lucide-react";
import { useFavorites } from "@/hooks/useFavorites";
import { TimeTravelControls } from "./TimeTravelControls";
import { useSelectedPlanet } from "@/hooks/useSelectedPlanet";
import { DEGRADED_EPHEMERIS_MESSAGE } from "@/lib/ephemerisStatus";

const AstronomerModal = dynamic(() => import("./AstronomerModal").then(mod => mod.AstronomerModal));
const AuthModal = dynamic(() => import("./AuthModal").then(mod => mod.AuthModal));
const FavoritesModal = dynamic(() => import("./FavoritesModal").then(mod => mod.FavoritesModal));

// --- Types ---

interface HUDProps {
  isFallback?: boolean;
}

// --- Hook for responsive detection ---

function useIsMobile(): boolean {
  const [isMobile, setIsMobile] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const checkMobile = () => setIsMobile(window.innerWidth < 768);

    checkMobile();
    window.addEventListener("resize", checkMobile);

    return () => window.removeEventListener("resize", checkMobile);
  }, []);

  return isMobile;
}

// --- Helpers ---

function getPlanetAccentClass(bodyId: string): string {
  const mapping: Record<string, string> = {
    "10": "border-sun shadow-sun/20",
    "199": "border-mercury shadow-mercury/20",
    "299": "border-venus shadow-venus/20",
    "399": "border-earth shadow-earth/20",
    "499": "border-mars shadow-mars/20",
    "599": "border-jupiter shadow-jupiter/20",
    "699": "border-saturn shadow-saturn/20",
    "799": "border-uranus shadow-uranus/20",
    "899": "border-neptune shadow-neptune/20",
  };
  return mapping[bodyId] || "border-white/20 shadow-white/10";
}

function SelectedPlanetDetails({ onAskAstronomer }: { onAskAstronomer: () => void }) {
  const { planet, earthPosition, staleSampleAt, isBarycentric } = useSelectedPlanet();
  return (
    <>
      {staleSampleAt && (
        <div role="status" className="rounded-lg border border-amber-500/25 bg-amber-500/10 p-3 text-xs leading-relaxed text-amber-100">
          A cena mantém a última amostra disponível de {new Date(staleSampleAt).toLocaleString('pt-BR', { timeZone: 'UTC', timeZoneName: 'short' })} enquanto aguarda dados para o instante atual.
        </div>
      )}
      {isBarycentric && (
        <div role="status" className="rounded-lg border border-amber-500/25 bg-amber-500/10 p-3 text-xs leading-relaxed text-amber-100">
          A posição exibida usa o baricentro do sistema como aproximação.
        </div>
      )}

      <PlanetInfo
        planet={planet}
        earthPosition={earthPosition}
        onAskAstronomer={onAskAstronomer}
      />
    </>
  );
}

// --- Component ---

export function HUD({
  isFallback = false,
}: HUDProps) {
  const isMobile = useIsMobile();
  
  const { selectedPlanet, viewMode, toggleViewMode } = useSolarStore(
    useShallow((state) => ({
      selectedPlanet: state.selectedPlanet,
      viewMode: state.viewMode,
      toggleViewMode: state.toggleViewMode,
    }))
  );

  const openFavorites = useUIStore((state) => state.openFavorites);
  const { data: favorites = [] } = useFavorites();
  const isAuthOpen = useUIStore(state => state.isAuthModalOpen);
  const isFavoritesOpen = useUIStore(state => state.isFavoritesOpen);
  // Keep an opened chat mounted so an in-flight reply survives closing the drawer.
  const [astronomerState, setAstronomerState] = useState<"unopened" | "open" | "closed">("unopened");
  // Start expanded if a planet is already selected, otherwise collapsed
  const [isExpanded, setIsExpanded] = useState(() => !!selectedPlanet);
  const [isMinimized, setIsMinimized] = useState(false);

  const toggleExpand = () => {
    setIsExpanded(!isExpanded);
  };

  // Always reopen the desktop drawer when a different planet is selected.
  useEffect(() => {
    if (!isMobile && selectedPlanet?.bodyId) {
      const timeoutId = setTimeout(() => {
        setIsMinimized(false);
      }, 0);

      return () => clearTimeout(timeoutId);
    }
  }, [isMobile, selectedPlanet?.bodyId]);

  const accentClass = selectedPlanet
    ? getPlanetAccentClass(selectedPlanet.bodyId)
    : "border-white/10 shadow-black/40";

  const hudContent = (
    <div className="space-y-6 pt-2">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <button
            onClick={openFavorites}
            className="relative p-2 bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 rounded-md transition-colors group"
            title="Favoritos"
          >
            <Heart className={`h-4 w-4 ${favorites.length > 0 ? 'text-red-500 fill-red-500' : 'text-zinc-400'}`} />
            {favorites.length > 0 && (
              <span className="absolute -top-1 -right-1 flex h-3 w-3 items-center justify-center rounded-full bg-red-500 text-[8px] font-bold text-white">
                {favorites.length}
              </span>
            )}
          </button>

          <button
            onClick={toggleViewMode}
            className="inline-flex items-center gap-1 px-2 py-1 bg-blue-500/10 hover:bg-blue-500/20 border border-blue-500/30 rounded-md text-[10px] font-bold text-blue-400 uppercase transition-colors"
            title={
              viewMode === "didactic"
                ? "Switch to realistic scale"
                : "Switch to didactic scale"
            }
          >
            <span>{viewMode === "didactic" ? "📐" : "🔭"}</span>
            <span>
              {viewMode === "didactic" ? "Didactic" : "Realistic"}
            </span>
          </button>
        </div>
        {isFallback && isMobile && (
          <div className="inline-flex items-center gap-1.5 px-2 py-1 bg-yellow-500/10 border border-yellow-500/20 rounded-md text-[10px] font-bold text-yellow-500 uppercase">
            <span>⚠️</span>
            <span>Dados degradados</span>
          </div>
        )}
      </div>

      {isFallback && (
        <div role="status" className="rounded-lg border border-yellow-500/20 bg-yellow-500/10 p-3 text-xs leading-relaxed text-yellow-200">
          {DEGRADED_EPHEMERIS_MESSAGE}
        </div>
      )}

      {selectedPlanet ? (
        <SelectedPlanetDetails onAskAstronomer={() => setAstronomerState("open")} />
      ) : <PlanetInfo planet={null} />}
    </div>
  );

  const modals = (
    <>
      {astronomerState !== "unopened" && (
        <AstronomerModal
          isOpen={astronomerState === "open"}
          onClose={() => setAstronomerState("closed")}
          planet={selectedPlanet}
        />
      )}
      {isAuthOpen && <AuthModal />}
      {isFavoritesOpen && <FavoritesModal />}
    </>
  );

  if (isMobile) {
    return (
      <>
        <div
          className={`fixed bottom-0 left-0 right-0 glass-panel rounded-t-2xl z-[100] transition-all duration-500 ease-in-out hardware-accel ${accentClass}`}
          style={{ 
            height: isExpanded ? "55vh" : "max(64px, calc(64px + env(safe-area-inset-bottom)))",
            paddingBottom: isExpanded ? "env(safe-area-inset-bottom)" : "0"
          }}
          onPointerDown={(e) => e.stopPropagation()}
          onPointerMove={(e) => e.stopPropagation()}
          onPointerUp={(e) => e.stopPropagation()}
          onWheel={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          onTouchMove={(e) => e.stopPropagation()}
        >
          {/* Drag handle area */}
          <div
            className="w-full h-8 flex items-center justify-center cursor-pointer"
            onClick={toggleExpand}
          >
            <div className="w-10 h-1 bg-white/30 rounded-full" />
          </div>

          {/* Collapsed preview */}
          {!isExpanded && (
            <div
              className="px-6 pb-4 flex items-center justify-between cursor-pointer"
              onClick={toggleExpand}
            >
              <span className="font-semibold text-lg tracking-tight">
                {selectedPlanet ? selectedPlanet.englishName : "Explore Space"}
              </span>
              <span className="text-xs font-medium text-white/50 uppercase tracking-widest">
                {isFallback ? "⚠️ Dados degradados" : "Tap to explore"}
              </span>
            </div>
          )}

          {/* Expanded content */}
          <div
            className={`px-6 pb-8 overflow-y-auto h-[calc(55vh-32px)] transition-opacity duration-300 ${isExpanded ? "opacity-100" : "opacity-0 pointer-events-none"}`}
          >
            {hudContent}
          </div>
        </div>
        <TimeTravelControls />
        {modals}
      </>
    );
  }

  // Desktop sidebar
  return (
    <>
      <div
        style={{
          transform: isMinimized ? "translateX(calc(100% - 48px))" : undefined,
          opacity: selectedPlanet ? 1 : 0.95,
        }}
        className={`motion-safe:transition-[transform,opacity] motion-safe:duration-300 motion-safe:ease-out fixed top-4 right-0 bottom-4 w-80 glass-panel rounded-l-2xl z-100 flex flex-col overflow-hidden hardware-accel border-l-2 ${accentClass}`}
      >
        {/* Left control tab for the desktop drawer */}
        <button
          onClick={() => setIsMinimized((prev) => !prev)}
          className="absolute left-0 top-1/2 z-[110] -translate-y-1/2 flex h-12 w-9 items-center justify-center rounded-r-xl border border-white/20 border-l-0 bg-black/55 backdrop-blur-xl text-white/80 transition-colors hover:bg-black/70 hover:text-white"
          title={isMinimized ? "Show panel" : "Hide panel"}
          aria-label={isMinimized ? "Show panel" : "Hide panel"}
        >
          {isMinimized ? <ChevronLeft size={18} /> : <ChevronRight size={18} />}
        </button>

        {/* Header */}
        <div className="p-6 pb-4 border-b border-white/10 flex items-center justify-between">
          <h1 className="text-sm font-bold text-white/70 tracking-[0.15em] uppercase">
            Explore Space
          </h1>
          <div className="flex items-center gap-1.5">
            {/* Favorites Toggle */}
            <button
              onClick={openFavorites}
              className="relative p-1.5 bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 rounded-md transition-colors group"
              title="Favoritos"
            >
              <Heart className={`h-3.5 w-3.5 ${favorites.length > 0 ? 'text-red-500 fill-red-500' : 'text-zinc-400'}`} />
              {favorites.length > 0 && (
                <span className="absolute -top-1 -right-1 flex h-3 w-3 items-center justify-center rounded-full bg-red-500 text-[8px] font-bold text-white animate-in zoom-in-50 duration-300">
                  {favorites.length}
                </span>
              )}
            </button>

            {/* Scale Toggle Button */}
            <button
              onClick={toggleViewMode}
              className="inline-flex items-center gap-1 px-2 py-1 bg-blue-500/10 hover:bg-blue-500/20 border border-blue-500/30 rounded-md text-[10px] font-bold text-blue-400 uppercase transition-colors"
              title={
                viewMode === "didactic"
                  ? "Switch to realistic scale"
                  : "Switch to didactic scale"
              }
            >
              <span>{viewMode === "didactic" ? "📐" : "🔭"}</span>
              <span>{viewMode === "didactic" ? "Didactic" : "Realistic"}</span>
            </button>
            {isFallback && (
              <div className="inline-flex items-center gap-1.5 px-2 py-1 bg-yellow-500/10 border border-yellow-500/20 rounded-md text-[10px] font-bold text-yellow-500 uppercase">
                <span>⚠️</span>
                <span>Dados degradados</span>
              </div>
            )}
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 p-6 overflow-y-auto scrollbar-hide">
          {hudContent}
        </div>

        {/* Decorative footer element */}
        <div className="h-1 w-full bg-gradient-to-r from-transparent via-white/5 to-transparent opacity-50" />
      </div>
      <TimeTravelControls />
      {modals}
    </>
  );
}
