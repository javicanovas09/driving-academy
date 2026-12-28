/**
 * Detalles de la carrocería del alumno dibujados por píxel sobre la chapa:
 * lunas con junta de goma, juntas de puertas y capó, calandra, faros y pilotos.
 * Al ser funciones de distancia, los bordes salen nítidos a cualquier distancia
 * y las ópticas se adaptan a la curva de la carrocería sin añadir triángulos.
 */
import * as THREE from 'three';

export interface CarLights {
  /** 0 apagado · posición · cruce · carretera. */
  uHead: { value: number };
  uTail: { value: number };
  uBlinkL: { value: number };
  uBlinkR: { value: number };
  uReverse: { value: number };
}

export function createCarLights(): CarLights {
  return { uHead: { value: 0 }, uTail: { value: 0 }, uBlinkL: { value: 0 }, uBlinkR: { value: 0 }, uReverse: { value: 0 } };
}

const COMMON = /* glsl */ `
varying vec3 vCar;
float rbox(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
/** 1 dentro (d < 0), con borde suavizado al tamaño del píxel. */
float fillAA(float d) { return 1.0 - smoothstep(-0.5, 0.5, d / max(fwidth(d), 1e-5)); }
/** Línea fina de media anchura w; se desvanece cuando es más fina que un píxel. */
float seam(float d, float w) { float f = max(fwidth(d), 1e-5); return (1.0 - smoothstep(w, w + f, abs(d))) * min(1.0, 2.0 * w / f + 0.25); }
`;

/** Añade código justo antes de calcular la luz, cuando color, rugosidad y metal ya están resueltos. */
function hook(m: THREE.Material, key: string, uniforms: object, vertHead: string, vertBody: string, fragHead: string, fragBody: string) {
  const prev = m.onBeforeCompile.bind(m);
  const prevKey = m.customProgramCacheKey.bind(m);
  m.onBeforeCompile = (sh, r) => {
    prev(sh, r);
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = `varying vec3 vCar;\n${vertHead}` + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>\nvCar = position;\n${vertBody}`);
    sh.fragmentShader = COMMON + fragHead + sh.fragmentShader.replace('#include <lights_physical_fragment>', `${fragBody}\n#include <lights_physical_fragment>`);
  };
  m.customProgramCacheKey = () => `${prevKey()}|${key}`;
}

/** Radio del hueco del paso de rueda. */
export const ARCH_CUT = 0.385;

/** Carrocería inferior: pasos de rueda recortados, juntas, calandra, ópticas. */
export function patchBody(m: THREE.MeshPhysicalMaterial, L: CarLights, axle: number, wheelR: number) {
  hook(m, 'chapa', L, '', '', /* glsl */ `
uniform float uHead; uniform float uTail; uniform float uBlinkL; uniform float uBlinkR; uniform float uReverse;
`, /* glsl */ `
  {
    vec3 p = vCar;
    float ax = abs(p.x);
    float arch = min(length(p.zy - vec2(${axle.toFixed(3)}, ${wheelR.toFixed(3)})), length(p.zy - vec2(${(-axle).toFixed(3)}, ${wheelR.toFixed(3)}))) - ${ARCH_CUT.toFixed(3)};
    bool shell = ax < 0.925;
    if (shell && ax > 0.5 && arch < 0.0) discard;
    float blink = p.x > 0.0 ? uBlinkL : uBlinkR;
    float black = 0.0, line = 0.0;
    vec3 glow = vec3(0.0);
    // Todas las distancias se calculan fuera de los «if»: las derivadas no valen dentro de una rama.
    float kArch = fillAA(arch - 0.022), kSill = fillAA(p.y - 0.285);
    float jDoorF = seam(rbox(vec2(p.z - 0.27, p.y - 0.66), vec2(0.67, 0.34), 0.07), 0.0035);
    float jDoorR = seam(rbox(vec2(p.z + 0.80, p.y - 0.66), vec2(0.38, 0.34), 0.07), 0.0035);
    float jHood = seam(rbox(vec2(p.x, p.z - 1.0), vec2(0.66 - (p.z - 1.0) * 0.1, 0.99), 0.12), 0.0035);
    float jCap = seam(rbox(vec2(p.z + 1.62, p.y - 0.84), vec2(0.075, 0.055), 0.02), 0.003);
    float jGate = seam(rbox(vec2(p.x, p.y - 0.84), vec2(0.6, 0.27), 0.06), 0.0035);
    float g1 = rbox(vec2(p.x, p.y - 0.655), vec2(0.27, 0.028), 0.012), g2 = rbox(vec2(p.x, p.y - 0.5), vec2(0.56 - (0.55 - p.y) * 0.5, 0.05), 0.03);
    float kG1 = fillAA(g1), kG2 = fillAA(g2), kChrome = seam(g1 - 0.004, 0.004);
    float kDiff = fillAA(rbox(vec2(p.x, p.y - 0.43), vec2(0.56, 0.045), 0.03));
    float yh = p.y - 0.655 - (ax - 0.4) * 0.05, yt = p.y - 0.79 - (ax - 0.4) * 0.06;
    float pr = min(length(vec2(ax - 0.47, p.y - 0.665)), length(vec2(ax - 0.61, p.y - 0.67)));
    float kHead = fillAA(max(rbox(vec2(ax - 0.62, yh), vec2(0.29, 0.052), 0.03), 1.76 - p.z));
    float kLens = fillAA(pr - 0.036), kRing = seam(pr - 0.038, 0.004), kDrl = fillAA(abs(yh + 0.035) - 0.007);
    float kTail = fillAA(max(rbox(vec2(ax - 0.66, yt), vec2(0.29, 0.056), 0.03), p.z + 1.86));
    float kStrip = fillAA(abs(yt - 0.022) - 0.011), kLow = fillAA(abs(yt + 0.024) - 0.013);
    if (shell) {
      black = max(kArch * step(0.6, ax), kSill);
      if (ax > 0.7 && abs(p.z) < 1.5) line = max(jDoorF, jDoorR * step(p.z, -0.41));
      if (p.y > 0.7 && p.z > 0.9) line = max(line, jHood);
      if (p.x < -0.7) line = max(line, jCap);
      if (p.z > 0.0) {
        // Calandras y faro envolvente: carcasa oscura, dos proyectores y tira de luz diurna
        float front = step(1.95, p.z);
        black = max(black, front * max(kG1, kG2));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.5), front * kChrome);
        vec3 c = mix(vec3(0.03, 0.034, 0.04), vec3(0.75, 0.8, 0.86), kLens * 0.55 + kRing * 0.5);
        diffuseColor.rgb = mix(diffuseColor.rgb, c, kHead);
        roughnessFactor = mix(roughnessFactor, 0.12, kHead);
        metalnessFactor = mix(metalnessFactor, 0.1, kHead);
        glow += kHead * vec3(1.0, 0.96, 0.88) * (kLens * uHead * 2.4 + 0.12 * uHead);
        glow += kHead * kDrl * mix(vec3(0.75, 0.82, 0.9) * (0.35 + min(uHead, 1.0)), vec3(1.6, 0.62, 0.05), blink);
      } else {
        // Portón, difusor y piloto envolvente
        float back = step(p.z, -1.95);
        line = max(line, back * jGate * (1.0 - kTail));
        black = max(black, back * kDiff);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.17, 0.004, 0.006), kTail);
        roughnessFactor = mix(roughnessFactor, 0.12, kTail);
        metalnessFactor = mix(metalnessFactor, 0.0, kTail);
        float rev = kLow * step(ax, 0.5);
        glow += kTail * vec3(0.95, 0.012, 0.012) * (uTail * 0.35 + kStrip * uTail * 1.1);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.6, 0.6, 0.62), kTail * rev);
        glow += kTail * rev * vec3(1.5) * uReverse;
        glow += kTail * kLow * step(0.5, ax) * vec3(1.6, 0.55, 0.02) * blink;
      }
    }
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.012, 0.013, 0.015), black);
    metalnessFactor = mix(metalnessFactor, 0.0, black);
    roughnessFactor = mix(roughnessFactor, 0.7, black);
    diffuseColor.rgb *= 1.0 - 0.88 * line;
    totalEmissiveRadiance += glow;
  }`);
}

/**
 * Habitáculo: una sola malla de chapa en la que el shader pinta las lunas.
 * `aU` = coordenadas de la sección (−1..1 a lo ancho y a lo alto).
 */
export function patchCabin(m: THREE.MeshPhysicalMaterial, wsTop: number) {
  hook(m, 'cabina', {}, 'attribute vec2 aU;\nvarying vec2 vU;\n', 'vU = aU;\n', 'varying vec2 vU;\n', /* glsl */ `
  {
    vec3 p = vCar;
    float u = abs(vU.x);
    float d = 1.0;
    // Parabrisas y luneta (cara superior de la sección)
    float ws = rbox(vec2(vU.x * 0.7, (p.z - ${(wsTop + 0.31).toFixed(3)}) * 1.25), vec2(0.6, 0.355), 0.07);
    float rs = rbox(vec2(vU.x * 0.7, (p.z + 1.6) * 1.35), vec2(0.565, 0.36), 0.09);
    if (vU.y > 0.0) d = min(ws, rs);
    // Ventanillas (costado): polígono inclinado delante y detrás
    if (u > 0.8) {
      float belt = 0.9 + 0.08 * ((0.95 - p.z) / 2.73) + 0.03;
      vec2 q = p.zy;
      float s = max(belt - q.y, q.y - 1.372);
      s = max(s, dot(q - vec2(0.8, 0.95), normalize(vec2(0.42, 0.46))));
      s = max(s, dot(q - vec2(-1.62, 1.0), normalize(vec2(-0.38, 0.26))));
      d = min(d, s);
      // Montante B y esquina trasera en negro
      d = max(d, 0.03 - abs(q.x + 0.42));
    }
    float glassK = fillAA(d + 0.014), seal = fillAA(d) * (1.0 - glassK);
    float pillar = u > 0.8 ? fillAA(max(abs(p.z + 0.42) - 0.045, p.y - 1.38)) * step(0.93, p.y) * (1.0 - glassK) : 0.0;
    float dark = max(seal, pillar);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.012, 0.013, 0.015), dark);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.012, 0.018, 0.024), glassK);
    roughnessFactor = mix(mix(roughnessFactor, 0.6, dark), 0.05, glassK);
    metalnessFactor = mix(metalnessFactor, 0.0, max(dark, glassK));
  }`);
}

/** Matrícula ficticia (formato español: 4 cifras y 3 letras). */
export function plateTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 56;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#f4f4ef';
  ctx.fillRect(0, 0, 256, 56);
  ctx.fillStyle = '#1d3f9a';
  ctx.fillRect(0, 0, 26, 56);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 15px Helvetica, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('E', 13, 46);
  ctx.fillStyle = '#15171a';
  ctx.font = 'bold 40px Helvetica, Arial, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText('0000 PRC', 142, 30);
  ctx.strokeStyle = '#15171a';
  ctx.lineWidth = 3;
  ctx.strokeRect(1.5, 1.5, 253, 53);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
