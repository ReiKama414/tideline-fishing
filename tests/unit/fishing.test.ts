import { describe, expect, it } from 'vitest';
import { mulberry32 } from '@/core/math';
import { FISH, getFish } from '@/data/fish';
import { getTackle } from '@/data/gear';
import { actionFactor, biteProbability, biteRate, depthFactor, sizeFactor, strikeWindow, tackleFactor, timeFactor, type BiteContext } from '@/fishing/bite';
import { castRangeForCharge, classifyLanding, forwardFromYaw, MIN_FISHING_DEPTH, planCast, restingBaitDepth, stepBait } from '@/fishing/cast';
import { createFight, fishPullKg, LAND_DISTANCE, stepFight, type FightGear, type FightInput, type FightState } from '@/fishing/fight';
import { CHARGE_TIME, FishingMachine, TRANSITIONS, type FishingState, type MachineInput, type RigInfo, type WaterQuery } from '@/fishing/machine';

const starter: FightGear = { lineBreakKg: 5.5, dragMaxKg: 3.5, reelSpeed: 2.2, lineCapacity: 120, rodPowerKg: 7, rodFlex: 0.7, hookHold: 0.85 };
const mid: FightGear = { lineBreakKg: 14, dragMaxKg: 9, reelSpeed: 3, lineCapacity: 200, rodPowerKg: 14, rodFlex: 0.85, hookHold: 1 };
const big: FightGear = { lineBreakKg: 90, dragMaxKg: 90, reelSpeed: 4.4, lineCapacity: 1100, rodPowerKg: 170, rodFlex: 0.62, hookHold: 1.6 };

describe('cast distance and direction', () => {
  it('range grows monotonically with charge and tops out at the rod limit', () => {
    let prev = 0;
    for (let c = 0; c <= 1.0001; c += 0.05) {
      const r = castRangeForCharge(c, 40);
      expect(r).toBeGreaterThan(prev);
      prev = r;
    }
    expect(castRangeForCharge(1, 40)).toBeCloseTo(40, 5);
  });

  it('a longer rod casts further with the same charge', () => {
    expect(castRangeForCharge(0.7, 78)).toBeGreaterThan(castRangeForCharge(0.7, 34));
  });

  it('follows view yaw', () => {
    const north = forwardFromYaw(0);
    expect(north.x).toBeCloseTo(0);
    expect(north.z).toBeCloseTo(-1);
    const west = forwardFromYaw(Math.PI / 2);
    expect(west.x).toBeCloseTo(-1);
    const plan = planCast({ charge: 1, yaw: Math.PI / 2, pitch: 0, origin: { x: 10, y: 3, z: 5 }, maxDistance: 40 });
    expect(plan.landing.x).toBeLessThan(10 - 30);
    expect(plan.landing.z).toBeCloseTo(5, 3);
  });

  it('the simulated flight lands where the plan predicted', () => {
    for (const [charge, pitch, h] of [[1, 0, 2], [0.5, 0.3, 4], [0.8, -0.2, 1.6]] as const) {
      const origin = { x: 0, y: h, z: 0 };
      const plan = planCast({ charge, yaw: 0.7, pitch, origin, maxDistance: 50 });
      const b = { pos: { ...origin }, vel: { ...plan.launch } };
      let t = 0;
      while (b.pos.y > 0 && t < 30) {
        stepBait(b, 1 / 240);
        t += 1 / 240;
      }
      expect(Math.hypot(b.pos.x - plan.landing.x, b.pos.z - plan.landing.z)).toBeLessThan(0.5);
      expect(t).toBeCloseTo(plan.flightTime, 0);
    }
  });

  it('wind moves the landing point downwind', () => {
    const base = { charge: 1, yaw: 0, pitch: 0, origin: { x: 0, y: 3, z: 0 }, maxDistance: 40 };
    expect(planCast({ ...base, wind: { x: 6, z: 0 } }).landing.x).toBeGreaterThan(planCast(base).landing.x);
  });
});

describe('bait landing', () => {
  it('classifies land, shallows and fishable water', () => {
    expect(classifyLanding(1, 0)).toBe('land');
    expect(classifyLanding(-MIN_FISHING_DEPTH / 2, 0)).toBe('shallow');
    expect(classifyLanding(-5, 0)).toBe('water');
    expect(classifyLanding(-5, 0, 1.7)).toBe('structure');
  });

  it('never rests below the seabed', () => {
    expect(restingBaitDepth(3, 999)).toBeCloseTo(2.75);
    expect(restingBaitDepth(20, 4)).toBe(4);
    expect(restingBaitDepth(20, 4, 1.5)).toBe(1.5);
  });
});

describe('bite probability', () => {
  const bream = getFish('black_seabream');
  const ctx = (o: Partial<BiteContext> = {}): BiteContext => ({
    species: bream, tackle: getTackle('crab'), baitDepth: 6, distanceToBait: 2, time: 'dusk', weather: 'overcast', retrieveSpeed: 0, alert: 0, noise: 0, lineVisibility: 0.3, weightKg: 1.5, ...o,
  });

  it('prefers the species favourite bait', () => {
    expect(tackleFactor(bream, getTackle('crab'))).toBeGreaterThan(tackleFactor(bream, getTackle('shrimp')));
    expect(biteRate(ctx())).toBeGreaterThan(biteRate(ctx({ tackle: getTackle('worm') })) * 3);
  });

  it('falls to zero outside the depth band', () => {
    expect(depthFactor(bream, 6)).toBe(1);
    expect(depthFactor(bream, 40)).toBe(0);
    expect(biteRate(ctx({ baitDepth: 40 }))).toBe(0);
  });

  it('is shaped by time, weather, alert, noise and line visibility', () => {
    expect(timeFactor(bream, 'dusk')).toBeGreaterThan(timeFactor(bream, 'noon'));
    expect(biteRate(ctx({ weather: 'drizzle' }))).toBeGreaterThan(biteRate(ctx({ weather: 'clear' })));
    expect(biteRate(ctx({ alert: 0.8 }))).toBeLessThan(biteRate(ctx()) * 0.3);
    expect(biteRate(ctx({ noise: 1 }))).toBeLessThan(biteRate(ctx()));
    expect(biteRate(ctx({ lineVisibility: 0.8 }))).toBeLessThan(biteRate(ctx({ lineVisibility: 0.25 })));
    expect(biteRate(ctx({ distanceToBait: 10 }))).toBeLessThan(biteRate(ctx({ distanceToBait: 1 })));
  });

  it('lures need motion, natural bait prefers to sit still', () => {
    const spoon = getTackle('spoon');
    expect(actionFactor(spoon, 0)).toBeLessThan(0.1);
    expect(actionFactor(spoon, 1)).toBeGreaterThan(1);
    expect(actionFactor(getTackle('worm'), 0)).toBe(1);
    expect(actionFactor(getTackle('worm'), 2)).toBeLessThan(0.3);
  });

  it('huge baits are ignored by tiny fish', () => {
    expect(sizeFactor(getTackle('live_bait'), 0.1)).toBeLessThan(sizeFactor(getTackle('worm'), 0.1));
  });

  it('turns a hazard rate into a dt-consistent probability', () => {
    const two = biteProbability(0.5, 2);
    const oneTwice = 1 - (1 - biteProbability(0.5, 1)) ** 2;
    expect(two).toBeCloseTo(oneTwice, 8);
  });

  it('gives wary fish a shorter strike window', () => {
    expect(strikeWindow(getFish('butterfly'), 1)).toBeLessThan(strikeWindow(getFish('mako'), 1));
  });
});

/** A competent player: pumps the rod, watches tension, counters side runs, bows on jumps. */
function skilled(s: FightState): FightInput {
  const ratio = s.tension / s.gear.lineBreakKg;
  const calm = s.phase === 'hold' || s.phase === 'tired';
  const lowDrag = s.gear.dragMaxKg * s.dragSetting > s.gear.lineBreakKg * 0.7 ? -1 : 0;
  return { reel: calm && !s.slipping && ratio < 0.8, side: -s.fishSide, dragDelta: lowDrag };
}

const holdReel = (): FightInput => ({ reel: true, side: 0, dragDelta: 0 });
const doNothing = (): FightInput => ({ reel: false, side: 0, dragDelta: 0 });

function runFight(id: string, kg: number, gear: FightGear, policy: (s: FightState) => FightInput, seed: number, line = 25): FightState {
  const rng = mulberry32(seed);
  const s = createFight(getFish(id), kg, gear, line, 4, 40, 0.9, rng);
  for (let i = 0; i < 60 * 900 && !s.outcome; i++) stepFight(s, policy(s), 1 / 60, rng);
  return s;
}

const rate = (id: string, kg: number, gear: FightGear, policy: (s: FightState) => FightInput, n = 120): Record<string, number> => {
  const out: Record<string, number> = { landed: 0, escaped: 0, broken: 0, spooled: 0, none: 0 };
  for (let i = 0; i < n; i++) {
    const k = runFight(id, kg, gear, policy, 1000 + i).outcome ?? 'none';
    out[k] = (out[k] ?? 0) + 1;
  }
  return out;
};

describe('fight simulation', () => {
  it('tension responds to reeling and fish pull', () => {
    const rng = mulberry32(3);
    const s = createFight(getFish('seabass'), 3, mid, 20, 3, 15, 1, rng);
    s.phase = 'hold';
    s.phaseTime = 100;
    for (let i = 0; i < 120; i++) stepFight(s, doNothing(), 1 / 60, rng);
    const idle = s.tension;
    for (let i = 0; i < 120; i++) stepFight(s, holdReel(), 1 / 60, rng);
    expect(s.tension).toBeGreaterThan(idle);
  });

  it('drag caps tension and pays out line while it slips', () => {
    const rng = mulberry32(4);
    const s = createFight(getFish('amberjack'), 15, { ...mid, dragMaxKg: 5 }, 30, 5, 40, 1, rng);
    s.phase = 'run';
    s.phaseTime = 100;
    const before = s.lineOut;
    for (let i = 0; i < 120; i++) stepFight(s, doNothing(), 1 / 60, rng);
    expect(s.slipping).toBe(true);
    expect(s.lineOut).toBeGreaterThan(before);
    expect(s.tension).toBeLessThan(fishPullKg(getFish('amberjack'), 15));
  });

  it('breaks the line when overloaded', () => {
    const o = rate('amberjack', 20, starter, holdReel, 30);
    expect(o.broken! + o.spooled!).toBeGreaterThan(20);
  });

  it('spools the reel when capacity runs out', () => {
    const s = runFight('bluefin', 200, { ...big, lineCapacity: 150, dragMaxKg: 40 }, doNothing, 5, 100);
    expect(['spooled', 'escaped']).toContain(s.outcome);
  });

  it('slack line lets the hook fall out', () => {
    const rng = mulberry32(7);
    const s = createFight(getFish('sardine'), 0.1, mid, 15, 2, 8, 0.5, rng);
    s.stamina = 0.05;
    for (let i = 0; i < 60 * 30 && !s.outcome; i++) stepFight(s, doNothing(), 1 / 60, rng);
    expect(s.outcome).toBe('escaped');
  });

  it('a tight line through a jump tears the hook out', () => {
    const rng = mulberry32(8);
    const s = createFight(getFish('sailfish'), 45, big, 80, 3, 40, 0.7, rng);
    s.phase = 'jump';
    s.phaseTime = 1.5;
    const before = s.hookHold;
    for (let i = 0; i < 80; i++) stepFight(s, holdReel(), 1 / 60, rng);
    expect(s.hookHold).toBeLessThan(before - 0.2);
  });

  it('lands a fish when line is short and stamina is spent', () => {
    const s = runFight('seabass', 2, mid, skilled, 21);
    expect(s.outcome).toBe('landed');
    expect(s.lineOut).toBeLessThanOrEqual(LAND_DISTANCE);
    expect(s.stamina).toBeLessThanOrEqual(0.3);
  });

  it('skilled play beats holding the reel on a mid-size fish', () => {
    const good = rate('seabass', 3.5, starter, skilled);
    const lazy = rate('seabass', 3.5, starter, holdReel);
    expect(good.landed!).toBeGreaterThan(70);
    expect(lazy.landed!).toBeLessThan(good.landed! * 0.6);
  });

  it('holding the reel is not a guaranteed catch across species', () => {
    for (const [id, kg] of [['red_seabream', 4], ['barracuda', 8], ['amberjack', 8]] as const) {
      const lazy = rate(id, kg, mid, holdReel, 60);
      expect(lazy.landed!, id).toBeLessThan(45);
    }
  });

  it('big game fights differently from small fish', () => {
    const tuna = runFight('yellowfin', 60, big, skilled, 31, 60);
    const small = runFight('horse_mackerel', 0.3, starter, skilled, 31);
    expect(tuna.elapsed).toBeGreaterThan(small.elapsed * 1.5);
    const marlin = runFight('blue_marlin', 200, big, skilled, 32, 80);
    expect(marlin.jumps).toBeGreaterThan(0);
    const dive = createFight(getFish('yellowfin'), 60, big, 60, 5, 100, 1, mulberry32(1));
    const r = mulberry32(2);
    let dived = 0;
    for (let i = 0; i < 60 * 40; i++) {
      stepFight(dive, doNothing(), 1 / 60, r);
      if (dive.phase === 'dive') dived++;
      if (dive.outcome) break;
    }
    expect(dived).toBeGreaterThan(60);
  });

  it('every species can be landed by a skilled player with suitable gear', () => {
    for (const f of FISH) {
      const kg = (f.weightKg[0] + f.weightKg[1]) / 2;
      const o = rate(f.id, kg, big, skilled, 16);
      expect(o.landed!, f.id).toBeGreaterThanOrEqual(6);
    }
  });
});

describe('fishing state machine', () => {
  const water: WaterQuery = { groundY: (x) => (x > 100 ? 2 : -12), surfaceY: () => 0, structureY: () => null, wind: { x: 0, z: 0 } };
  const rig: RigInfo = { castDistance: 40, floatDepth: 3, floatSensitivity: 1, tackle: getTackle('worm'), fightGear: mid };
  const input = (o: Partial<MachineInput> = {}): MachineInput => ({ reel: false, side: 0, dragDelta: 0, rodTip: { x: 0, y: 3, z: 0 }, ...o });
  const candidate = { species: getFish('seabass'), weightKg: 2, lengthCm: 50, agentId: 1 };

  function castToWater(m: FishingMachine): void {
    m.beginAim();
    for (let i = 0; i < 90; i++) m.update(1 / 60, input(), water);
    m.releaseCast({ x: 0, y: 3, z: 0 }, 0, 0, rig);
    for (let i = 0; i < 600 && m.state === 'CASTING'; i++) m.update(1 / 60, input(), water);
  }

  it('charges to full in the expected time', () => {
    const m = new FishingMachine(mulberry32(1));
    m.beginAim();
    for (let i = 0; i < 30; i++) m.update(1 / 60, input(), water);
    expect(m.charge).toBeCloseTo(0.5 / CHARGE_TIME, 1);
    for (let i = 0; i < 300; i++) m.update(1 / 60, input(), water);
    expect(m.charge).toBe(1);
  });

  it('walks the full IDLE to LANDED path', () => {
    const m = new FishingMachine(mulberry32(2));
    const seen: FishingState[] = [m.state];
    castToWater(m);
    expect(m.state).toBe('BAIT_IN_WATER');
    expect(m.registerBite(candidate)).toBe(true);
    expect(m.state).toBe('BITE');
    expect(m.strike()).toBe(true);
    expect(m.state).toBe('HOOKED');
    for (let i = 0; i < 60; i++) m.update(1 / 60, input(), water);
    expect(m.state).toBe('FIGHTING');
    for (let i = 0; i < 60 * 600 && m.state === 'FIGHTING'; i++) {
      const f = skilled(m.fight!);
      m.update(1 / 60, input({ reel: f.reel, side: f.side, dragDelta: f.dragDelta }), water);
    }
    expect(m.state).toBe('LANDED');
    for (const e of m.drainEvents()) if (e.type === 'state') seen.push(e.to);
    expect(seen).toEqual(['IDLE', 'AIMING', 'CASTING', 'BAIT_IN_WATER', 'BITE', 'HOOKED', 'FIGHTING', 'LANDED']);
    m.acknowledge();
    expect(m.state).toBe('IDLE');
  });

  it('rejects a landing on solid ground and returns to idle', () => {
    const m = new FishingMachine(mulberry32(3));
    const dry: WaterQuery = { ...water, groundY: () => 1 };
    m.beginAim();
    m.update(0.5, input(), dry);
    m.releaseCast({ x: 0, y: 3, z: 0 }, 0, 0, rig);
    for (let i = 0; i < 600 && m.state === 'CASTING'; i++) m.update(1 / 60, input(), dry);
    expect(m.state).toBe('IDLE');
    expect(m.drainEvents().some((e) => e.type === 'invalid-landing')).toBe(true);
  });

  it('rejects a cast that comes down on a dock over deep water', () => {
    const m = new FishingMachine(mulberry32(8));
    const dock: WaterQuery = { ...water, structureY: () => 1.7 };
    m.beginAim();
    m.update(0.3, input(), dock);
    m.releaseCast({ x: 0, y: 3, z: 0 }, 0, 0, rig);
    for (let i = 0; i < 600 && m.state === 'CASTING'; i++) m.update(1 / 60, input(), dock);
    expect(m.state).toBe('IDLE');
    const e = m.drainEvents().find((x) => x.type === 'invalid-landing');
    expect(e).toMatchObject({ kind: 'structure' });
    expect(m.bait.pos.y).toBeCloseTo(1.7, 3);
  });

  it('a bait reeled up to a dock edge counts as retrieved', () => {
    const m = new FishingMachine(mulberry32(9));
    let under = false;
    const edge: WaterQuery = { ...water, structureY: () => (under ? 1.7 : null) };
    m.beginAim();
    for (let i = 0; i < 60; i++) m.update(1 / 60, input(), edge);
    m.releaseCast({ x: 0, y: 3, z: 0 }, 0, 0, rig);
    for (let i = 0; i < 600 && m.state === 'CASTING'; i++) m.update(1 / 60, input(), edge);
    expect(m.state).toBe('BAIT_IN_WATER');
    under = true;
    m.update(1 / 60, input(), edge);
    expect(m.state).toBe('IDLE');
  });

  it('missing the strike window returns to waiting and reports the miss', () => {
    const m = new FishingMachine(mulberry32(4));
    castToWater(m);
    m.drainEvents();
    m.registerBite(candidate);
    for (let i = 0; i < 300 && m.state === 'BITE'; i++) m.update(1 / 60, input(), water);
    expect(m.state).toBe('BAIT_IN_WATER');
    expect(m.drainEvents().some((e) => e.type === 'missed-bite')).toBe(true);
  });

  it('reeling all the way in retrieves the bait', () => {
    const m = new FishingMachine(mulberry32(5));
    castToWater(m);
    for (let i = 0; i < 60 * 60 && m.state === 'BAIT_IN_WATER'; i++) m.update(1 / 60, input({ reel: true }), water);
    expect(m.state).toBe('IDLE');
  });

  it('reaches LINE_BROKEN when the line fails, then resets', () => {
    const m = new FishingMachine(mulberry32(6));
    castToWater(m);
    m.registerBite({ ...candidate, species: getFish('amberjack'), weightKg: 25 });
    m.strike();
    for (let i = 0; i < 60; i++) m.update(1 / 60, input(), water);
    for (let i = 0; i < 60 * 300 && m.state === 'FIGHTING'; i++) m.update(1 / 60, input({ reel: true }), water);
    expect(['LINE_BROKEN', 'ESCAPED']).toContain(m.state);
    for (let i = 0; i < 60 * 4; i++) m.update(1 / 60, input(), water);
    expect(m.state).toBe('IDLE');
  });

  it('refuses illegal transitions', () => {
    const m = new FishingMachine(mulberry32(7));
    expect(m.strike()).toBe(false);
    expect(m.registerBite(candidate)).toBe(false);
    expect(m.releaseCast({ x: 0, y: 2, z: 0 }, 0, 0, rig)).toBeNull();
    expect(m.state).toBe('IDLE');
    expect(Object.keys(TRANSITIONS)).toHaveLength(10);
  });
});
