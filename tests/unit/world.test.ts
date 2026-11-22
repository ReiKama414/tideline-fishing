import { beforeAll, describe, expect, it } from 'vitest';
import { biteTip, NPCS, whatsBiting } from '@/data/npcs';
import { REGIONS, regionAt } from '@/data/regions';
import { shoreFactor, waveHeight, WAVES } from '@/ocean/gerstner';
import { blendWeather, computeEnv, sunDirection, timeSlot, weatherAt, WEATHERS } from '@/weather/environment';
import { BOAT_MAX_SPEED, boatForward, createBoat, stepBoat } from '@/world/boat';
import { computeLayout, DOCK_DECK_Y, dockDeckAt, dockEnd, scatterProps, type Layout } from '@/world/layout';
import { initPhysics, PhysicsWorld, PLAYER_CENTER } from '@/world/physics';
import { HeightGrid } from '@/world/terrain';

let grid: HeightGrid;
let layout: Layout;
let scatter: ReturnType<typeof scatterProps>;

beforeAll(() => {
  grid = new HeightGrid();
  layout = computeLayout(grid);
  scatter = scatterProps(grid, layout);
});

describe('terrain and regions', () => {
  it('every region has land and fishable water of its own character', () => {
    const near = (id: string, fn: (h: number) => boolean): boolean => {
      const r = REGIONS.find((x) => x.id === id)!;
      for (let a = 0; a < 200; a++) {
        const ang = a * 2.399;
        const d = (a / 200) * r.radius;
        if (fn(grid.sample(r.center[0] + Math.cos(ang) * d, r.center[1] + Math.sin(ang) * d))) return true;
      }
      return false;
    };
    for (const r of REGIONS) expect(near(r.id, (h) => h > 1), r.id).toBe(true);
    expect(near('deep', (h) => h < -100)).toBe(true);
    expect(near('coral', (h) => h > -7 && h < -2)).toBe(true);
  });

  it('heights are deterministic', () => {
    const b = new HeightGrid();
    computeLayout(b);
    expect(b.sample(123, -456)).toBe(grid.sample(123, -456));
  });

  it('maps points to their region', () => {
    expect(regionAt(0, 0).id).toBe('azure');
    expect(regionAt(-660, 400).id).toBe('lantern');
    expect(regionAt(640, 430).id).toBe('coral');
    expect(regionAt(700, -620).id).toBe('moon');
    expect(regionAt(-420, -700).id).toBe('deep');
  });

  it('every dock ends in water deep enough to fish, and starts at the shore', () => {
    for (const d of layout.docks) {
      const e = dockEnd(d);
      expect(grid.sample(e.x, e.z), d.region).toBeLessThan(-1.5);
      expect(grid.sample(d.x, d.z), d.region).toBeGreaterThan(0.5);
    }
  });

  it('knows which points are under a dock deck', () => {
    for (const d of layout.docks) {
      expect(dockDeckAt(layout, d.x + d.dirX * 10, d.z + d.dirZ * 10), d.region).toBe(DOCK_DECK_Y);
      expect(dockDeckAt(layout, d.x + d.dirX * 10 - d.dirZ * 4, d.z + d.dirZ * 10 + d.dirX * 4), d.region).toBeNull();
      const e = dockEnd(d);
      expect(dockDeckAt(layout, e.x + d.dirX * 3, e.z + d.dirZ * 3), d.region).toBeNull();
    }
  });

  it('every NPC has a place, and none stands in the water', () => {
    for (const n of NPCS) {
      const at = layout.npcs.find((p) => p.id === n.id);
      expect(at, n.id).toBeDefined();
      expect(at!.y).toBeGreaterThan(1);
      expect(dockDeckAt(layout, at!.x, at!.z) !== null || grid.sample(at!.x, at!.z) > 1, n.id).toBe(true);
    }
  });

  it('locals give advice that matches the real data', () => {
    for (const r of ['azure', 'lantern', 'coral', 'moon', 'deep'] as const) {
      const list = whatsBiting(r, 'dusk', 'clear');
      for (const f of list) {
        expect(f.regions).toContain(r);
        expect(f.activeTimes).toContain('dusk');
      }
      expect(biteTip(r, 'dusk', 'clear').length).toBeGreaterThan(5);
    }
  });

  it('buildings stand on land', () => {
    for (const b of layout.buildings) expect(grid.sample(b.x, b.z)).toBeGreaterThan(1);
  });

  it('kelp never breaks the surface', () => {
    for (const [name, h] of [['kelp_a', 7], ['kelp_b', 4.5]] as const) {
      for (const p of scatter.props[name] ?? []) expect(p.y + h * p.scale).toBeLessThan(0);
    }
  });

  it('spreads a varied scene across the world', () => {
    for (const name of ['palm_a', 'pine_a', 'rock_a', 'coral_brain', 'kelp_a', 'seagrass', 'grass']) {
      expect(scatter.props[name]?.length ?? 0, name).toBeGreaterThan(10);
    }
  });
});

describe('rapier world', () => {
  let phys: PhysicsWorld;
  beforeAll(async () => {
    await initPhysics();
    phys = new PhysicsWorld(grid, layout, scatter.colliders);
  });

  it('the height field lines up with the render grid, in both axes', () => {
    for (const [x, z] of [[120, 260], [-700, 420], [640, 442], [720, -760], [-520, -800], [60, 130]] as const) {
      const hit = phys.groundAt(x, z);
      expect(hit, `${x},${z}`).not.toBeNull();
      expect(Math.abs(hit! - grid.sample(x, z)), `${x},${z}`).toBeLessThan(0.6);
    }
  });

  it('stands on the dock deck, not on the seabed below it', () => {
    const d = layout.docks[0]!;
    const e = 20;
    expect(phys.groundAt(d.x + d.dirX * e, d.z + d.dirZ * e)).toBeCloseTo(DOCK_DECK_Y, 1);
  });

  it('gravity plus the controller settles the capsule on the deck', () => {
    const s = layout.spawns.azure;
    phys.placePlayer(s.x, s.y + 0.6, s.z);
    let r = phys.movePlayer(0, 0, 0);
    for (let i = 0; i < 90; i++) {
      r = phys.movePlayer(0, -0.1, 0);
      phys.world.step();
    }
    expect(r.y).toBeGreaterThan(DOCK_DECK_Y - 0.1);
    expect(r.y).toBeLessThan(DOCK_DECK_Y + 0.3);
    expect(r.grounded).toBe(true);
    expect(PLAYER_CENTER).toBeGreaterThan(0.5);
  });

  it('rails keep the player from stepping off the side of the dock', () => {
    const d = layout.docks[0]!;
    const mx = d.x + d.dirX * 24;
    const mz = d.z + d.dirZ * 24;
    phys.placePlayer(mx, DOCK_DECK_Y + 0.05, mz);
    let r = { x: mx, z: mz, y: 0, grounded: true };
    for (let i = 0; i < 120; i++) {
      r = phys.movePlayer(-d.dirZ * 0.08, -0.02, d.dirX * 0.08);
      phys.world.step();
    }
    expect(Math.hypot(r.x - mx, r.z - mz)).toBeLessThan(2.2);
  });

  it('cannot walk through the lighthouse', () => {
    const lh = layout.buildings.find((b) => b.kind === 'lighthouse')!;
    phys.placePlayer(lh.x - 9, lh.y + 0.3, lh.z);
    let r = { x: lh.x - 9, z: lh.z, y: 0, grounded: true };
    for (let i = 0; i < 160; i++) {
      r = phys.movePlayer(0.1, -0.05, 0);
      phys.world.step();
    }
    expect(Math.hypot(r.x - lh.x, r.z - lh.z)).toBeGreaterThan(3.5);
  });

  it('stops wading once the water gets deep', () => {
    const d = layout.docks[0]!;
    // Sandy shore beside the dock root, walking out into the bay.
    const sx = d.x - d.dirZ * 14;
    const sz = d.z + d.dirX * 14;
    phys.placePlayer(sx, grid.sample(sx, sz) + 0.1, sz);
    let r = { x: sx, z: sz, y: 0, grounded: true };
    for (let i = 0; i < 700; i++) {
      r = phys.movePlayer(d.dirX * 0.08, -0.05, d.dirZ * 0.08);
      phys.world.step();
    }
    expect(grid.sample(r.x, r.z)).toBeGreaterThan(-1.3);
  });

  it('detects a hull on land and clears it in open water', () => {
    expect(phys.boatBlocked(120, 260, 0)).toBe(true);
    expect(phys.boatBlocked(-30, -300, 0)).toBe(false);
  });

  it('the mooring is open water', () => {
    const m = layout.boatMooring;
    expect(phys.boatBlocked(m.x, m.z, m.yaw)).toBe(false);
  });
});

describe('boat', () => {
  const free = (): boolean => false;

  it('does nothing until the engine runs', () => {
    const b = createBoat(0, 0, 0);
    stepBoat(b, { throttle: 1, steer: 0 }, 1, free);
    expect(b.speed).toBe(0);
  });

  it('accelerates forward up to its limit and stops when throttled back', () => {
    const b = createBoat(0, 0, 0);
    b.engineOn = true;
    for (let i = 0; i < 1200; i++) stepBoat(b, { throttle: 1, steer: 0 }, 1 / 60, free);
    expect(b.speed).toBeGreaterThan(BOAT_MAX_SPEED * 0.9);
    expect(b.speed).toBeLessThanOrEqual(BOAT_MAX_SPEED);
    expect(b.z).toBeLessThan(-30);
    for (let i = 0; i < 1800; i++) stepBoat(b, { throttle: 0, steer: 0 }, 1 / 60, free);
    expect(Math.abs(b.speed)).toBeLessThan(0.3);
  });

  it('reverses', () => {
    const b = createBoat(0, 0, 0);
    b.engineOn = true;
    for (let i = 0; i < 400; i++) stepBoat(b, { throttle: -1, steer: 0 }, 1 / 60, free);
    expect(b.speed).toBeLessThan(0);
    expect(b.z).toBeGreaterThan(0);
  });

  it('turns only with way on, and to the steered side', () => {
    const idle = createBoat(0, 0, 0);
    idle.engineOn = true;
    for (let i = 0; i < 60; i++) stepBoat(idle, { throttle: 0, steer: 1 }, 1 / 60, free);
    const moving = createBoat(0, 0, 0);
    moving.engineOn = true;
    for (let i = 0; i < 300; i++) stepBoat(moving, { throttle: 1, steer: 1 }, 1 / 60, free);
    expect(Math.abs(moving.yaw)).toBeGreaterThan(Math.abs(idle.yaw) * 3);
    expect(boatForward(moving.yaw).x).toBeGreaterThan(0);
  });

  it('bounces off obstacles instead of passing through', () => {
    const b = createBoat(0, 0, 0);
    b.engineOn = true;
    b.speed = 8;
    const wall = (_x: number, z: number): boolean => z < -5;
    for (let i = 0; i < 300; i++) stepBoat(b, { throttle: 1, steer: 0 }, 1 / 60, wall);
    expect(b.z).toBeGreaterThanOrEqual(-5);
  });
});

describe('waves', () => {
  it('moves over time and space', () => {
    expect(waveHeight(3, 7, 1, 1, 40)).not.toBe(waveHeight(3, 7, 2, 1, 40));
    expect(waveHeight(3, 7, 1, 1, 40)).not.toBe(waveHeight(30, 70, 1, 1, 40));
  });

  it('calms down over shallows and in light weather', () => {
    const peak = (scale: number, depth: number): number => {
      let m = 0;
      for (let t = 0; t < 60; t += 0.37) m = Math.max(m, Math.abs(waveHeight(11, 5, t, scale, depth)));
      return m;
    };
    expect(peak(1, 40)).toBeGreaterThan(peak(1, 0.5) * 3);
    expect(peak(1.9, 40)).toBeGreaterThan(peak(0.6, 40) * 2);
  });

  it('stays under dock height even in a storm', () => {
    let m = 0;
    for (let t = 0; t < 120; t += 0.23) m = Math.max(m, waveHeight(t * 3, t, t, 1.9, 40));
    expect(m).toBeLessThan(DOCK_DECK_Y);
  });

  it('uses physically consistent phase speeds', () => {
    for (const w of WAVES) expect(w.omega).toBeCloseTo(Math.sqrt(9.81 * w.k), 6);
    expect(shoreFactor(40)).toBe(1);
  });
});

describe('time and weather', () => {
  it('names the five parts of the day', () => {
    expect(timeSlot(6)).toBe('dawn');
    expect(timeSlot(9)).toBe('morning');
    expect(timeSlot(12)).toBe('noon');
    expect(timeSlot(18)).toBe('dusk');
    expect(timeSlot(23)).toBe('night');
    expect(timeSlot(2)).toBe('night');
    expect(timeSlot(26)).toBe('night');
  });

  it('puts the sun up by day and down by night', () => {
    expect(sunDirection(12).y).toBeGreaterThan(0.6);
    expect(sunDirection(0).y).toBeLessThan(-0.3);
    expect(sunDirection(17.5).y).toBeGreaterThan(0);
    expect(sunDirection(17.5).y).toBeLessThan(0.45);
  });

  it('weather changes light, fog and sea state', () => {
    const clear = computeEnv(12, WEATHERS.clear);
    const storm = computeEnv(12, WEATHERS.storm);
    const mist = computeEnv(12, WEATHERS.mist);
    expect(storm.sunIntensity).toBeLessThan(clear.sunIntensity * 0.4);
    expect(storm.waveScale).toBeGreaterThan(clear.waveScale * 2);
    expect(storm.rain).toBe(1);
    expect(mist.fogDensity).toBeGreaterThan(clear.fogDensity * 10);
    expect(mist.visibility).toBeLessThan(clear.visibility);
  });

  it('nights are dark with stars, but clouds hide them', () => {
    const night = computeEnv(23, WEATHERS.clear);
    expect(night.stars).toBeGreaterThan(0.9);
    expect(computeEnv(23, WEATHERS.storm).stars).toBeLessThan(0.1);
    expect(computeEnv(12, WEATHERS.clear).stars).toBe(0);
  });

  it('blends weather smoothly', () => {
    const m = blendWeather(WEATHERS.clear, WEATHERS.storm, 0.5);
    expect(m.rain).toBeCloseTo(0.5);
  });

  it('gives a new player a fair first evening, then a mixed forecast', () => {
    expect(weatherAt(1, 17)).toBe('clear');
    const seen = new Set<string>();
    for (let d = 2; d < 60; d++) for (const h of [3, 9, 15, 21]) seen.add(weatherAt(d, h));
    expect(seen.size).toBe(6);
  });
});
