/** All simulation state is settled before controls and visible objects update. */
export const FRAME_PRIORITIES = {
  CLOCK: -3,
  ORIGIN: -2,
  CONTROLS: -1,
  // HUD projection runs at 0, after body positions and before rendering.
  BODIES: -0.5,
} as const;
