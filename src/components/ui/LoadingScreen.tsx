import type { LoadingProgress } from '@/hooks/useLoadingProgress';
import { MilkyWayBackdrop } from './MilkyWayBackdrop';
import styles from './LoadingScreen.module.css';

const stageMessages = {
  initializing: 'Preparing the 3D explorer...',
  fetching_data: 'Loading orbital data...',
  loading_textures: 'Loading planet textures...',
  ready: 'Ready!',
} satisfies Record<LoadingProgress['stage'], string>;

export function LoadingScreen({ progress }: { progress?: LoadingProgress }) {
  const stage = progress?.stage ?? 'initializing';
  const percentage = progress?.progress ?? undefined;

  return (
    <div className={styles.screen}>
      <MilkyWayBackdrop />
      <div className={styles.content}>
        <div className={styles.orbit} aria-hidden="true">
          <div className={styles.orbitingDot} />
        </div>
        <p className={styles.stage} role="status">{stageMessages[stage]}</p>
        <progress
          className="sr-only"
          aria-label={stage === 'loading_textures' ? 'Planet texture loading progress' : 'Explorer loading progress'}
          max={100}
          value={percentage}
        />
        <div className={styles.track} data-indeterminate={percentage === undefined} aria-hidden="true">
          <div
            className={styles.fill}
            style={percentage === undefined ? undefined : { width: `${percentage}%` }}
          />
        </div>
        <span className={styles.percentage} aria-hidden="true">
          {percentage === undefined ? null : `${percentage}%`}
        </span>
      </div>
    </div>
  );
}
