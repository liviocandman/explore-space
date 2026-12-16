import type { Metadata } from 'next';
import fallbackOrbits from '@/lib/fallback_orbits.json';
import type { EphemerisData } from '@/lib/types';
import { HomePage } from '../HomePage';

export const metadata: Metadata = {
  description: 'Explore the Solar System in a real-time 3D simulator based on NASA orbital data.',
};

export default function ExplorePage() {
  return (
    <HomePage
      initialFullOrbits={fallbackOrbits.data as EphemerisData[]}
      initialTrajectoryData={[]}
    />
  );
}
