import { MathUtils, Quaternion, Vector3, type PerspectiveCamera } from 'three';
import { useExperienceStore, type ExperienceMode } from '@/store/experienceStore';
import { CAMERA_CONFIG, getCameraComposition, getCameraDistance, getBodyCameraFraming } from './cameraConfig';

const up = new Vector3(0, 1, 0);
const overview = new Vector3(0, 200, 500);
type Frame = NonNullable<ReturnType<typeof getBodyCameraFraming>>;
type Position = { x: number; y: number; z: number };

export const smootherstep = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
export const reducedMotion = () =>
  typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

function litDirection(position: Position, bodyId: string, mode: ExperienceMode) {
  // Heliocentric scene. Approach from the day side, leaving the terminator
  // visible. The solar phase is chosen by moving the camera, never the Sun.
  const direction = new Vector3(-position.x, 0, -position.z);
  if (direction.lengthSq() === 0) direction.z = 1;
  const phase = { atlas: 0.65, flight: 1.32, cinema: bodyId === '699' ? 0.78 : 1.06 };
  direction.normalize().applyAxisAngle(up, phase[mode]);
  // Saturn's pole tilts towards -Z. Avoid an edge-on view at arrival.
  direction.y = bodyId === '699' ? 0.41 + direction.z * 0.47 : -0.32;
  return direction.normalize();
}

interface Transition {
  start: number;
  duration: number;
  from: number;
  to: number;
  lift: number;
  direction: Vector3;
  rotation: Quaternion;
  fromX: number;
  fromY: number;
  x: number;
  y: number;
}

/** The pivot stays on the tracked body. An off-axis frustum composes it
 * around the HUD without fighting OrbitControls or desynchronising picking. */
export class CameraMotion {
  private request = useExperienceStore.getState();
  private transition: Transition | null = null;
  private rotation = new Quaternion();
  private manual = false;
  private aspect = 0;
  private portrait = false;
  private x = 0;
  private y = 0;
  private motionQuery = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)');

  interrupt = () => {
    this.transition = null;
    this.manual = true;
  };

  rescale(ratio: number) {
    if (this.transition) {
      this.transition.from *= ratio;
      this.transition.to *= ratio;
    }
  }

  private move(camera: PerspectiveCamera, distance: number, start: number, duration: number,
    direction?: Vector3, x = this.x, y = this.y, lift = 0) {
    const initial = camera.position.clone().normalize();
    if (!initial.lengthSq()) initial.z = 1;
    this.transition = {
      start, duration, lift, from: Math.max(camera.position.length(), CAMERA_CONFIG.MIN_FOCUS_OFFSET),
      to: distance, direction: initial, rotation: new Quaternion().setFromUnitVectors(initial, direction ?? initial),
      fromX: this.x, fromY: this.y, x, y,
    };
  }

  focus(camera: PerspectiveCamera, width: number, height: number, bodyId: string | undefined,
    position: Position, frame: Frame | null, start: number, duration: number, fallback?: number, travel = 0) {
    this.request = useExperienceStore.getState();
    this.manual = false;
    this.aspect = camera.aspect;
    this.portrait = width <= 850 && height > 540;
    if (!frame || !bodyId) {
      this.move(camera, fallback ?? overview.length(), start, duration,
        fallback ? undefined : overview.clone().normalize(), 0, 0);
      return;
    }
    const { mode } = this.request;
    const composition = getCameraComposition(mode, this.portrait);
    const distance = getCameraDistance(bodyId, frame.radius, frame.minDistance,
      mode, camera.aspect, camera.getEffectiveFOV(), this.portrait);
    this.move(camera, distance, start, duration, litDirection(position, bodyId, mode), composition.x, composition.y, travel * 1.5);
  }

  update(camera: PerspectiveCamera, width: number, height: number, delta: number,
    id: string | null, position: Position, frame: Frame | null, travelingUntil: number) {
    const now = performance.now();
    const request = useExperienceStore.getState();
    const reset = request.resetVersion !== this.request.resetVersion;
    const resized = this.aspect > 0 && (camera.aspect !== this.aspect || (width <= 850 && height > 540) !== this.portrait);
    const reduced = this.motionQuery && this.motionQuery.matches;
    if (reset || (id && (request.mode !== this.request.mode || (resized && !this.manual)))) {
      // Returning to the system restores a much larger Sun and resets the
      // origin immediately. Do not animate from the planet-scale distance.
      if (!id && camera.position.length() < overview.length() * 0.66) {
        camera.position.copy(overview).multiplyScalar(0.66);
      }
      this.focus(camera, width, height, id ?? undefined, position, id ? frame : null,
        now, Math.max(resized && !reset ? 300 : 1000, travelingUntil - now));
    } else if (request.zoomVersion !== this.request.zoomVersion) {
      const target = (this.transition?.to ?? camera.position.length()) / request.zoomFactor;
      this.interrupt();
      this.move(camera, MathUtils.clamp(target, frame?.minDistance ?? CAMERA_CONFIG.MIN_FOCUS_OFFSET,
        CAMERA_CONFIG.MAX_DISTANCE), now, 240);
    }
    this.request = request;

    const motion = this.transition;
    if (motion) {
      const progress = reduced || !motion.duration ? 1 : MathUtils.clamp((now - motion.start) / motion.duration, 0, 1);
      const t = smootherstep(progress);
      // Rise out of close-ups during long transfers so the sky stays populated.
      const lift = motion.lift > Math.max(motion.from, motion.to);
      const climbing = lift && progress < 0.28;
      const a = lift && !climbing ? motion.lift : motion.from;
      const b = climbing ? motion.lift : motion.to;
      const zoom = lift ? smootherstep(climbing ? progress / 0.28 : (progress - 0.28) / 0.72) : t;
      const distance = Math.exp(MathUtils.lerp(Math.log(a), Math.log(b), zoom));
      this.rotation.identity().slerp(motion.rotation, t);
      camera.position.copy(motion.direction).applyQuaternion(this.rotation).multiplyScalar(distance);
      this.project(camera, MathUtils.lerp(motion.fromX, motion.x, t), MathUtils.lerp(motion.fromY, motion.y, t));
      if (t === 1) this.transition = null;
    } else if (id && request.mode === 'flight' && !this.manual && !reduced) {
      camera.position.applyAxisAngle(up, Math.min(0.1, delta) * 0.025);
    } else if (!id && !travelingUntil) {
      this.project(camera, 0, 0);
    }
  }

  private project(camera: PerspectiveCamera, x: number, y: number) {
    if (x === this.x && y === this.y) return;
    this.x = x;
    this.y = y;
    if (x === 0 && y === 0) camera.clearViewOffset();
    else camera.setViewOffset(camera.aspect, 1, -x * camera.aspect, -y, camera.aspect, 1);
  }
}
