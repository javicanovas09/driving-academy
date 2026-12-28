import { describe, expect, it } from 'vitest';
import { mapRadius, mapTransform } from './mapDraw';

describe('minimapa', () => {
  const apply = (m: number[], x: number, z: number) => [m[0]! * x + m[2]! * z + m[4]!, m[1]! * x + m[3]! * z + m[5]!];
  it('pone el coche en el centro, el avance hacia arriba y la derecha a la derecha', () => {
    for (const heading of [0, 0.7, Math.PI / 2, -2.4]) {
      const v = { x: 120, z: -45, heading, speed: 0 };
      const m = mapTransform(v, 100, 130, 2);
      const [cx, cy] = apply(m, v.x, v.z);
      expect(cx).toBeCloseTo(100);
      expect(cy).toBeCloseTo(130);
      const f = apply(m, v.x + Math.sin(heading) * 10, v.z + Math.cos(heading) * 10);
      expect(f[0]).toBeCloseTo(100);
      expect(f[1]).toBeCloseTo(110);
      // Derecha del coche = (−cos h, sin h)
      const r = apply(m, v.x - Math.cos(heading) * 10, v.z + Math.sin(heading) * 10);
      expect(r[0]).toBeCloseTo(120);
      expect(r[1]).toBeCloseTo(130);
    }
  });
  it('se aleja al ir más rápido, con un límite', () => {
    expect(mapRadius(20)).toBeGreaterThan(mapRadius(5));
    expect(mapRadius(200)).toBe(215);
  });
});
