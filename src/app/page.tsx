import Image from 'next/image';
import Link from 'next/link';
import { ExploreLinkLabel } from './ExploreLinkLabel';
import styles from './page.module.css';

export default function Home() {
  return (
    <main className={styles.hero}>
      <picture className={styles.backdrop}>
        <source
          media="(width < 48rem)"
          srcSet="/home/milky-way-mobile.webp"
          width={396}
          height={1024}
        />
        <Image
          src="/home/milky-way.webp"
          alt=""
          width={1536}
          height={1024}
          loading="eager"
          fetchPriority="high"
          unoptimized
        />
      </picture>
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
