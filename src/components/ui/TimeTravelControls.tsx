'use client';

import { useState } from 'react';
import { CalendarDays, FastForward, Pause, Play, Rewind, RotateCcw, X } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useDisplayTime } from '@/hooks/useDisplayTime';
import { useSolarStore } from '@/store/solarStore';
import styles from './HUD.module.css';

const speeds = [
  [60, '1 min/s'], [600, '10 min/s'], [3600, '1 h/s'], [21600, '6 h/s'], [86400, '1 dia/s'],
] as const;

// Only the timestamp needs updates while simulation time is running.
function ClockDisplay() {
  const iso = useDisplayTime(500).toISOString();
  return <time dateTime={iso}>{iso.slice(0, 16).replace('T', ' ')} UTC</time>;
}

export function TimeTravelControls() {
  const {
    currentDate, isPlaying, timeMultiplier, togglePlaybackIntent, stepByMsIntent,
    jumpToDateUtcIntent, resetToAnchorIntent, setTimeMultiplier,
  } = useSolarStore(useShallow(s => ({
    currentDate: s.currentDate,
    isPlaying: s.isPlaying,
    timeMultiplier: s.timeMultiplier,
    togglePlaybackIntent: s.togglePlaybackIntent,
    stepByMsIntent: s.stepByMsIntent,
    jumpToDateUtcIntent: s.jumpToDateUtcIntent,
    resetToAnchorIntent: s.resetToAnchorIntent,
    setTimeMultiplier: s.setTimeMultiplier,
  })));
  const [editing, setEditing] = useState(false);
  const playbackLabel = isPlaying ? 'Pausar' : 'Reproduzir';

  return (
    <>
      <div className={styles.playback}>
        <button title={playbackLabel} aria-label={playbackLabel} onClick={() => togglePlaybackIntent()}>
          {isPlaying ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
        </button>
        <select
          aria-label="Velocidade da simulação"
          value={timeMultiplier}
          onChange={e => setTimeMultiplier(Number(e.target.value))}
        >
          {speeds.map(([speed, label]) => <option key={speed} value={speed}>{label}</option>)}
        </select>
      </div>

      <div className={styles.clock} onKeyDown={e => { if (e.key === 'Escape') setEditing(false); }}>
        <button title="Voltar 15 min" aria-label="Voltar 15 min" onClick={() => stepByMsIntent(-900000)}>
          <Rewind />
        </button>
        <button
          onClick={() => setEditing(!editing)} aria-expanded={editing}
          title="Alterar data" aria-label="Alterar data"
        >
          <CalendarDays />
          <ClockDisplay />
        </button>
        <button title="Avançar 15 min" aria-label="Avançar 15 min" onClick={() => stepByMsIntent(900000)}>
          <FastForward />
        </button>

        {editing && (
          <form className={styles.calendar} onSubmit={e => {
            e.preventDefault();
            const date = new FormData(e.currentTarget).get('simulationDate');
            if (typeof date === 'string') jumpToDateUtcIntent(date);
            setEditing(false);
          }}>
            <label htmlFor="simulation-date">Data da simulação (UTC)</label>
            <button type="button" aria-label="Fechar calendário" onClick={() => setEditing(false)}><X /></button>
            <input id="simulation-date" name="simulationDate" type="date" defaultValue={currentDate} required />
            <button type="submit">Ir</button>
            <button type="button" onClick={() => {
              resetToAnchorIntent();
              setEditing(false);
            }}><RotateCcw /> Agora</button>
          </form>
        )}
      </div>
    </>
  );
}
