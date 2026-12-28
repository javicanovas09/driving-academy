/**
 * Dibujo del tráfico (coches de la IA, peatones), semáforos y señales.
 * Todo con InstancedMesh: unas pocas llamadas de dibujo para decenas de objetos.
 * Las señales son simplificaciones de las españolas (R-1, R-2, R-301), sin escala oficial.
 */
import * as THREE from 'three';
import type { PbrLibrary } from '../world/pbr/library';
import { patchProjected, type PbrGlobals } from '../world/pbr/shader';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { heightAt, PARKED_CARS } from '../world/map';
import { lightColor, type Signals } from '../world/signals';
import type { Traffic } from '../traffic/traffic';
import type { Pedestrians } from '../traffic/pedestrians';

import { CAR_KINDS, carKindOf, HIP_Y, pedestrianParts, SHOULDER_Y, TRAFFIC_WHEEL_R, TRAFFIC_WHEELS, trafficCar, trafficWheel } from './lowpoly';

type Disposable = { dispose(): void };

function signTexture(draw: (ctx: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d')!;
  draw(ctx);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

const octagon = (ctx: CanvasRenderingContext2D, r: number) => {
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = Math.PI / 8 + (i * Math.PI) / 4;
    ctx.lineTo(64 + r * Math.cos(a), 64 + r * Math.sin(a));
  }
  ctx.closePath();
};
const triangle = (ctx: CanvasRenderingContext2D, inset: number) => {
  ctx.beginPath();
  ctx.moveTo(6 + inset, 14 + inset * 0.6);
  ctx.lineTo(122 - inset, 14 + inset * 0.6);
  ctx.lineTo(64, 118 - inset * 1.2);
  ctx.closePath();
};

const SIGN_DRAW: Record<string, (ctx: CanvasRenderingContext2D, back: boolean) => void> = {
  stop: (ctx, back) => {
    octagon(ctx, 62);
    ctx.fillStyle = back ? '#8a8f98' : '#ffffff';
    ctx.fill();
    if (back) return;
    octagon(ctx, 56);
    ctx.fillStyle = '#c8102e';
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 40px Helvetica, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('STOP', 64, 66);
  },
  ceda: (ctx, back) => {
    triangle(ctx, 0);
    ctx.fillStyle = back ? '#8a8f98' : '#c8102e';
    ctx.fill();
    if (back) return;
    triangle(ctx, 16);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
  },
  limite: () => undefined,
  // P-21 «Niños»: triángulo de peligro con dos siluetas
  escolar: (ctx, back) => {
    ctx.beginPath();
    ctx.moveTo(64, 6);
    ctx.lineTo(124, 116);
    ctx.lineTo(4, 116);
    ctx.closePath();
    ctx.fillStyle = back ? '#8a8f98' : '#c8102e';
    ctx.fill();
    if (back) return;
    ctx.beginPath();
    ctx.moveTo(64, 26);
    ctx.lineTo(110, 108);
    ctx.lineTo(18, 108);
    ctx.closePath();
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.fillStyle = '#111111';
    for (const [x, s] of [[54, 1], [76, 0.8]] as const) {
      ctx.beginPath();
      ctx.arc(x, 58 + (1 - s) * 10, 6 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillRect(x - 5 * s, 66 + (1 - s) * 10, 10 * s, 18 * s);
      ctx.fillRect(x - 5 * s, 84 + (1 - s) * 6, 4 * s, 14 * s);
      ctx.fillRect(x + 1 * s, 84 + (1 - s) * 6, 4 * s, 14 * s);
    }
  },
};

function limitDraw(value: number) {
  return (ctx: CanvasRenderingContext2D, back: boolean) => {
    ctx.beginPath();
    ctx.arc(64, 64, 62, 0, Math.PI * 2);
    ctx.fillStyle = back ? '#8a8f98' : '#c8102e';
    ctx.fill();
    if (back) return;
    ctx.beginPath();
    ctx.arc(64, 64, 50, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.fillStyle = '#111111';
    ctx.font = `bold ${value >= 100 ? 44 : 54}px Helvetica, Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(value), 64, 68);
  };
}

const EMPTY: Traffic['cars'] = [];
const EMPTY_PEDS: Pedestrians['peds'] = [];

/** Coches dibujados de cada tipo en el fotograma (se reutiliza). */
const KIND_N = [0, 0, 0];
const SKIN = [0xe3b490, 0xc98f68, 0xf0c8a6, 0x8d5a3c, 0xd9a77f, 0x6b432c];
const TROUSERS = [0x2a3550, 0x24262b, 0x6a5c48, 0x3d4a5c, 0x4a4038];

const RED_ON = new THREE.Color(0xff2a1a), RED_OFF = new THREE.Color(0x3a0b08);
const AMB_ON = new THREE.Color(0xffb020), AMB_OFF = new THREE.Color(0x3a2a08);
const GRN_ON = new THREE.Color(0x2cff6a), GRN_OFF = new THREE.Color(0x08301a);

export class TrafficRenderer {
  readonly group = new THREE.Group();
  private disposables: Disposable[] = [];
  /** Carrocería y piezas oscuras por tipo de coche; las ruedas son comunes. */
  private bodies: THREE.InstancedMesh[] = [];
  private darks: THREE.InstancedMesh[] = [];
  private wheels: THREE.InstancedMesh;
  private maxCars: number;
  private spin: Float32Array;
  private lastT = 0;
  private brakes: THREE.InstancedMesh;
  private blinkL: THREE.InstancedMesh;
  private blinkR: THREE.InstancedMesh;
  private pedBodies: THREE.InstancedMesh;
  private pedHeads: THREE.InstancedMesh;
  private pedLegs: THREE.InstancedMesh;
  private pedArms: THREE.InstancedMesh;
  private lamps: THREE.InstancedMesh;
  private carBlobs: THREE.InstancedMesh;
  private pedBlobs: THREE.InstancedMesh;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private p = new THREE.Vector3();
  private s = new THREE.Vector3(1, 1, 1);
  private up = new THREE.Vector3(0, 1, 0);
  private ax = new THREE.Vector3(1, 0, 0);
  private q2 = new THREE.Quaternion();
  private m2 = new THREE.Matrix4();
  private v = new THREE.Vector3();
  private c = new THREE.Color();
  private parked = PARKED_CARS.map((p, i) => ({ x: p.x, z: p.z, heading: p.heading, color: [0x8f969e, 0xb3261e, 0xe8e3d3, 0x1d3f8a, 0x40464f][i % 5]!, braking: false, blinker: null as null | 'izquierda' | 'derecha' }));

  constructor(private signals: Signals, maxCars: number, maxPeds: number, envMap: THREE.Texture | null = null, blobMap: THREE.Texture | null = null, pbr: { lib: PbrLibrary; globals: PbrGlobals } | null = null) {
    // Metal de postes de semáforo y de señal: arañazos, cepillado y puntos de óxido.
    const metal = <T extends THREE.Material>(m: T) => {
      if (pbr) patchProjected(m, pbr.lib.get('metal'), pbr.globals, { space: 'world', tile: 0.8, albedo: 1.15, detail: 0 });
      return m;
    };
    const G = <T extends THREE.BufferGeometry>(g: T) => (this.disposables.push(g), g);
    const M = <T extends THREE.Material>(m: T) => (this.disposables.push(m), m);

    // --- Coches de la IA (frente hacia +Z, origen en el suelo): tres carrocerías con reflejos del entorno estático
    maxCars += PARKED_CARS.length;
    this.maxCars = maxCars;
    this.spin = new Float32Array(maxCars);
    const bodyMat = M(new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.35, roughness: 0.32, envMap, envMapIntensity: 1 }));
    const darkMat = M(new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.2, roughness: 0.18, envMap, envMapIntensity: 0.9 }));
    for (const kind of CAR_KINDS) {
      const g = trafficCar(kind);
      this.bodies.push(new THREE.InstancedMesh(G(g.body), bodyMat, maxCars));
      this.darks.push(new THREE.InstancedMesh(G(g.dark), darkMat, maxCars));
    }
    this.wheels = new THREE.InstancedMesh(G(trafficWheel()), M(new THREE.MeshLambertMaterial({ vertexColors: true })), maxCars * 4);
    const brake = mergeGeometries([0.55, -0.55].map((x) => new THREE.BoxGeometry(0.34, 0.13, 0.08).translate(x, 0.76, -2.1)))!;
    this.brakes = new THREE.InstancedMesh(G(brake), M(new THREE.MeshBasicMaterial({ color: 0xffffff })), maxCars);
    const blink = (x: number) => mergeGeometries([2.02, -2.08].map((z) => new THREE.BoxGeometry(0.12, 0.09, 0.12).translate(x, z > 0 ? 0.52 : 0.64, z)))!;
    this.blinkL = new THREE.InstancedMesh(G(blink(0.72)), M(new THREE.MeshBasicMaterial({ color: 0xffa21a })), maxCars);
    this.blinkR = new THREE.InstancedMesh(G(blink(-0.72)), M(new THREE.MeshBasicMaterial({ color: 0xffa21a })), maxCars);
    // Sombras falsas (solo el coche del alumno tiene sombra real)
    const blobMat = M(new THREE.MeshBasicMaterial({ color: 0x000000, alphaMap: blobMap, transparent: true, opacity: 0.55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
    this.carBlobs = new THREE.InstancedMesh(G(new THREE.PlaneGeometry(2.5, 5.1).rotateX(-Math.PI / 2).translate(0, 0.04, 0)), blobMat, maxCars);
    this.carBlobs.renderOrder = 1;
    for (const im of [...this.bodies, ...this.darks, this.wheels, this.brakes, this.blinkL, this.blinkR, this.carBlobs]) {
      im.frustumCulled = false;
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.group.add(im);
    }

    // --- Peatones
    const parts = pedestrianParts();
    const pedMat = M(new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true }));
    this.pedBodies = new THREE.InstancedMesh(G(parts.torso), pedMat, maxPeds);
    this.pedHeads = new THREE.InstancedMesh(G(parts.head), pedMat, maxPeds);
    this.pedLegs = new THREE.InstancedMesh(G(parts.leg), pedMat, maxPeds * 2);
    this.pedArms = new THREE.InstancedMesh(G(parts.arm), pedMat, maxPeds * 2);
    this.pedBlobs = new THREE.InstancedMesh(G(new THREE.PlaneGeometry(0.9, 0.9).rotateX(-Math.PI / 2).translate(0, 0.03, 0)), blobMat, maxPeds);
    this.pedBlobs.renderOrder = 1;
    for (const im of [this.pedBodies, this.pedHeads, this.pedLegs, this.pedArms, this.pedBlobs]) {
      im.frustumCulled = false;
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.group.add(im);
    }

    // --- Semáforos: báculo, carcasa y tres lámparas por cabeza
    const heads = signals.lights;
    const poleG = G(new THREE.CylinderGeometry(0.07, 0.08, 3.4, 6).translate(0, 1.7, 0));
    const housingG = G(new THREE.BoxGeometry(0.34, 0.95, 0.24).translate(0, 3.0, 0));
    const poles = new THREE.InstancedMesh(poleG, metal(M(new THREE.MeshLambertMaterial({ color: 0x454c5c }))), heads.length);
    const housings = new THREE.InstancedMesh(housingG, M(new THREE.MeshLambertMaterial({ color: 0x1b1e24 })), heads.length);
    this.lamps = new THREE.InstancedMesh(G(new THREE.SphereGeometry(0.1, 10, 8)), M(new THREE.MeshBasicMaterial({ color: 0xffffff })), heads.length * 3);
    heads.forEach((h, i) => {
      this.q.setFromAxisAngle(this.up, h.facing);
      this.m.compose(this.p.set(h.x, heightAt(h.x, h.z) + 0.15, h.z), this.q, this.s.set(1, 1, 1));
      poles.setMatrixAt(i, this.m);
      housings.setMatrixAt(i, this.m);
      for (let k = 0; k < 3; k++) {
        const local = new THREE.Vector3(0, 3.3 - k * 0.3, 0.13).applyQuaternion(this.q);
        this.m.compose(this.p.set(h.x + local.x, heightAt(h.x, h.z) + 0.15 + local.y, h.z + local.z), this.q, this.s);
        this.lamps.setMatrixAt(i * 3 + k, this.m);
        this.lamps.setColorAt(i * 3 + k, RED_OFF);
      }
    });
    this.group.add(poles, housings, this.lamps);

    // --- Señales verticales
    const kinds = new Map<string, typeof signals.signs>();
    for (const sg of signals.signs) {
      const k = sg.kind === 'limite' ? `limite-${sg.value}` : sg.kind;
      const list = kinds.get(k);
      if (list) list.push(sg);
      else kinds.set(k, [sg]);
    }
    const signPoles = new THREE.InstancedMesh(G(new THREE.CylinderGeometry(0.04, 0.04, 2.1, 6).translate(0, 1.05, 0)), metal(M(new THREE.MeshLambertMaterial({ color: 0xa6adb9 }))), signals.signs.length);
    let pi = 0;
    const plane = G(new THREE.PlaneGeometry(0.8, 0.8));
    for (const [k, list] of kinds) {
      const draw = k.startsWith('limite-') ? limitDraw(Number(k.slice(7))) : SIGN_DRAW[k]!;
      const front = signTexture((ctx) => draw(ctx, false));
      const back = signTexture((ctx) => draw(ctx, true));
      this.disposables.push(front, back);
      const fm = new THREE.InstancedMesh(plane, M(new THREE.MeshLambertMaterial({ map: front, transparent: true, alphaTest: 0.5 })), list.length);
      const bm = new THREE.InstancedMesh(plane, M(new THREE.MeshLambertMaterial({ map: back, transparent: true, alphaTest: 0.5 })), list.length);
      list.forEach((sg, i) => {
        const y = heightAt(sg.x, sg.z) + 0.15;
        this.q.setFromAxisAngle(this.up, sg.facing);
        this.m.compose(this.p.set(sg.x, y, sg.z), this.q, this.s.set(1, 1, 1));
        signPoles.setMatrixAt(pi++, this.m);
        const off = new THREE.Vector3(0, 2.15, 0.05).applyQuaternion(this.q);
        this.m.compose(this.p.set(sg.x + off.x, y + off.y, sg.z + off.z), this.q, this.s);
        fm.setMatrixAt(i, this.m);
        const qb = this.q.clone().multiply(new THREE.Quaternion().setFromAxisAngle(this.up, Math.PI));
        const offB = new THREE.Vector3(0, 2.15, 0.03).applyQuaternion(this.q);
        this.m.compose(this.p.set(sg.x + offB.x, y + offB.y, sg.z + offB.z), qb, this.s);
        bm.setMatrixAt(i, this.m);
      });
      this.group.add(fm, bm);
    }
    this.group.add(signPoles);

    // --- Líneas de detención (continuas en STOP/semáforo, discontinuas en ceda el paso)
    const pos: number[] = [];
    for (const l of signals.stopLines) {
      const len = Math.hypot(l.b.x - l.a.x, l.b.z - l.a.z);
      const ux = (l.b.x - l.a.x) / len, uz = (l.b.z - l.a.z) / len;
      const nx = -uz * 0.2, nz = ux * 0.2;
      const pieces: [number, number][] = l.dashed ? Array.from({ length: Math.floor(len / 0.9) }, (_, i) => [i * 0.9, i * 0.9 + 0.5] as [number, number]) : [[0, len]];
      for (const [t0, t1] of pieces) {
        const a = { x: l.a.x + ux * t0, z: l.a.z + uz * t0 };
        const b = { x: l.a.x + ux * t1, z: l.a.z + uz * t1 };
        const y = (x: number, z: number) => heightAt(x, z) + 0.035;
        const P = [[a.x - nx, a.z - nz], [b.x - nx, b.z - nz], [b.x + nx, b.z + nz], [a.x + nx, a.z + nz]] as const;
        const tri = (i: number, j: number, k: number) => {
          for (const idx of [i, j, k]) pos.push(P[idx]![0], y(P[idx]![0], P[idx]![1]), P[idx]![1]);
        };
        // Orientación hacia arriba
        const cross = (P[1]![0] - P[0]![0]) * (P[2]![1] - P[0]![1]) - (P[1]![1] - P[0]![1]) * (P[2]![0] - P[0]![0]);
        if (cross < 0) {
          tri(0, 1, 2);
          tri(0, 2, 3);
        } else {
          tri(0, 2, 1);
          tri(0, 3, 2);
        }
      }
    }
    const lineGeo = G(new THREE.BufferGeometry());
    lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    lineGeo.computeVertexNormals();
    const lines = new THREE.Mesh(lineGeo, M(new THREE.MeshLambertMaterial({ color: 0xf2f2ee, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })));
    lines.renderOrder = 1;
    this.group.add(lines);

    // Crear los buffers de color desde el principio (el shader debe compilarse con color por instancia).
    const white = new THREE.Color(0xffffff);
    for (const im of [...this.bodies, this.brakes, this.pedBodies, this.pedHeads, this.pedLegs, this.pedArms]) for (let i = 0; i < im.count; i++) im.setColorAt(i, white);
    for (const o of this.group.children) {
      if (o instanceof THREE.InstancedMesh) this.disposables.push(o);
    }
  }

  update(traffic: Traffic | null, peds: Pedestrians | null, t: number, blinkOn: boolean) {
    // Coches (tráfico + aparcados en la zona de maniobras)
    // Sin crear arrays ni objetos por fotograma: se recorren las dos listas.
    const moving = traffic?.enabled ? traffic.cars : EMPTY;
    // Nunca más instancias que las reservadas en los buffers (evita errores de WebGL).
    const total = Math.min(moving.length + this.parked.length, this.maxCars);
    const dt = Math.max(0, Math.min(0.1, t - this.lastT));
    this.lastT = t;
    let nl = 0, nr = 0;
    KIND_N.fill(0);
    for (let i = 0; i < total; i++) {
      const ai = i < moving.length ? moving[i]! : null;
      const c = ai ?? this.parked[i - moving.length]!;
      // Cabeceo según la pendiente de la calle
      const fx = Math.sin(c.heading) * 1.3, fz = Math.cos(c.heading) * 1.3;
      const hf = heightAt(c.x + fx, c.z + fz), hr = heightAt(c.x - fx, c.z - fz);
      this.q.setFromAxisAngle(this.up, c.heading);
      if (hf !== hr) this.q.multiply(this.q2.setFromAxisAngle(this.ax, -Math.atan2(hf - hr, 2.6)));
      this.m.compose(this.p.set(c.x, (hf + hr) / 2, c.z), this.q, this.s.set(1, 1, 1));
      const kind = carKindOf(ai ? ai.id : i - moving.length);
      const k = KIND_N[kind]!++;
      const body = this.bodies[kind]!;
      body.setMatrixAt(k, this.m);
      this.darks[kind]!.setMatrixAt(k, this.m);
      body.setColorAt(k, this.c.setHex(c.color));
      this.brakes.setMatrixAt(i, this.m);
      this.carBlobs.setMatrixAt(i, this.m);
      this.brakes.setColorAt(i, this.c.setHex(c.braking ? 0xff2a1a : 0x4a0d0d));
      // Ruedas: giran según lo que avanza el coche
      if (ai) this.spin[i] = (this.spin[i]! + (ai.v * dt) / TRAFFIC_WHEEL_R) % (Math.PI * 2);
      this.q2.setFromAxisAngle(this.ax, ai ? this.spin[i]! : 0);
      for (let w = 0; w < 4; w++) {
        const [wx, wz] = TRAFFIC_WHEELS[w]!;
        this.m2.compose(this.v.set(wx + Math.sign(wx) * 0.03, TRAFFIC_WHEEL_R, wz), this.q2, this.s).premultiply(this.m);
        this.wheels.setMatrixAt(i * 4 + w, this.m2);
      }
      if (blinkOn && c.blinker === 'izquierda') this.blinkL.setMatrixAt(nl++, this.m);
      if (blinkOn && c.blinker === 'derecha') this.blinkR.setMatrixAt(nr++, this.m);
    }
    for (let k = 0; k < this.bodies.length; k++) {
      this.flush(this.bodies[k]!, KIND_N[k]!);
      this.flush(this.darks[k]!, KIND_N[k]!);
    }
    this.flush(this.wheels, total * 4);
    this.flush(this.brakes, total);
    this.flush(this.carBlobs, total);
    this.blinkL.count = nl;
    this.blinkR.count = nr;
    this.blinkL.instanceMatrix.needsUpdate = this.blinkR.instanceMatrix.needsUpdate = true;

    // Peatones: piernas y brazos se balancean al ritmo del paso
    const list = peds?.peds ?? EMPTY_PEDS;
    const nPeds = Math.min(list.length, this.pedBodies.instanceMatrix.count);
    for (let i = 0; i < nPeds; i++) {
      const p = list[i]!;
      const walking = p.state !== 'wait' && p.pauseT <= 0;
      const swing = walking ? Math.sin(p.phase) : 0;
      const bob = walking ? Math.abs(Math.cos(p.phase)) * 0.025 : 0;
      const size = 0.93 + ((p.id * 37) % 13) / 100;
      this.q.setFromAxisAngle(this.up, p.heading);
      this.m.compose(this.p.set(p.x, p.y, p.z), this.q, this.s.set(size, size, size));
      this.pedBlobs.setMatrixAt(i, this.m);
      this.m.compose(this.p.set(p.x, p.y + bob, p.z), this.q, this.s);
      this.pedBodies.setMatrixAt(i, this.m);
      this.pedHeads.setMatrixAt(i, this.m);
      this.pedBodies.setColorAt(i, this.c.setHex(p.color));
      const skin = SKIN[p.id % SKIN.length]!, trousers = TROUSERS[(p.id * 5) % TROUSERS.length]!;
      this.pedHeads.setColorAt(i, this.c.setHex(skin));
      this.s.set(1, 1, 1);
      for (let k = 0; k < 2; k++) {
        const side = k ? -1 : 1;
        this.q2.setFromAxisAngle(this.ax, swing * side * 0.52);
        this.m2.compose(this.v.set(side * 0.085, HIP_Y, 0), this.q2, this.s).premultiply(this.m);
        this.pedLegs.setMatrixAt(i * 2 + k, this.m2);
        this.pedLegs.setColorAt(i * 2 + k, this.c.setHex(trousers));
        this.q2.setFromAxisAngle(this.ax, -swing * side * 0.42);
        this.m2.compose(this.v.set(side * 0.25, SHOULDER_Y, 0), this.q2, this.s).premultiply(this.m);
        this.pedArms.setMatrixAt(i * 2 + k, this.m2);
        this.pedArms.setColorAt(i * 2 + k, this.c.setHex(skin));
      }
    }
    this.flush(this.pedBodies, nPeds);
    this.flush(this.pedHeads, nPeds);
    this.flush(this.pedBlobs, nPeds);
    this.flush(this.pedLegs, nPeds * 2);
    this.flush(this.pedArms, nPeds * 2);

    // Semáforos
    const lights = this.signals.lights;
    for (let i = 0; i < lights.length; i++) {
      const h = lights[i]!;
      const col = lightColor(h.junctionId, h.axis, t);
      this.lamps.setColorAt(i * 3, col === 'rojo' ? RED_ON : RED_OFF);
      this.lamps.setColorAt(i * 3 + 1, col === 'ambar' ? AMB_ON : AMB_OFF);
      this.lamps.setColorAt(i * 3 + 2, col === 'verde' ? GRN_ON : GRN_OFF);
    }
    if (this.lamps.instanceColor) this.lamps.instanceColor.needsUpdate = true;
  }

  private flush(im: THREE.InstancedMesh, count: number) {
    im.count = count;
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
  }

  dispose() {
    for (const d of this.disposables) d.dispose();
  }
}
