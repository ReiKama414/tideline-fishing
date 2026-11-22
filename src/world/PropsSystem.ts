import * as THREE from 'three';
import { DOCK_DECK_Y, DOCK_SEGMENT, type Layout, type PropTable } from './layout';
import { HALF } from './terrain';

/** Dense small props use small cells, so LOD and culling act locally and not on a whole reef. */
const CELL_BIG = 300;
const CELL_SMALL = 100;
const SMALL_FAMILIES = new Set(['coral', 'seagrass', 'grass', 'kelp']);

/** How far each prop family stays visible, in metres, before the quality scale. */
const VIEW_RANGE: Record<string, number> = {
  grass: 150, seagrass: 120, kelp: 240, coral: 210, shrub: 420, rock: 1000, palm: 2000, pine: 2000,
};
const LOD_RANGE: Record<string, number> = {
  grass: 60, seagrass: 35, kelp: 70, coral: 40, shrub: 160, rock: 170, palm: 230, pine: 230,
};

const family = (name: string): string => name.split('_')[0]!;

const SWAY_FAMILIES = new Set(['kelp', 'seagrass', 'grass', 'palm', 'pine', 'shrub']);

function swayMaterial(time: { value: number }, underwater: boolean): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide });
  m.onBeforeCompile = (s) => {
    s.uniforms.uSway = time;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
        uniform float uSway;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        {
          vec3 ip = instanceMatrix[3].xyz;
          float ph = ip.x * 0.31 + ip.z * 0.23;
          float bend = position.y * position.y;
          ${underwater
            ? 'transformed.x += sin(uSway * 0.9 + ph + position.y * 0.6) * bend * 0.012; transformed.z += cos(uSway * 0.7 + ph + position.y * 0.5) * bend * 0.012;'
            : 'transformed.x += sin(uSway * 1.6 + ph) * bend * 0.0045; transformed.z += cos(uSway * 1.3 + ph) * bend * 0.0035;'}
        }`);
  };
  m.customProgramCacheKey = () => `tideline-sway-${underwater ? 'w' : 'a'}`;
  return m;
}

interface Group {
  mesh: THREE.InstancedMesh;
  high: THREE.BufferGeometry;
  low: THREE.BufferGeometry;
  cx: number;
  cz: number;
  fam: string;
  half: number;
}

function propGeometry(models: THREE.Object3D, name: string): THREE.BufferGeometry {
  const obj = models.getObjectByName(name) as THREE.Mesh | undefined;
  if (!obj?.geometry) throw new Error(`missing model ${name}`);
  return obj.geometry;
}

export class PropsSystem {
  readonly group = new THREE.Group();
  private groups: Group[] = [];
  private material: THREE.MeshStandardMaterial;
  private swayAir: THREE.MeshStandardMaterial;
  private swayWater: THREE.MeshStandardMaterial;
  private sway = { value: 0 };
  private timer = 0;

  constructor(models: THREE.Object3D, props: PropTable, private viewScale: number, shadows: boolean) {
    const density = viewScale >= 1 ? 1 : viewScale >= 0.7 ? 0.6 : 0.3;
    this.material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88 });
    this.swayAir = swayMaterial(this.sway, false);
    this.swayWater = swayMaterial(this.sway, true);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    for (const [name, list] of Object.entries(props)) {
      const fam = family(name);
      const high = propGeometry(models, name);
      const low = propGeometry(models, `${name}_lod`);
      const cell = SMALL_FAMILIES.has(fam) ? CELL_SMALL : CELL_BIG;
      const cells = Math.ceil((HALF * 2) / cell);
      const buckets = new Map<number, typeof list>();
      for (const it of list) {
        const key = Math.floor((it.x + HALF) / cell) + Math.floor((it.z + HALF) / cell) * cells;
        let b = buckets.get(key);
        if (!b) buckets.set(key, (b = []));
        b.push(it);
      }
      const underwater = fam === 'kelp' || fam === 'seagrass';
      const submerged = underwater || fam === 'coral';
      const material = SWAY_FAMILIES.has(fam) ? (underwater ? this.swayWater : this.swayAir) : this.material;
      for (const [key, items] of buckets) {
        const mesh = new THREE.InstancedMesh(low, material, items.length);
        items.forEach((it, i) => {
          p.set(it.x, it.y, it.z);
          q.setFromAxisAngle(up, it.rot);
          s.setScalar(it.scale);
          mesh.setMatrixAt(i, m.compose(p, q, s));
        });
        mesh.instanceMatrix.needsUpdate = true;
        mesh.computeBoundingSphere();
        // The scatter order is random, so a prefix of the list is an even thinning of the reef.
        if (SMALL_FAMILIES.has(fam)) mesh.count = Math.ceil(items.length * density);
        mesh.castShadow = shadows && !submerged && fam !== 'grass';
        // Layer 1 is skipped by the mirror camera; nothing under water can appear in a reflection.
        if (submerged) mesh.layers.set(1);
        mesh.receiveShadow = fam === 'rock';
        mesh.matrixAutoUpdate = false;
        const cx = ((key % cells) + 0.5) * cell - HALF;
        const cz = (Math.floor(key / cells) + 0.5) * cell - HALF;
        this.groups.push({ mesh, high, low, cx, cz, fam, half: cell * 0.7 });
        this.group.add(mesh);
      }
    }
  }

  update(dt: number, cam: THREE.Vector3, time: number): void {
    this.sway.value = time;
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = 0.2;
    for (const g of this.groups) {
      const d = Math.max(Math.hypot(g.cx - cam.x, g.cz - cam.z) - g.half, 0);
      const range = (VIEW_RANGE[g.fam] ?? 400) * this.viewScale;
      g.mesh.visible = d < range;
      if (!g.mesh.visible) continue;
      const centre = Math.hypot(g.cx - cam.x, g.cz - cam.z);
      const want = centre < (LOD_RANGE[g.fam] ?? 150) * this.viewScale * this.viewScale + g.half * 0.6 ? g.high : g.low;
      if (g.mesh.geometry !== want) g.mesh.geometry = want;
    }
  }

  dispose(): void {
    for (const g of this.groups) g.mesh.dispose();
    this.material.dispose();
    this.swayAir.dispose();
    this.swayWater.dispose();
    this.group.clear();
    this.groups = [];
  }
}

/** Wood texture needs UVs; the models ship without them, so project from the dominant normal. */
function projectUv(g: THREE.BufferGeometry, scale: number, verticalBoards = false): void {
  const pos = g.getAttribute('position');
  const nor = g.getAttribute('normal');
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const ax = Math.abs(nor.getX(i));
    const ay = Math.abs(nor.getY(i));
    const az = Math.abs(nor.getZ(i));
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    if (ay >= ax && ay >= az) {
      uv[i * 2] = x * scale;
      uv[i * 2 + 1] = z * scale;
    } else if (verticalBoards) {
      // The texture's plank seams run along u; on upright boards they must run up the wall,
      // and stretched wide enough that each board shows grain, not a second set of planks.
      uv[i * 2] = y * scale * 0.3;
      uv[i * 2 + 1] = (ax > az ? z : x) * scale * 0.22;
    } else if (ax > az) {
      uv[i * 2] = z * scale;
      uv[i * 2 + 1] = y * scale;
    } else {
      uv[i * 2] = x * scale;
      uv[i * 2 + 1] = y * scale;
    }
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

export interface GlowHandles {
  lamps: THREE.MeshStandardMaterial;
  beacon: THREE.Group;
  lanterns: THREE.PointLight[];
}

/** Hand-placed structures: docks, lighthouse, shop, lanterns and dock clutter. */
export class StructuresSystem {
  readonly group = new THREE.Group();
  readonly glow: GlowHandles;
  private disposables: { dispose(): void }[] = [];
  private buoys: { mesh: THREE.Object3D; x: number; z: number }[] = [];

  constructor(hero: THREE.Object3D, layout: Layout, woodAlbedo: THREE.Texture, woodNormal: THREE.Texture, lanternLights: number) {
    woodAlbedo.wrapS = woodAlbedo.wrapT = THREE.RepeatWrapping;
    woodNormal.wrapS = woodNormal.wrapT = THREE.RepeatWrapping;
    const body = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78 });
    const wood = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, map: woodAlbedo, normalMap: woodNormal, normalScale: new THREE.Vector2(0.7, 0.7) });
    const lamps = new THREE.MeshStandardMaterial({ color: 0x4a3a20, emissive: 0xffc070, emissiveIntensity: 0, roughness: 0.3 });
    this.disposables.push(body, wood, lamps);

    const geo = (name: string): THREE.BufferGeometry => propGeometry(hero, name);
    const place = (name: string, mat: THREE.Material, x: number, y: number, z: number, yaw: number, scale = 1): THREE.Mesh => {
      const m = new THREE.Mesh(geo(name), mat);
      m.position.set(x, y, z);
      m.rotation.y = yaw;
      m.scale.setScalar(scale);
      m.castShadow = true;
      m.receiveShadow = true;
      this.group.add(m);
      return m;
    };

    // Dock planks are the surface the player looks at most, so they get the real wood texture.
    const dockGeo = geo('dock').clone();
    projectUv(dockGeo, 0.5);
    this.disposables.push(dockGeo);
    const totalSegments = layout.docks.reduce((a, d) => a + d.segments, 0);
    const dockMesh = new THREE.InstancedMesh(dockGeo, wood, totalSegments);
    dockMesh.castShadow = true;
    dockMesh.receiveShadow = true;
    const mat4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const one = new THREE.Vector3(1, 1, 1);
    const p = new THREE.Vector3();
    let n = 0;
    const lanternPoints: { x: number; z: number; yaw: number }[] = [];
    for (const d of layout.docks) {
      const yaw = Math.atan2(-d.dirX, -d.dirZ);
      q.setFromAxisAngle(up, yaw);
      for (let i = 0; i < d.segments; i++) {
        const e = (i + 0.5) * DOCK_SEGMENT;
        p.set(d.x + d.dirX * e, DOCK_DECK_Y, d.z + d.dirZ * e);
        dockMesh.setMatrixAt(n++, mat4.compose(p, q, one));
      }
      const sx = -d.dirZ;
      const sz = d.dirX;
      for (let i = 2; i < d.segments; i += 4) {
        const e = (i + 0.5) * DOCK_SEGMENT;
        const side = (i >> 2) % 2 === 0 ? 1 : -1;
        const x = d.x + d.dirX * e + sx * 1.42 * side;
        const z = d.z + d.dirZ * e + sz * 1.42 * side;
        place('lantern_post', body, x, DOCK_DECK_Y, z, yaw + (side > 0 ? 0 : Math.PI) + Math.PI / 2 * 0);
        const glow = place('lantern_glow', lamps, x, DOCK_DECK_Y, z, yaw + (side > 0 ? 0 : Math.PI));
        glow.castShadow = false;
        const rx = Math.cos(glow.rotation.y) * 0.6;
        const rz = -Math.sin(glow.rotation.y) * 0.6;
        lanternPoints.push({ x: x + rx, z: z + rz, yaw });
        if (i === 2) {
          // A life ring hangs on the first post of each dock, as in any working harbour.
          const ring = place('life_ring', body, x - sx * side * 0.1, DOCK_DECK_Y + 1.5, z - sz * side * 0.1, yaw + Math.PI / 2);
          ring.scale.setScalar(0.95);
        }
      }
      const end = { x: d.x + d.dirX * d.segments * DOCK_SEGMENT, z: d.z + d.dirZ * d.segments * DOCK_SEGMENT };
      place('crate', body, end.x - d.dirX * 2 + sx * 0.9, DOCK_DECK_Y, end.z - d.dirZ * 2 + sz * 0.9, yaw + 0.3);
      place('barrel', body, end.x - d.dirX * 3 + sx * 1.0, DOCK_DECK_Y, end.z - d.dirZ * 3 + sz * 1.0, 0.4);
      place('rope_coil', body, end.x - d.dirX * 1.4 - sx * 1.0, DOCK_DECK_Y, end.z - d.dirZ * 1.4 - sz * 1.0, 1.1);
    }
    dockMesh.instanceMatrix.needsUpdate = true;
    dockMesh.computeBoundingSphere();
    this.group.add(dockMesh);

    for (const b of layout.buildings) {
      if (b.kind === 'lighthouse') {
        place('lighthouse', body, b.x, b.y, b.z, b.yaw);
        const g = place('lighthouse_glow', lamps, b.x, b.y, b.z, b.yaw);
        g.castShadow = false;
      } else {
        // The boards take the same wood texture as the docks, tinted by their vertex paint.
        const hutGeo = geo('hut').clone();
        projectUv(hutGeo, 0.7, true);
        this.disposables.push(hutGeo);
        const hut = new THREE.Mesh(hutGeo, wood);
        hut.position.set(b.x, b.y, b.z);
        hut.rotation.y = b.yaw;
        hut.castShadow = true;
        hut.receiveShadow = true;
        this.group.add(hut);
        place('hut_props', body, b.x, b.y, b.z, b.yaw);
        hut.add(this.makePaintedBoard('潮線釣具', 2.4, 0.46, -0.1, 2.76, 2.39, true));
        hut.add(this.makePaintedBoard('今日收購\n鯛 鱸 鰺 鯖\n餌料 現貨', 0.72, 0.86, -2.72, 1.5, 2.39, false));
        const g = place('hut_glow', lamps, b.x, b.y, b.z, b.yaw);
        g.castShadow = false;
      }
    }

    const skin = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 });
    this.disposables.push(skin);
    for (const n of layout.npcs) {
      const g = new THREE.Group();
      g.position.set(n.x, n.y, n.z);
      g.rotation.y = n.yaw;
      for (const name of [n.model, `${n.model}_x`]) {
        const m = new THREE.Mesh(geo(name), skin);
        m.castShadow = true;
        g.add(m);
      }
      this.group.add(g);
      this.people.push({ group: g, still: n.still, baseYaw: n.yaw, phase: n.x, dayOnly: n.id === 'guide_moon' });
    }

    for (const b of layout.buoys) {
      const m = place('buoy', body, b.x, 0, b.z, 0);
      this.buoys.push({ mesh: m, x: b.x, z: b.z });
    }

    // Rotating beacon: two soft additive cones around the lamp.
    const beacon = new THREE.Group();
    beacon.position.set(layout.lighthouseLamp.x, layout.lighthouseLamp.y, layout.lighthouseLamp.z);
    const coneGeo = new THREE.ConeGeometry(16, 180, 16, 1, true);
    coneGeo.rotateZ(Math.PI / 2);
    coneGeo.translate(-90, 0, 0);
    // The beam fades along its length and toward its silhouette, so it never shows a hard edge.
    const coneMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: { uStrength: { value: 0 } },
      vertexShader: `
        varying float vAlong;
        varying float vFacing;
        void main() {
          vAlong = clamp(-position.x / 180.0, 0.0, 1.0);
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vec3 n = normalize(normalMatrix * normal);
          vFacing = abs(dot(n, normalize(-mv.xyz)));
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        uniform float uStrength;
        varying float vAlong;
        varying float vFacing;
        void main() {
          float a = pow(1.0 - vAlong, 2.2) * pow(vFacing, 3.0) * uStrength;
          gl_FragColor = vec4(vec3(1.0, 0.91, 0.72), a);
          #include <colorspace_fragment>
        }`,
    });
    this.beam = coneMat;
    this.disposables.push(coneGeo, coneMat);
    const c1 = new THREE.Mesh(coneGeo, coneMat);
    const c2 = new THREE.Mesh(coneGeo, coneMat);
    c2.rotation.y = Math.PI;
    beacon.add(c1, c2);
    this.group.add(beacon);

    const lanterns: THREE.PointLight[] = [];
    for (let i = 0; i < lanternLights; i++) {
      const l = new THREE.PointLight(0xffb066, 0, 16, 2);
      l.position.y = DOCK_DECK_Y + 2.3;
      this.group.add(l);
      lanterns.push(l);
    }
    this.lanternPoints = lanternPoints;
    this.glow = { lamps, beacon, lanterns };
  }

  /** Hand-painted board: uneven letters on old wood, or chalk on a slate. */
  private makePaintedBoard(text: string, w: number, h: number, x: number, y: number, z: number, wooden: boolean): THREE.Mesh {
    const c = document.createElement('canvas');
    c.width = Math.round(w * 300);
    c.height = Math.round(h * 300);
    const g = c.getContext('2d')!;
    g.fillStyle = wooden ? '#6d5238' : '#252b2c';
    g.fillRect(0, 0, c.width, c.height);
    let seed = 7;
    const r = (): number => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    // Grain, or the smears a cloth leaves on chalkboard.
    for (let i = 0; i < 220; i++) {
      g.strokeStyle = wooden ? `rgba(30,18,8,${r() * 0.28})` : `rgba(255,255,255,${r() * 0.05})`;
      g.lineWidth = 1 + r() * 2;
      g.beginPath();
      const py = r() * c.height;
      g.moveTo(0, py);
      g.bezierCurveTo(c.width * 0.3, py + r() * 12 - 6, c.width * 0.7, py + r() * 12 - 6, c.width, py + r() * 10 - 5);
      g.stroke();
    }
    const lines = text.split('\n');
    const size = Math.min(c.height / (lines.length + 0.5), (c.width / Math.max(...lines.map((l) => l.length))) * 0.86);
    g.font = `700 ${size}px "Tideline Hand", serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    lines.forEach((line, li) => {
      const cy = (c.height / (lines.length + 0.1)) * (li + 0.55);
      const step = c.width / (line.length + 0.6);
      [...line].forEach((ch, i) => {
        g.save();
        g.translate(step * (i + 0.8), cy + r() * 5 - 2.5);
        g.rotate((r() - 0.5) * 0.07);
        g.fillStyle = wooden ? '#e9dfc6' : '#dedcd2';
        g.globalAlpha = 0.84 + r() * 0.16;
        g.fillText(ch, 0, 0);
        g.restore();
      });
    });
    // Paint loss.
    g.globalCompositeOperation = 'destination-over';
    g.globalCompositeOperation = 'source-over';
    for (let i = 0; i < 160; i++) {
      g.fillStyle = wooden ? 'rgba(90,66,44,0.8)' : 'rgba(37,43,44,0.75)';
      g.fillRect(r() * c.width, r() * c.height, 1 + r() * 7, 1 + r() * 2);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const geoP = new THREE.PlaneGeometry(w, h);
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.82 });
    this.disposables.push(tex, geoP, mat);
    const m = new THREE.Mesh(geoP, mat);
    m.position.set(x, y, z);
    m.rotation.z = wooden ? 0.012 : -0.02;
    return m;
  }

  private people: { group: THREE.Group; still: boolean; baseYaw: number; phase: number; dayOnly: boolean }[] = [];
  private lanternPoints: { x: number; z: number; yaw: number }[];
  private beam: THREE.ShaderMaterial;
  private sorted = 0;

  /** dusk is 0 by day and 1 at night. */
  update(dt: number, cam: THREE.Vector3, time: number, dusk: number, heightAt: (x: number, z: number) => number, night: boolean): void {
    for (const p of this.people) {
      // Nobody sensible stays on the cove dock after dark.
      p.group.visible = !(night && p.dayOnly);
      // Breathing, weight shifting from foot to foot, and turning to whoever comes near.
      p.group.scale.y = 1 + Math.sin(time * 1.5 + p.phase) * 0.006;
      p.group.rotation.z = Math.sin(time * 0.45 + p.phase) * 0.012;
      if (p.still) continue;
      const dx = cam.x - p.group.position.x;
      const dz = cam.z - p.group.position.z;
      const near = Math.hypot(dx, dz) < 7;
      const want = near ? Math.atan2(-dx, -dz) : p.baseYaw;
      let d = (want - p.group.rotation.y) % (Math.PI * 2);
      if (d > Math.PI) d -= Math.PI * 2;
      if (d < -Math.PI) d += Math.PI * 2;
      p.group.rotation.y += d * (1 - Math.exp(-dt * 4));
    }
    this.glow.lamps.emissiveIntensity = dusk * 3.2;
    this.glow.beacon.visible = dusk > 0.25;
    this.glow.beacon.rotation.y = time * 0.5;
    this.beam.uniforms.uStrength!.value = dusk * 0.2;
    for (const b of this.buoys) {
      b.mesh.position.y = heightAt(b.x, b.z);
      b.mesh.rotation.z = Math.sin(time * 0.8 + b.x) * 0.06;
      b.mesh.rotation.x = Math.cos(time * 0.7 + b.z) * 0.06;
    }
    this.sorted -= dt;
    if (this.sorted > 0) return;
    this.sorted = 0.5;
    // Only the nearest lanterns get a real light; the rest rely on the emissive glass.
    const near = [...this.lanternPoints].sort((a, b) => Math.hypot(a.x - cam.x, a.z - cam.z) - Math.hypot(b.x - cam.x, b.z - cam.z));
    this.glow.lanterns.forEach((l, i) => {
      const pt = near[i];
      if (!pt) {
        l.intensity = 0;
        return;
      }
      l.position.x = pt.x;
      l.position.z = pt.z;
      l.intensity = dusk * 11;
    });
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    this.group.clear();
  }
}
