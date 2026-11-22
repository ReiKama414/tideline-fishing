import * as THREE from 'three';
import { mulberry32, TAU } from '@/core/math';
import { NOISE_GLSL, SKY_FUNCS, SKY_UNIFORMS } from '@/rendering/skyGlsl';
import { applyEnvToSky, makeSkyUniforms } from '@/weather/SkySystem';
import type { Env } from '@/weather/environment';
import { GRID_N, HALF, WORLD_SIZE, type HeightGrid } from '@/world/terrain';
import { WAVES } from './gerstner';

export interface OceanQuality {
  rings: number;
  segments: number;
  fragWaves: number;
  ripples: number;
  reflection: boolean;
}

const MAX_RIPPLES = 16;

const vert = /* glsl */ `
precision highp float;
uniform vec4 uWaveA[8];
uniform vec3 uWaveB[8];
uniform float uTime;
uniform float uWaveScale;
uniform sampler2D uDepthMap;
uniform float uWorldSize;
uniform vec3 uCenter;
varying vec3 vWorld;
varying vec2 vBase;
varying float vCrest;
varying float vFog;
varying float vGround;

float shoreFactor(float d) { return 0.12 + 0.88 * smoothstep(0.2, 14.0, d); }

void main() {
  vec3 p = position + vec3(uCenter.x, 0.0, uCenter.z);
  vec2 base = p.xz;
  vec2 uv = base / uWorldSize + 0.5;
  float ground = texture2D(uDepthMap, uv).r;
  // Outside the world map the sea is treated as open deep water.
  vec2 outside = abs(uv - 0.5);
  float inside = step(max(outside.x, outside.y), 0.499);
  ground = mix(-60.0, ground, inside);
  float depth = max(-ground, 0.0);
  float a = uWaveScale * shoreFactor(depth);
  // Fade waves at the far field where the mesh cannot resolve them.
  float dist = length(position.xz);
  float lodFade = 1.0 - smoothstep(900.0, 3200.0, dist);
  a *= lodFade;
  vec3 disp = vec3(0.0);
  float crest = 0.0;
  for (int i = 0; i < 8; i++) {
    vec4 w = uWaveA[i];
    vec3 b = uWaveB[i];
    float th = w.z * dot(w.xy, base) - w.w * uTime + b.z;
    float s = sin(th), c = cos(th);
    float A = b.x * a;
    disp.x += b.y * A * w.x * c;
    disp.z += b.y * A * w.y * c;
    disp.y += A * s;
    crest += A * w.z * b.y * s;
  }
  vec3 world = p + disp;
  vBase = base;
  vWorld = world;
  vCrest = crest;
  vGround = ground;
  vec4 mv = viewMatrix * vec4(world, 1.0);
  vFog = -mv.z;
  gl_Position = projectionMatrix * mv;
}
`;

const frag = /* glsl */ `
precision highp float;
uniform vec4 uWaveA[8];
uniform vec3 uWaveB[8];
uniform float uTime;
uniform float uWaveScale;
uniform sampler2D uDetail;
uniform sampler2D uDepthMap;
uniform sampler2D uReflection;
uniform float uHasReflection;
uniform mat4 uReflectionMatrix;
uniform float uWorldSize;
uniform vec3 uDeep;
uniform vec3 uShallow;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform vec3 uSunTint;
uniform float uSunStrength;
uniform float uRain;
uniform vec3 uCam;
uniform float uUnder;
uniform float uBio;
uniform vec3 uBioCenter;
uniform vec4 uRipples[${MAX_RIPPLES}];
uniform vec4 uBoat;
uniform float uBoatSpeed;
${SKY_UNIFORMS}
${NOISE_GLSL}
${SKY_FUNCS}
varying vec3 vWorld;
varying vec2 vBase;
varying float vCrest;
varying float vFog;
varying float vGround;

vec3 detailN(vec2 uv) {
  vec2 n = texture2D(uDetail, uv).rg * 2.0 - 1.0;
  return vec3(n.x, 0.0, n.y);
}

void main() {
  vec3 view = uCam - vWorld;
  float dist = length(view);
  vec3 V = view / max(dist, 1e-3);

  // Analytic wave normal plus multi-scale detail, fading detail with distance.
  float depth = max(-vGround, 0.0);
  float a = uWaveScale * (0.12 + 0.88 * smoothstep(0.2, 14.0, depth));
  vec2 slope = vec2(0.0);
  for (int i = 0; i < FRAG_WAVES; i++) {
    vec4 w = uWaveA[i];
    vec3 b = uWaveB[i];
    float th = w.z * dot(w.xy, vBase) - w.w * uTime + b.z;
    slope += w.xy * (w.z * b.x * a * cos(th));
  }
  float nearF = exp(-dist * 0.006);
  float midF = exp(-dist * 0.0016);
  vec3 dn = detailN(vBase * 0.071 + uTime * vec2(0.016, 0.009)) * 0.42
          + detailN(vBase * 0.19 + uTime * vec2(-0.03, 0.022)) * 0.34 * midF
          + detailN(vBase * 0.57 + uTime * vec2(0.066, -0.054)) * 0.26 * nearF;
  float chop = 0.42 + 0.5 * uWaveScale;
  slope += dn.xz * chop;

  // Rain dimples.
  if (uRain > 0.01) {
    vec2 rc = floor(vBase * 3.0);
    float ph = tlHash(rc);
    float age = fract(uTime * 1.2 + ph);
    float rr = length(fract(vBase * 3.0) - 0.5);
    float ring = sin((rr - age * 0.5) * 48.0) * (1.0 - age) * (1.0 - smoothstep(0.1, 0.5, rr));
    slope += normalize(fract(vBase * 3.0) - 0.5 + 1e-3) * ring * 0.1 * uRain * nearF * step(0.5, ph + uRain * 0.5);
  }

  // Expanding rings from bait, fish and hull contact.
  float rippleFoam = 0.0;
  for (int i = 0; i < RIPPLES; i++) {
    vec4 r = uRipples[i];
    if (r.w <= 0.0) continue;
    float age = uTime - r.z;
    if (age < 0.0 || age > 5.0) continue;
    vec2 dv = vBase - r.xy;
    float d = length(dv);
    float front = age * 1.7 + 0.1;
    float env = exp(-age * 1.05) * (1.0 - smoothstep(0.0, 1.6 + age * 0.7, abs(d - front)));
    float wv = sin((d - front) * 8.0);
    slope += (dv / max(d, 0.05)) * wv * env * 0.42 * r.w;
    rippleFoam += env * smoothstep(0.65, 1.0, wv) * r.w * 0.5 + r.w * exp(-age * 3.0) * smoothstep(0.9 + age, 0.0, d) * 0.8;
  }

  // Kelvin wake behind the boat.
  float wakeFoam = 0.0;
  if (uBoatSpeed > 0.15) {
    vec2 rel = vBase - uBoat.xy;
    vec2 f = uBoat.zw;
    float along = -dot(rel, f);
    float across = dot(rel, vec2(-f.y, f.x));
    if (along > -1.0) {
      float halfW = 1.0 + max(along, 0.0) * 0.355;
      float t = abs(across) / halfW;
      float life = exp(-max(along, 0.0) * 0.024);
      float arm = smoothstep(0.62, 1.0, t) * (1.0 - smoothstep(0.98, 1.16, t));
      float center = (1.0 - smoothstep(0.0, 0.4, t)) * exp(-max(along, 0.0) * 0.06);
      float tex = texture2D(uDetail, vBase * 0.3 + uTime * 0.02).b;
      float speedK = clamp(uBoatSpeed / 8.0, 0.0, 1.0);
      wakeFoam = (arm * 0.62 + center) * life * speedK * smoothstep(0.3, 0.72, tex + 0.35 * center);
      float wv = sin(along * 2.3 - abs(across) * 1.6);
      slope += vec2(-f.y, f.x) * sign(across) * wv * arm * life * 0.25 * speedK;
    }
  }

  vec3 N = normalize(vec3(-slope.x, 1.0, -slope.y));

  // Under the surface, looking up: bright Snell window, dark total reflection elsewhere.
  if (uUnder > 0.5) {
    float cosT = clamp(dot(-V, vec3(0.0, 1.0, 0.0)) * -1.0, 0.0, 1.0);
    vec3 Nb = -N;
    float win = smoothstep(0.62, 0.8, abs(dot(V, Nb)));
    vec3 up = reflect(-V, Nb);
    vec3 refr = refract(-V, Nb, 1.33);
    vec3 skyC = tlSkyGradient(normalize(vec3(refr.x, abs(refr.y) + 0.05, refr.z)));
    vec3 tir = mix(uDeep, uShallow, 0.6) * 0.8;
    vec3 col = mix(tir, skyC * 1.15 + uSunTint * pow(max(dot(normalize(refr), uSunDir), 0.0), 60.0) * 1.5, win);
    float fogK = 1.0 - exp(-dist * 0.035);
    col = mix(col, mix(uDeep, uShallow, 0.35), fogK);
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    return;
  }

  // Fresnel with a slight floor; grazing water reads as sky.
  float cosV = clamp(dot(V, N), 0.0, 1.0);
  float F = 0.02 + 0.98 * pow(1.0 - cosV, 5.0);
  F = clamp(F * 0.86, 0.0, 0.78);

  // Reflection: planar render when available, analytic sky otherwise.
  vec3 R = reflect(-V, N);
  R.y = abs(R.y) + 0.002;
  vec3 refl = tlSkyGradient(normalize(R));
  #ifdef CHEAP_CLOUD_REFLECTION
    float cn = tlNoise(R.xz / (R.y + 0.15) * 2.0);
    refl = mix(refl, mix(uCloudDark, uCloudLit, 0.7), smoothstep(0.55, 0.85, cn) * uCloud);
  #endif
  if (uHasReflection > 0.5) {
    vec4 rc = uReflectionMatrix * vec4(vWorld.x, 0.0, vWorld.z, 1.0);
    vec2 ruv = rc.xy / rc.w;
    ruv += N.xz * vec2(0.06, 0.11) * clamp(50.0 / (dist + 22.0), 0.2, 1.0);
    // A few taps along the wave normal: real water smears a reflection, it never mirrors one.
    vec2 spread = N.xz * vec2(0.012, 0.03) + vec2(0.0015, 0.004);
    vec3 planar = texture2D(uReflection, clamp(ruv, 0.002, 0.998)).rgb * 0.34;
    planar += texture2D(uReflection, clamp(ruv + spread, 0.002, 0.998)).rgb * 0.22;
    planar += texture2D(uReflection, clamp(ruv - spread, 0.002, 0.998)).rgb * 0.22;
    planar += texture2D(uReflection, clamp(ruv + spread * 2.2, 0.002, 0.998)).rgb * 0.11;
    planar += texture2D(uReflection, clamp(ruv - spread * 2.2, 0.002, 0.998)).rgb * 0.11;
    refl = mix(refl, planar, 0.9);
  }

  // Water body: depth tint, plus light scattered through wave crests.
  float column = depth / max(cosV * 0.75 + 0.25, 0.12);
  float depthT = 1.0 - exp(-column * 0.21);
  vec3 body = mix(uShallow, uDeep, depthT);
  // Troughs fall dark and crests catch the light, which is what gives a sea its volume.
  body *= mix(0.68, 1.16, clamp(vCrest * 1.3 + 0.5, 0.0, 1.0));
  float scatter = pow(clamp(vCrest * 0.9 + 0.5, 0.0, 1.0), 2.0);
  float towardSun = pow(max(dot(-V, vec3(uSunDir.x, 0.0, uSunDir.z)) * -1.0, 0.0), 2.0);
  body += uShallow * (0.06 + 0.32 * towardSun) * scatter * uSunStrength * (0.5 + 0.5 * depthT);

  // Sun glitter widens with distance so the path of light survives mip-mapped normals.
  vec3 Hh = normalize(uSunDir + V);
  float nh = max(dot(N, Hh), 0.0);
  float shin = mix(720.0, 96.0, clamp(dist / 1400.0, 0.0, 1.0));
  float sunUp = smoothstep(-0.05, 0.03, uSunDir.y);
  float glitter = pow(nh, shin) * (shin * 0.018 + 0.5) * (0.3 + 0.7 * smoothstep(5.0, 90.0, dist));
  vec3 spec = uSunTint * glitter * uSunVisible * sunUp * 1.2;
  // Moon path at night.
  vec3 Hm = normalize(uMoonDir + V);
  spec += vec3(0.5, 0.58, 0.75) * pow(max(dot(N, Hm), 0.0), 320.0) * 3.0 * uStars;

  vec3 col = mix(body, refl, F) + spec;

  // Foam: shoreline bands, crests in rough water, wakes, contact rings.
  vec2 wuv = vBase / uWorldSize + 0.5;
  vec4 mapS = texture2D(uDepthMap, wuv);
  float foamTex = texture2D(uDetail, vBase * 0.21 + uTime * vec2(0.011, -0.008)).b;
  float foamFine = texture2D(uDetail, vBase * 0.73 - uTime * vec2(0.02, 0.013)).b;
  float tn = foamTex * 0.65 + foamFine * 0.35;
  float wash = sin(depth * 3.6 - uTime * 0.85 + foamTex * 5.0) * 0.5 + 0.5;
  float shore = (1.0 - smoothstep(0.0, 1.35, depth)) * (0.45 + 0.75 * wash);
  float shoreFoam = smoothstep(0.32, 0.72, tn + shore * 0.62 - 0.22) * (1.0 - smoothstep(0.1, 1.7, depth));
  shoreFoam = max(shoreFoam, mapS.g * 0.7 * smoothstep(0.5, 0.78, tn + 0.1));
  float crestFoam = smoothstep(0.62, 1.05, vCrest * 0.9 + (uWaveScale - 0.95) * 0.8) * smoothstep(0.38, 0.7, tn);
  float foam = clamp(shoreFoam + crestFoam * 0.7 + wakeFoam + rippleFoam, 0.0, 1.0);
  vec3 foamCol = (uFogColor * 0.3 + vec3(0.58)) * (0.42 + 0.58 * uSunStrength);
  col = mix(col, foamCol, foam * 0.9);

  // Bioluminescence at the cove: glowing crests and disturbed water.
  if (uBio > 0.01) {
    float bd = length(vBase - uBioCenter.xz);
    float inCove = (1.0 - smoothstep(uBioCenter.y * 0.6, uBioCenter.y, bd));
    float spark = smoothstep(0.62, 0.9, foamFine) * smoothstep(0.35, 0.8, foamTex);
    float agitate = clamp(rippleFoam * 3.0 + wakeFoam * 2.0 + shoreFoam, 0.0, 1.0);
    col += vec3(0.1, 0.72, 0.85) * (spark * 0.22 * exp(-dist * 0.016) + agitate * 0.85) * inCove * uBio;
  }

  // Shallows show the seabed through alpha; deep water is opaque.
  float alpha = 1.0 - exp(-column * 0.3);
  alpha = clamp(alpha + 0.06, 0.0, 1.0);
  alpha = max(alpha, F);
  alpha = max(alpha, foam * 0.92);
  alpha *= smoothstep(-0.02, 0.1, depth + 0.35);

  float fogK = 1.0 - exp(-uFogDensity * uFogDensity * vFog * vFog * 1.0);
  fogK = max(fogK, 1.0 - exp(-vFog * uFogDensity));
  float horizonFade = smoothstep(2400.0, 7400.0, vFog);
  col = mix(col, uFogColor, max(fogK, horizonFade * 0.86));

  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/** Tileable normal/height texture: a sum of periodic directional waves, computed once at load. */
function makeDetailTexture(size: number): THREE.DataTexture {
  const rng = mulberry32(777);
  const data = new Uint8Array(size * size * 4);
  const h = new Float32Array(size * size);
  const comps: { kx: number; ky: number; amp: number; ph: number }[] = [];
  for (let i = 0; i < 34; i++) {
    const r = 1 + Math.floor(Math.pow(rng(), 1.8) * 26);
    const a = rng() * TAU;
    const kx = Math.round(Math.cos(a) * r);
    const ky = Math.round(Math.sin(a) * r);
    if (kx === 0 && ky === 0) continue;
    comps.push({ kx, ky, amp: 1 / (1 + Math.hypot(kx, ky) * 0.55), ph: rng() * TAU });
  }
  // Separable phase tables keep this fast enough to run during loading.
  for (const c of comps) {
    const cx = new Float32Array(size);
    const sx = new Float32Array(size);
    const cy = new Float32Array(size);
    const sy = new Float32Array(size);
    for (let i = 0; i < size; i++) {
      const u = (i / size) * TAU;
      cx[i] = Math.cos(c.kx * u + c.ph);
      sx[i] = Math.sin(c.kx * u + c.ph);
      cy[i] = Math.cos(c.ky * u);
      sy[i] = Math.sin(c.ky * u);
    }
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        h[y * size + x]! += c.amp * (cx[x]! * cy[y]! - sx[x]! * sy[y]!);
      }
    }
  }
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of h) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const scale = 1 / (hi - lo);
  // Normalise slopes by their RMS, so the stored range is fully used whatever the wave mix.
  let sum = 0;
  for (let i = 0; i < size * size; i++) {
    const d = h[i]! - h[(i + 1) % (size * size)]!;
    sum += d * d;
  }
  const slopeScale = 0.28 / (Math.sqrt(sum / (size * size)) * 2);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const dx = (h[y * size + ((x + 1) % size)]! - h[y * size + ((x + size - 1) % size)]!) * slopeScale;
      const dy = (h[((y + 1) % size) * size + x]! - h[((y + size - 1) % size) * size + x]!) * slopeScale;
      data[i * 4] = Math.max(0, Math.min(255, 127.5 + dx * 127.5));
      data[i * 4 + 1] = Math.max(0, Math.min(255, 127.5 + dy * 127.5));
      data[i * 4 + 2] = (h[i]! - lo) * scale * 255;
      data[i * 4 + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/** Terrain height (R) and contact-foam mask (G) as a half-float texture, read by the water. */
function makeDepthTexture(grid: HeightGrid, foamPoints: readonly { x: number; z: number; r: number }[]): THREE.DataTexture {
  const size = 1024;
  const data = new Uint16Array(size * size * 4);
  const mask = new Float32Array(size * size);
  const toCell = size / WORLD_SIZE;
  for (const p of foamPoints) {
    const cx = (p.x + HALF) * toCell;
    const cz = (p.z + HALF) * toCell;
    const r = Math.max(p.r * toCell, 1.5);
    for (let j = Math.floor(cz - r - 1); j <= cz + r + 1; j++) {
      for (let i = Math.floor(cx - r - 1); i <= cx + r + 1; i++) {
        if (i < 0 || j < 0 || i >= size || j >= size) continue;
        const d = Math.hypot(i - cx, j - cz) / r;
        const v = Math.max(0, 1 - d);
        mask[j * size + i] = Math.max(mask[j * size + i]!, v);
      }
    }
  }
  const toHalf = THREE.DataUtils.toHalfFloat;
  const stride = (GRID_N - 1) / size;
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const k = (j * size + i) * 4;
      data[k] = toHalf(grid.at(Math.round(i * stride), Math.round(j * stride)));
      data[k + 1] = toHalf(mask[j * size + i]!);
      data[k + 3] = toHalf(1);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/** Polar grid that follows the camera: dense under foot, coarse out to the horizon. */
function makeGrid(rings: number, segments: number): THREE.BufferGeometry {
  const positions = new Float32Array((rings + 1) * segments * 3 + 3);
  const index: number[] = [];
  let k = 3;
  const inner = 0.9;
  const outer = 9000;
  const ratio = Math.pow(outer / inner, 1 / rings);
  for (let r = 0; r <= rings; r++) {
    const radius = inner * Math.pow(ratio, r);
    for (let s = 0; s < segments; s++) {
      const a = (s / segments) * TAU;
      positions[k++] = Math.cos(a) * radius;
      positions[k++] = 0;
      positions[k++] = Math.sin(a) * radius;
    }
  }
  for (let s = 0; s < segments; s++) index.push(0, 1 + ((s + 1) % segments), 1 + s);
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segments; s++) {
      const a = 1 + r * segments + s;
      const b = 1 + r * segments + ((s + 1) % segments);
      const c = a + segments;
      const d = b + segments;
      index.push(a, b, c, b, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  g.setIndex(index);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);
  return g;
}

export interface RippleInfo {
  x: number;
  z: number;
  strength: number;
}

export class OceanSystem {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.ShaderMaterial;
  private detail: THREE.DataTexture;
  private depth: THREE.DataTexture;
  private ripples: THREE.Vector4[];
  private rippleIndex = 0;
  private time = 0;

  // Planar reflection state.
  private rt: THREE.WebGLRenderTarget | null = null;
  private reflectCam = new THREE.PerspectiveCamera();
  private frameCount = 0;
  private readonly reflectionEvery: number;
  private blank: THREE.DataTexture;
  private clipPlane = new THREE.Plane();
  private planeNormal = new THREE.Vector3(0, 1, 0);
  private clipVec = new THREE.Vector4();
  private qVec = new THREE.Vector4();

  constructor(grid: HeightGrid, foamPoints: readonly { x: number; z: number; r: number }[], private quality: OceanQuality) {
    this.detail = makeDetailTexture(512);
    this.depth = makeDepthTexture(grid, foamPoints);
    this.ripples = Array.from({ length: MAX_RIPPLES }, () => new THREE.Vector4(0, 0, -100, 0));
    this.blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    this.blank.needsUpdate = true;
    const uWaveA = WAVES.map((w) => new THREE.Vector4(w.dirX, w.dirZ, w.k, w.omega));
    const uWaveB = WAVES.map((w) => new THREE.Vector3(w.amp, w.q, w.phase));
    this.material = new THREE.ShaderMaterial({
      vertexShader: vert,
      fragmentShader: frag,
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: true,
      defines: {
        FRAG_WAVES: quality.fragWaves,
        RIPPLES: quality.ripples,
        ...(quality.reflection ? {} : { CHEAP_CLOUD_REFLECTION: 1 }),
      },
      uniforms: {
        ...makeSkyUniforms(),
        uWaveA: { value: uWaveA },
        uWaveB: { value: uWaveB },
        uTime: { value: 0 },
        uWaveScale: { value: 1 },
        uDetail: { value: this.detail },
        uDepthMap: { value: this.depth },
        uReflection: { value: this.blank },
        uHasReflection: { value: 0 },
        uReflectionMatrix: { value: new THREE.Matrix4() },
        uWorldSize: { value: WORLD_SIZE },
        uCenter: { value: new THREE.Vector3() },
        uDeep: { value: new THREE.Color() },
        uShallow: { value: new THREE.Color() },
        uFogColor: { value: new THREE.Color() },
        uFogDensity: { value: 0.0002 },
        uSunTint: { value: new THREE.Color() },
        uSunStrength: { value: 1 },
        uRain: { value: 0 },
        uCam: { value: new THREE.Vector3() },
        uUnder: { value: 0 },
        uBio: { value: 0 },
        uBioCenter: { value: new THREE.Vector3(700, 240, -620) },
        uRipples: { value: this.ripples },
        uBoat: { value: new THREE.Vector4(0, 0, 0, 1) },
        uBoatSpeed: { value: 0 },
      },
    });
    this.mesh = new THREE.Mesh(makeGrid(quality.rings, quality.segments), this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 10;
    this.reflectionEvery = quality.reflection ? 1 : 0;
  }

  addRipple(x: number, z: number, strength: number): void {
    const r = this.ripples[this.rippleIndex]!;
    r.set(x, z, this.time, strength);
    this.rippleIndex = (this.rippleIndex + 1) % this.quality.ripples;
  }

  setBoat(x: number, z: number, fx: number, fz: number, speed: number): void {
    const u = this.material.uniforms;
    (u.uBoat!.value as THREE.Vector4).set(x, z, fx, fz);
    u.uBoatSpeed!.value = speed;
  }

  update(env: Env, time: number, camera: THREE.Camera, underwater: boolean, bio: number): void {
    this.time = time;
    const u = this.material.uniforms;
    applyEnvToSky(u, env, time);
    u.uTime!.value = time;
    u.uWaveScale!.value = env.waveScale;
    (u.uDeep!.value as THREE.Color).setRGB(...env.deepWater);
    (u.uShallow!.value as THREE.Color).setRGB(...env.shallowWater);
    (u.uFogColor!.value as THREE.Color).setRGB(...env.fogColor);
    u.uFogDensity!.value = env.fogDensity;
    (u.uSunTint!.value as THREE.Color).setRGB(...env.sunColor).multiplyScalar(env.sunIntensity * 1.1);
    u.uSunStrength!.value = Math.min(1, env.sunIntensity / 2.2 + env.ambIntensity * 0.45);
    u.uRain!.value = env.rain;
    u.uUnder!.value = underwater ? 1 : 0;
    u.uBio!.value = bio;
    const cam = camera.position;
    (u.uCam!.value as THREE.Vector3).copy(cam);
    // Snap the grid so vertices do not swim as the camera moves.
    const snap = 2;
    (u.uCenter!.value as THREE.Vector3).set(Math.round(cam.x / snap) * snap, 0, Math.round(cam.z / snap) * snap);
  }

  /** Mirrors the camera in the y = 0 plane and renders the scene without water into a texture. */
  renderReflection(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera): void {
    if (!this.quality.reflection) return;
    this.frameCount++;
    if (this.reflectionEvery > 1 && this.frameCount % this.reflectionEvery !== 0) return;
    if (camera.position.y < 0) return;
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const w = Math.max(256, Math.floor(size.x * 0.5));
    const h = Math.max(256, Math.floor(size.y * 0.5));
    if (!this.rt) {
      this.rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: 0, depthBuffer: true });
      this.rt.texture.minFilter = THREE.LinearFilter;
      this.rt.texture.generateMipmaps = false;
    } else if (this.rt.width !== w || this.rt.height !== h) {
      this.rt.setSize(w, h);
    }
    const rc = this.reflectCam;
    rc.copy(camera, false);
    rc.position.set(camera.position.x, -camera.position.y, camera.position.z);
    // Mirror the view direction by mirroring the camera's look target and up vector.
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    fwd.y *= -1;
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
    up.y *= -1;
    rc.up.copy(up);
    rc.lookAt(rc.position.clone().add(fwd));
    rc.projectionMatrix.copy(camera.projectionMatrix);
    rc.updateMatrixWorld();

    const m = this.material.uniforms.uReflectionMatrix!.value as THREE.Matrix4;
    m.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    m.multiply(rc.projectionMatrix).multiply(rc.matrixWorldInverse);

    // Oblique near plane at sea level, so nothing below the water ends up in the mirror image.
    const plane = this.clipPlane.set(this.planeNormal, 0).applyMatrix4(rc.matrixWorldInverse);
    const clip = this.clipVec.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    const pm = rc.projectionMatrix.elements;
    const q = this.qVec.set((Math.sign(clip.x) + pm[8]!) / pm[0]!, (Math.sign(clip.y) + pm[9]!) / pm[5]!, -1, (1 + pm[10]!) / pm[14]!);
    clip.multiplyScalar(2 / clip.dot(q));
    pm[2] = clip.x;
    pm[6] = clip.y;
    pm[10] = clip.z + 1 - 0.003;
    pm[14] = clip.w;

    const oceanVisible = this.mesh.visible;
    this.mesh.visible = false;
    const prevTarget = renderer.getRenderTarget();
    rc.layers.set(0);
    renderer.setRenderTarget(this.rt);
    renderer.clear();
    renderer.render(scene, rc);
    renderer.setRenderTarget(prevTarget);
    this.mesh.visible = oceanVisible;
    this.material.uniforms.uReflection!.value = this.rt.texture;
    this.material.uniforms.uHasReflection!.value = 1;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.detail.dispose();
    this.depth.dispose();
    this.blank.dispose();
    this.rt?.dispose();
  }
}
