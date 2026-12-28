/**
 * Modelos ligeros para lo que se dibuja muchas veces (InstancedMesh): coches
 * del tráfico (utilitario, berlina y monovolumen), peatones articulados y
 * árboles. Todo por código, con pocos triángulos y colores por vértice, para
 * que cada tipo de pieza sea una sola llamada de dibujo.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

type V3 = [number, number, number];

/** Deja solo posición y normal, sin índice, y pinta toda la pieza de un color. */
function paint(g: THREE.BufferGeometry, color: number | null): THREE.BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g;
  out.deleteAttribute('uv');
  if (color !== null) {
    const c = new THREE.Color(color);
    const n = out.attributes.position!.count;
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
    out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  }
  return out;
}

const box = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);

/** Listón entre dos puntos (montantes). */
function strut(a: V3, b: V3, t: number): THREE.BufferGeometry {
  const va = new THREE.Vector3(...a), vb = new THREE.Vector3(...b);
  const g = new THREE.BoxGeometry(t, t, va.distanceTo(vb));
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), vb.clone().sub(va).normalize()));
  return g.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
}

function quads(list: [V3, V3, V3, V3][]): THREE.BufferGeometry {
  const pos: number[] = [];
  for (const [a, b, c, d] of list) pos.push(...a, ...b, ...c, ...a, ...c, ...d);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

interface Station {
  z: number;
  /** Media anchura, bajos y capó/cintura. */
  w: number;
  yb: number;
  yt: number;
}

/** Casco suave por secciones, con caras hacia fuera (se comprueba con el volumen con signo). */
export function hull(st: Station[]): THREE.BufferGeometry {
  const half = (s: Station): [number, number][] => [
    [s.w * 0.82, s.yb], [s.w * 0.985, s.yb + 0.1], [s.w, (s.yb + s.yt) / 2], [s.w * 0.97, s.yt - 0.07], [s.w * 0.86, s.yt], [s.w * 0.4, s.yt + 0.025],
  ];
  const rings = st.map((s) => {
    const h = half(s);
    return [...h, ...[...h].reverse().map(([x, y]) => [-x, y] as [number, number])].map(([x, y]) => [x, y, s.z] as V3);
  });
  const n = rings[0]!.length;
  const pos: number[] = rings.flat(2);
  const idx: number[] = [];
  for (let i = 0; i < rings.length - 1; i++) {
    for (let k = 0; k < n; k++) {
      const a = i * n + k, b = i * n + ((k + 1) % n), c = a + n, d = b + n;
      idx.push(a, b, d, a, d, c);
    }
  }
  for (const [i, flip] of [[0, true], [rings.length - 1, false]] as const) {
    const base = i * n;
    for (let k = 1; k < n - 1; k++) idx.push(base, flip ? base + k + 1 : base + k, flip ? base + k : base + k + 1);
  }
  let vol = 0;
  const p = (i: number) => new THREE.Vector3(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
  for (let i = 0; i < idx.length; i += 3) vol += p(idx[i]!).dot(p(idx[i + 1]!).cross(p(idx[i + 2]!)));
  if (vol < 0) for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2]!, idx[i + 1]!];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// ---------------------------------------------------------------- coches
export type CarKind = 'utilitario' | 'berlina' | 'monovolumen';
export const CAR_KINDS: CarKind[] = ['utilitario', 'berlina', 'monovolumen'];
export const TRAFFIC_WHEEL_R = 0.32;
/** Centros de las cuatro ruedas (x, z). */
export const TRAFFIC_WHEELS: [number, number][] = [[0.76, 1.3], [-0.76, 1.3], [0.76, -1.28], [-0.76, -1.28]];

/** Perfil: capó/cintura, y cabina (z delantera y trasera abajo y arriba, y altura del techo). */
const PROFILE: Record<CarKind, { hood: number; belt: number; tail: number; cab: { f: number; r: number; ft: number; rt: number; top: number } }> = {
  utilitario: { hood: 0.84, belt: 0.92, tail: 0.92, cab: { f: 0.95, r: -2.0, ft: 0.2, rt: -1.55, top: 1.46 } },
  berlina: { hood: 0.82, belt: 0.9, tail: 0.93, cab: { f: 0.95, r: -1.5, ft: 0.15, rt: -0.95, top: 1.41 } },
  monovolumen: { hood: 0.98, belt: 1.02, tail: 1.02, cab: { f: 1.35, r: -2.06, ft: 0.62, rt: -1.86, top: 1.74 } },
};

/** `body` se tiñe con el color de cada coche; `dark` lleva sus propios colores (lunas, parrilla, ópticas…). */
export function trafficCar(kind: CarKind): { body: THREE.BufferGeometry; dark: THREE.BufferGeometry } {
  const p = PROFILE[kind], c = p.cab;
  const shell = hull([
    { z: -2.13, w: 0.74, yb: 0.36, yt: p.tail - 0.12 },
    { z: -2.04, w: 0.83, yb: 0.27, yt: p.tail - 0.02 },
    { z: -1.6, w: 0.87, yb: 0.22, yt: p.tail },
    { z: -0.6, w: 0.88, yb: 0.2, yt: p.belt + 0.01 },
    { z: 0.6, w: 0.88, yb: 0.2, yt: p.belt },
    { z: 1.05, w: 0.87, yb: 0.2, yt: p.hood + 0.04 },
    { z: 1.65, w: 0.85, yb: 0.22, yt: p.hood - 0.04 },
    { z: 2.0, w: 0.79, yb: 0.26, yt: p.hood - 0.14 },
    { z: 2.13, w: 0.66, yb: 0.34, yt: p.hood - 0.26 },
  ]);
  const wb = 0.79, wt = 0.6, y0 = p.belt - 0.05, y1 = c.top;
  const B = (s: number, z: number): V3 => [s * wb, y0, z], T = (s: number, z: number): V3 => [s * wt, y1, z];
  const mid = (c.ft + c.rt) / 2;
  const midB = (c.f + c.r) / 2 + 0.05;
  const body = mergeGeometries([
    shell,
    // Techo abombado
    hull([
      { z: c.rt - 0.05, w: wt * 0.98, yb: y1 - 0.05, yt: y1 + 0.0 },
      { z: c.rt + 0.3, w: wt + 0.04, yb: y1 - 0.05, yt: y1 + 0.03 },
      { z: c.ft - 0.3, w: wt + 0.04, yb: y1 - 0.05, yt: y1 + 0.03 },
      { z: c.ft + 0.05, w: wt * 0.98, yb: y1 - 0.05, yt: y1 + 0.0 },
    ]),
    // Montantes A, B y C
    ...[1, -1].flatMap((s) => [strut(B(s, c.f), T(s, c.ft), 0.06), strut(B(s, midB), T(s, mid), 0.07), strut(B(s, c.r), T(s, c.rt), 0.11)]),
    // Retrovisores
    ...[1, -1].map((s) => box(0.16, 0.12, 0.1, s * 0.95, p.belt + 0.06, c.f - 0.28)),
  ].map((g) => paint(g, null)))!;
  const GLASS = 0x121a24, TRIM = 0x121417;
  const disc = (x: number, z: number) => new THREE.CylinderGeometry(0.385, 0.385, 0.03, 16).rotateZ(Math.PI / 2).translate(x, 0.34, z);
  const dark = mergeGeometries([
    paint(quads([
      [B(1, c.f), T(1, c.ft), T(-1, c.ft), B(-1, c.f)],
      [B(-1, c.r), T(-1, c.rt), T(1, c.rt), B(1, c.r)],
      [B(1, c.r), T(1, c.rt), T(1, c.ft), B(1, c.f)],
      [B(-1, c.f), T(-1, c.ft), T(-1, c.rt), B(-1, c.r)],
    ]), GLASS),
    // Pasos de rueda, faldones, parrilla y paragolpes
    ...TRAFFIC_WHEELS.map(([x, z]) => paint(disc(Math.sign(x) * 0.872, z), 0x07080a)),
    ...[1, -1].map((s) => paint(box(0.05, 0.08, 1.9, s * 0.86, 0.25, 0), TRIM)),
    paint(box(1.0, 0.13, 0.06, 0, p.hood - 0.36, 2.11), 0x0b0c0f),
    paint(box(1.25, 0.12, 0.08, 0, 0.36, 2.09), TRIM),
    paint(box(1.35, 0.14, 0.08, 0, 0.38, -2.1), TRIM),
    // Faros y matrículas
    ...[1, -1].map((s) => paint(box(0.3, 0.09, 0.12, s * 0.5, p.hood - 0.27, 2.075), 0xe6edf5)),
    paint(box(0.5, 0.11, 0.02, 0, 0.45, 2.15), 0xf1f1ea),
    paint(box(0.5, 0.11, 0.02, 0, 0.62, -2.15), 0xf1f1ea),
  ])!;
  return { body, dark };
}

/** Rueda del tráfico: neumático y llanta clara con radios (se ve girar). */
export function trafficWheel(): THREE.BufferGeometry {
  const R = TRAFFIC_WHEEL_R;
  const cyl = (r: number, w: number, seg: number) => new THREE.CylinderGeometry(r, r, w, seg).rotateZ(Math.PI / 2);
  return mergeGeometries([
    paint(cyl(R, 0.2, 14), 0x141416),
    paint(cyl(R * 0.66, 0.215, 12), 0x3a3e44),
    ...[0, 1, 2].map((k) => paint(new THREE.BoxGeometry(0.225, R * 1.2, 0.055).rotateX((k * Math.PI) / 3), 0xb9bec6)),
  ])!;
}

/** Tipo de coche según su número (reparto fijo: así un coche no cambia de forma). */
export function carKindOf(id: number): number {
  const h = (Math.imul(id + 7, 2654435761) >>> 0) % 100;
  return h < 45 ? 0 : h < 78 ? 1 : 2;
}

// ---------------------------------------------------------------- peatones
export const HIP_Y = 0.86;
export const SHOULDER_Y = 1.4;

/** Piezas de un peatón de 1,72 m: tronco (con hombros), cabeza con pelo, pierna y brazo con el origen en la articulación. */
export function pedestrianParts() {
  const torso = mergeGeometries([
    paint(new THREE.CylinderGeometry(0.2, 0.155, 0.56, 10).scale(1, 1, 0.62).translate(0, 1.18, 0), 0xffffff),
    paint(new THREE.SphereGeometry(0.2, 10, 6).scale(1, 0.42, 0.62).translate(0, 1.45, 0), 0xffffff),
    // Mangas
    ...[1, -1].map((s) => paint(new THREE.CylinderGeometry(0.062, 0.058, 0.2, 7).rotateZ(s * 0.12).translate(s * 0.235, 1.36, 0), 0xe6e6e6)),
    paint(new THREE.CylinderGeometry(0.155, 0.16, 0.12, 10).scale(1, 1, 0.66).translate(0, 0.87, 0), 0x6a6a6a),
  ])!;
  const head = mergeGeometries([
    paint(new THREE.CylinderGeometry(0.05, 0.055, 0.1, 7).translate(0, 1.52, 0), 0xe0e0e0),
    paint(new THREE.SphereGeometry(0.105, 12, 9).scale(0.92, 1.14, 1).translate(0, 1.64, 0), 0xffffff),
    // Pelo: casquete algo mayor, hacia atrás (el color de piel lo tiñe a castaño oscuro)
    paint(new THREE.SphereGeometry(0.114, 12, 7, 0, Math.PI * 2, 0, Math.PI * 0.52).scale(0.95, 1.12, 1).rotateX(-0.35).translate(0, 1.655, -0.012), 0x3a2c22),
  ])!;
  const leg = mergeGeometries([
    paint(new THREE.CylinderGeometry(0.078, 0.052, 0.8, 8).translate(0, -0.4, 0), 0xffffff),
    paint(box(0.085, 0.07, 0.24, 0, -0.825, 0.045), 0x1c1a1a),
  ])!;
  const arm = mergeGeometries([
    paint(new THREE.CylinderGeometry(0.044, 0.034, 0.5, 7).translate(0, -0.31, 0), 0xffffff),
    paint(new THREE.SphereGeometry(0.042, 7, 5).translate(0, -0.59, 0), 0xffffff),
  ])!;
  return { torso, head, leg, arm };
}

// ---------------------------------------------------------------- árboles
function rnd(seed: number) {
  let a = seed;
  return () => ((a = (a * 16807) % 2147483647) / 2147483647);
}

/** Volúmenes de la copa de un árbol caducifolio (centro y radio). */
const LOBES: [number, number, number, number][] = [[0, 3.7, 0, 1.45], [0.15, 4.75, 0.05, 1.1], [1.0, 3.5, 0.35, 1.0], [-0.95, 3.65, 0.25, 1.0], [0.1, 3.55, -1.0, 1.0], [-0.25, 3.3, 1.0, 0.85]];
const CROWN_C = new THREE.Vector3(0, 3.7, 0);

/** Color por vértice: más claro arriba y hacia fuera (luz del cielo), oscuro abajo y dentro. */
function shadeCrown(g: THREE.BufferGeometry, k: number) {
  const p = g.attributes.position!;
  const col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const up = THREE.MathUtils.clamp((p.getY(i) - 2.2) / 3.6, 0, 1);
    const out = THREE.MathUtils.clamp(Math.hypot(p.getX(i), p.getY(i) - CROWN_C.y, p.getZ(i)) / 2.1, 0, 1);
    const v = k * (0.42 + 0.42 * up + 0.3 * out);
    col.set([v * (0.96 + up * 0.12), v, v * 0.9], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
}

/** Masa de la copa: lóbulos irregulares. `k` < 1 la encoge (relleno detrás de las hojas). */
export function crownCore(k: number, detail: number, lobes = LOBES.length): THREE.BufferGeometry {
  const parts = LOBES.slice(0, lobes).map(([x, y, z, r]) => {
    const g = new THREE.IcosahedronGeometry(r * k, detail);
    const p = g.attributes.position!;
    for (let i = 0; i < p.count; i++) {
      const vx = p.getX(i), vy = p.getY(i), vz = p.getZ(i);
      const n = 1 + 0.13 * Math.sin(vx * 5.1 + y * 3) * Math.cos(vz * 4.7 + x * 5) + 0.09 * Math.sin(vy * 7.3 + z * 4);
      p.setXYZ(i, vx * n, vy * n * 0.92, vz * n);
    }
    g.deleteAttribute('uv');
    // Normales suaves desde el centro del lóbulo
    const nor = g.attributes.normal!;
    const v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).normalize();
      nor.setXYZ(i, v.x, v.y, v.z);
    }
    return g.translate(x, y, z);
  });
  const g = mergeGeometries(parts)!;
  // Detrás de las hojas la masa va más oscura (huecos en sombra)
  shadeCrown(g, k < 1 ? 0.55 : 1);
  return g;
}

/**
 * Hojas: planos con ramilletes repartidos por la superficie de la copa. Las
 * normales salen del centro del árbol, así la copa se ilumina como un volumen.
 */
export function crownLeaves(perLobe: number): THREE.BufferGeometry {
  const r = rnd(4711);
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], idx: number[] = [];
  const q = new THREE.Quaternion(), dir = new THREE.Vector3(), c = new THREE.Vector3(), v = new THREE.Vector3(), n = new THREE.Vector3();
  for (const [lx, ly, lz, lr] of LOBES) {
    for (let k = 0; k < perLobe; k++) {
      // Reparto uniforme en la esfera (espiral de Fibonacci con algo de azar)
      const y = 1 - (2 * (k + 0.5)) / perLobe, a = k * 2.39996 + r() * 0.7, s = Math.sqrt(1 - y * y);
      dir.set(Math.cos(a) * s, y, Math.sin(a) * s);
      c.set(lx, ly, lz).addScaledVector(dir, lr * (0.82 + r() * 0.16));
      const size = 0.62 + r() * 0.3;
      // Planos inclinados respecto a la superficie: se ven desde cualquier ángulo
      q.setFromUnitVectors(new THREE.Vector3(0, 0, 1), v.copy(dir).add(new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(1.3)).normalize());
      const roll = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), r() * 6.28);
      const base = pos.length / 3;
      for (const [u, w] of [[0, 0], [1, 0], [1, 1], [0, 1]] as const) {
        v.set((u - 0.5) * 2 * size, (w - 0.5) * 2 * size, 0).applyQuaternion(roll).applyQuaternion(q).add(c);
        pos.push(v.x, v.y, v.z);
        n.copy(v).sub(CROWN_C).normalize().addScaledVector(dir, 0.6).normalize();
        nor.push(n.x, n.y, n.z);
        uv.push(u, w);
      }
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  shadeCrown(g, 1.12);
  return g;
}

/** Conífera: faldones de ramas de borde irregular. */
export function coniferCrown(): THREE.BufferGeometry {
  const r = rnd(99);
  const parts: THREE.BufferGeometry[] = [];
  const LAYERS = 6;
  for (let l = 0; l < LAYERS; l++) {
    const t = l / (LAYERS - 1);
    const g = new THREE.ConeGeometry(1.95 * (1 - t * 0.78), 2.1 - t * 0.5, 14, 1, true);
    const p = g.attributes.position!;
    for (let i = 0; i < p.count; i++) {
      if (p.getY(i) > 0) continue;
      const k = (i % 2 ? 0.74 : 1.06) + r() * 0.1;
      p.setXYZ(i, p.getX(i) * k, p.getY(i) - (i % 2 ? 0 : 0.18), p.getZ(i) * k);
    }
    g.computeVertexNormals();
    const out = paint(g.translate(0, 2.3 + t * 5.0, 0), 0xffffff);
    const op = out.attributes.position!, col = out.attributes.color!;
    for (let i = 0; i < op.count; i++) {
      const rim = Math.min(1, Math.hypot(op.getX(i), op.getZ(i)) / (1.9 * (1 - t * 0.7)));
      const v = 0.45 + rim * 0.55 + t * 0.12;
      col.setXYZ(i, v, v, v * 0.95);
    }
    parts.push(out);
  }
  return mergeGeometries(parts)!;
}

/** Tronco con dos ramas que entran en la copa. */
export function trunk(): THREE.BufferGeometry {
  return mergeGeometries([
    paint(new THREE.CylinderGeometry(0.13, 0.24, 2.9, 8).translate(0, 1.45, 0), null),
    paint(new THREE.CylinderGeometry(0.05, 0.1, 1.4, 5).rotateZ(-0.7).translate(0.45, 3.0, 0.1), null),
    paint(new THREE.CylinderGeometry(0.05, 0.1, 1.4, 5).rotateZ(0.7).translate(-0.45, 3.0, 0.1), null),
  ])!;
}

/** Ramillete de hojas (RGBA) para los planos de la copa. */
export function leafTexture(): THREE.CanvasTexture {
  const N = 256;
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const ctx = c.getContext('2d')!;
  const r = rnd(31337);
  // Fondo del color medio con alfa 0: sin halos negros en los mipmaps
  const leaf = (x: number, y: number, a: number, s: number, l: number) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a);
    ctx.fillStyle = `hsl(${88 + r() * 22}, ${34 + r() * 16}%, ${l}%)`;
    ctx.beginPath();
    ctx.moveTo(0, -s);
    ctx.quadraticCurveTo(s * 0.62, -s * 0.2, 0, s);
    ctx.quadraticCurveTo(-s * 0.62, -s * 0.2, 0, -s);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,220,0.16)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, -s * 0.9);
    ctx.lineTo(0, s * 0.9);
    ctx.stroke();
    ctx.restore();
  };
  for (let i = 0; i < 170; i++) {
    const d = Math.sqrt(r()) * N * 0.41, a = r() * Math.PI * 2;
    leaf(N / 2 + Math.cos(a) * d, N / 2 + Math.sin(a) * d, a + Math.PI / 2 + (r() - 0.5) * 1.6, 11 + r() * 9, 50 + (i / 170) * 26 + r() * 8);
  }
  const img = ctx.getImageData(0, 0, N, N);
  for (let i = 0; i < img.data.length; i += 4) {
    if (img.data[i + 3] === 0) {
      // putImageData conserva el color solo si alfa > 0: se deja 1/255
      img.data[i] = 120; img.data[i + 1] = 150; img.data[i + 2] = 80; img.data[i + 3] = 1;
    }
  }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 2;
  return t;
}

/** Balanceo con el viento (en el vértice, casi gratis) y normales fijas en las dos caras de las hojas. */
export function patchFoliage(m: THREE.Material, time: { value: number }, leaves: boolean) {
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = time;
    sh.vertexShader = 'uniform float uTime;\n' + sh.vertexShader.replace('#include <begin_vertex>', /* glsl */ `#include <begin_vertex>
      #ifdef USE_INSTANCING
      {
        float ph = instanceMatrix[3].x * 0.31 + instanceMatrix[3].z * 0.23;
        float h = max(0.0, position.y - 1.5) * 0.02;
        transformed.x += sin(uTime * 1.1 + ph) * h;
        transformed.z += cos(uTime * 0.9 + ph * 1.7) * h;
        ${leaves ? 'transformed += normal * sin(uTime * 3.1 + position.x * 4.0 + position.z * 5.0 + ph) * 0.03;' : ''}
      }
      #endif`);
    if (leaves) sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);');
  };
  m.customProgramCacheKey = () => `foliage-${leaves}`;
}
