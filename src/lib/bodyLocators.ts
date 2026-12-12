import { MathUtils, type PerspectiveCamera, type Vector3 } from 'three';

export interface ScreenBody {
  id: string;
  x: number;
  y: number;
  radius: number;
  depth: number;
  parentId?: string;
}

// CSS pixels, independent of device pixel ratio and the scene's quality tier.
export function projectBody(point: Vector3, radius: number, camera: PerspectiveCamera,
  width: number, height: number, out: ScreenBody) {
  point.applyMatrix4(camera.matrixWorldInverse);
  const depth = -point.z;
  if (depth < camera.near || depth > camera.far) return false;
  const pixelsPerUnit = camera.projectionMatrix.elements[5] * height / (2 * depth);
  out.depth = depth;
  out.x = width / 2 + point.x * pixelsPerUnit;
  out.y = height / 2 - point.y * pixelsPerUnit;
  out.radius = radius * pixelsPerUnit;
  return true;
}

export const innerPlanets = new Set(['199', '299', '399', '499']);
const separation = (a: ScreenBody, b: ScreenBody) => Math.hypot(a.x - b.x, a.y - b.y);

export function shouldGroup(bodies: ScreenBody[], sun: ScreenBody, selected?: string) {
  if (selected && innerPlanets.has(selected)) return false;
  const inner = bodies.filter(body => innerPlanets.has(body.id));
  return inner.length > 1 && inner.every(body => separation(body, sun) < 36)
    && inner.some((a, i) => inner.slice(i + 1).some(b => separation(a, b) < 20));
}

export function markerOpacity(body: ScreenBody, bodies: ScreenBody[]) {
  // An occulted moon or a planet behind the Sun shouldn't shine through it.
  if (bodies.some(other => other.depth < body.depth && separation(other, body) < other.radius)) return 0;
  if (body.parentId) {
    const parent = bodies.find(other => other.id === body.parentId);
    if (!parent) return 0;
    const gap = separation(body, parent) - parent.radius;
    return MathUtils.smoothstep(gap, 12, 28) * (1 - MathUtils.smoothstep(body.radius, 2, 6));
  }
  return 1 - MathUtils.smoothstep(body.radius, 3, 10);
}

export interface Bounds { left: number; right: number; top: number; bottom: number }

export function placeName(body: ScreenBody, textWidth: number, width: number, height: number,
  occupied: Bounds[]) {
  const gap = 20;
  const half = textWidth / 2;
  const positions = [[gap, 0], [-gap - textWidth, 0], [-half, -26], [-half, 26]];
  // The inner group may sit between Jupiter and the mobile zoom controls.
  if (body.id === '10') positions.push([-half, 40], [-half, -40]);
  for (const [dx, dy] of positions) {
    const left = body.x + dx - 4, right = left + textWidth + 8;
    const top = body.y + dy - 10, bottom = top + 20;
    if (left < 6 || right > width - 6 || top < 6 || bottom > height - 6) continue;
    if (occupied.some(b => b.left < right && b.right > left && b.top < bottom && b.bottom > top)) continue;
    occupied.push({ left, right, top, bottom });
    return { dx, dy };
  }
}
