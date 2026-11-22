import * as THREE from 'three';
import type { Game } from '@/game/Game';
import { SCARE_SECONDS } from '@/game/haunting';
import { FIRST_PERSON_LAYER } from '@/player/RodRig';

const vert = /* glsl */ `
  uniform float uTime;
  uniform float uGlitch;
  attribute vec3 color;
  varying vec3 vColor;
  varying vec3 vN;
  varying vec3 vView;
  varying float vH;
  float h1(float n) { return fract(sin(n) * 43758.5453); }
  void main() {
    vColor = color;
    vec3 p = position;
    // The hem drifts as if still under water.
    float low = clamp(1.0 - p.y / 1.4, 0.0, 1.0);
    p.x += sin(uTime * 1.3 + p.y * 3.0 + p.z * 4.0) * 0.05 * low;
    p.z += cos(uTime * 1.1 + p.y * 2.6) * 0.05 * low;
    // Now and then a slice of the body skips sideways, like a bad signal.
    float band = floor(p.y * 9.0);
    float tick = floor(uTime * 11.0);
    float hit = step(0.93 - uGlitch * 0.3, h1(band * 7.1 + tick));
    p.x += (h1(band + tick) - 0.5) * 0.2 * hit * (0.25 + uGlitch);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    vN = normalize(normalMatrix * normal);
    vView = normalize(-mv.xyz);
    vH = p.y;
    gl_Position = projectionMatrix * mv;
  }`;

const frag = /* glsl */ `
  uniform float uFade;
  uniform float uTime;
  varying vec3 vColor;
  varying vec3 vN;
  varying vec3 vView;
  varying float vH;
  void main() {
    vec3 n = normalize(vN);
    float facing = abs(dot(n, vView));
    float rim = pow(1.0 - facing, 2.6);
    float pale = dot(vColor, vec3(0.33));
    // Lit from below and from nowhere: cold edges, the face itself sunk in shadow.
    float under = 0.32 + 0.5 * clamp(-n.y * 0.7 + 0.4, 0.0, 1.0);
    vec3 c = vColor * under * 0.58 + vec3(0.3, 0.5, 0.56) * rim * (0.2 + pale * 1.5);
    float flick = 0.84 + 0.16 * sin(uTime * 31.0) * sin(uTime * 7.3);
    float feet = smoothstep(0.0, 0.6, vH);
    float a = uFade * flick * mix(0.4, 1.0, feet);
    // Stippled, not blended: no sorting artefacts, and it breaks up like a failing picture.
    float noiseV = fract(sin(dot(floor(gl_FragCoord.xy * 0.5) + uTime * 37.0, vec2(12.9898, 78.233))) * 43758.5453);
    if (a < noiseV) discard;
    gl_FragColor = vec4(c, 1.0);
    #include <colorspace_fragment>
  }`;

/** The apparition. It lives on the first-person layer, which the mirror pass skips: no reflection. */
export class GhostSystem {
  readonly group = new THREE.Group();
  private sit = new THREE.Group();
  private stand = new THREE.Group();
  private face = new THREE.Group();
  private material: THREE.ShaderMaterial;
  private seen = 0;

  constructor(hero: THREE.Object3D, private camera: THREE.Camera) {
    this.material = new THREE.ShaderMaterial({
      vertexShader: vert,
      fragmentShader: frag,
      side: THREE.DoubleSide,
      uniforms: { uTime: { value: 0 }, uFade: { value: 0 }, uGlitch: { value: 0 } },
    });
    const add = (into: THREE.Group, name: string): void => {
      for (const n of [name, `${name}_x`]) {
        const src = hero.getObjectByName(n) as THREE.Mesh | undefined;
        if (!src) throw new Error(`missing model ${n}`);
        const m = new THREE.Mesh(src.geometry, this.material);
        m.layers.set(FIRST_PERSON_LAYER);
        m.frustumCulled = false;
        into.add(m);
      }
    };
    add(this.sit, 'npc_ghost_sit');
    add(this.stand, 'npc_ghost_stand');
    add(this.face, 'npc_ghost_stand');
    this.group.add(this.sit, this.stand);
    this.face.visible = false;
    camera.add(this.face);
  }

  update(dt: number, game: Game): void {
    const h = game.haunt;
    const u = this.material.uniforms;
    u.uTime!.value = game.time;
    const showing = h.phase === 'sitting' || h.phase === 'stalking';
    this.seen = showing ? Math.min(this.seen + dt * 0.7, 1) : 0;
    u.uGlitch!.value = h.level;
    const pos = game.hauntPos;
    this.sit.visible = h.phase === 'sitting';
    this.stand.visible = h.phase === 'stalking';
    const body = h.phase === 'sitting' ? this.sit : this.stand;
    body.position.set(pos.x, pos.y, pos.z);
    if (h.phase === 'stalking') {
      // It faces you, always, and in jerks rather than smoothly.
      const c = game.camera;
      const want = Math.atan2(-(c.x - pos.x), -(c.z - pos.z));
      if (Math.sin(game.time * 9) > 0.6) body.rotation.y = want;
    } else {
      body.rotation.y = game.hauntYaw;
    }
    if (h.phase === 'scare') {
      // The face comes at the camera and fills it, then the screen cuts away.
      const u2 = Math.min(h.timer / SCARE_SECONDS, 1);
      const rush = Math.min(u2 / 0.1, 1);
      const shake = (Math.sin(game.time * 83) + Math.sin(game.time * 61)) * 0.012;
      this.face.visible = u2 < 0.82;
      this.face.rotation.set(0, Math.PI + shake * 3, 0);
      this.face.position.set(0.15 + shake, -2.0, -3.4 + rush * 2.72);
      u.uFade!.value = 1.3;
      u.uGlitch!.value = 1;
      return;
    }
    this.face.visible = false;
    u.uFade!.value = this.seen * 1.12;
  }

  dispose(): void {
    this.camera.remove(this.face);
    this.material.dispose();
    this.group.clear();
  }
}
