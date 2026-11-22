import * as THREE from 'three';
import { NOISE_GLSL, SKY_FUNCS, SKY_UNIFORMS } from '@/rendering/skyGlsl';
import type { Env } from './environment';

const frag = /* glsl */ `
precision highp float;
varying vec3 vDir;
${SKY_UNIFORMS}
${NOISE_GLSL}
${SKY_FUNCS}

float fbmC(vec2 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < CLOUD_OCTAVES; i++) {
    s += a * tlNoise(p);
    p = p * 2.03 + vec2(11.3, 7.1);
    a *= 0.5;
  }
  return s;
}

float cloudDensity(vec2 p) {
  // Stretched domain gives long stratus streaks like a low sunset deck.
  vec2 q = p * vec2(0.72, 1.28);
  q += 0.4 * vec2(tlNoise(p * 0.6), tlNoise(p * 0.6 + 5.0));
  float n = fbmC(q);
  float edge = mix(0.62, 0.22, uCloud);
  return smoothstep(edge, edge + 0.22, n);
}

// Distant hills at the very edge of the world, drawn in the sky so they cost no geometry.
float hillLine(float a, float seed) {
  float n = 0.0, f = 2.0, amp = 0.5;
  for (int i = 0; i < 4; i++) {
    n += amp * tlNoise(vec2(a * f, seed));
    f *= 2.2;
    amp *= 0.5;
  }
  return n;
}

void main() {
  vec3 d = normalize(vDir);
  vec3 c = tlSkyGradient(d);

  // Stars and moon, faded by cloud.
  if (uStars > 0.01 && d.y > 0.0) {
    vec2 sp = d.xz / (abs(d.y) + 0.35) * 170.0;
    vec2 cell = floor(sp);
    float r = tlHash(cell);
    float tw = 0.65 + 0.35 * sin(uSkyTime * (1.0 + r * 3.0) + r * 40.0);
    float star = step(0.985, r) * (1.0 - smoothstep(0.0, 0.42, length(fract(sp) - 0.5)));
    c += vec3(0.85, 0.9, 1.0) * star * tw * uStars * 1.5;
  }
  float moonDot = dot(d, uMoonDir);
  float moon = smoothstep(0.99955, 0.99975, moonDot);
  float crater = 0.8 + 0.2 * tlNoise(d.xz * 90.0);
  c = mix(c, vec3(0.95, 0.96, 1.0) * crater, moon * uStars);
  c += vec3(0.4, 0.45, 0.55) * pow(max(moonDot, 0.0), 500.0) * uStars * 0.5;

  // Sun disc.
  float mu = dot(d, uSunDir);
  float disc = smoothstep(0.99986, 0.99995, mu);
  c += uSunColor * disc * 24.0 * uSunVisible * step(-0.03, uSunDir.y);
  c += uSunColor * pow(max(mu, 0.0), 1400.0) * 1.6 * uSunVisible;

  // Cloud layer projected on a flat plane above the camera.
  if (d.y > 0.004) {
    vec2 p = d.xz / (d.y + 0.085) * 1.6 + vec2(uSkyTime * 0.012, uSkyTime * 0.004);
    float dens = cloudDensity(p);
    float lit = 0.55;
    #ifdef CLOUD_LIGHTING
      vec2 sdir = normalize(uSunDir.xz + 1e-4) * 0.16;
      lit = clamp(1.0 - (cloudDensity(p + sdir) - dens * 0.4) * 1.3, 0.0, 1.0);
    #endif
    float sunward = pow(max(dot(d, uSunDir), 0.0), 3.0);
    vec3 cc = mix(uCloudDark, uCloudLit, lit * (0.65 + 0.35 * sunward));
    cc += uHalo * sunward * 0.35 * uSunVisible * lit;
    float fade = smoothstep(0.004, 0.09, d.y);
    c = mix(c, cc, dens * fade * 0.94);
  }

  // Far hills.
  float ang = atan(d.z, d.x);
  float hA = 0.012 + 0.05 * pow(hillLine(ang * 1.1, 3.0), 1.7);
  float hB = 0.004 + 0.03 * pow(hillLine(ang * 1.9 + 5.0, 9.0), 1.6);
  float mA = (1.0 - smoothstep(hA - 0.0018, hA, d.y));
  float mB = (1.0 - smoothstep(hB - 0.0014, hB, d.y));
  vec3 hillFar = mix(uHorizon, uZenith, 0.2) * 0.82;
  vec3 hillNear = mix(uHorizon, uZenith, 0.42) * 0.62;
  float hazeBoost = smoothstep(0.7, 1.0, uCloud);
  c = mix(c, hillFar, mA * 0.8 * (1.0 - hazeBoost));
  c = mix(c, hillNear, mB * 0.85 * (1.0 - hazeBoost));

  // Below the horizon only shows in reflections and around the water edge.
  if (d.y < 0.0) c = mix(uHorizon, uZenith * 0.5, clamp(-d.y * 3.0, 0.0, 1.0));

  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const vert = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * mat4(mat3(modelViewMatrix)) * vec4(position, 1.0);
  gl_Position = p.xyww;
}
`;

export function makeSkyUniforms(): Record<string, THREE.IUniform> {
  return {
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uMoonDir: { value: new THREE.Vector3(0, 1, 0) },
    uZenith: { value: new THREE.Color() },
    uHorizon: { value: new THREE.Color() },
    uHalo: { value: new THREE.Color() },
    uSunColor: { value: new THREE.Color() },
    uCloudLit: { value: new THREE.Color() },
    uCloudDark: { value: new THREE.Color() },
    uSunVisible: { value: 1 },
    uCloud: { value: 0.3 },
    uStars: { value: 0 },
    uSkyTime: { value: 0 },
  };
}

export function applyEnvToSky(u: Record<string, THREE.IUniform>, env: Env, time: number): void {
  (u.uSunDir!.value as THREE.Vector3).set(env.sunDir.x, env.sunDir.y, env.sunDir.z);
  (u.uMoonDir!.value as THREE.Vector3).set(env.moonDir.x, env.moonDir.y, env.moonDir.z);
  (u.uZenith!.value as THREE.Color).setRGB(...env.zenith);
  (u.uHorizon!.value as THREE.Color).setRGB(...env.horizon);
  (u.uHalo!.value as THREE.Color).setRGB(...env.halo);
  (u.uSunColor!.value as THREE.Color).setRGB(...env.sunColor);
  (u.uCloudLit!.value as THREE.Color).setRGB(...env.cloudLit);
  (u.uCloudDark!.value as THREE.Color).setRGB(...env.cloudDark);
  u.uSunVisible!.value = env.sunVisible;
  u.uCloud!.value = env.cloud;
  u.uStars!.value = env.stars;
  u.uSkyTime!.value = time;
}

export class SkySystem {
  readonly mesh: THREE.Mesh;
  readonly uniforms = makeSkyUniforms();
  private material: THREE.ShaderMaterial;

  constructor(octaves: number, lighting: boolean) {
    this.material = new THREE.ShaderMaterial({
      vertexShader: vert,
      fragmentShader: frag,
      uniforms: this.uniforms,
      side: THREE.BackSide,
      depthWrite: false,
      defines: { CLOUD_OCTAVES: octaves, ...(lighting ? { CLOUD_LIGHTING: 1 } : {}) },
    });
    const geo = new THREE.SphereGeometry(1, 48, 24);
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1000;
  }

  update(env: Env, time: number): void {
    applyEnvToSky(this.uniforms, env, time);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
