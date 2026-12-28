/**
 * Minimapa: dibuja las vías alrededor del coche con el rumbo hacia arriba.
 * Se usa en dos sitios con la misma función: la esquina de la pantalla y la
 * pantalla central del salpicadero (vista interior).
 */
import { ROUNDABOUT, type WorldMap } from '../world/map';

export interface MapView {
  x: number;
  z: number;
  heading: number;
  speed: number;
}

interface Way {
  path: Path2D;
  width: number;
  kind: 'calle' | 'rapida';
}

let ways: Way[] | null = null;

function waysOf(map: WorldMap): Way[] {
  if (ways) return ways;
  ways = map.roads.map((r) => {
    const path = new Path2D();
    r.pts.forEach((p, i) => (i ? path.lineTo(p.x, p.z) : path.moveTo(p.x, p.z)));
    if (r.closed) path.closePath();
    return { path, width: Math.max(6, r.width), kind: r.kind === 'autovia' || r.kind === 'ramal' ? 'rapida' : 'calle' };
  });
  const ring = new Path2D();
  ring.arc(ROUNDABOUT.x, ROUNDABOUT.z, (ROUNDABOUT.rIn + ROUNDABOUT.rOut) / 2, 0, Math.PI * 2);
  ways.push({ path: ring, width: ROUNDABOUT.rOut - ROUNDABOUT.rIn, kind: 'calle' });
  for (const j of map.junctions) {
    if (j.kind === 'rotonda') continue;
    const dot = new Path2D();
    dot.arc(j.x, j.z, 3, 0, Math.PI * 2);
    ways.push({ path: dot, width: 6, kind: 'calle' });
  }
  return ways;
}

/** Metros visibles desde el centro hasta el borde: más cuanto más rápido se va. */
export const mapRadius = (speed: number) => 85 + Math.min(130, Math.max(0, speed) * 4.2);

/**
 * Transformación mundo → pantalla (para `setTransform`): el rumbo queda hacia
 * arriba y la derecha del coche, a la derecha.
 */
export function mapTransform(v: MapView, cx: number, cy: number, k: number): [number, number, number, number, number, number] {
  const c = Math.cos(v.heading) * k, s = Math.sin(v.heading) * k;
  return [-c, -s, s, -c, cx + c * v.x - s * v.z, cy + s * v.x + c * v.z];
}

export function drawMinimap(ctx: CanvasRenderingContext2D, w: number, h: number, map: WorldMap, v: MapView) {
  const cx = w / 2, cy = h * 0.64;
  const k = cy / mapRadius(v.speed);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#101826';
  ctx.fillRect(0, 0, w, h);
  ctx.setTransform(...mapTransform(v, cx, cy, k));
  ctx.lineCap = ctx.lineJoin = 'round';
  const list = waysOf(map);
  for (const pass of [0, 1]) {
    for (const r of list) {
      ctx.lineWidth = r.width + (pass ? 0 : 5);
      ctx.strokeStyle = pass ? (r.kind === 'rapida' ? '#e0b050' : '#8fa3c2') : '#22304a';
      ctx.stroke(r.path);
    }
  }
  // Coche
  ctx.setTransform(1, 0, 0, 1, cx, cy);
  const a = Math.max(6, w * 0.045);
  ctx.beginPath();
  ctx.moveTo(0, -a * 1.3);
  ctx.lineTo(a * 0.85, a);
  ctx.lineTo(0, a * 0.5);
  ctx.lineTo(-a * 0.85, a);
  ctx.closePath();
  ctx.fillStyle = '#38bdf8';
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = Math.max(1.5, a * 0.2);
  ctx.fill();
  ctx.stroke();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}
