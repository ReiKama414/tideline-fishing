import { describe, expect, it } from 'vitest';
import { mulberry32 } from '@/core/math';
import { FISH, getFish } from '@/data/fish';
import { BEHAVIOR_TRANSITIONS, setBehavior, startLeap, stepAgent, type AgentEnv, type FishAgent } from '@/fishai/agent';
import { FishPopulation, pickSpecies, rollSize, spawnWeight } from '@/fishai/population';
import { arrive, cohesion, flee, seek, separation } from '@/fishai/steering';

const flat = (depth: number, over: Partial<AgentEnv> = {}): AgentEnv => ({
  groundY: () => -depth,
  surfaceY: () => 0,
  bait: null,
  threats: [],
  wantsBait: () => false,
  onReachBait: () => {},
  onTap: () => {},
  ...over,
});

const makeAgent = (id = 'seabass', o: Partial<FishAgent> = {}): FishAgent => ({
  id: 1, species: getFish(id), weightKg: 2, lengthCm: 50, pos: { x: 0, y: -4, z: 0 }, vel: { x: 0.3, y: 0, z: 0 }, state: 'cruise', stateTime: 0, schoolId: 1, alert: 0, wanderAngle: 0, cruiseDepth: -4, decisionTimer: 0, taps: 0, phase: 0, speed: 0, ...o,
});

describe('steering', () => {
  const a = { pos: { x: 0, y: 0, z: 0 }, vel: { x: 0, y: 0, z: 0 } };
  it('seeks toward and flees away from a target', () => {
    expect(seek(a, { x: 5, y: 0, z: 0 }, 2).x).toBeGreaterThan(0);
    expect(flee(a, { x: 5, y: 0, z: 0 }, 2).x).toBeLessThan(0);
  });
  it('arrive slows down inside the radius', () => {
    expect(arrive(a, { x: 0.5, y: 0, z: 0 }, 2, 2).x).toBeLessThan(arrive(a, { x: 10, y: 0, z: 0 }, 2, 2).x);
  });
  it('separation pushes away, cohesion pulls in', () => {
    const other = { pos: { x: 0.2, y: 0, z: 0 }, vel: { x: 0, y: 0, z: 0 } };
    expect(separation(a, [a, other], 1).x).toBeLessThan(0);
    expect(cohesion(a, [a, other]).x).toBeGreaterThan(0);
  });
});

describe('fish behaviour state machine', () => {
  it('rejects illegal transitions', () => {
    const f = makeAgent();
    expect(() => setBehavior(f, 'hooked')).toThrow();
    setBehavior(f, 'approach');
    expect(() => setBehavior(f, 'nibble')).toThrow();
    setBehavior(f, 'inspect');
    setBehavior(f, 'nibble');
    setBehavior(f, 'hooked');
    expect(f.state).toBe('hooked');
    expect(Object.keys(BEHAVIOR_TRANSITIONS)).toHaveLength(9);
  });

  it('moves over time rather than sitting at a random point', () => {
    const f = makeAgent();
    const rng = mulberry32(1);
    for (let i = 0; i < 300; i++) stepAgent(f, [f], flat(20), 1 / 30, rng);
    expect(Math.hypot(f.pos.x, f.pos.z)).toBeGreaterThan(1);
  });

  it('turns smoothly: heading never flips in one step', () => {
    const f = makeAgent();
    const rng = mulberry32(2);
    for (let i = 0; i < 600; i++) {
      const before = Math.atan2(f.vel.z, f.vel.x);
      stepAgent(f, [f], flat(20), 1 / 30, rng);
      let d = Math.abs(Math.atan2(f.vel.z, f.vel.x) - before);
      if (d > Math.PI) d = Math.PI * 2 - d;
      expect(d).toBeLessThan(1.2);
    }
  });

  it('stays inside the water column over shoaling ground', () => {
    const rng = mulberry32(3);
    const f = makeAgent('sardine', { pos: { x: 0, y: -2, z: 0 } });
    const slope: AgentEnv = flat(10, { groundY: (x) => -10 + Math.max(0, x) * 0.5 });
    for (let i = 0; i < 3000; i++) {
      stepAgent(f, [f], slope, 1 / 30, rng);
      if (f.state === 'leap') continue;
      expect(f.pos.y).toBeGreaterThanOrEqual(slope.groundY(f.pos.x, f.pos.z) + 0.1);
      expect(f.pos.y).toBeLessThanOrEqual(0);
    }
  });

  it('approaches the bait and reports reaching it', () => {
    const rng = mulberry32(4);
    const bait = { x: 10, y: -4, z: 0 };
    let reached = 0;
    let taps = 0;
    const seen = new Set<string>();
    const env = flat(20, { bait, wantsBait: () => true, onReachBait: () => reached++, onTap: () => taps++ });
    const f = makeAgent('seabass', { species: { ...getFish('seabass'), wariness: 0 } });
    for (let i = 0; i < 40 * 30 && reached === 0; i++) {
      stepAgent(f, [f], env, 1 / 30, rng);
      seen.add(f.state);
    }
    expect(reached).toBe(1);
    expect(f.state).toBe('nibble');
    // It must be seen circling and tapping first, never biting out of nowhere.
    expect(seen.has('inspect')).toBe(true);
    expect(taps).toBeGreaterThan(0);
  });

  it('evades threats and calms down afterwards', () => {
    const rng = mulberry32(5);
    const f = makeAgent();
    const env = flat(20, { threats: [{ pos: { x: 1, y: -4, z: 0 }, radius: 6 }] });
    stepAgent(f, [f], env, 1 / 30, rng);
    expect(f.state).toBe('evade');
    expect(f.alert).toBe(1);
    for (let i = 0; i < 30 * 5; i++) stepAgent(f, [f], flat(20), 1 / 30, rng);
    expect(f.state).not.toBe('evade');
    expect(f.alert).toBeLessThan(1);
  });

  it('schoolmates stay loosely together and do not collapse to one point', () => {
    const rng = mulberry32(6);
    const school = Array.from({ length: 8 }, (_, i) => makeAgent('sardine', { id: i, state: 'school', lengthCm: 18, pos: { x: i * 0.6, y: -3, z: (i % 3) * 0.6 } }));
    for (let i = 0; i < 900; i++) for (const f of school) stepAgent(f, school, flat(15), 1 / 30, rng);
    const cx = school.reduce((a, f) => a + f.pos.x, 0) / 8;
    const cz = school.reduce((a, f) => a + f.pos.z, 0) / 8;
    const spread = school.reduce((a, f) => a + Math.hypot(f.pos.x - cx, f.pos.z - cz), 0) / 8;
    expect(spread).toBeLessThan(12);
    expect(spread).toBeGreaterThan(0.2);
  });

  it('occasionally leaps out of the water and returns', () => {
    const rng = mulberry32(7);
    const f = makeAgent('mahi', { pos: { x: 0, y: -1.5, z: 0 } });
    startLeap(f, flat(30), rng);
    let peak = -10;
    for (let i = 0; i < 120 && f.state === 'leap'; i++) {
      stepAgent(f, [f], flat(30), 1 / 60, rng);
      peak = Math.max(peak, f.pos.y);
    }
    expect(peak).toBeGreaterThan(0.2);
    expect(f.state).not.toBe('leap');
  });
});

describe('population', () => {
  it('fish database meets the content requirements', () => {
    expect(FISH.length).toBeGreaterThanOrEqual(30);
    expect(new Set(FISH.map((f) => f.id)).size).toBe(FISH.length);
    for (const f of FISH) {
      expect(f.nameZh.length).toBeGreaterThan(0);
      expect(f.nameEn.length).toBeGreaterThan(0);
      expect(f.regions.length).toBeGreaterThan(0);
      expect(f.preferred.length).toBeGreaterThan(0);
      expect(f.weightKg[1]).toBeGreaterThan(f.weightKg[0]);
      expect(f.depth[1]).toBeGreaterThan(f.depth[0]);
    }
    for (const c of ['small', 'reef', 'predator', 'pelagic']) expect(FISH.some((f) => f.category === c)).toBe(true);
  });

  it('spawn weights respect region and depth', () => {
    const marlin = getFish('blue_marlin');
    expect(spawnWeight(marlin, { region: 'azure', time: 'dusk', weather: 'clear', waterDepth: 50 })).toBe(0);
    expect(spawnWeight(marlin, { region: 'deep', time: 'dusk', weather: 'clear', waterDepth: 2 })).toBe(0);
    expect(spawnWeight(marlin, { region: 'deep', time: 'dusk', weather: 'clear', waterDepth: 80 })).toBeGreaterThan(0);
  });

  it('every region offers fish at most times', () => {
    const rng = mulberry32(9);
    for (const region of ['azure', 'lantern', 'coral', 'deep', 'moon'] as const) {
      for (const time of ['dawn', 'noon', 'night'] as const) {
        expect(pickSpecies({ region, time, weather: 'clear', waterDepth: 20 }, rng), `${region}/${time}`).not.toBeNull();
      }
    }
  });

  it('sizes stay within the species range and favour smaller fish', () => {
    const rng = mulberry32(10);
    const s = getFish('amberjack');
    const sizes = Array.from({ length: 500 }, () => rollSize(s, rng));
    for (const z of sizes) {
      expect(z.weightKg).toBeGreaterThanOrEqual(s.weightKg[0]);
      expect(z.weightKg).toBeLessThanOrEqual(s.weightKg[1]);
    }
    const mean = sizes.reduce((a, z) => a + z.weightKg, 0) / 500;
    expect(mean).toBeLessThan((s.weightKg[0] + s.weightKg[1]) / 2);
  });

  it('fills up around the focus, honours the cap, and culls distant fish', () => {
    const pop = new FishPopulation(mulberry32(11), { maxAgents: 20, spawnRadius: [20, 60], despawnRadius: 90 });
    const env = flat(25);
    const ctx = () => ({ region: 'azure' as const, time: 'dusk' as const, weather: 'clear' as const });
    for (let i = 0; i < 2000; i++) pop.update(1 / 20, { x: 0, y: 0, z: 0 }, ctx, env);
    expect(pop.agents.length).toBeGreaterThan(5);
    expect(pop.agents.length).toBeLessThanOrEqual(20);
    pop.update(1 / 20, { x: 500, y: 0, z: 500 }, ctx, env);
    expect(pop.agents.every((a) => Math.hypot(a.pos.x - 500, a.pos.z - 500) <= 90)).toBe(true);
  });
});
