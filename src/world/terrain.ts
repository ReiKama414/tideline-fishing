import { clamp, clamp01, fbm2, lerp, ridge2, smax, smin, smoothstep, valueNoise2 } from '@/core/math';

export const WORLD_SIZE = 2400;
export const GRID_CELLS = 1024;
export const GRID_N = GRID_CELLS + 1;
export const CELL = WORLD_SIZE / GRID_CELLS;
export const HALF = WORLD_SIZE / 2;

const dist = (x: number, z: number, cx: number, cz: number): number => Math.hypot(x - cx, z - cz);

function capsuleSdf(x: number, z: number, ax: number, az: number, bx: number, bz: number, r: number): number {
  const pax = x - ax;
  const paz = z - az;
  const bax = bx - ax;
  const baz = bz - az;
  const h = clamp01((pax * bax + paz * baz) / (bax * bax + baz * baz));
  return Math.hypot(pax - bax * h, paz - baz * h) - r;
}

/** Radius wobble so coastlines are not circles. */
function wobble(x: number, z: number, cx: number, cz: number, seed: number, amp: number): number {
  const a = Math.atan2(z - cz, x - cx);
  return 1 + amp * (0.6 * valueNoise2(Math.cos(a) * 1.6 + 7, Math.sin(a) * 1.6 + 3, seed) + 0.4 * valueNoise2(Math.cos(a) * 4.2, Math.sin(a) * 4.2, seed + 9));
}

interface Profile {
  beach: number;
  beachHeight: number;
  peak: number;
  hillWidth: number;
  shelf: number;
  rough: number;
  seed: number;
  cliff?: number;
}

/** Height from a signed distance to shore: negative inland, positive out at sea. */
function coastHeight(d: number, x: number, z: number, p: Profile): number {
  if (d > 0) {
    const n = fbm2(x / 35, z / 35, 3, p.seed + 3) * 0.8 * smoothstep(0, 30, d);
    return -d * p.shelf + n;
  }
  const s = -d;
  const beach = smoothstep(0, p.beach, s) * p.beachHeight;
  const noise = 0.62 + 0.55 * ridge2(x / 90, z / 90, 4, p.seed) - 0.3;
  const rise = smoothstep(p.beach * 0.5, p.beach * 0.5 + p.hillWidth, s);
  let hill = p.peak * rise * noise;
  if (p.cliff) hill += p.cliff * smoothstep(p.beach * 0.4, p.beach * 0.4 + 7, s);
  const detail = fbm2(x / 16, z / 16, 3, p.seed + 11) * p.rough * smoothstep(1, p.beach + 8, s);
  return beach + hill + detail;
}

function azure(x: number, z: number): number {
  const cx = 40;
  const cz = 190;
  const r = 250 * wobble(x, z, cx, cz, 11, 0.24);
  const island = dist(x, z, cx, cz) - r;
  const bay = 155 * wobble(x, z, 10, 8, 21, 0.14) - dist(x, z, 10, 8);
  const d = Math.max(island, bay);
  return coastHeight(d, x, z, { beach: 26, beachHeight: 1.9, peak: 36, hillWidth: 130, shelf: 0.095, rough: 1.3, seed: 31 });
}

function lantern(x: number, z: number): number {
  const main = dist(x, z, -720, 440) - 165 * wobble(x, z, -720, 440, 41, 0.3);
  const spur = capsuleSdf(x, z, -700, 430, -520, 372, 48 + 12 * valueNoise2(x / 40, z / 40, 45));
  const d = smin(main, spur, 30);
  return coastHeight(d, x, z, { beach: 5, beachHeight: 2.2, peak: 30, hillWidth: 90, shelf: 0.42, rough: 2.6, seed: 47, cliff: 7 });
}

function coral(x: number, z: number): number {
  const cx = 640;
  const cz = 430;
  const dc = dist(x, z, cx, cz);
  const R = 245 * wobble(x, z, cx, cz, 51, 0.12);
  const inside = dc < R;
  // Passes through the reef crest let boats into the lagoon.
  const ang = Math.atan2(z - cz, x - cx);
  const passA = Math.abs(((ang - 2.45 + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
  const passB = Math.abs(((ang + 0.6 + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
  const pass = smoothstep(0.1, 0.03, Math.min(passA, passB));
  const ring = Math.abs(dc - R) - 20 * (1 + 0.4 * valueNoise2(x / 50, z / 50, 53));
  const crestBase = -ring * 0.1 + 0.5;
  const crest = lerp(crestBase, Math.min(crestBase, -2.6), pass);
  const lagoonFloor = -4.4 + fbm2(x / 45, z / 45, 3, 55) * 3.4;
  const bommie = smoothstep(0.38, 0.62, valueNoise2(x / 22, z / 22, 57)) * 2.6;
  let h = inside ? lagoonFloor + bommie : -(dc - R) * 0.34 - 1;
  h = smax(h, Math.min(crest, 1.1), 4);
  const cay = dist(x, z, cx - 10, cz + 12) - 62 * wobble(x, z, cx, cz, 59, 0.22);
  const cayH = coastHeight(cay, x, z, { beach: 26, beachHeight: 2.1, peak: 2.4, hillWidth: 30, shelf: 0.09, rough: 0.2, seed: 61 });
  return smax(h, cayH, 3);
}

function moon(x: number, z: number): number {
  const cx = 700;
  const cz = -620;
  const dc = dist(x, z, cx, cz);
  const R = 205 * wobble(x, z, cx, cz, 71, 0.1);
  const ang = Math.atan2(z - cz, x - cx);
  const mouth = smoothstep(0.42, 0.24, Math.abs(ang));
  const wall = Math.abs(dc - R) - 62 * (1 + 0.25 * valueNoise2(x / 60, z / 60, 73)) + mouth * 130;
  const h = coastHeight(wall, x, z, { beach: 4, beachHeight: 2, peak: 46, hillWidth: 54, shelf: 0.5, rough: 3.2, seed: 75, cliff: 16 });
  const floor = -15 + fbm2(x / 40, z / 40, 3, 77) * 3.5 - smoothstep(R - 10, R + 90, dc) * 30;
  // A crescent of beach at the back of the cove.
  const beachD = capsuleSdf(x, z, cx - 118, cz - 66, cx - 118, cz + 66, 34);
  const beach = coastHeight(beachD, x, z, { beach: 30, beachHeight: 2.0, peak: 1, hillWidth: 30, shelf: 0.2, rough: 0.2, seed: 79 });
  return smax(smax(h, floor, 5), beach, 5);
}

function deep(x: number, z: number): number {
  const a = dist(x, z, -520, -800) - 74 * wobble(x, z, -520, -800, 81, 0.28);
  const b = dist(x, z, -305, -595) - 62 * wobble(x, z, -305, -595, 83, 0.3);
  const p: Profile = { beach: 4, beachHeight: 2.4, peak: 52, hillWidth: 32, shelf: 1.1, rough: 3.4, seed: 85, cliff: 22 };
  return Math.max(coastHeight(a, x, z, p), coastHeight(b, x, z, { ...p, seed: 87, peak: 44 }));
}

function seabed(x: number, z: number): number {
  let h = -30 + fbm2(x / 230, z / 230, 4, 3) * 12 + fbm2(x / 34, z / 34, 3, 5) * 1.5;
  // The passage trench runs between the two sea stacks, south-east to north-west.
  const ax = -1100;
  const az = -40;
  const bx = 260;
  const bz = -1320;
  const dTrench = capsuleSdf(x, z, ax, az, bx, bz, 0);
  h -= 112 * Math.exp(-((dTrench / 165) ** 2));
  return h;
}

/** Analytic height before any flattening. Everything else samples the baked grid instead. */
export function rawHeight(x: number, z: number): number {
  let h = seabed(x, z);
  // Each feature only reaches so far, which keeps the bake fast.
  if (dist(x, z, 40, 120) < 470) h = smax(h, azure(x, z), 8);
  if (dist(x, z, -640, 410) < 400) h = smax(h, lantern(x, z), 7);
  if (dist(x, z, 640, 430) < 390) h = smax(h, coral(x, z), 5);
  if (dist(x, z, 700, -620) < 400) h = smax(h, moon(x, z), 6);
  if (dist(x, z, -412, -698) < 340) h = smax(h, deep(x, z), 6);
  return h;
}

export class HeightGrid {
  readonly data = new Float32Array(GRID_N * GRID_N);

  constructor(fill = true) {
    if (!fill) return;
    for (let j = 0; j < GRID_N; j++) {
      const z = j * CELL - HALF;
      for (let i = 0; i < GRID_N; i++) {
        this.data[j * GRID_N + i] = rawHeight(i * CELL - HALF, z);
      }
    }
  }

  at(i: number, j: number): number {
    return this.data[clamp(j, 0, GRID_CELLS) * GRID_N + clamp(i, 0, GRID_CELLS)]!;
  }

  sample(x: number, z: number): number {
    const fx = clamp((x + HALF) / CELL, 0, GRID_CELLS - 0.001);
    const fz = clamp((z + HALF) / CELL, 0, GRID_CELLS - 0.001);
    const i = Math.floor(fx);
    const j = Math.floor(fz);
    const u = fx - i;
    const v = fz - j;
    const d = this.data;
    const k = j * GRID_N + i;
    return lerp(lerp(d[k]!, d[k + 1]!, u), lerp(d[k + GRID_N]!, d[k + GRID_N + 1]!, u), v);
  }

  /** Surface normal from central differences. */
  normal(x: number, z: number, out: { x: number; y: number; z: number }): void {
    const e = CELL;
    const dx = this.sample(x + e, z) - this.sample(x - e, z);
    const dz = this.sample(x, z + e) - this.sample(x, z - e);
    const l = Math.hypot(dx, 2 * e, dz);
    out.x = -dx / l;
    out.y = (2 * e) / l;
    out.z = -dz / l;
  }

  /** Blends the terrain toward a level pad, used under buildings and at dock roots. */
  flatten(cx: number, cz: number, radius: number, y: number, feather = 12): void {
    const r = radius + feather;
    const i0 = Math.floor((cx - r + HALF) / CELL);
    const i1 = Math.ceil((cx + r + HALF) / CELL);
    const j0 = Math.floor((cz - r + HALF) / CELL);
    const j1 = Math.ceil((cz + r + HALF) / CELL);
    for (let j = Math.max(j0, 0); j <= Math.min(j1, GRID_CELLS); j++) {
      for (let i = Math.max(i0, 0); i <= Math.min(i1, GRID_CELLS); i++) {
        const d = Math.hypot(i * CELL - HALF - cx, j * CELL - HALF - cz);
        const t = smoothstep(r, radius, d);
        const k = j * GRID_N + i;
        this.data[k] = lerp(this.data[k]!, y, t);
      }
    }
  }
}
