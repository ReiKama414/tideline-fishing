import * as THREE from 'three';
import { TAU } from '@/core/math';
import { FIRST_PERSON_LAYER } from '@/player/RodRig';
import type { Env } from '@/weather/environment';

/** Rain streaks wrap around the camera in the vertex shader, so the CPU does nothing per frame. */
class Rain {
  readonly mesh: THREE.LineSegments;
  private material: THREE.ShaderMaterial;

  constructor(count: number) {
    const pos = new Float32Array(count * 2 * 3);
    const seed = new Float32Array(count * 2 * 3);
    const end = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      const sx = Math.random();
      const sy = Math.random();
      const sz = Math.random();
      for (let k = 0; k < 2; k++) {
        const o = (i * 2 + k) * 3;
        seed[o] = sx;
        seed[o + 1] = sy;
        seed[o + 2] = sz;
        end[i * 2 + k] = k;
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 3));
    g.setAttribute('aEnd', new THREE.BufferAttribute(end, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uIntensity: { value: 0 }, uWind: { value: new THREE.Vector2(0.2, 0.1) }, uColor: { value: new THREE.Color(0.8, 0.85, 0.9) } },
      vertexShader: /* glsl */ `
        attribute vec3 aSeed;
        attribute float aEnd;
        uniform float uTime;
        uniform vec3 uCam;
        uniform vec2 uWind;
        uniform float uIntensity;
        varying float vA;
        void main() {
          float box = 36.0;
          float speed = 16.0 + aSeed.y * 6.0;
          vec3 p = aSeed * box;
          p.y -= uTime * speed;
          p.xz += uWind * uTime * speed;
          p = mod(p - uCam, box) - box * 0.5 + uCam;
          float len = 0.42 + 0.3 * aSeed.z;
          p += vec3(uWind.x, -1.0, uWind.y) * len * aEnd;
          vA = (1.0 - aEnd * 0.8) * step(aSeed.x, uIntensity * 1.1);
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        varying float vA;
        void main() {
          if (vA < 0.01) discard;
          gl_FragColor = vec4(uColor, vA * 0.34);
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.LineSegments(g, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.layers.set(FIRST_PERSON_LAYER);
    this.mesh.renderOrder = 30;
  }

  update(time: number, cam: THREE.Vector3, env: Env): void {
    const u = this.material.uniforms;
    u.uTime!.value = time;
    (u.uCam!.value as THREE.Vector3).copy(cam);
    u.uIntensity!.value = env.rain;
    (u.uWind!.value as THREE.Vector2).set(env.wind * 0.018, env.wind * 0.012);
    this.mesh.visible = env.rain > 0.02;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}

/**
 * Water spray from a fixed ring buffer of particles, so splashing never allocates.
 * Motion is computed in the shader from birth time and initial velocity.
 */
class Spray {
  readonly points: THREE.Points;
  private material: THREE.ShaderMaterial;
  private birth: THREE.BufferAttribute;
  private origin: THREE.BufferAttribute;
  private velocity: THREE.BufferAttribute;
  private cursor = 0;

  constructor(private count: number) {
    const g = new THREE.BufferGeometry();
    this.origin = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
    this.velocity = new THREE.BufferAttribute(new Float32Array(count * 4), 4);
    this.birth = new THREE.BufferAttribute(new Float32Array(count).fill(-100), 1);
    this.origin.setUsage(THREE.DynamicDrawUsage);
    this.velocity.setUsage(THREE.DynamicDrawUsage);
    this.birth.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.origin);
    g.setAttribute('aVel', this.velocity);
    g.setAttribute('aBirth', this.birth);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uTime: { value: 0 }, uScale: { value: 500 }, uColor: { value: new THREE.Color(1, 1, 1) } },
      vertexShader: /* glsl */ `
        attribute vec4 aVel;
        attribute float aBirth;
        uniform float uTime;
        uniform float uScale;
        varying float vLife;
        void main() {
          float age = uTime - aBirth;
          float life = 1.15;
          vLife = 1.0 - clamp(age / life, 0.0, 1.0);
          vec3 p = position + aVel.xyz * age + vec3(0.0, -4.9 * age * age, 0.0);
          vec4 mv = viewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = age < 0.0 || age > life || p.y < -0.1 ? 0.0 : uScale * aVel.w / max(-mv.z, 0.3);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        varying float vLife;
        void main() {
          vec2 d = gl_PointCoord - 0.5;
          float r = length(d);
          if (r > 0.5 || vLife <= 0.0) discard;
          float a = (1.0 - smoothstep(0.1, 0.5, r)) * min(vLife * 2.2, 1.0);
          gl_FragColor = vec4(uColor, a * 0.9);
          #include <colorspace_fragment>
        }`,
    });
    this.points = new THREE.Points(g, this.material);
    this.points.frustumCulled = false;
    this.points.layers.set(FIRST_PERSON_LAYER);
    this.points.renderOrder = 25;
  }

  emit(x: number, y: number, z: number, size: number, time: number): void {
    const n = Math.floor(30 + size * 150);
    for (let i = 0; i < n; i++) {
      const k = this.cursor;
      this.cursor = (this.cursor + 1) % this.count;
      const a = Math.random() * TAU;
      const r = Math.random();
      const v = (0.8 + r * 2.8) * (0.6 + size);
      this.origin.setXYZ(k, x + Math.cos(a) * 0.2 * size, y + 0.04, z + Math.sin(a) * 0.2 * size);
      this.velocity.setXYZW(k, Math.cos(a) * v * 0.7, (1.8 + r * 3.8) * (0.55 + size * 0.75), Math.sin(a) * v * 0.7, 0.1 + Math.random() * 0.26 * (0.5 + size));
      this.birth.setX(k, time);
    }
    this.origin.needsUpdate = true;
    this.velocity.needsUpdate = true;
    this.birth.needsUpdate = true;
  }

  update(time: number, height: number, env: Env): void {
    const u = this.material.uniforms;
    u.uTime!.value = time;
    u.uScale!.value = height * 0.9;
    const k = Math.min(1, env.sunIntensity / 2 + env.ambIntensity * 0.5);
    (u.uColor!.value as THREE.Color).setRGB(0.9 * k + 0.1, 0.95 * k + 0.1, 1.0 * k + 0.1);
  }

  dispose(): void {
    this.points.geometry.dispose();
    this.material.dispose();
  }
}

/** Marine snow and bubbles that follow the camera while diving. */
class Motes {
  readonly points: THREE.Points;
  private material: THREE.ShaderMaterial;

  constructor(count: number) {
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count * 3; i++) pos[i] = Math.random();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uColor: { value: new THREE.Color() } },
      vertexShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uCam;
        varying float vA;
        void main() {
          float box = 22.0;
          vec3 p = position * box;
          p += vec3(sin(uTime * 0.2 + position.y * 20.0), uTime * 0.06, cos(uTime * 0.17 + position.x * 20.0)) * 0.8;
          p = mod(p - uCam, box) - box * 0.5 + uCam;
          vec4 mv = viewMatrix * vec4(p, 1.0);
          vA = (1.0 - smoothstep(2.0, 11.0, length(mv.xyz)));
          gl_PointSize = (1.0 + 2.6 * position.z) * 120.0 / max(-mv.z, 0.4) * 0.09;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        varying float vA;
        void main() {
          float r = length(gl_PointCoord - 0.5);
          gl_FragColor = vec4(uColor, (1.0 - smoothstep(0.0, 0.5, r)) * vA * 0.5);
          #include <colorspace_fragment>
        }`,
    });
    this.points = new THREE.Points(g, this.material);
    this.points.frustumCulled = false;
    this.points.layers.set(FIRST_PERSON_LAYER);
    this.points.visible = false;
    this.points.renderOrder = 26;
  }

  update(time: number, cam: THREE.Vector3, underwater: boolean, color: THREE.Color): void {
    this.points.visible = underwater;
    const u = this.material.uniforms;
    u.uTime!.value = time;
    (u.uCam!.value as THREE.Vector3).copy(cam);
    (u.uColor!.value as THREE.Color).copy(color);
  }

  dispose(): void {
    this.points.geometry.dispose();
    this.material.dispose();
  }
}

/** Soft additive shafts slanting down from the surface while under water. */
class GodRays {
  readonly mesh: THREE.InstancedMesh;
  private material: THREE.ShaderMaterial;
  private dummy = new THREE.Object3D();

  constructor(private count: number) {
    const g = new THREE.PlaneGeometry(1, 1, 1, 8);
    g.translate(0, -0.5, 0);
    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color() }, uAlpha: { value: 0.1 } },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        varying float vSeed;
        void main() {
          vUv = uv;
          vSeed = instanceMatrix[3].x * 0.37 + instanceMatrix[3].z * 0.11;
          gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uColor;
        uniform float uAlpha;
        varying vec2 vUv;
        varying float vSeed;
        void main() {
          float edge = smoothstep(0.0, 0.32, vUv.x) * (1.0 - smoothstep(0.68, 1.0, vUv.x));
          float fall = pow(vUv.y, 1.6);
          float flick = 0.6 + 0.4 * sin(uTime * 0.9 + vSeed);
          gl_FragColor = vec4(uColor, edge * fall * flick * uAlpha);
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.InstancedMesh(g, this.material, count);
    this.mesh.frustumCulled = false;
    this.mesh.layers.set(FIRST_PERSON_LAYER);
    this.mesh.visible = false;
    this.mesh.renderOrder = 24;
  }

  update(time: number, cam: THREE.Vector3, yaw: number, env: Env, underwater: boolean): void {
    this.mesh.visible = underwater && env.sunDir.y > 0;
    if (!this.mesh.visible) return;
    const u = this.material.uniforms;
    u.uTime!.value = time;
    (u.uColor!.value as THREE.Color).setRGB(...env.sunColor);
    u.uAlpha!.value = 0.22 * Math.min(1, env.sunIntensity / 2);
    const d = this.dummy;
    const tilt = Math.atan2(Math.hypot(env.sunDir.x, env.sunDir.z), Math.max(env.sunDir.y, 0.2)) * 0.6;
    for (let i = 0; i < this.count; i++) {
      const a = yaw + (i / this.count) * TAU + i * 0.9;
      const r = 3 + ((i * 7) % 11) * 1.6;
      d.position.set(cam.x + Math.sin(a) * r, 0, cam.z + Math.cos(a) * r);
      d.rotation.set(0, Math.atan2(cam.x - d.position.x, cam.z - d.position.z), tilt * 0.3);
      d.scale.set(1.6 + (i % 4) * 0.9, 34, 1);
      d.updateMatrix();
      this.mesh.setMatrixAt(i, d.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.dispose();
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}

/** A few gulls circling the shore, with wing flap in the vertex shader. */
class Gulls {
  readonly mesh: THREE.InstancedMesh;
  private material: THREE.MeshStandardMaterial;
  private time = { value: 0 };
  private dummy = new THREE.Object3D();
  private birds: { cx: number; cz: number; r: number; h: number; speed: number; phase: number }[] = [];

  constructor(hero: THREE.Object3D, count: number, anchors: readonly [number, number][]) {
    const g = (hero.getObjectByName('gull') as THREE.Mesh).geometry;
    this.material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, side: THREE.DoubleSide });
    this.material.onBeforeCompile = (s) => {
      s.uniforms.uGull = this.time;
      s.vertexShader = s.vertexShader
        .replace('#include <common>', `#include <common>
          uniform float uGull;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          {
            float wing = abs(position.x);
            float beat = sin(uGull * 5.2 + instanceMatrix[3].x);
            transformed.y += wing * wing * beat * 1.7;
          }`);
    };
    this.material.customProgramCacheKey = () => 'tideline-gull';
    this.mesh = new THREE.InstancedMesh(g, this.material, count);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    for (let i = 0; i < count; i++) {
      const [cx, cz] = anchors[i % anchors.length]!;
      this.birds.push({ cx: cx + (Math.random() - 0.5) * 120, cz: cz + (Math.random() - 0.5) * 120, r: 30 + Math.random() * 70, h: 14 + Math.random() * 26, speed: 0.12 + Math.random() * 0.14, phase: Math.random() * TAU });
    }
  }

  update(time: number, env: Env): void {
    this.time.value = time;
    this.mesh.visible = env.night < 0.6 && env.rain < 0.7;
    if (!this.mesh.visible) return;
    const d = this.dummy;
    this.birds.forEach((b, i) => {
      const a = b.phase + time * b.speed;
      d.position.set(b.cx + Math.cos(a) * b.r, b.h + Math.sin(a * 2.3) * 2, b.cz + Math.sin(a) * b.r);
      d.rotation.set(0, -a + Math.PI, -0.3);
      d.scale.setScalar(1.15);
      d.updateMatrix();
      this.mesh.setMatrixAt(i, d.matrix);
    });
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.dispose();
    this.material.dispose();
  }
}

export class EffectsSystem {
  readonly group = new THREE.Group();
  private rain: Rain;
  private spray: Spray;
  private motes: Motes;
  private rays: GodRays;
  private gulls: Gulls;

  constructor(hero: THREE.Object3D, rainCount: number, gullAnchors: readonly [number, number][]) {
    this.rain = new Rain(rainCount);
    this.spray = new Spray(3200);
    this.motes = new Motes(600);
    this.rays = new GodRays(14);
    this.gulls = new Gulls(hero, 14, gullAnchors);
    this.group.add(this.rain.mesh, this.spray.points, this.motes.points, this.rays.mesh, this.gulls.mesh);
  }

  splash(x: number, y: number, z: number, size: number, time: number): void {
    this.spray.emit(x, y, z, size, time);
  }

  update(time: number, cam: THREE.Vector3, yaw: number, env: Env, underwater: boolean, tint: THREE.Color, height: number): void {
    this.rain.update(time, cam, env);
    this.rain.mesh.visible = this.rain.mesh.visible && !underwater;
    this.spray.update(time, height, env);
    this.motes.update(time, cam, underwater, tint);
    this.rays.update(time, cam, yaw, env, underwater);
    this.gulls.update(time, env);
  }

  dispose(): void {
    this.rain.dispose();
    this.spray.dispose();
    this.motes.dispose();
    this.rays.dispose();
    this.gulls.dispose();
    this.group.clear();
  }
}
