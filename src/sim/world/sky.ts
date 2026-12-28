/**
 * Cielo: cúpula con degradado por vértice y, en el shader, nubes que se mueven
 * despacio y el resplandor del sol. Las nubes salen de una textura de ruido
 * generada una sola vez (dos lecturas por píxel; sin volúmenes ni pases extra).
 */
import * as THREE from 'three';
import { SUN_OFFSET } from './bake';
import { fbm, rng, to8 } from './pbr/noise';

export interface Sky {
  mesh: THREE.Mesh;
  time: { value: number };
  /** `clouds`: 0 = raso, 1 = cubierto. */
  setWeather(tint: number, clouds: number): void;
  dispose(): void;
}

function cloudTexture(): THREE.DataTexture {
  const N = 256;
  const a = fbm(N, 4, 6, rng(88), 0.55), b = fbm(N, 9, 5, rng(89), 0.55);
  const px = new Uint8Array(N * N * 4);
  for (let i = 0; i < N * N; i++) px.set([to8(a[i]!), to8(b[i]!), 0, 255], i * 4);
  const t = new THREE.DataTexture(px, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

export function buildSky(radius: number, horizon: THREE.Color, zenith: THREE.Color): Sky {
  const g = new THREE.SphereGeometry(radius, 32, 20, 0, Math.PI * 2, 0, Math.PI / 2 + 0.15);
  const pos = g.attributes.position!;
  const cols: number[] = [];
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const h = Math.max(0, pos.getY(i) / radius);
    c.copy(horizon).lerp(zenith, Math.pow(h, 0.55));
    cols.push(c.r, c.g, c.b);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  const tex = cloudTexture();
  const time = { value: 0 };
  const cover = { value: 0.4 };
  const m = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uClouds: { value: tex }, uSkyT: time, uCover: cover, uSunDir: { value: SUN_OFFSET.clone().normalize() } });
    sh.vertexShader = 'varying vec3 vDir;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvDir = position;');
    sh.fragmentShader = /* glsl */ `
      uniform sampler2D uClouds;
      uniform float uSkyT;
      uniform float uCover;
      uniform vec3 uSunDir;
      varying vec3 vDir;
    ` + sh.fragmentShader.replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
      {
        vec3 d = normalize(vDir);
        float sunA = max(0.0, dot(d, uSunDir));
        float clear = 1.0 - smoothstep(0.55, 0.95, uCover);
        diffuseColor.rgb += clear * (vec3(1.0, 0.86, 0.62) * (0.16 * pow(sunA, 12.0) + 0.5 * pow(sunA, 160.0)) + vec3(6.0, 5.6, 4.8) * smoothstep(0.99955, 0.99985, sunA));
        if (d.y > 0.015) {
          // Proyección sobre un techo plano: las nubes se aprietan hacia el horizonte
          vec2 uv = d.xz / (d.y + 0.16);
          float n = texture2D(uClouds, uv * 0.085 + vec2(uSkyT * 0.0007, uSkyT * 0.0003)).r * 0.68
                  + texture2D(uClouds, uv * 0.24 + vec2(uSkyT * 0.0013, 0.37)).g * 0.32;
          float edge = mix(0.66, 0.2, uCover);
          float den = smoothstep(edge, edge + 0.2, n) * smoothstep(0.015, 0.16, d.y);
          // Panza gris y bordes claros, más luminosos cerca del sol
          float thick = smoothstep(edge + 0.08, edge + 0.42, n);
          vec3 cloud = mix(vec3(1.0), vec3(0.62, 0.66, 0.72), thick * mix(0.7, 1.0, uCover)) + vec3(0.25, 0.2, 0.12) * pow(sunA, 6.0) * clear;
          diffuseColor.rgb = mix(diffuseColor.rgb, cloud * diffuse, den * 0.92);
        }
      }`);
  };
  m.customProgramCacheKey = () => 'cielo';
  const mesh = new THREE.Mesh(g, m);
  mesh.renderOrder = -10;
  mesh.frustumCulled = false;
  return {
    mesh,
    time,
    setWeather(tint, clouds) {
      m.color.setHex(tint);
      cover.value = clouds;
    },
    dispose() {
      g.dispose();
      m.dispose();
      tex.dispose();
    },
  };
}
