import * as THREE from 'three';
import { getFish } from '@/data/fish';
import type { FishSpecies } from '@/data/types';
import type { FishAgent } from '@/fishai/agent';
import { FIRST_PERSON_LAYER } from '@/player/RodRig';
import { buildFishGeometry, makeFishMaterial, paintFishTexture } from './fishModel';

const CAPACITY = 48;

interface SpeciesBatch {
  geometry: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
  mesh: THREE.InstancedMesh;
  phase: THREE.InstancedBufferAttribute;
}

function swimify(m: THREE.MeshStandardMaterial, time: { value: number }, instanced: boolean): void {
  m.onBeforeCompile = (s) => {
    s.uniforms.uFishTime = time;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
        uniform float uFishTime;
        ${instanced ? 'attribute float aPhase;' : 'uniform float aPhase;'}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        {
          // Body wave: travels nose to tail, growing toward the tail.
          float tail = clamp(0.5 - position.z, 0.0, 1.0);
          float amp = 0.012 + 0.11 * tail * tail;
          transformed.x += sin(aPhase + position.z * 7.0) * amp;
        }`);
  };
  m.customProgramCacheKey = () => `tideline-fish-${instanced ? 'i' : 's'}`;
}

const SHADOW_MAX = 128;

/**
 * Dark shapes on the water above each fish. Sea water hides a fish a few metres down, but a
 * shadow gliding under the surface is how an angler actually spots one, and it tells the player
 * what is coming to the bait long before anything bites.
 */
class FishShadows {
  readonly mesh: THREE.InstancedMesh;
  private material: THREE.ShaderMaterial;
  private alpha = new THREE.InstancedBufferAttribute(new Float32Array(SHADOW_MAX), 1);
  private dummy = new THREE.Object3D();
  private stretch = new THREE.Matrix4();

  constructor() {
    const g = new THREE.PlaneGeometry(1, 1);
    g.rotateX(-Math.PI / 2);
    g.setAttribute('aAlpha', this.alpha);
    this.alpha.setUsage(THREE.DynamicDrawUsage);
    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      // Waves would hide a flat shape at this viewing angle, so depth is skipped and solid
      // things in the way are handled by a line-of-sight check instead.
      depthTest: false,
      uniforms: { uTime: { value: 0 } },
      vertexShader: /* glsl */ `
        attribute float aAlpha;
        uniform float uTime;
        varying vec2 vUv;
        varying float vA;
        varying float vPh;
        void main() {
          vUv = uv;
          vA = aAlpha;
          vPh = uTime * 7.0 + instanceMatrix[3].x * 3.1;
          gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        varying float vA;
        varying float vPh;
        void main() {
          float u = 1.0 - vUv.y;                   // 0 at the nose, 1 at the tail tip
          float x = vUv.x - 0.5;
          x -= sin(vPh + u * 5.0) * 0.16 * u * u;  // the tail sweeps as it swims
          float body = 0.27 * sin(pow(clamp(u / 0.8, 0.0, 1.0), 0.72) * 3.14159);
          float tail = smoothstep(0.76, 1.0, u) * 0.24;
          float w = max(body, tail) + 0.002;
          float m = (1.0 - smoothstep(w - 0.05, w + 0.05, abs(x))) * (1.0 - smoothstep(0.95, 1.0, u));
          if (m < 0.01) discard;
          gl_FragColor = vec4(0.012, 0.03, 0.05, m * vA);
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.InstancedMesh(g, this.material, SHADOW_MAX);
    this.mesh.frustumCulled = false;
    this.mesh.layers.set(FIRST_PERSON_LAYER);
    this.mesh.renderOrder = 12;
    this.mesh.count = 0;
  }

  update(agents: readonly FishAgent[], cam: THREE.Vector3, surface: (x: number, z: number) => number, underwater: boolean, time: number, blocked: (x: number, z: number) => boolean): void {
    this.mesh.visible = !underwater;
    this.material.uniforms.uTime!.value = time;
    if (underwater) return;
    let n = 0;
    const d = this.dummy;
    for (const a of agents) {
      if (n >= SHADOW_MAX) break;
      const depth = -a.pos.y;
      if (depth < 0.05 || depth > 16) continue;
      const dist = Math.hypot(a.pos.x - cam.x, a.pos.z - cam.z);
      if (dist > 110) continue;
      const len = Math.max(a.lengthCm / 100, 0.2);
      // Small fish only read as shadows up close, and every shadow softens with depth.
      const alpha = (1 - depth / 16) * 0.8 * Math.min(1, (110 - dist) / 30);
      if (alpha < 0.02 || blocked(a.pos.x, a.pos.z)) continue;
      // From a dock the water is seen nearly edge-on, which squashes any shape on it to a sliver.
      // Stretching with distance undoes that, the same way painted road markings do.
      const size = Math.max(len * 1.4, 0.55) * (1 + Math.max(dist - 10, 0) / 14);
      d.position.set(0, 0, 0);
      d.rotation.set(0, Math.atan2(-a.vel.x, -a.vel.z), 0);
      const wide = a.species.look.shape === 'disc' || a.species.look.shape === 'flat' ? 1.5 : a.species.look.shape === 'deep' ? 1.1 : 0.8;
      d.scale.set(size * wide * 0.62, 1, size);
      d.updateMatrix();
      // Stretch along the line of sight, so the shape reads as a fish and not as a thin line.
      const fx = (a.pos.x - cam.x) / Math.max(dist, 0.1);
      const fz = (a.pos.z - cam.z) / Math.max(dist, 0.1);
      const k = Math.min(0.46 / Math.max(cam.y / Math.hypot(dist, cam.y), 0.02), 6) - 1;
      this.stretch.set(1 + k * fx * fx, 0, k * fx * fz, 0, 0, 1, 0, 0, k * fx * fz, 0, 1 + k * fz * fz, 0, 0, 0, 0, 1);
      this.stretch.multiply(d.matrix).setPosition(a.pos.x, surface(a.pos.x, a.pos.z) + 0.1, a.pos.z);
      this.mesh.setMatrixAt(n, this.stretch);
      this.alpha.setX(n, alpha);
      n++;
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.alpha.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.dispose();
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}

/** Fish in the sea: one instanced mesh per species that is currently around. */
export class FishRenderer {
  readonly group = new THREE.Group();
  private batches = new Map<string, SpeciesBatch>();
  private time = { value: 0 };
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private p = new THREE.Vector3();
  private s = new THREE.Vector3();
  private dir = new THREE.Vector3();
  private fwd = new THREE.Vector3(0, 0, 1);
  private showcaseMesh: THREE.Mesh | null = null;
  private showcaseId = '';
  private swingX = 0;
  private swingXV = 0;
  private swingZ = 0;
  private swingV = 0;
  private twist = 0;
  private twistV = 0;
  private inBurst = false;
  private burstLeft = 0;
  private anchor = new THREE.Vector3();
  private offset = new THREE.Vector3();
  private showcasePhase = { value: 0 };
  private flop = { value: 1 };
  private shadows = new FishShadows();
  private target = new THREE.Vector3();
  private start = new THREE.Vector3();
  /** World position of the showcased fish's mouth, for the line. */
  readonly mouth = new THREE.Vector3();

  constructor() {
    this.group.add(this.shadows.mesh);
  }

  updateShadows(agents: readonly FishAgent[], cam: THREE.Vector3, surface: (x: number, z: number) => number, underwater: boolean, time: number, blocked: (x: number, z: number) => boolean): void {
    this.shadows.update(agents, cam, surface, underwater, time, blocked);
  }

  private batch(sp: FishSpecies): SpeciesBatch {
    let b = this.batches.get(sp.id);
    if (b) return b;
    const geometry = buildFishGeometry(sp.look);
    const material = makeFishMaterial(sp, paintFishTexture(sp.look, sp.id));
    swimify(material, this.time, true);
    const mesh = new THREE.InstancedMesh(geometry, material, CAPACITY);
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.layers.set(FIRST_PERSON_LAYER);
    const phase = new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY), 1);
    phase.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('aPhase', phase);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    b = { geometry, material, mesh, phase };
    this.batches.set(sp.id, b);
    this.group.add(mesh);
    return b;
  }

  update(agents: readonly FishAgent[], time: number): void {
    this.time.value = time;
    for (const b of this.batches.values()) b.mesh.count = 0;
    for (const a of agents) {
      const b = this.batch(a.species);
      if (b.mesh.count >= CAPACITY) continue;
      const i = b.mesh.count++;
      this.p.set(a.pos.x, a.pos.y, a.pos.z);
      this.dir.set(a.vel.x, a.vel.y, a.vel.z);
      if (this.dir.lengthSq() < 1e-5) this.dir.set(0, 0, 1);
      this.dir.normalize();
      // Keep the back mostly up: pitch follows velocity, roll stays level.
      this.q.setFromUnitVectors(this.fwd, this.dir);
      this.m.lookAt(this.p, this.p.clone().sub(this.dir), THREE.Object3D.DEFAULT_UP);
      this.q.setFromRotationMatrix(this.m);
      this.s.setScalar(a.lengthCm / 100);
      this.m.compose(this.p, this.q, this.s);
      b.mesh.setMatrixAt(i, this.m);
      b.phase.setX(i, a.phase);
    }
    for (const b of this.batches.values()) {
      if (b.mesh.count > 0) {
        b.mesh.instanceMatrix.needsUpdate = true;
        b.phase.needsUpdate = true;
      }
    }
  }

  /**
   * A hooked fish out of water fights in bursts: a few strong flexes, a rest, then weaker ones.
   * Phase is integrated, never derived from absolute time, or a change of rate makes it jump.
   */
  private stepHanging(dt: number, landTime: number): void {
    this.burstLeft -= dt;
    if (this.burstLeft <= 0) {
      this.inBurst = !this.inBurst;
      const tired = Math.min(landTime / 14, 1);
      this.burstLeft = this.inBurst ? 0.5 + Math.random() * 0.5 : 0.7 + Math.random() * 0.8 + tired * 2.4;
      if (this.inBurst) this.twistV += (Math.random() - 0.5) * 3.2 * (1 - tired * 0.7);
    }
    const strength = 0.22 + 0.78 * Math.exp(-landTime * 0.2);
    const rate = this.inBurst ? 12.5 : 2.2;
    this.flop.value += ((this.inBurst ? strength : 0.05) - this.flop.value) * (1 - Math.exp(-dt * (this.inBurst ? 12 : 5)));
    this.showcasePhase.value += dt * rate;
    // Each flex shoves the body sideways, and gravity pulls it back through the rest position.
    const drive = this.flop.value * Math.sin(this.showcasePhase.value) * 9;
    this.swingV += (-9.5 * this.swingZ - 0.9 * this.swingV + drive) * dt;
    this.swingZ += this.swingV * dt;
    this.swingXV += (-9.5 * this.swingX - 0.9 * this.swingXV + this.flop.value * Math.cos(this.showcasePhase.value * 0.5) * 3) * dt;
    this.swingX += this.swingXV * dt;
    // Line twist unwinds slowly and overshoots.
    this.twistV += (-2.2 * this.twist - 0.55 * this.twistV) * dt;
    this.twist += this.twistV * dt;
  }

  /** Landed fish: swung up out of the water on the line, then left hanging in front of the player. */
  showcase(id: string | null, camera: THREE.Camera, dt: number, lengthCm: number, landTime: number, from: { x: number; z: number }): boolean {
    if (!id) {
      if (this.showcaseMesh) this.showcaseMesh.visible = false;
      this.showcaseId = '';
      return false;
    }
    if (id !== this.showcaseId) {
      this.showcaseId = id;
      if (this.showcaseMesh) {
        this.showcaseMesh.parent?.remove(this.showcaseMesh);
        this.showcaseMesh.geometry.dispose();
        (this.showcaseMesh.material as THREE.Material).dispose();
      }
      const sp = getFish(id);
      const geometry = buildFishGeometry(sp.look, 1.4);
      const material = makeFishMaterial(sp, paintFishTexture(sp.look, sp.id));
      // Held up to the player, the fish must read clearly even when backlit by a low sun.
      material.emissive.setRGB(1, 1, 1);
      material.emissiveMap = material.map;
      material.emissiveIntensity = 0.3;
      material.onBeforeCompile = (s) => {
        s.uniforms.aPhase = this.showcasePhase;
        s.uniforms.uFlop = this.flop;
        s.vertexShader = s.vertexShader
          .replace('#include <common>', `#include <common>
            uniform float aPhase;
            uniform float uFlop;`)
          .replace('#include <begin_vertex>', `#include <begin_vertex>
            {
              // The mouth is pinned by the hook, so the bend grows from zero there to the tail.
              float tail = clamp(0.5 - position.z, 0.0, 1.0);
              transformed.x += sin(aPhase - tail * 3.4) * (0.1 * tail + 0.3 * tail * tail) * uFlop;
            }`);
      };
      material.customProgramCacheKey = () => 'tideline-fish-show';
      this.showcaseMesh = new THREE.Mesh(geometry, material);
      this.showcaseMesh.frustumCulled = false;
      this.showcaseMesh.layers.set(FIRST_PERSON_LAYER);
      this.showcaseMesh.renderOrder = 21;
      this.showcaseMesh.rotation.order = 'YXZ';
      camera.add(this.showcaseMesh);
      this.swingX = this.swingZ = this.swingV = this.swingXV = this.twist = 0;
      this.twistV = 1.4;
      this.inBurst = false;
      this.burstLeft = 0;
      this.flop.value = 0.8;
    }
    const mesh = this.showcaseMesh!;
    mesh.visible = true;
    this.stepHanging(dt, landTime);
    const len = lengthCm / 100;
    const size = Math.min(len, 0.82);
    mesh.scale.setScalar(size);
    // The mouth rises from the water along an arc to where the rod holds it.
    const aspect = (camera as THREE.PerspectiveCamera).aspect;
    this.target.set(aspect < 1 ? 0 : -0.1, (aspect < 1 ? 0.14 : 0) + size * 0.5, -0.95);
    const u = Math.min(landTime / 1.15, 1);
    const ease = u * u * (3 - 2 * u);
    this.start.set(from.x, 0, from.z);
    camera.worldToLocal(this.start);
    this.anchor.lerpVectors(this.start, this.target, ease);
    this.anchor.y += Math.sin(ease * Math.PI) * 0.5;
    // Everything turns about the mouth: the body hangs below it and swings like a pendulum.
    mesh.rotation.set(-Math.PI / 2 + this.swingX, Math.PI / 2 + this.twist, this.swingZ);
    this.offset.set(0, 0, -0.5 * size).applyEuler(mesh.rotation);
    mesh.position.copy(this.anchor).add(this.offset);
    mesh.updateMatrixWorld();
    this.mouth.copy(this.anchor);
    camera.localToWorld(this.mouth);
    return true;
  }

  dispose(): void {
    for (const b of this.batches.values()) {
      b.mesh.dispose();
      b.geometry.dispose();
      b.material.map?.dispose();
      b.material.dispose();
    }
    this.batches.clear();
    this.shadows.dispose();
    if (this.showcaseMesh) {
      this.showcaseMesh.parent?.remove(this.showcaseMesh);
      this.showcaseMesh.geometry.dispose();
      const m = this.showcaseMesh.material as THREE.MeshStandardMaterial;
      m.map?.dispose();
      m.dispose();
    }
    this.group.clear();
  }
}

/** Renders a species to an image for the journal, once, and caches the data URL. */
const thumbCache = new Map<string, string>();

export function fishThumb(renderer: THREE.WebGLRenderer, id: string): string {
  const hit = thumbCache.get(id);
  if (hit) return hit;
  const w = 320;
  const h = 170;
  const sp = getFish(id);
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 1.7));
  const d = new THREE.DirectionalLight(0xffffff, 2.2);
  d.position.set(1, 2, 3);
  scene.add(d);
  const geometry = buildFishGeometry(sp.look, 1.4);
  const material = makeFishMaterial(sp, paintFishTexture(sp.look, sp.id));
  const mesh = new THREE.Mesh(geometry, material);
  mesh.rotation.y = Math.PI / 2 + 0.22;
  mesh.rotation.x = 0.04;
  scene.add(mesh);
  const cam = new THREE.PerspectiveCamera(20, w / h, 0.1, 20);
  cam.position.set(0, 0.02, 2.75);
  const rt = new THREE.WebGLRenderTarget(w, h, { samples: 4, colorSpace: THREE.SRGBColorSpace });
  const prevTarget = renderer.getRenderTarget();
  const prevColor = renderer.getClearColor(new THREE.Color());
  const prevAlpha = renderer.getClearAlpha();
  renderer.setRenderTarget(rt);
  renderer.setClearColor(0x000000, 0);
  renderer.clear();
  renderer.render(scene, cam);
  const buf = new Uint8Array(w * h * 4);
  renderer.readRenderTargetPixels(rt, 0, 0, w, h, buf);
  renderer.setRenderTarget(prevTarget);
  renderer.setClearColor(prevColor, prevAlpha);
  rt.dispose();
  geometry.dispose();
  material.map?.dispose();
  material.dispose();
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  const img = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    img.data.set(buf.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
  }
  ctx.putImageData(img, 0, 0);
  const url = canvas.toDataURL('image/png');
  thumbCache.set(id, url);
  return url;
}
