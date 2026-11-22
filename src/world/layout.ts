import { hash2, mulberry32, TAU } from '@/core/math';
import type { RegionId } from '@/data/types';
import { NPCS } from '@/data/npcs';
import { regionAt } from '@/data/regions';
import { HeightGrid, HALF } from './terrain';

export const DOCK_DECK_Y = 1.7;
export const DOCK_SEGMENT = 4;
export const DOCK_WIDTH = 3;

export interface Dock {
  region: RegionId;
  x: number;
  z: number;
  /** Heading along the dock, pointing out to sea. */
  dirX: number;
  dirZ: number;
  segments: number;
}

export interface Spawn {
  region: RegionId;
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export interface Building {
  kind: 'lighthouse' | 'hut';
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export interface NpcPlace {
  id: string;
  model: string;
  still: boolean;
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export interface Layout {
  docks: Dock[];
  spawns: Record<RegionId, Spawn>;
  buildings: Building[];
  boatMooring: { x: number; z: number; yaw: number };
  shop: { x: number; z: number };
  lighthouseLamp: { x: number; y: number; z: number };
  npcs: NpcPlace[];
  buoys: { x: number; z: number }[];
}

/** Walks from a point at sea toward land and returns the last point still under water. */
function findShore(grid: HeightGrid, sx: number, sz: number, tx: number, tz: number, level: number): { x: number; z: number } {
  const len = Math.hypot(tx - sx, tz - sz);
  const ux = (tx - sx) / len;
  const uz = (tz - sz) / len;
  for (let d = 0; d < len; d += 1) {
    const x = sx + ux * d;
    const z = sz + uz * d;
    if (grid.sample(x, z) >= level) return { x, z };
  }
  return { x: tx, z: tz };
}

function makeDock(grid: HeightGrid, region: RegionId, sea: [number, number], land: [number, number], segments: number): Dock {
  const shore = findShore(grid, sea[0], sea[1], land[0], land[1], 1.2);
  const len = Math.hypot(sea[0] - land[0], sea[1] - land[1]);
  const dirX = (sea[0] - land[0]) / len;
  const dirZ = (sea[1] - land[1]) / len;
  // The root sits a little inland on a pad at deck height, so walking onto the dock is seamless.
  const x = shore.x - dirX * 5;
  const z = shore.z - dirZ * 5;
  grid.flatten(x - dirX * 2, z - dirZ * 2, 7, DOCK_DECK_Y - 0.02, 12);
  return { region, x, z, dirX, dirZ, segments };
}

export const dockEnd = (d: Dock): { x: number; z: number } => ({ x: d.x + d.dirX * d.segments * DOCK_SEGMENT, z: d.z + d.dirZ * d.segments * DOCK_SEGMENT });

/** Deck height if the point is over a dock, else null. */
export function dockDeckAt(layout: Pick<Layout, 'docks'>, x: number, z: number): number | null {
  for (const d of layout.docks) {
    const px = x - d.x;
    const pz = z - d.z;
    const along = px * d.dirX + pz * d.dirZ;
    const across = Math.abs(-px * d.dirZ + pz * d.dirX);
    if (along >= -1 && along <= d.segments * DOCK_SEGMENT + 0.5 && across <= DOCK_WIDTH / 2 + 0.25) return DOCK_DECK_Y;
  }
  return null;
}

const yawToward = (dx: number, dz: number): number => Math.atan2(-dx, -dz);

/** The sun sets toward this heading; see SUN_RISE_AXIS in weather/environment.ts. */
const SUNSET_YAW = yawToward(-0.447, -0.894);

function spawnOnDock(d: Dock, along: number, eye = 0): Spawn {
  const e = along * d.segments * DOCK_SEGMENT;
  return { region: d.region, x: d.x + d.dirX * e, y: DOCK_DECK_Y + eye, z: d.z + d.dirZ * e, yaw: yawToward(d.dirX, d.dirZ) };
}

/** Pins docks, buildings and spawns to the terrain, flattening pads where needed. */
export function computeLayout(grid: HeightGrid): Layout {
  const docks: Dock[] = [
    makeDock(grid, 'azure', [6, -40], [36, 160], 13),
    makeDock(grid, 'lantern', [-432, 520], [-505, 372], 10),
    makeDock(grid, 'coral', [640, 280], [630, 442], 16),
    makeDock(grid, 'moon', [760, -610], [560, -620], 15),
    makeDock(grid, 'deep', [-440, -720], [-520, -800], 10),
  ];
  const by = (r: RegionId): Dock => docks.find((d) => d.region === r)!;

  const buildings: Building[] = [];
  // Lighthouse on the tip of the headland.
  const lhX = -533;
  const lhZ = 378;
  const lhY = Math.max(grid.sample(lhX, lhZ), 9);
  grid.flatten(lhX + 3, lhZ, 15, lhY, 16);
  buildings.push({ kind: 'lighthouse', x: lhX, y: lhY, z: lhZ, yaw: 0.5 });

  // Tackle shop beside the Azure Bay dock root.
  const az = by('azure');
  const sideX = -az.dirZ;
  const sideZ = az.dirX;
  const hutX = az.x - az.dirX * 13 + sideX * 11;
  const hutZ = az.z - az.dirZ * 13 + sideZ * 11;
  grid.flatten(hutX, hutZ, 9, DOCK_DECK_Y, 10);
  // The hut's open side faces the walkway leading to the dock.
  buildings.push({ kind: 'hut', x: hutX, y: DOCK_DECK_Y, z: hutZ, yaw: Math.atan2(-sideX, -sideZ) });

  const azEnd = dockEnd(az);
  const boatMooring = { x: azEnd.x + sideX * 6.2 - az.dirX * 9, z: azEnd.z + sideZ * 6.2 - az.dirZ * 9, yaw: yawToward(az.dirX, az.dirZ) };

  const spawns = {
    azure: spawnOnDock(az, 0.82),
    // Turned off the dock axis, so a first cast goes over water with the lighthouse still in frame.
    lantern: { ...spawnOnDock(by('lantern'), 0.9), yaw: SUNSET_YAW - 0.4 },
    coral: spawnOnDock(by('coral'), 0.9),
    moon: spawnOnDock(by('moon'), 0.9),
    deep: spawnOnDock(by('deep'), 0.9),
  } satisfies Record<RegionId, Spawn>;

  const buoys = [
    { x: -60, z: -170 }, { x: 70, z: -176 },
    { x: -380, z: 250 }, { x: 390, z: 240 }, { x: 900, z: -640 }, { x: -200, z: -760 },
  ];

  // Boats need someone to meet them, so a ferryman works the outer end of each dock,
  // and a local keeps them company a little further in.
  const npcs: NpcPlace[] = [];
  const seaYaw = (d: Dock): number => Math.atan2(-d.dirX, -d.dirZ);
  for (const d of docks) {
    const sx = -d.dirZ;
    const sz = d.dirX;
    const along = d.segments * DOCK_SEGMENT;
    const def = NPCS.find((n) => n.id === `ferry_${d.region}`)!;
    npcs.push({ id: def.id, model: def.model, still: def.still, x: d.x + d.dirX * (along * 0.62) + sx * 1.05, y: DOCK_DECK_Y, z: d.z + d.dirZ * (along * 0.62) + sz * 1.05, yaw: seaYaw(d) + Math.PI / 2 });
    const guide = NPCS.find((n) => n.id === `guide_${d.region}`)!;
    npcs.push({ id: guide.id, model: guide.model, still: guide.still, x: d.x + d.dirX * (along * 0.38) - sx * 1.0, y: DOCK_DECK_Y, z: d.z + d.dirZ * (along * 0.38) - sz * 1.0, yaw: seaYaw(d) + Math.PI + Math.PI / 2 + (guide.still ? 0 : 0.5) });
  }
  // The shopkeeper leans on the counter, inside the window.
  const hut = buildings.find((b) => b.kind === 'hut')!;
  npcs.push({ id: 'shop', model: 'npc_shop', still: true, x: hut.x + Math.sin(hut.yaw) * 1.45, y: DOCK_DECK_Y, z: hut.z + Math.cos(hut.yaw) * 1.45, yaw: hut.yaw + Math.PI });

  return {
    docks,
    npcs,
    spawns,
    buildings,
    boatMooring,
    shop: { x: hutX - sideX * 6.6, z: hutZ - sideZ * 6.6 },
    lighthouseLamp: { x: lhX, y: lhY + 20, z: lhZ },
    buoys,
  };
}

export interface PropInstance {
  x: number;
  y: number;
  z: number;
  rot: number;
  scale: number;
}

export interface ColliderSpec {
  x: number;
  y: number;
  z: number;
  radius: number;
  height: number;
}

export type PropTable = Record<string, PropInstance[]>;

function dockDistance(layout: Layout, x: number, z: number): number {
  let best = Infinity;
  for (const d of layout.docks) {
    const px = x - d.x;
    const pz = z - d.z;
    const len = d.segments * 4;
    const t = Math.max(-12, Math.min(len, px * d.dirX + pz * d.dirZ));
    best = Math.min(best, Math.hypot(px - d.dirX * t, pz - d.dirZ * t));
  }
  return best;
}

/** Deterministic scatter of rocks, plants and reef life. The same save always sees the same world. */
export function scatterProps(grid: HeightGrid, layout: Layout): { props: PropTable; colliders: ColliderSpec[] } {
  const props: PropTable = {};
  const colliders: ColliderSpec[] = [];
  const add = (name: string, x: number, z: number, y: number, rot: number, scale: number): void => {
    (props[name] ??= []).push({ x, y, z, rot, scale });
  };
  const slopeAt = (x: number, z: number): number => {
    const n = { x: 0, y: 1, z: 0 };
    grid.normal(x, z, n);
    return 1 - n.y;
  };

  const rng = mulberry32(90210);
  const tries = 190000;
  for (let i = 0; i < tries; i++) {
    const x = (rng() * 2 - 1) * (HALF - 8);
    const z = (rng() * 2 - 1) * (HALF - 8);
    const h = grid.sample(x, z);
    const roll = rng();
    const rot = rng() * TAU;
    if (h < -46) continue;
    const region = regionAt(x, z).id;
    const slope = slopeAt(x, z);
    const clear = dockDistance(layout, x, z);
    const patch = hash2(Math.floor(x / 26), Math.floor(z / 26), 5);

    if (h > 2.2) {
      if (clear < 7) continue;
      // Land plants, by climate.
      const tropical = region === 'coral' || region === 'azure';
      if (slope < 0.1 && roll < 0.018 && h < 26 && tropical) {
        const name = rng() < 0.5 ? 'palm_a' : 'palm_b';
        const s = 0.85 + rng() * 0.4;
        add(name, x, z, h - 0.1, rot, s);
        colliders.push({ x, y: h, z, radius: 0.35, height: 6 });
      } else if (slope < 0.3 && roll < 0.03 && h > 6 && !tropical) {
        const name = rng() < 0.5 ? 'pine_a' : 'pine_b';
        const s = 0.8 + rng() * 0.55;
        add(name, x, z, h - 0.2, rot, s);
        colliders.push({ x, y: h, z, radius: 0.5, height: 8 });
      } else if (slope < 0.22 && roll < 0.05 && h > 4 && region !== 'coral') {
        add('shrub', x, z, h, rot, 0.8 + rng() * 1.4);
      } else if (slope < 0.18 && roll < 0.22 && patch > 0.3 && h > 3.2) {
        add('grass', x, z, h - 0.02, rot, 0.8 + rng() * 0.8);
      } else if (slope > 0.12 && roll < 0.022) {
        const name = `rock_${'abcd'[Math.floor(rng() * 4)]}`;
        const s = 0.8 + rng() * rng() * 5;
        add(name, x, z, h - s * 0.2, rot, s);
        if (s > 1.4) colliders.push({ x, y: h, z, radius: s * 0.72, height: s * 1.2 });
      }
    } else if (h > -0.4) {
      // Waterline boulders along rocky coasts.
      if (clear < 5) continue;
      if ((region === 'lantern' || region === 'moon' || region === 'deep') && roll < 0.14) {
        const name = `rock_${'abcd'[Math.floor(rng() * 4)]}`;
        const s = 1 + rng() * 3.4;
        add(name, x, z, h - s * 0.25, rot, s);
        if (s > 1.4) colliders.push({ x, y: h, z, radius: s * 0.7, height: s });
      }
    } else {
      // Under water.
      if (clear < 3) continue;
      if (region === 'coral' && h > -12) {
        if (roll < 0.28 && patch > 0.22) {
          const pool = ['coral_brain', 'coral_branch_a', 'coral_branch_b', 'coral_fan_a', 'coral_fan_b', 'coral_table', 'coral_brain'];
          const name = pool[Math.floor(rng() * pool.length)]!;
          add(name, x, z, h - 0.05, rot, 0.6 + rng() * 1.6);
        } else if (roll < 0.36) {
          add('seagrass', x, z, h, rot, 0.7 + rng() * 0.9);
        }
      } else if (h > -26 && (region === 'lantern' || region === 'moon' || region === 'azure')) {
        if (roll < 0.05 && patch > 0.55) {
          // Stalks must stay under the surface, so they are sized to the water column.
          const tall = rng() < 0.5;
          const s = Math.min(0.8 + rng() * 0.7, (-h - 0.6) / (tall ? 7 : 4.5));
          if (s > 0.3) add(tall ? 'kelp_a' : 'kelp_b', x, z, h, rot, s);
        }
        else if (roll < 0.1 && patch > 0.2) add('seagrass', x, z, h, rot, 0.8 + rng() * 1);
        else if (roll < 0.112) add(`rock_${'abcd'[Math.floor(rng() * 4)]}`, x, z, h - 0.3, rot, 0.7 + rng() * 2.4);
      } else if (roll < 0.006 && h > -36) {
        add(`rock_${'abcd'[Math.floor(rng() * 4)]}`, x, z, h - 0.5, rot, 1 + rng() * 5);
      }
    }
  }
  // The lagoon gets a dedicated pass: reefs should read as crowded, not scattered.
  const reef = mulberry32(4711);
  for (let i = 0; i < 70000; i++) {
    const a = reef() * TAU;
    const r = Math.sqrt(reef()) * 250;
    const x = 640 + Math.cos(a) * r;
    const z = 430 + Math.sin(a) * r;
    const h = grid.sample(x, z);
    if (h > -0.7 || h < -9) continue;
    if (hash2(Math.floor(x / 15), Math.floor(z / 15), 8) < 0.42) continue;
    if (dockDistance(layout, x, z) < 2.5) continue;
    const pool = ['coral_brain', 'coral_branch_a', 'coral_branch_b', 'coral_fan_a', 'coral_fan_b', 'coral_table', 'seagrass', 'seagrass'];
    add(pool[Math.floor(reef() * pool.length)]!, x, z, h - 0.05, reef() * TAU, 0.5 + reef() * 1.5);
  }
  return { props, colliders };
}
