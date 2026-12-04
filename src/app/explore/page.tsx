import type { Metadata } from 'next';
import { HomePage } from '../HomePage';

export const metadata: Metadata = {
  title: 'SSE3D | Solar System Explorer',
  description: 'Explore the Solar System in a real-time 3D simulator based on NASA orbital data.',
};

export default function ExplorePage() {
  return <HomePage initialFullOrbits={[]} initialTrajectoryData={[]} />;
}
