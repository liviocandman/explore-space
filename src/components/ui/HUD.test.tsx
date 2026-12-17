import { describe, it, expect, vi, beforeEach } from 'vitest';

// Hoist safety for Next.js 15+ internal config checks
vi.mock('next/config', () => ({
  default: () => ({ publicRuntimeConfig: {}, serverRuntimeConfig: {} }),
  getConfig: () => ({ publicRuntimeConfig: {}, serverRuntimeConfig: {} }),
}));
// @ts-expect-error - Global config is not defined in standard Node/TS typings
global.config = global.config || {};


import { render, screen, fireEvent } from '@testing-library/react';
import { clockRuntime } from '@/lib/time/clockRuntime';
import type { EphemerisTrajectory } from '@/lib/types';
import { buildTrajectorySegments, type TrajectorySegment } from '@/lib/trajectoryEngine';
import { useExperienceStore } from '@/store/experienceStore';
import { HUD } from './HUD';

vi.mock('zustand/react/shallow', () => ({
  useShallow: <T,>(selector: T) => selector,
}));

// Setup hoisted mocks
const { solarState } = vi.hoisted(() => {
  return {
    solarState: {
      selectedPlanet: { bodyId: '399', englishName: 'Earth' } as { bodyId: string; englishName: string; name?: string } | null,
      currentDate: '2026-03-26',
      currentTime: new Date('2026-03-26T00:00:00.000Z'),
      masterTrajectorySegments: {} as Record<string, TrajectorySegment[]>,
      baseTrajectorySegments: {},
      fallbackStaticBodies: {} as Record<string, EphemerisTrajectory>,
      viewMode: 'didactic' as const,
      isPlaying: false,
      toggleViewMode: vi.fn(),
      setIsPlaying: vi.fn(),
      setCurrentDate: vi.fn(),
      setSelectedPlanet: vi.fn(),
      setTravelTarget: vi.fn(),
      resetTravel: vi.fn(),
      setViewMode: vi.fn(),
      advanceTime: vi.fn(),
    },
  };
});

vi.mock('@/store/solarStore', () => {
  const mock = vi.fn((selector) => selector ? selector(solarState) : solarState);
  // @ts-expect-error - Mocking the store object
  mock.getState = vi.fn(() => solarState);
  return { useSolarStore: mock };
});

const mockUIState = {
  isFavoritesOpen: false,
  isAuthModalOpen: false,
  openFavorites: vi.fn(),
};

vi.mock('@/store/uiStore', () => ({
  useUIStore: (selector?: (state: typeof mockUIState) => unknown) =>
    selector ? selector(mockUIState) : mockUIState,
}));

vi.mock('@/hooks/useFavorites', () => ({
  useFavorites: () => ({
    favorites: [],
    addFavorite: vi.fn(),
    removeFavorite: vi.fn(),
    isFavorite: () => false,
  }),
}));

// Mock sub-components
vi.mock('./PlanetInfo', () => ({
  PlanetInfo: ({ onAskAstronomer }: { onAskAstronomer?: () => void }) => (
    <button data-testid="planet-info" onClick={onAskAstronomer}>Ask astronomer</button>
  ),
}));

vi.mock('./AstronomerModal', () => ({ AstronomerModal: () => <div data-testid="astronomer-modal" /> }));
vi.mock('./AuthModal', () => ({ AuthModal: () => <div data-testid="auth-modal" /> }));
vi.mock('./FavoritesModal', () => ({ FavoritesModal: () => <div data-testid="favorites-modal" /> }));



describe('HUD', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useExperienceStore.setState(useExperienceStore.getInitialState());
    window.innerWidth = 1024;
    mockUIState.isFavoritesOpen = false;
    mockUIState.isAuthModalOpen = false;
    solarState.masterTrajectorySegments = {};
    solarState.fallbackStaticBodies = {};
    solarState.selectedPlanet = { bodyId: '399', englishName: 'Earth' };
  });

  it('offers manual reconnection only while degraded and recovery is exhausted', () => {
    const onRetry = vi.fn();
    const { rerender } = render(<HUD isFallback />);
    expect(screen.queryByRole('button', { name: 'Reconectar' })).toBeNull();
    rerender(<HUD isFallback onRetry={onRetry} />);
    fireEvent.click(screen.getByRole('button', { name: 'Reconectar' }));
    expect(onRetry).toHaveBeenCalledOnce();
    rerender(<HUD onRetry={onRetry} />);
    expect(screen.queryByRole('button', { name: 'Reconectar' })).toBeNull();
  });

  it('toggles orbit guides and hides the HUD without switching perspectives', () => {
    render(<HUD />);
    expect(screen.queryByRole('button', { name: /Cinema|Atlas|Voo|Próximo planeta/ })).toBeNull();
    const names = screen.getByRole('button', { name: 'Nomes' });
    expect(names).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(names);
    expect(useExperienceStore.getState().namesVisible).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Órbitas' }));
    expect(useExperienceStore.getState().orbitsVisible).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Ocultar interface' }));
    expect(screen.queryByRole('button', { name: 'Órbitas' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Mostrar interface' }));
    expect(screen.getByRole('button', { name: 'Órbitas' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'Nomes' })).toHaveAttribute('aria-pressed', 'true');
    expect(solarState.toggleViewMode).not.toHaveBeenCalled();
  });

  it('mounts each optional dialog only after its first open request', async () => {
    const { rerender } = render(<HUD />);
    expect(screen.queryByTestId('favorites-modal')).toBeNull();
    expect(screen.queryByTestId('auth-modal')).toBeNull();
    expect(screen.queryByTestId('astronomer-modal')).toBeNull();

    mockUIState.isFavoritesOpen = true;
    rerender(<HUD />);
    expect(await screen.findByTestId('favorites-modal')).toBeInTheDocument();

    mockUIState.isFavoritesOpen = false;
    mockUIState.isAuthModalOpen = true;
    rerender(<HUD />);
    expect(await screen.findByTestId('auth-modal')).toBeInTheDocument();
    expect(screen.queryByTestId('favorites-modal')).toBeNull();

    mockUIState.isAuthModalOpen = false;
    rerender(<HUD />);
    fireEvent.click(screen.getByRole('button', { name: 'Detalhes de Terra' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ask astronomer' }));
    expect(await screen.findByTestId('astronomer-modal')).toBeInTheDocument();
  });

  it('shows the selected body and opens its details on request', () => {
    render(<HUD />);
    expect(screen.getByRole('heading', { name: 'Terra' })).toBeInTheDocument();
    expect(screen.queryByTestId('planet-info')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Detalhes de Terra' }));
    expect(screen.getByTestId('planet-info')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Fechar detalhes' }));
    expect(screen.queryByTestId('planet-info')).toBeNull();
  });

  it.each([390, 1024])('shows the degraded data notice and clears it after recovery at width %i', (width) => {
    window.innerWidth = width;
    const { rerender } = render(<HUD isFallback />);
    expect(screen.getByRole('status')).toHaveTextContent(
      'Algumas posições são calculadas pelo baricentro do sistema ou usam dados de referência de outra data.',
    );
    expect(screen.getAllByText(/Dados degradados/).length).toBeGreaterThan(0);
    expect(screen.queryByText('Offline')).not.toBeInTheDocument();
    rerender(<HUD isFallback={false} />);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.queryByText(/Dados degradados/)).not.toBeInTheDocument();
  });

  it('labels the active barycentric sample even when the initial ephemeris is nominal', () => {
    const timestamp = '2050-01-02T00:00:00.000Z';
    clockRuntime.setTimeMs(Date.parse(timestamp));
    solarState.selectedPlanet = { bodyId: '599', name: 'Júpiter', englishName: 'Jupiter' };
    const trajectory = [{ timestamp, position: { x: 750_000_000, y: 0, z: 0 } }];
    solarState.masterTrajectorySegments = { '599': buildTrajectorySegments(trajectory, '599', 'system_barycenter') };

    const { rerender } = render(<HUD />);
    expect(screen.getByRole('status')).toHaveTextContent('A posição exibida usa o baricentro do sistema como aproximação.');

    solarState.masterTrajectorySegments = { '599': buildTrajectorySegments(trajectory, '599') };
    rerender(<HUD />);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('only travels after an explicit request from the selection panel', () => {
    const timestamp = '2050-01-02T00:00:00.000Z';
    clockRuntime.setTimeMs(Date.parse(timestamp));
    const position = { x: 100_000, y: 0, z: 0 };
    solarState.masterTrajectorySegments = { '399': buildTrajectorySegments([{ timestamp, position }], '399') };
    render(<HUD />);
    expect(solarState.setTravelTarget).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Viajar' }));
    expect(solarState.setTravelTarget).toHaveBeenCalledWith(position, expect.any(Number));
  });

  it('travels to static fallback planet positions from the HUD when degraded', () => {
    const position = { x: 16_273_743.4, y: -9_375, z: -146_338_433.3 };
    solarState.fallbackStaticBodies = {
      '399': { timestamp: '2026-12-16T00:00:00Z', position },
    };
    render(<HUD isFallback />);
    fireEvent.click(screen.getByRole('button', { name: 'Viajar' }));
    expect(solarState.setTravelTarget).toHaveBeenCalledWith(position, expect.any(Number));
  });

  it('renders the selection after a change and keeps zoom independent', () => {
    const { rerender } = render(<HUD />);
    solarState.selectedPlanet = { bodyId: '499', englishName: 'Mars' };
    rerender(<HUD />);
    expect(screen.getByRole('heading', { name: 'Marte' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Aproximar' }));
    expect(useExperienceStore.getState().zoomFactor).toBeGreaterThan(1);
    expect(solarState.setSelectedPlanet).not.toHaveBeenCalled();
  });

  it('expands the mobile panel from the planetary preview without mission controls', () => {
    window.innerWidth = 390;
    solarState.selectedPlanet = null;
    const { rerender } = render(<HUD />);
    expect(screen.queryByRole('heading')).toBeNull();

    solarState.selectedPlanet = { bodyId: '399', englishName: 'Earth' };
    rerender(<HUD />);
    fireEvent.click(screen.getByRole('button', { name: 'Detalhes de Terra' }));

    expect(screen.queryByText('Sistema Solar', { selector: 'h1' })).not.toBeInTheDocument();
    expect(screen.getByTestId('planet-info')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /mission/i })).not.toBeInTheDocument();
  });
});
