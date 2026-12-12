import { PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { markerOpacity, placeName, projectBody, shouldGroup, type Bounds, type ScreenBody } from './bodyLocators';

const body = (id: string, x: number, radius = 1, depth = 100): ScreenBody => ({ id, x, y: 200, radius, depth });

describe('Distant body identification', () => {
  it('projects to CSS pixels using depth, even with a rotated camera and tiny radii', () => {
    const camera = new PerspectiveCamera(90, 2, 0.01, 5000);
    camera.position.set(100, 0, 0);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    const earth = body('399', 0);
    const position = new Vector3(0, 20, -50);
    const ndc = position.clone().project(camera);
    expect(projectBody(position, 0.006, camera, 800, 400, earth)).toBe(true);
    expect(earth.x).toBeCloseTo((ndc.x + 1) * 400);
    expect(earth.y).toBeCloseTo((1 - ndc.y) * 200);
    expect(earth.radius).toBeCloseTo(0.012);
    expect(projectBody(new Vector3(110, 0, 0), 1, camera, 800, 400, earth)).toBe(false);
  });

  it('fades as a surface becomes visible and hides occulted bodies', () => {
    const earth = body('399', 200, 0.01);
    expect(markerOpacity(earth, [earth])).toBe(1);
    earth.radius = 6;
    expect(markerOpacity(earth, [earth])).toBeGreaterThan(0);
    expect(markerOpacity(earth, [earth])).toBeLessThan(1);
    expect(markerOpacity(earth, [earth, body('10', 202, 50, 90)])).toBe(0);
    earth.radius = 12;
    expect(markerOpacity(earth, [earth])).toBe(0);
  });

  it('only shows moon markers when separated from the parent disc', () => {
    const earth = body('399', 200, 20);
    const moon = { ...body('301', 230), parentId: earth.id };
    expect(markerOpacity(moon, [moon, earth])).toBe(0);
    moon.x = 260;
    expect(markerOpacity(moon, [moon, earth])).toBe(1);
    expect(markerOpacity(moon, [moon])).toBe(0);
  });

  it('groups crowded inner planets around the Sun until separated or selected', () => {
    const sun = body('10', 200);
    const inner = [body('199', 204), body('299', 208), body('399', 188), body('499', 216)];
    expect(shouldGroup([...inner, body('599', 300)], sun)).toBe(true);
    expect(shouldGroup(inner, sun, '399')).toBe(false);
    expect(shouldGroup(inner.map(b => ({ ...b, x: 200 + (b.x - 200) * 8 })), sun)).toBe(false);
    expect(shouldGroup([body('599', 210), body('699', 212)], sun)).toBe(false);
  });

  it('fits the inner group name below adjacent planets on a narrow screen', () => {
    const occupied = [
      { left: 340, top: 100, right: 390, bottom: 300 },
      { left: 153, top: 193, right: 181, bottom: 221 },
      { left: 195, top: 145, right: 223, bottom: 173 },
    ];
    expect(placeName(body('10', 195), 128, 390, 844, occupied)?.dy).toBe(40);
  });

  it('moves labels away from edges and suppresses them when all placements overlap', () => {
    const occupied: Bounds[] = [];
    const mars = body('499', 378);
    expect(placeName(mars, 40, 390, 800, occupied)?.dx).toBeLessThan(0);
    expect(placeName(mars, 40, 390, 800, occupied)).toBeUndefined();
  });
});
