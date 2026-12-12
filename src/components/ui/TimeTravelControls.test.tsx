import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { TimeTravelControls } from './TimeTravelControls';

vi.mock('zustand/react/shallow', () => ({
  useShallow: <T,>(selector: T) => selector,
}));

// Mock the throttled display-time hook so ClockDisplay renders with a fixed date
// instead of requiring a live store or setInterval during tests.
vi.mock('@/hooks/useDisplayTime', () => ({
  useDisplayTime: () => new Date('2026-03-26T00:00:00.000Z'),
}));

const { solarState } = vi.hoisted(() => {
  return {
    solarState: {
      currentDate: '2026-03-26',
      currentTime: new Date('2026-03-26T00:00:00.000Z'),
      timeMultiplier: 60,
      isPlaying: false,
      togglePlaybackIntent: vi.fn(),
      stepByMsIntent: vi.fn(),
      jumpToDateUtcIntent: vi.fn(),
      resetToAnchorIntent: vi.fn(),
      setTimeMultiplier: vi.fn(),
    },
  };
});

vi.mock('@/store/solarStore', () => {
  const mock = vi.fn((selector) => (selector ? selector(solarState) : solarState));
  // @ts-expect-error Mocking the store object
  mock.getState = vi.fn(() => ({ currentTime: new Date('2026-03-26T00:00:00.000Z') }));
  return { useSolarStore: mock };
});



describe('TimeTravelControls', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('resets to the current browser time from the Now button', () => {
    render(<TimeTravelControls />);

    fireEvent.click(screen.getByRole('button', { name: 'Alterar data' }));
    fireEvent.click(screen.getByText('Agora'));

    expect(solarState.resetToAnchorIntent).toHaveBeenCalledWith();
  });

  it('labels the clock and date selector as UTC', () => {
    render(<TimeTravelControls />);
    expect(screen.getByText('2026-03-26 00:00 UTC')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Alterar data' }));
    expect(screen.getByLabelText('Data da simulação (UTC)')).toBeInTheDocument();
  });

  it('steps time backward with Back button', () => {
    render(<TimeTravelControls />);
    const backButton = screen.getByTitle('Voltar 15 min');
    fireEvent.click(backButton);

    expect(solarState.stepByMsIntent).toHaveBeenCalledWith(-900000);
  });

  it('steps time forward with Forward button', () => {
    render(<TimeTravelControls />);
    const forwardButton = screen.getByTitle('Avançar 15 min');
    fireEvent.click(forwardButton);

    expect(solarState.stepByMsIntent).toHaveBeenCalledWith(900000);
  });

  it('toggles playback when Play is clicked', () => {
    render(<TimeTravelControls />);

    const playButton = screen.getByRole('button', { name: 'Reproduzir' });
    fireEvent.click(playButton);

    expect(solarState.togglePlaybackIntent).toHaveBeenCalled();
  });

  it('jumps to a selected date', () => {
    render(<TimeTravelControls />);

    fireEvent.click(screen.getByRole('button', { name: 'Alterar data' }));
    fireEvent.change(screen.getByLabelText('Data da simulação (UTC)'), { target: { value: '2026-04-10' } });
    const jumpButton = screen.getByText('Ir');
    fireEvent.click(jumpButton);

    expect(solarState.jumpToDateUtcIntent).toHaveBeenCalledWith('2026-04-10');
  });

  it('updates playback speed from the selector', () => {
    render(<TimeTravelControls />);

    const select = screen.getByLabelText('Velocidade da simulação');
    fireEvent.change(select, { target: { value: '3600' } });

    expect(solarState.setTimeMultiplier).toHaveBeenCalledWith(3600);
  });

  it('can close the calendar without changing the time', () => {
    render(<TimeTravelControls />);
    fireEvent.click(screen.getByRole('button', { name: 'Alterar data' }));
    fireEvent.click(screen.getByRole('button', { name: 'Fechar calendário' }));
    expect(screen.queryByLabelText('Data da simulação (UTC)')).toBeNull();
    expect(solarState.jumpToDateUtcIntent).not.toHaveBeenCalled();
  });
});
