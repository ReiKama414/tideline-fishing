import * as THREE from 'three';
import { clamp, damp, lerp } from '@/core/math';
import type { Game } from '@/game/Game';
import { getGear, TACKLE_BY_ID } from '@/data/gear';

/** Layer used for things that must not show up in the water reflection. */
export const FIRST_PERSON_LAYER = 1;

const SEGMENTS = 22;
const RADIAL = 6;
const ROD_LENGTH = 2.55;
const BUTT = 0.2;
const REEL_OFFSET = 0.105;
/** Crank pivot in reel-local three.js space. */
const CRANK_PIVOT = new THREE.Vector3(0, -0.062, 0.012);
const KNOB_ARM = 0.05;

const ROD_COLORS: Record<string, { blank: number; wrap: number }> = {
  rod_reed: { blank: 0x2b3a2f, wrap: 0xc9a24a },
  rod_harbor: { blank: 0x1d3a55, wrap: 0xd8d2c4 },
  rod_surf: { blank: 0x6b2a2a, wrap: 0xe0c070 },
  rod_jigging: { blank: 0x20242a, wrap: 0xd24a3a },
  rod_bluewater: { blank: 0x10305e, wrap: 0xe8c55a },
};

interface Pose {
  pitch: number;
  yaw: number;
  x: number;
  y: number;
  z: number;
  roll: number;
}

const POSES: Record<string, Pose> = {
  idle: { pitch: 0.58, yaw: 0.05, x: 0.2, y: -0.25, z: -0.42, roll: -0.08 },
  aim: { pitch: 1.18, yaw: -0.16, x: 0.3, y: -0.26, z: -0.34, roll: -0.3 },
  cast: { pitch: 0.3, yaw: 0.03, x: 0.2, y: -0.28, z: -0.62, roll: 0.0 },
  wait: { pitch: 0.44, yaw: 0.02, x: 0.19, y: -0.27, z: -0.45, roll: -0.05 },
  strike: { pitch: 1.2, yaw: 0, x: 0.22, y: -0.16, z: -0.38, roll: -0.05 },
  fight: { pitch: 0.62, yaw: 0, x: 0.12, y: -0.24, z: -0.44, roll: 0 },
  run: { pitch: 0.18, yaw: 0.3, x: 0.34, y: -0.42, z: -0.36, roll: -0.25 },
  show: { pitch: 1.05, yaw: 0.28, x: 0.26, y: -0.3, z: -0.42, roll: -0.06 },
};

function poseFor(state: string): Pose {
  switch (state) {
    case 'AIMING':
      return POSES.aim!;
    case 'CASTING':
      return POSES.cast!;
    case 'BAIT_IN_WATER':
    case 'BITE':
      return POSES.wait!;
    case 'HOOKED':
      return POSES.strike!;
    case 'FIGHTING':
      return POSES.fight!;
    case 'LANDED':
      return POSES.show!;
    default:
      return POSES.idle!;
  }
}

function buildRodMesh(material: THREE.Material): { mesh: THREE.Mesh; update(curve: THREE.Vector3[]): void } {
  const count = (SEGMENTS + 1) * RADIAL;
  const pos = new Float32Array(count * 3);
  const nor = new Float32Array(count * 3);
  const index: number[] = [];
  for (let s = 0; s < SEGMENTS; s++) {
    for (let r = 0; r < RADIAL; r++) {
      const a = s * RADIAL + r;
      const b = s * RADIAL + ((r + 1) % RADIAL);
      index.push(a, b, a + RADIAL, b, b + RADIAL, a + RADIAL);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setIndex(index);
  const mesh = new THREE.Mesh(g, material);
  mesh.frustumCulled = false;
  const t = new THREE.Vector3();
  const n = new THREE.Vector3();
  const b = new THREE.Vector3();
  const up = new THREE.Vector3(1, 0, 0);
  const radius = (u: number): number => lerp(0.0078, 0.0011, Math.pow(u, 0.72));
  return {
    mesh,
    update(curve) {
      for (let s = 0; s <= SEGMENTS; s++) {
        const p = curve[s]!;
        const q = curve[Math.min(s + 1, SEGMENTS)]!;
        const o = curve[Math.max(s - 1, 0)]!;
        t.copy(q).sub(o).normalize();
        n.crossVectors(t, up).normalize();
        b.crossVectors(t, n);
        const rad = radius(s / SEGMENTS);
        for (let r = 0; r < RADIAL; r++) {
          const a = (r / RADIAL) * Math.PI * 2;
          const c = Math.cos(a);
          const sn = Math.sin(a);
          const k = (s * RADIAL + r) * 3;
          const nx = n.x * c + b.x * sn;
          const ny = n.y * c + b.y * sn;
          const nz = n.z * c + b.z * sn;
          pos[k] = p.x + nx * rad;
          pos[k + 1] = p.y + ny * rad;
          pos[k + 2] = p.z + nz * rad;
          nor[k] = nx;
          nor[k + 1] = ny;
          nor[k + 2] = nz;
        }
      }
      g.attributes.position!.needsUpdate = true;
      g.attributes.normal!.needsUpdate = true;
    },
  };
}

/** Camera-facing ribbon: 1 px GL lines vanish at distance and vary across GPUs. */
class LineRibbon {
  readonly mesh: THREE.Mesh;
  private pos: Float32Array;
  private n: number;
  private a = new THREE.Vector3();
  private b = new THREE.Vector3();
  private side = new THREE.Vector3();
  private view = new THREE.Vector3();

  constructor(points: number, material: THREE.Material) {
    this.n = points;
    this.pos = new Float32Array(points * 2 * 3);
    const index: number[] = [];
    for (let i = 0; i < points - 1; i++) {
      const k = i * 2;
      index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setIndex(index);
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.frustumCulled = false;
  }

  update(points: readonly THREE.Vector3[], cam: THREE.Vector3): void {
    const n = this.n;
    for (let i = 0; i < n; i++) {
      const p = points[i]!;
      this.a.copy(points[Math.max(i - 1, 0)]!);
      this.b.copy(points[Math.min(i + 1, n - 1)]!);
      this.view.copy(p).sub(cam);
      const dist = this.view.length();
      this.side.copy(this.b).sub(this.a).cross(this.view).normalize();
      // Width grows with distance so the line stays roughly a pixel wide on screen.
      const w = Math.max(0.0009, dist * 0.00062);
      const k = i * 6;
      this.pos[k] = p.x + this.side.x * w;
      this.pos[k + 1] = p.y + this.side.y * w;
      this.pos[k + 2] = p.z + this.side.z * w;
      this.pos[k + 3] = p.x - this.side.x * w;
      this.pos[k + 4] = p.y - this.side.y * w;
      this.pos[k + 5] = p.z - this.side.z * w;
    }
    this.mesh.geometry.attributes.position!.needsUpdate = true;
  }
}

export class RodRig {
  /** Attached to the camera, so everything in here is in view space. */
  readonly root = new THREE.Group();
  /** World-space items: the line, bobber and landing marker. */
  readonly world = new THREE.Group();
  private pivot = new THREE.Group();
  private rod: ReturnType<typeof buildRodMesh>;
  private curve: THREE.Vector3[] = [];
  private guides: THREE.Mesh[] = [];
  private reel = new THREE.Group();
  private handle: THREE.Object3D;
  private armLeft = new THREE.Group();
  private blankMat: THREE.MeshStandardMaterial;
  private wrapMat: THREE.MeshStandardMaterial;
  private rodId = '';
  private pose: Pose = { ...POSES.idle! };
  private crank = 0;
  private bend = 0;
  private bendDir = new THREE.Vector3(0, -1, 0);
  private shake = 0;
  private line: LineRibbon;
  private linePts: THREE.Vector3[] = [];
  private guideLine: LineRibbon;
  private guidePts: THREE.Vector3[] = [];
  private bobber: THREE.Group;
  private marker: THREE.Mesh;
  private markerMat: THREE.MeshBasicMaterial;
  private disposables: { dispose(): void }[] = [];
  private tipWorld = new THREE.Vector3();
  private scratch = new THREE.Vector3();
  private scratch2 = new THREE.Vector3();
  private qInv = new THREE.Quaternion();
  private castTime = 0;
  private stow = 0;

  constructor(hero: THREE.Object3D) {
    const skin = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62 });
    const cloth = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 });
    const metal = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.34, metalness: 0.55 });
    this.blankMat = new THREE.MeshStandardMaterial({ color: 0x2b3a2f, roughness: 0.28, metalness: 0.2 });
    this.wrapMat = new THREE.MeshStandardMaterial({ color: 0xc9a24a, roughness: 0.3, metalness: 0.7 });
    const foam = new THREE.MeshStandardMaterial({ color: 0x1a1b1d, roughness: 0.9 });
    const lineMat = new THREE.MeshBasicMaterial({ color: 0xf2f2ea, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false, fog: false });
    this.disposables.push(skin, cloth, metal, this.blankMat, this.wrapMat, foam, lineMat);

    const get = (name: string): THREE.Mesh => {
      const o = hero.getObjectByName(name) as THREE.Mesh | undefined;
      if (!o) throw new Error(`missing model ${name}`);
      return o;
    };

    this.root.add(this.pivot);

    // Right arm holds the grip; the rod runs along -Z from the pivot.
    const armR = new THREE.Mesh(get('arm_right').geometry, skin);
    const sleeveR = new THREE.Mesh(get('arm_right_sleeve').geometry, cloth);
    this.pivot.add(armR, sleeveR);

    // Grip, reel seat and butt.
    const grip = new THREE.CylinderGeometry(0.0138, 0.0128, 0.26, 12);
    grip.rotateX(Math.PI / 2);
    const gripMesh = new THREE.Mesh(grip, foam);
    gripMesh.position.z = 0.02;
    const butt = new THREE.CylinderGeometry(0.0145, 0.0165, 0.012, 12);
    butt.rotateX(Math.PI / 2);
    const buttMesh = new THREE.Mesh(butt, this.wrapMat);
    buttMesh.position.z = BUTT - 0.03;
    const seat = new THREE.CylinderGeometry(0.0125, 0.0125, 0.1, 12);
    seat.rotateX(Math.PI / 2);
    const seatMesh = new THREE.Mesh(seat, this.wrapMat);
    seatMesh.position.z = -REEL_OFFSET;
    const foreGrip = new THREE.CylinderGeometry(0.0095, 0.0125, 0.12, 12);
    foreGrip.rotateX(Math.PI / 2);
    const foreMesh = new THREE.Mesh(foreGrip, foam);
    foreMesh.position.z = -0.215;
    this.pivot.add(gripMesh, buttMesh, seatMesh, foreMesh);
    this.disposables.push(grip, butt, seat, foreGrip);

    const reelBody = new THREE.Mesh(get('reel_body').geometry, metal);
    this.handle = new THREE.Group();
    const handleMesh = new THREE.Mesh(get('reel_handle').geometry, metal);
    this.handle.add(handleMesh);
    this.handle.position.copy(CRANK_PIVOT);
    this.reel.add(reelBody, this.handle);
    this.reel.position.z = -REEL_OFFSET;
    this.pivot.add(this.reel);

    const armL = new THREE.Mesh(get('arm_left').geometry, skin);
    const sleeveL = new THREE.Mesh(get('arm_left_sleeve').geometry, cloth);
    this.armLeft.add(armL, sleeveL);
    this.pivot.add(this.armLeft);

    for (let i = 0; i <= SEGMENTS; i++) this.curve.push(new THREE.Vector3());
    this.rod = buildRodMesh(this.blankMat);
    this.pivot.add(this.rod.mesh);

    // Guides sit at fixed fractions of the blank and ride along with it as it bends.
    const guideGeo = new THREE.TorusGeometry(1, 0.2, 6, 12);
    this.disposables.push(guideGeo);
    for (const u of [0.36, 0.5, 0.62, 0.73, 0.82, 0.9, 0.96, 1]) {
      const m = new THREE.Mesh(guideGeo, this.wrapMat);
      m.userData.u = u;
      m.scale.setScalar(lerp(0.0105, 0.0032, u));
      this.guides.push(m);
      this.pivot.add(m);
    }

    this.root.traverse((o) => {
      o.layers.set(FIRST_PERSON_LAYER);
      if ((o as THREE.Mesh).isMesh) {
        o.frustumCulled = false;
        o.renderOrder = 20;
      }
    });

    // Line points are mostly in world space. The first point is the rod tip.
    for (let i = 0; i < 36; i++) this.linePts.push(new THREE.Vector3());
    this.line = new LineRibbon(36, lineMat);
    for (let i = 0; i < this.guides.length + 2; i++) this.guidePts.push(new THREE.Vector3());
    this.guideLine = new LineRibbon(this.guidePts.length, lineMat);
    this.guideLine.mesh.layers.set(FIRST_PERSON_LAYER);
    this.world.add(this.line.mesh, this.guideLine.mesh);
    this.line.mesh.layers.set(FIRST_PERSON_LAYER);
    // Water draws at renderOrder 10 and would paint over anything transparent drawn before it.
    this.line.mesh.renderOrder = 14;
    this.guideLine.mesh.renderOrder = 14;

    // Bobber: painted lathe float.
    this.bobber = new THREE.Group();
    const pts = [[0, -0.1], [0.012, -0.095], [0.032, -0.03], [0.036, 0.0], [0.03, 0.03], [0.008, 0.06], [0.006, 0.12], [0, 0.125]].map(([r, y]) => new THREE.Vector2(r, y));
    const bobGeo = new THREE.LatheGeometry(pts, 14);
    const bobMat = new THREE.MeshStandardMaterial({ color: 0xe8472f, roughness: 0.4, emissive: 0x531208, emissiveIntensity: 0.35 });
    this.disposables.push(bobGeo, bobMat);
    const bob = new THREE.Mesh(bobGeo, bobMat);
    bob.scale.setScalar(1.8);
    this.bobber.add(bob);
    this.bobber.visible = false;
    this.bobber.traverse((o) => o.layers.set(FIRST_PERSON_LAYER));
    this.world.add(this.bobber);

    // Landing marker shown while charging a cast.
    const markerGeo = new THREE.RingGeometry(0.9, 1.15, 40);
    markerGeo.rotateX(-Math.PI / 2);
    this.markerMat = new THREE.MeshBasicMaterial({ color: 0x8ff0d0, transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide, fog: false });
    this.disposables.push(markerGeo, this.markerMat);
    this.marker = new THREE.Mesh(markerGeo, this.markerMat);
    this.marker.visible = false;
    this.marker.layers.set(FIRST_PERSON_LAYER);
    this.marker.renderOrder = 15;
    this.world.add(this.marker);
  }

  private setRod(id: string): void {
    if (id === this.rodId) return;
    this.rodId = id;
    const c = ROD_COLORS[id] ?? ROD_COLORS.rod_reed!;
    this.blankMat.color.setHex(c.blank);
    this.wrapMat.color.setHex(c.wrap);
    void getGear(id);
  }

  update(dt: number, game: Game, camera: THREE.Camera): void {
    const m = game.machine;
    const state = m.state;
    const mode = game.player.mode;
    const hidden = mode === 'drive' || mode === 'dive' || game.paused;
    this.stow = damp(this.stow, game.rodStowed ? 1 : 0, 9, dt);
    this.root.visible = !hidden && this.stow < 0.97;
    this.setRod(game.save.gear.equipped.rod);
    if (hidden) {
      this.world.visible = false;
      return;
    }
    this.world.visible = true;

    // Blend toward the pose; casting snaps faster so the whip reads as a snap.
    // Running carries the rod low and out of the way.
    const target = state === 'IDLE' && game.player.speed > 4 ? POSES.run! : poseFor(state);
    const speed = state === 'CASTING' ? 22 : state === 'HOOKED' ? 26 : state === 'AIMING' ? 7 : 6;
    const p = this.pose;
    const windup = state === 'AIMING' ? m.charge : 1;
    const tp = state === 'AIMING' ? lerp(POSES.wait!.pitch, target.pitch, windup) : target.pitch;
    p.pitch = damp(p.pitch, tp, speed, dt);
    p.yaw = damp(p.yaw, target.yaw, speed, dt);
    p.x = damp(p.x, target.x, speed, dt);
    p.y = damp(p.y, target.y, speed, dt);
    p.z = damp(p.z, target.z, speed, dt);
    p.roll = damp(p.roll, target.roll, speed, dt);

    const i = game.input;
    const f = m.fight;
    const fighting = state === 'FIGHTING' && f;
    const sideLean = fighting ? i.moveX * 0.42 : 0;
    const idleSway = Math.sin(game.time * 0.9) * 0.006;
    const walk = Math.sin(game.player.bobPhase * 2) * 0.012 * clamp(game.player.speed / 3, 0, 1);
    // Any hooked fish puts a visible curve in the rod; heavy load folds it right over.
    const loadTarget = fighting ? 0.42 + clamp(f.tension / f.gear.rodPowerKg, 0, 1.2) * 0.9 + game.shake * 0.3 : state === 'HOOKED' ? 0.9 : state === 'BITE' ? 0.32 + 0.1 * Math.sin(game.time * 22) : state === 'LANDED' ? 0.5 : state === 'BAIT_IN_WATER' ? 0.04 + game.baitTap * 0.14 : 0;
    this.bend = damp(this.bend, loadTarget, 12, dt);
    this.shake = damp(this.shake, fighting ? clamp(f.tension / f.gear.lineBreakKg, 0, 1.2) : state === 'BITE' ? 0.5 : 0, 8, dt);
    const shakeAmp = game.save.settings.reducedMotion ? 0 : this.shake;
    const jitterX = Math.sin(game.time * 41) * 0.0035 * shakeAmp;
    const jitterY = Math.cos(game.time * 37) * 0.0035 * shakeAmp;

    // On a tall screen the frustum is narrow, so the arms move inward to stay in frame.
    const aspect = (camera as THREE.PerspectiveCamera).aspect;
    const narrow = clamp(aspect / 1.5, 0.42, 1);
    this.pivot.position.set(p.x * narrow + jitterX + sideLean * 0.1, p.y + jitterY + idleSway + walk - this.stow * 0.9, p.z);
    this.pivot.rotation.set(p.pitch, -p.yaw - sideLean, p.roll, 'YXZ');

    // The reel turns whenever line comes in.
    const reeling = (state === 'FIGHTING' || state === 'BAIT_IN_WATER') && (i.primary || i.reelKey);
    if (reeling) this.crank += dt * (f?.slipping ? 3 : 15);
    this.handle.rotation.x = this.crank;
    const knobLocalZ = Math.sin(this.crank) * KNOB_ARM;
    const knobLocalY = -Math.cos(this.crank) * KNOB_ARM;
    this.armLeft.position.set(-0.046, CRANK_PIVOT.y + knobLocalY, -REEL_OFFSET + CRANK_PIVOT.z + knobLocalZ);

    // Rod blank: straight from the grip, then an arc that bends toward the line.
    this.root.updateMatrixWorld(true);
    const line = this.bendDirection(game, camera);
    const start = -0.26;
    const seg = (ROD_LENGTH - 0.26) / SEGMENTS;
    const pos = this.scratch.set(0, 0, start);
    const tangent = this.scratch2.set(0, 0, -1);
    for (let s = 0; s <= SEGMENTS; s++) {
      this.curve[s]!.copy(pos);
      const u = s / SEGMENTS;
      const curvature = this.bend * (0.05 + u * u * 0.26);
      tangent.addScaledVector(line, curvature * (1 - tangent.dot(line) ** 2)).normalize();
      pos.addScaledVector(tangent, seg);
    }
    this.rod.update(this.curve);
    for (const g of this.guides) {
      const u = g.userData.u as number;
      const f2 = u * SEGMENTS;
      const a = Math.min(Math.floor(f2), SEGMENTS - 1);
      g.position.lerpVectors(this.curve[a]!, this.curve[a + 1]!, f2 - a);
      g.position.y -= 0.011 * (1 - u);
      const dir = this.curve[a + 1]!.clone().sub(this.curve[a]!).normalize();
      g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
    }

    // Tip in world space.
    this.tipWorld.copy(this.curve[SEGMENTS]!).applyMatrix4(this.pivot.matrixWorld);
    game.rodTip.x = this.tipWorld.x;
    game.rodTip.y = this.tipWorld.y;
    game.rodTip.z = this.tipWorld.z;

    this.updateLine(dt, game, camera);
  }

  /** Direction of line pull expressed in pivot space. */
  private bendDirection(game: Game, _camera: THREE.Camera): THREE.Vector3 {
    const m = game.machine;
    const v = this.bendDir;
    if (m.state === 'FIGHTING' || m.state === 'BITE' || m.state === 'HOOKED' || m.state === 'BAIT_IN_WATER') {
      v.set(m.bait.pos.x - game.rodTip.x, m.bait.pos.y - game.rodTip.y, m.bait.pos.z - game.rodTip.z);
      if (v.lengthSq() < 1e-4) v.set(0, -1, 0);
      v.normalize();
      this.pivot.getWorldQuaternion(this.qInv).invert();
      v.applyQuaternion(this.qInv);
    } else {
      v.set(0, -1, 0);
    }
    return v;
  }

  private updateLine(dt: number, game: Game, camera: THREE.Camera): void {
    const m = game.machine;
    const st = m.state;
    const cam = camera.getWorldPosition(new THREE.Vector3());
    const inWater = st === 'BAIT_IN_WATER' || st === 'BITE' || st === 'HOOKED' || st === 'FIGHTING';
    const flying = st === 'CASTING';
    const out = inWater || flying;

    // Short run of line down the guides to the spool.
    const gp = this.guidePts;
    const spool = this.scratch.set(0, -0.062, -REEL_OFFSET - 0.06).applyMatrix4(this.pivot.matrixWorld);
    gp[0]!.copy(spool);
    this.guides.forEach((g, k) => gp[k + 1]!.copy(g.position).applyMatrix4(this.pivot.matrixWorld));
    gp[gp.length - 1]!.copy(this.tipWorld);
    this.guideLine.update(gp, cam);

    const pts = this.linePts;
    const n = pts.length;
    this.line.mesh.visible = true;
    let end: THREE.Vector3;
    let sag = 0;
    if (st === 'LANDED' && game.lineEnd) {
      end = this.scratch.copy(game.lineEnd as THREE.Vector3);
    } else if (out) {
      const b = m.bait.pos;
      // Underwater line is invisible; what shows ends where it cuts the surface.
      const surface = game.surfaceY(b.x, b.z);
      end = this.scratch.set(b.x, flying ? b.y : Math.max(b.y, surface), b.z);
      const tight = st === 'FIGHTING' ? clamp(0.55 + m.tensionRatio * 2.2, 0, 1) : st === 'BITE' || st === 'HOOKED' ? 0.9 : 0.3;
      const span = Math.hypot(b.x - this.tipWorld.x, b.z - this.tipWorld.z);
      sag = (1 - tight) * Math.min(span * 0.05, 2.4) * (flying ? 0.25 : 1);
    } else {
      // At rest a short drop of line hangs from the tip with the lure on it.
      const swing = Math.sin(game.time * 1.3) * 0.02;
      end = this.scratch.set(this.tipWorld.x + swing, this.tipWorld.y - 0.34, this.tipWorld.z);
    }
    const startV = this.tipWorld;
    for (let i = 0; i < n; i++) {
      const u = i / (n - 1);
      pts[i]!.lerpVectors(startV, end, u);
      pts[i]!.y -= sag * 4 * u * (1 - u);
      // A loaded line hums: visible as a fine shiver along its length.
      if (st === 'FIGHTING') pts[i]!.y += Math.sin(u * 40 + game.time * 60) * 0.012 * this.shake * Math.sin(u * Math.PI);
    }
    this.line.update(pts, cam);

    const eq = game.save;
    const hasFloat = eq.gear.equipped.float !== 'float_none' && TACKLE_BY_ID.get(eq.tackle.equipped)?.kind === 'bait';
    this.bobber.visible = hasFloat && (st === 'BAIT_IN_WATER' || st === 'BITE');
    if (this.bobber.visible) {
      const b = m.bait.pos;
      this.bobber.position.set(b.x, b.y + 0.02 - game.baitTap * 0.09, b.z);
      this.bobber.rotation.z = Math.sin(game.time * 1.7) * 0.1;
      this.bobber.rotation.x = Math.cos(game.time * 1.4) * 0.1;
      const scale = clamp(cam.distanceTo(this.bobber.position) / 18, 1, 3);
      this.bobber.scale.setScalar(scale);
    }

    const a = game.aimPoint;
    this.marker.visible = a.visible;
    if (a.visible) {
      this.marker.position.set(a.x, 0.06 + Math.max(game.grid.sample(a.x, a.z), game.surfaceY(a.x, a.z)), a.z);
      this.markerMat.color.setHex(a.valid ? 0x8ff0d0 : 0xff7a6a);
      this.castTime += dt;
      this.marker.scale.setScalar(1 + 0.08 * Math.sin(this.castTime * 6));
    }
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    this.rod.mesh.geometry.dispose();
    this.line.mesh.geometry.dispose();
    this.guideLine.mesh.geometry.dispose();
  }
}
