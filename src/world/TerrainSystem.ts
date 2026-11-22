import * as THREE from 'three';
import { CELL, GRID_CELLS, HALF, type HeightGrid } from './terrain';

const TILE_CELLS = 64;
const TILES = GRID_CELLS / TILE_CELLS;
const LOD_STEPS = [1, 2, 4] as const;

export interface TerrainTextures {
  sand: THREE.Texture;
  rock: THREE.Texture;
  grass: THREE.Texture;
  rockNormal: THREE.Texture;
  sandNormal: THREE.Texture;
}

export interface TerrainUniforms {
  uTerrainTime: { value: number };
  uCaustic: { value: number };
  uWaterTint: { value: THREE.Color };
  uWetLevel: { value: number };
}

function buildTileGeometry(grid: HeightGrid, ti: number, tj: number, step: number): THREE.BufferGeometry {
  const n = TILE_CELLS / step + 1;
  const ring = 4 * (n - 1);
  const positions = new Float32Array((n * n + ring) * 3);
  const normals = new Float32Array((n * n + ring) * 3);
  const index: number[] = [];
  const i0 = ti * TILE_CELLS;
  const j0 = tj * TILE_CELLS;
  const nrm = { x: 0, y: 1, z: 0 };
  let k = 0;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const gi = i0 + i * step;
      const gj = j0 + j * step;
      const x = gi * CELL - HALF;
      const z = gj * CELL - HALF;
      grid.normal(x, z, nrm);
      positions[k] = x;
      positions[k + 1] = grid.at(gi, gj);
      positions[k + 2] = z;
      normals[k] = nrm.x;
      normals[k + 1] = nrm.y;
      normals[k + 2] = nrm.z;
      k += 3;
    }
  }
  for (let j = 0; j < n - 1; j++) {
    for (let i = 0; i < n - 1; i++) {
      const a = j * n + i;
      const b = a + 1;
      const c = a + n;
      const d = c + 1;
      index.push(a, c, b, b, c, d);
    }
  }
  // A skirt dropped below each edge hides cracks between neighbouring LODs.
  const edge: number[] = [];
  for (let i = 0; i < n - 1; i++) edge.push(i);
  for (let j = 0; j < n - 1; j++) edge.push(j * n + n - 1);
  for (let i = n - 1; i > 0; i--) edge.push((n - 1) * n + i);
  for (let j = n - 1; j > 0; j--) edge.push(j * n);
  const base = n * n;
  edge.forEach((v, e) => {
    const o = (base + e) * 3;
    positions[o] = positions[v * 3]!;
    positions[o + 1] = positions[v * 3 + 1]! - 5 * step;
    positions[o + 2] = positions[v * 3 + 2]!;
    normals[o] = normals[v * 3]!;
    normals[o + 1] = normals[v * 3 + 1]!;
    normals[o + 2] = normals[v * 3 + 2]!;
    const nxt = edge[(e + 1) % edge.length]!;
    const a = v;
    const b = nxt;
    const c = base + e;
    const d = base + ((e + 1) % edge.length);
    index.push(a, b, c, b, d, c);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  g.setIndex(index);
  g.computeBoundingSphere();
  return g;
}

function terrainMaterial(tex: TerrainTextures, uniforms: TerrainUniforms): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.92, metalness: 0 });
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, {
      tSand: { value: tex.sand },
      tRock: { value: tex.rock },
      tGrass: { value: tex.grass },
      tRockN: { value: tex.rockNormal },
      tSandN: { value: tex.sandNormal },
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWPos;
        varying vec3 vWNormal;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vWPos = (modelMatrix * vec4(position, 1.0)).xyz;
        vWNormal = normal;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWPos;
        varying vec3 vWNormal;
        uniform sampler2D tSand, tRock, tGrass, tRockN, tSandN;
        uniform float uTerrainTime, uCaustic, uWetLevel;
        uniform vec3 uWaterTint;
        float tNoise(vec2 p) { return texture2D(tRock, p).g; }
        float causticLayer(vec2 uv, float t) {
          vec2 p = mod(uv * 6.2831, 6.2831) - 250.0;
          vec2 i = p;
          float c = 1.0;
          for (int n = 0; n < 3; n++) {
            float tt = t * (1.0 - (3.5 / float(n + 1)));
            i = p + vec2(cos(tt - i.x) + sin(tt + i.y), sin(tt - i.y) + cos(tt + i.x));
            c += 1.0 / length(vec2(p.x / (sin(i.x + tt) / 0.005), p.y / (cos(i.y + tt) / 0.005)));
          }
          c /= 3.0;
          c = 1.17 - pow(c, 1.4);
          return pow(abs(c), 7.0);
        }
        float gRockMask;
        float gSandMask;`)
      .replace('#include <map_fragment>', `
        vec3 wn = normalize(vWNormal);
        float slope = 1.0 - wn.y;
        float patchy = tNoise(vWPos.xz * 0.013) * 0.7 + tNoise(vWPos.xz * 0.06) * 0.3;
        vec3 sand = texture2D(tSand, vWPos.xz * 0.13).rgb * vec3(1.06, 1.0, 0.9);
        vec3 sandFar = texture2D(tSand, vWPos.xz * 0.021).rgb;
        sand = mix(sand, sandFar, 0.4);
        vec3 grass = texture2D(tGrass, vWPos.xz * 0.05).rgb * vec3(0.8, 1.05, 0.62);
        grass *= 0.8 + 0.5 * patchy;
        // Cheap triplanar for cliffs: pick the projection facing the slope.
        vec3 aw = pow(abs(wn), vec3(5.0));
        vec3 rx = texture2D(tRock, vWPos.zy * 0.085).rgb;
        vec3 rz = texture2D(tRock, vWPos.xy * 0.085).rgb;
        vec3 ry = texture2D(tRock, vWPos.xz * 0.085).rgb;
        vec3 rock = (rx * aw.x + rz * aw.z + ry * aw.y) / (aw.x + aw.y + aw.z);
        rock = mix(vec3(dot(rock, vec3(0.3, 0.59, 0.11))), rock, 0.35) * vec3(1.02, 0.99, 0.95) * (0.72 + 0.5 * patchy);
        float h = vWPos.y;
        float landW = smoothstep(2.2, 3.6, h + patchy * 1.6);
        float rockW = smoothstep(0.13, 0.3, slope + (patchy - 0.5) * 0.14);
        gRockMask = rockW;
        gSandMask = (1.0 - landW) * (1.0 - rockW);
        vec3 base = mix(sand, grass, landW);
        base = mix(base, rock, rockW);
        // Damp band at the waterline.
        float wet = (1.0 - smoothstep(uWetLevel, uWetLevel + 0.9, h));
        base *= mix(1.0, 0.58, wet);
        float under = (1.0 - smoothstep(-0.6, 0.2, h));
        float dpt = max(-h, 0.0);
        float caus = 0.0;
        if (under > 0.0 && uCaustic > 0.0) {
          float t = uTerrainTime * 0.55;
          caus = causticLayer(vWPos.xz * 0.11, t) * (1.0 - smoothstep(2.0, 30.0, dpt));
        }
        base = mix(base, base * uWaterTint, under * (1.0 - exp(-dpt * 0.26)));
        base += uWaterTint * caus * uCaustic * under * 0.85;
        diffuseColor.rgb = base;
      `)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          // Same projection choice as the albedo, or the map streaks down steep faces.
          vec3 an = abs(normalize(vWNormal));
          vec2 ruv = an.y > 0.72 ? vWPos.xz : (an.x > an.z ? vWPos.zy : vWPos.xy);
          vec2 rn = texture2D(tRockN, ruv * 0.085).rg * 2.0 - 1.0;
          vec2 sn = texture2D(tSandN, vWPos.xz * 0.13).rg * 2.0 - 1.0;
          vec2 dn = rn * gRockMask * 0.9 + sn * gSandMask * 0.55;
          vec3 wnP = normalize(vWNormal + vec3(dn.x, 0.0, dn.y));
          normal = normalize((viewMatrix * vec4(wnP, 0.0)).xyz);
        }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(0.95, 0.42, (1.0 - smoothstep(0.0, 0.9, vWPos.y)) * gSandMask);`);
  };
  m.customProgramCacheKey = () => 'tideline-terrain-v1';
  return m;
}

interface Tile {
  ti: number;
  tj: number;
  cx: number;
  cz: number;
  minH: number;
  maxH: number;
  mesh: THREE.Mesh;
  geos: (THREE.BufferGeometry | null)[];
  current: number;
  wanted: number;
}

export class TerrainSystem {
  readonly group = new THREE.Group();
  readonly uniforms: TerrainUniforms = {
    uTerrainTime: { value: 0 },
    uCaustic: { value: 1 },
    uWaterTint: { value: new THREE.Color(0.3, 0.7, 0.75) },
    uWetLevel: { value: 0.1 },
  };
  private material: THREE.MeshStandardMaterial;
  private tiles: Tile[] = [];
  private lodDistance: readonly [number, number];
  private checkTimer = 0;

  constructor(private grid: HeightGrid, textures: TerrainTextures, lodDistance: readonly [number, number]) {
    this.lodDistance = lodDistance;
    this.material = terrainMaterial(textures, this.uniforms);
    for (let tj = 0; tj < TILES; tj++) {
      for (let ti = 0; ti < TILES; ti++) {
        let minH = Infinity;
        let maxH = -Infinity;
        for (let j = 0; j <= TILE_CELLS; j += 8) {
          for (let i = 0; i <= TILE_CELLS; i += 8) {
            const h = grid.at(ti * TILE_CELLS + i, tj * TILE_CELLS + j);
            if (h < minH) minH = h;
            if (h > maxH) maxH = h;
          }
        }
        const geos: (THREE.BufferGeometry | null)[] = [null, null, null];
        geos[2] = buildTileGeometry(grid, ti, tj, LOD_STEPS[2]);
        const mesh = new THREE.Mesh(geos[2], this.material);
        mesh.receiveShadow = true;
        mesh.matrixAutoUpdate = false;
        const size = TILE_CELLS * CELL;
        this.tiles.push({ ti, tj, cx: (ti + 0.5) * size - HALF, cz: (tj + 0.5) * size - HALF, minH, maxH, mesh, geos, current: 2, wanted: 2 });
        this.group.add(mesh);
      }
    }
  }

  /** Forces full detail around a point, so a spawn or fast travel never shows a coarse tile. */
  warm(x: number, z: number): void {
    this.selectLods(x, z);
    for (const t of this.tiles) {
      if (t.wanted < t.current) this.promote(t);
    }
  }

  private selectLods(x: number, z: number): void {
    const [d0, d1] = this.lodDistance;
    for (const t of this.tiles) {
      const d = Math.hypot(t.cx - x, t.cz - z);
      t.wanted = d < d0 ? 0 : d < d1 ? 1 : 2;
    }
  }

  private promote(t: Tile): void {
    if (!t.geos[t.wanted]) t.geos[t.wanted] = buildTileGeometry(this.grid, t.ti, t.tj, LOD_STEPS[t.wanted]!);
    t.mesh.geometry = t.geos[t.wanted]!;
    t.current = t.wanted;
  }

  update(dt: number, cam: THREE.Vector3, time: number, tint: THREE.Color, caustic: number): void {
    this.uniforms.uTerrainTime.value = time;
    this.uniforms.uCaustic.value = caustic;
    this.uniforms.uWaterTint.value.copy(tint);
    this.checkTimer -= dt;
    if (this.checkTimer <= 0) {
      this.checkTimer = 0.25;
      this.selectLods(cam.x, cam.z);
    }
    // Rebuild at most one tile per frame so streaming never causes a hitch.
    let built = 0;
    for (const t of this.tiles) {
      if (t.wanted === t.current) continue;
      if (!t.geos[t.wanted]) {
        if (built >= 1) continue;
        built++;
      }
      this.promote(t);
    }
  }

  dispose(): void {
    for (const t of this.tiles) for (const g of t.geos) g?.dispose();
    this.material.dispose();
    this.group.clear();
    this.tiles = [];
  }
}
