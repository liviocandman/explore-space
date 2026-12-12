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
    solarState.selectedPlanet = { bodyId: '399', englishName: 'Earth' };
  });

  it('can hide and restore all controls without changing perspective', () => {
    render(<HUD />);
    fireEvent.click(screen.getByRole('button', { name: 'Atlas' }));
    expect(document.getElementById('atlas-coordinates')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Grade' }));
    expect(useExperienceStore.getState().gridVisible).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Ocultar interface' }));
    expect(screen.queryByRole('navigation')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Mostrar interface' }));
    expect(screen.getByRole('button', { name: 'Atlas' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Voo' }));
    expect(document.getElementById('flight-altitude')).toBeInTheDocument();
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

  it('focuses planets in orbital order, skipping absent ephemerides', () => {
    const timestamp = '2050-01-02T00:00:00.000Z';
    clockRuntime.setTimeMs(Date.parse(timestamp));
    const data = ['699', '199', '399'].map((bodyId, i) => {
      const position = { x: 100_000 * (i + 1), y: 0, z: 0 };
      return { bodyId, name: bodyId, position, timestamp, trajectory: [{ timestamp, position }] };
    });
    render(<HUD ephemerisData={data} />);
    fireEvent.click(screen.getByRole('button', { name: 'Próximo planeta' }));
    expect(solarState.setSelectedPlanet).toHaveBeenCalledWith(expect.objectContaining({ bodyId: '699' }));
    expect(solarState.setTravelTarget).toHaveBeenCalledWith(data[0].position, expect.any(Number));
    fireEvent.click(screen.getByRole('button', { name: 'Planeta anterior' }));
    expect(solarState.setSelectedPlanet).toHaveBeenLastCalledWith(expect.objectContaining({ bodyId: '199' }));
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
    expect(screen.getByText('Sistema Solar', { selector: 'h1' })).toBeInTheDocument();

    solarState.selectedPlanet = { bodyId: '399', englishName: 'Earth' };
    rerender(<HUD />);
    fireEvent.click(screen.getByRole('button', { name: 'Detalhes de Terra' }));

    expect(screen.queryByText('Sistema Solar', { selector: 'h1' })).not.toBeInTheDocument();
    expect(screen.getByTestId('planet-info')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /mission/i })).not.toBeInTheDocument();
  });
});
