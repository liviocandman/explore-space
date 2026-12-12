'use client';

import { createContext, useContext, useLayoutEffect, useState, type ReactNode, type RefObject } from 'react';
import { useFrame } from '@react-three/fiber';
import { PerspectiveCamera, Vector3, type Mesh } from 'three';
import { AU_TO_UNIT } from '@/lib/scales';
import { PLANET_CONFIG } from '@/lib/textureConfig';
import { innerPlanets, markerOpacity, placeName, projectBody, shouldGroup, type Bounds, type ScreenBody } from '@/lib/bodyLocators';
import { useSolarStore } from '@/store/solarStore';
import { useExperienceStore } from '@/store/experienceStore';
import styles from './BodyLocators.module.css';

interface Body extends ScreenBody {
  surface: Mesh;
  hitbox?: Mesh | null;
  alpha: number;
}

const Bodies = createContext<Map<string, Body> | null>(null);

export function useLocator(id: string, surface: RefObject<Mesh | null>, hitbox?: RefObject<Mesh | null>, parentId?: string) {
  const bodies = useContext(Bodies);
  useLayoutEffect(() => {
    if (!bodies || !surface.current) return;
    bodies.set(id, { id, surface: surface.current, hitbox: hitbox?.current, parentId,
      x: 0, y: 0, radius: 0, depth: 0, alpha: 0 });
    return () => { bodies.delete(id); };
  }, [bodies, id, surface, hitbox, parentId]);
}

export type LocatorNodes = Map<string, HTMLElement>;


export function LocatorOverlay({ nodes }: { nodes: LocatorNodes }) {
  const visible = useExperienceStore(s => s.hudVisible);
  const bind = (id: string) => (node: HTMLElement | null) => {
    if (node) nodes.set(id, node);
    else nodes.delete(id);
  };
  return (
    <div className={styles.layer} hidden={!visible}>
      {Object.values(PLANET_CONFIG).map(({ bodyId, name, fallbackColor, bodyClass }) => (
        <div key={bodyId} hidden ref={bind(bodyId)} data-body={bodyId} aria-hidden
          className={bodyClass === 'MOON' ? styles.moon : styles.planet} style={{ color: fallbackColor }}>
          <span>{name}</span>
        </div>
      ))}
      <button hidden ref={bind('group')} className={styles.group} aria-label="Aproximar planetas internos"
        title="Aproximar planetas internos"
        onWheel={event => {
          if (event.deltaY) useExperienceStore.getState().zoomBy(event.deltaY < 0 ? 1.22 : 1 / 1.22);
        }}
        onClick={event => {
          useExperienceStore.getState().zoomBy(Number(event.currentTarget.dataset.zoom));
        }}>
        <span>Planetas internos</span>
      </button>
    </div>
  );
}

// The overlay follows the same meshes as the raycaster, including any rebasing
// of the floating origin. No ephemeris resampling or React updates per frame.
export function BodyLocators({ nodes, children }: { nodes: LocatorNodes; children: ReactNode }) {
  const [bodies] = useState(() => new Map<string, Body>());
  const [position] = useState(() => new Vector3());
  useFrame(({ camera, size: { width, height } }) => {
    if (!(camera instanceof PerspectiveCamera) || !height) return;
    camera.updateMatrixWorld();
    const { hudVisible, namesVisible } = useExperienceStore.getState();
    const { selectedPlanet, hoveredPlanetId, cameraFocusBodyId } = useSolarStore.getState();
    const selected = selectedPlanet?.bodyId;
    const projected: Body[] = [];
    for (const body of bodies.values()) {
      const { surface, hitbox } = body;
      const radius = surface.scale.x;
      if (radius <= 0 || !surface.visible || !surface.parent?.visible) continue;
      surface.getWorldPosition(position);
      if (!projectBody(position, radius, camera, width, height, body)) {
        if (hitbox) hitbox.visible = false;
        continue;
      }
      projected.push(body);
      if (hitbox) {
        const minPx = width < 750 ? 17 : 11;
        hitbox.scale.setScalar(radius * Math.max(1.15, minPx / body.radius));
      }
    }

    const sun = projected.find(b => b.id === '10');
    const grouped = hudVisible && sun && cameraFocusBodyId === '10' && shouldGroup(projected, sun, selected);
    const shown = new Map<string, Body>();
    const occupied: Bounds[] = [
      { left: 0, top: 0, right: width, bottom: height < 550 ? 48 : 66 },
      { left: 0, top: height - (width < 750 ? 112 : 76), right: width, bottom: height },
      { left: width - (width < 750 ? 50 : width * 0.04 + 44), top: height / 2 - 100, right: width, bottom: height / 2 + 100 },
    ];
    for (const body of projected) {
      const { id, x, y, radius, hitbox } = body;
      body.alpha = markerOpacity(body, projected);
      const merged = grouped && innerPlanets.has(id);
      if (hitbox) hitbox.visible = !merged && (body.alpha > 0 || radius >= 2);
      if (!hudVisible || merged || x < 0 || y < 0 || x > width || y > height) continue;
      const padding = Math.max(radius, 14);
      occupied.push({ left: x - padding, right: x + padding, top: y - padding, bottom: y + padding });
      if (body.alpha > 0) shown.set(grouped && id === '10' ? 'group' : id, body);
    }

    for (const [id, node] of nodes) {
      const body = shown.get(id);
      if (!body) {
        if (!node.hidden) node.setAttribute('hidden', '');
        continue;
      }
      if (id === 'group') {
        const auPixels = AU_TO_UNIT * camera.projectionMatrix.elements[5] * height / (2 * body.depth);
        const factor = String(Math.min(width, height) * 0.25 / auPixels);
        if (node.dataset.zoom !== factor) node.setAttribute('data-zoom', factor);
      }
      updateMarker(node, body, id === hoveredPlanetId || id === selected, namesVisible, width, height, occupied);
    }
  });

  return <Bodies.Provider value={bodies}>{children}</Bodies.Provider>;
}

function updateMarker(node: HTMLElement, body: Body, active: boolean, namesVisible: boolean,
  width: number, height: number, occupied: Bounds[]) {
  if (node.hidden) node.hidden = false;
  node.style.transform = `translate3d(${body.x}px, ${body.y}px, 0)`;
  node.style.opacity = String(body.alpha);
  node.classList.toggle(styles.active, active);

  const label = node.firstElementChild as HTMLElement;
  const textWidth = (label.textContent?.length ?? 0) * 7.5;
  const placement = namesVisible && placeName(body, textWidth, width, height, occupied);
  if (!placement) {
    if (!label.hidden) label.hidden = true;
    return;
  }
  if (label.hidden) label.hidden = false;
  label.style.transform = `translate(${placement.dx}px, ${placement.dy}px) translateY(-50%)`;
}
