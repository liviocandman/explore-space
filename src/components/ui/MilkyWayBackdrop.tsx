import Image from 'next/image';
import styles from './MilkyWayBackdrop.module.css';

export function MilkyWayBackdrop() {
  return (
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
  );
}
