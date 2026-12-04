import Link from 'next/link';
import { MilkyWayBackdrop } from '@/components/ui/MilkyWayBackdrop';
import { ExploreLinkLabel } from './ExploreLinkLabel';
import styles from './page.module.css';

export default function Home() {
  return (
    <main className={styles.hero}>
      <MilkyWayBackdrop />
      <div className={styles.container}>
        <h1 className={styles.title}>Explore Space</h1>
        <p className={styles.description}>
          Explore the Solar System in 3D and see how the planets’ positions change over time.
        </p>
        <Link className={styles.exploreLink} href="/explore" prefetch={false}>
          <ExploreLinkLabel />
          <span aria-hidden="true">→</span>
        </Link>
      </div>
    </main>
  );
}
