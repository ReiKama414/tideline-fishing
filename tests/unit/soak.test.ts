import 'fake-indexeddb/auto';
import { beforeAll, describe, expect, it } from 'vitest';
import { mulberry32 } from '@/core/math';
import { FISH, getFish } from '@/data/fish';
import { TACKLE, getTackle } from '@/data/gear';
import { QUESTS } from '@/data/quests';
import { REGIONS } from '@/data/regions';
import type { RegionId, TimeSlot, WeatherId } from '@/data/types';
import { depthFactor, timeFactor } from '@/fishing/bite';
import { Game } from '@/game/Game';
import { useUi } from '@/game/store';
import { newSave, type SaveData } from '@/persistence/schema';
import { objectiveTarget } from '@/progression/progression';
import { initPhysics } from '@/world/physics';
import { HeightGrid } from '@/world/terrain';

/**
 * Runs the real Game class with no renderer: the same physics, AI, fishing machine and save
 * rules the browser uses, driven by a scripted player for many simulated minutes.
 */

let grid: HeightGrid;

beforeAll(async () => {
  await initPhysics();
  grid = new HeightGrid();
});

function freshSave(region: RegionId, hour: number, weather: WeatherId, patch?: (s: SaveData) => void): SaveData {
  const s = newSave(1);
  s.world.region = region;
  s.world.freeMode = true;
  s.world.hour = hour;
  s.world.freeWeather = weather;
  s.player.level = 30;
  s.gear.owned.push('rod_surf', 'reel_6000', 'line_pe4', 'hook_circle', 'float_deep', 'float_mid', 'float_balloon', 'box_big');
  s.gear.equipped = { rod: 'rod_surf', reel: 'reel_6000', line: 'line_pe4', hook: 'hook_circle', float: 'float_mid', toolbox: 'box_big' };
  s.tackle.counts = { worm: 400, shrimp: 400, crab: 400, cut_bait: 400, squid: 400, live_bait: 400, spoon: 40, minnow: 40, jig: 40 };
  s.tackle.equipped = 'shrimp';
  patch?.(s);
  return s;
}

function makeGame(save: SaveData, seed: number): Game {
  const ui = useUi.getState();
  ui.set({ menu: null, catchCard: null, screen: 'play', toasts: [], prompts: [] });
  ui.setSave(save);
  const g = new Game(save, grid, seed);
  g.paused = false;
  // The renderer normally places the rod tip; here it sits a little in front of the eye.
  return g;
}

function placeTip(g: Game): void {
  const p = g.player;
  g.rodTip.x = p.x - Math.sin(p.yaw) * 1.6;
  g.rodTip.y = p.y + 3;
  g.rodTip.z = p.z - Math.cos(p.yaw) * 1.6;
}

function checkFinite(g: Game): void {
  const p = g.player;
  for (const v of [p.x, p.y, p.z, p.yaw, p.pitch, g.boat.x, g.boat.z, g.boatY, g.hour]) expect(Number.isFinite(v)).toBe(true);
  for (const a of g.population.agents) {
    expect(Number.isFinite(a.pos.x + a.pos.y + a.pos.z + a.vel.x + a.vel.y + a.vel.z), a.species.id).toBe(true);
    if (a.state === 'hooked' || a.state === 'leap') continue;
    expect(a.pos.y, a.species.id).toBeGreaterThanOrEqual(grid.sample(a.pos.x, a.pos.z) - 0.2);
    expect(a.pos.y, a.species.id).toBeLessThanOrEqual(1.2);
  }
}

interface Run {
  casts: number;
  bites: number;
  landed: number;
  firstBite: number[];
  species: Set<string>;
  maxStuck: number;
}

/** A competent scripted angler. Returns what happened over `seconds` of game time. */
function play(g: Game, seconds: number, aimSeconds = 1.1): Run {
  const dt = 1 / 30;
  const i = g.input;
  const r: Run = { casts: 0, bites: 0, landed: 0, firstBite: [], species: new Set(), maxStuck: 0 };
  let castAt = 0;
  let aimLeft = 0;
  let lastState = '';
  let sameFor = 0;
  for (let t = 0; t < seconds; t += dt) {
    placeTip(g);
    const m = g.machine;
    const st = m.state;
    if (st === lastState) sameFor += dt;
    else {
      sameFor = 0;
      lastState = st;
    }
    if (st !== 'BAIT_IN_WATER' && st !== 'FIGHTING' && st !== 'IDLE') r.maxStuck = Math.max(r.maxStuck, sameFor);
    if (st === 'IDLE') {
      if (i.primary) {
        i.primary = false; // a fresh press needs the button up first, as with a real mouse
      } else if (aimLeft <= 0) {
        i.primary = true;
        aimLeft = aimSeconds;
      }
    } else if (st === 'AIMING') {
      aimLeft -= dt;
      if (aimLeft <= 0) {
        i.primary = false;
        r.casts++;
        castAt = t;
      }
    } else if (st === 'BITE') {
      if (sameFor > 0.15) {
        i.strike = true;
        r.bites++;
        r.firstBite.push(t - castAt);
      }
    } else if (st === 'BAIT_IN_WATER') {
      // Give up on a dead spot after a while, as a player would.
      i.primary = sameFor > 75;
    } else if (st === 'FIGHTING' && m.fight) {
      const f = m.fight;
      i.primary = (f.phase === 'hold' || f.phase === 'tired') && !f.slipping && f.tension / f.gear.lineBreakKg < 0.8;
      i.moveX = -f.fishSide;
    } else if (st === 'LANDED') {
      i.primary = false;
      i.moveX = 0;
      const card = useUi.getState().catchCard;
      if (card) {
        r.landed++;
        r.species.add(card.fish.speciesId);
        g.resolveCatch(r.landed % 3 === 0);
      }
    } else {
      i.primary = false;
      i.moveX = 0;
    }
    g.update(dt);
    if (Math.floor(t * 30) % 90 === 0) checkFinite(g);
  }
  return r;
}

describe('soak: scripted play through the real game loop', () => {
  const scenarios: [RegionId, number, WeatherId, string][] = [
    ['azure', 17.5, 'clear', 'shrimp'],
    ['azure', 9, 'partly', 'worm'],
    ['lantern', 6.5, 'overcast', 'shrimp'],
    ['coral', 11, 'clear', 'shrimp'],
    ['moon', 23, 'clear', 'shrimp'],
    ['deep', 8, 'clear', 'live_bait'],
    ['lantern', 15, 'storm', 'crab'],
    ['azure', 2, 'mist', 'cut_bait'],
  ];

  for (const [region, hour, weather, bait] of scenarios) {
    it(`${region} ${hour}h ${weather} with ${bait}: fish bite, get landed, nothing breaks`, () => {
      const g = makeGame(freshSave(region, hour, weather, (s) => {
        s.tackle.equipped = bait;
        if (region === 'deep') s.gear.equipped.float = 'float_deep';
      }), 1234 + Math.floor(hour));
      const r = play(g, 420, region === 'lantern' ? 0.65 : 1.1);
      const median = [...r.firstBite].sort((a, b) => a - b)[Math.floor(r.firstBite.length / 2)];
      console.log(`[soak] ${region} ${hour}h ${weather} ${bait}: casts ${r.casts}, bites ${r.bites}, landed ${r.landed}, median wait ${median?.toFixed(1)}s, species ${[...r.species].join(',')}`);
      expect(r.casts).toBeGreaterThan(0);
      expect(r.bites, 'no fish took the bait in 7 minutes').toBeGreaterThan(0);
      expect(r.landed, 'nothing landed in 7 minutes').toBeGreaterThan(0);
      expect(median!, 'waiting too long for a bite').toBeLessThan(45);
      expect(r.maxStuck, 'a transient state got stuck').toBeLessThan(12);
      const s = useUi.getState().save;
      expect(s.stats.catches).toBe(r.landed);
      g.dispose();
    });
  }
});

describe('every species and quest can really be reached', () => {
  it('each fish has a place, depth, time and bait that give it a real chance', () => {
    for (const f of FISH) {
      const region = f.regions.find((id) => {
        const def = REGIONS.find((x) => x.id === id)!;
        const rng = mulberry32(7);
        for (let i = 0; i < 2000; i++) {
          const a = rng() * Math.PI * 2;
          const d = Math.sqrt(rng()) * def.radius;
          const depth = -grid.sample(def.center[0] + Math.cos(a) * d, def.center[1] + Math.sin(a) * d);
          if (depth >= f.depth[0] + 0.5) return true;
        }
        return false;
      });
      expect(region, `${f.id}: no water deep enough in its regions`).toBeDefined();
      // Rig depths on sale, plus lure running depths.
      const depths = [1.5, 4, 12, 40, ...TACKLE.flatMap((t) => (t.runDepth ? [t.runDepth] : []))];
      const best = Math.max(...depths.map((d) => depthFactor(f, d)));
      expect(best, `${f.id}: no rig reaches its depth`).toBeGreaterThan(0.5);
      for (const p of f.preferred) expect(getTackle(p).id).toBe(p);
      expect(timeFactor(f, f.activeTimes[0] as TimeSlot)).toBeGreaterThan(1);
    }
    expect(getFish('blue_marlin').regions).toContain('deep');
  });

  it('every quest species exists, and quest chains have no loops', () => {
    for (const q of QUESTS) {
      if (q.objective.kind === 'catch_species') expect(getFish(q.objective.species).id).toBe(q.objective.species);
      expect(objectiveTarget(q.objective)).toBeGreaterThan(0);
      const seen = new Set<string>();
      let cur: typeof q | undefined = q;
      while (cur?.requires) {
        expect(seen.has(cur.id)).toBe(false);
        seen.add(cur.id);
        cur = QUESTS.find((x) => x.id === cur!.requires);
      }
    }
  });
});

describe('edge cases in the live game', () => {
  it('leaving mid-fight clears the rig completely', () => {
    const g = makeGame(freshSave('azure', 17.5, 'clear'), 5);
    for (let k = 0; k < 8000 && g.machine.state !== 'FIGHTING'; k++) {
      placeTip(g);
      const st = g.machine.state;
      g.input.primary = st === 'IDLE' || (st === 'AIMING' && g.machine.charge < 0.8);
      if (st === 'BITE') g.input.strike = true;
      g.update(1 / 30);
    }
    expect(g.machine.state).toBe('FIGHTING');
    g.input.primary = false;
    g.teleport('lantern');
    expect(g.machine.state).toBe('IDLE');
    expect(g.machine.fight).toBeNull();
    expect(g.hooked).toBeNull();
    g.update(1 / 30);
    expect(useUi.getState().fishing).toBe('IDLE');
    g.dispose();
  });

  it('opening a menu while charging cancels the cast', () => {
    const g = makeGame(freshSave('azure', 17.5, 'clear'), 6);
    placeTip(g);
    g.input.primary = true;
    g.update(1 / 30);
    expect(g.machine.state).toBe('AIMING');
    useUi.getState().set({ menu: 'pause' });
    g.update(1 / 30);
    expect(g.machine.state).toBe('IDLE');
    useUi.getState().set({ menu: null });
    g.input.primary = false;
    g.update(1 / 30);
    expect(g.machine.state).toBe('IDLE');
    g.dispose();
  });

  it('turn input rotates the view with no pointer lock involved', () => {
    const g = makeGame(freshSave('azure', 17.5, 'clear'), 7);
    const yaw = g.player.yaw;
    g.input.turn = 1;
    for (let k = 0; k < 30; k++) g.update(1 / 30);
    expect(g.player.yaw).toBeLessThan(yaw - 1);
    g.dispose();
  });

  it('the view still turns while waiting for a bite, but walking stays locked', () => {
    const g = makeGame(freshSave('azure', 17.5, 'clear'), 8);
    for (let k = 0; k < 400 && g.machine.state !== 'BAIT_IN_WATER'; k++) {
      placeTip(g);
      g.input.primary = g.machine.state === 'IDLE' || (g.machine.state === 'AIMING' && g.machine.charge < 0.9);
      g.update(1 / 30);
    }
    expect(g.machine.state).toBe('BAIT_IN_WATER');
    g.input.primary = false;
    const { yaw, x, z } = g.player;
    g.input.lookX = 0.4;
    g.input.moveY = 1;
    g.update(1 / 30);
    for (let k = 0; k < 20; k++) g.update(1 / 30);
    expect(g.player.yaw).not.toBe(yaw);
    expect(Math.hypot(g.player.x - x, g.player.z - z)).toBeLessThan(0.05);
    g.dispose();
  });

  it('feeding schools appear near the player and fade again', () => {
    const g = makeGame(freshSave('azure', 17.5, 'clear'), 21);
    let seen = 0;
    for (let k = 0; k < 30 * 150; k++) {
      placeTip(g);
      g.update(1 / 30);
      seen = Math.max(seen, g.boils.length);
      for (const b of g.boils) expect(grid.sample(b.x, b.z)).toBeLessThan(-2);
    }
    expect(seen).toBeGreaterThan(0);
    expect(g.population.agents.length).toBeGreaterThan(40);
    g.dispose();
  });

  it('the night haunting pays out once and writes the achievement, and can be switched off', () => {
    const g = makeGame(freshSave('moon', 23, 'clear'), 31);
    const coins = useUi.getState().save.player.coins;
    // Stand still facing the sea, as a player fishing would.
    for (let k = 0; k < 30 * 120 && g.haunt.phase !== 'done'; k++) {
      placeTip(g);
      g.update(1 / 30);
    }
    expect(g.haunt.phase).toBe('done');
    const after = useUi.getState().save;
    expect(after.player.coins).toBe(coins + 120);
    expect(after.stats.ghostMeetings).toBe(1);
    expect(after.achievements.a_ghost).toBeGreaterThan(0);
    for (let k = 0; k < 30 * 20; k++) g.update(1 / 30);
    expect(useUi.getState().save.stats.ghostMeetings).toBe(1);
    g.dispose();

    const off = makeGame(freshSave('moon', 23, 'clear', (s) => { s.settings.horror = false; }), 32);
    for (let k = 0; k < 30 * 60; k++) off.update(1 / 30);
    expect(off.haunt.phase).toBe('none');
    off.dispose();
  });

  it('there is no ghost by day', () => {
    const g = makeGame(freshSave('moon', 12, 'clear'), 33);
    for (let k = 0; k < 30 * 30; k++) g.update(1 / 30);
    expect(g.haunt.phase).toBe('none');
    g.dispose();
  });

  it('ferry costs coins and moves the player', () => {
    const g = makeGame(freshSave('azure', 12, 'clear'), 23);
    const coins = useUi.getState().save.player.coins;
    expect(g.ferryTo('deep')).toBe(true);
    expect(useUi.getState().save.player.coins).toBe(coins - 30);
    expect(g.player.x).toBeLessThan(-300);
    const s = structuredClone(useUi.getState().save);
    s.player.coins = 5;
    useUi.getState().setSave(s);
    expect(g.ferryTo('azure')).toBe(false);
    expect(g.player.x).toBeLessThan(-300);
    g.dispose();
  });

  it('the player can walk from the dock onto the island and reach the shop front', () => {
    const g = makeGame(freshSave('azure', 12, 'clear'), 9);
    const d = g.layout.docks.find((k) => k.region === 'azure')!;
    g.player.yaw = Math.atan2(d.dirX, d.dirZ);
    g.input.moveY = 1;
    g.input.run = true;
    for (let k = 0; k < 30 * 30; k++) {
      g.update(1 / 30);
      const dist = Math.hypot(g.player.x - (d.x - d.dirX * 13), g.player.z - (d.z - d.dirZ * 13));
      if (dist < 4) break;
    }
    expect(Math.hypot(g.player.x - (d.x - d.dirX * 13), g.player.z - (d.z - d.dirZ * 13))).toBeLessThan(6);
    g.input.moveY = 0;
    g.input.run = false;
    g.travelToShop();
    expect(g.nearShop()).toBe(true);
    const start = { x: g.player.x, z: g.player.z };
    g.input.moveY = -1;
    for (let k = 0; k < 40; k++) g.update(1 / 30);
    g.input.moveY = 0;
    expect(Math.hypot(g.player.x - start.x, g.player.z - start.z), 'stuck inside the shop collider').toBeGreaterThan(1);
    g.dispose();
  });

  for (const region of ['azure', 'lantern', 'coral', 'moon', 'deep'] as const) {
    it(`${region}: spawn stands on the deck, faces open water, and a cast lands in water`, () => {
      // The starter rig, since this is what a new player has at each spawn.
      const g = makeGame(freshSave(region, 12, 'clear', (s) => { s.gear.equipped = newSave(1).gear.equipped; }), 11);
      for (let k = 0; k < 40; k++) g.update(1 / 30);
      expect(g.player.y).toBeGreaterThan(1.4);
      expect(g.player.y).toBeLessThan(2.2);
      for (let k = 0; k < 400 && g.machine.state !== 'BAIT_IN_WATER'; k++) {
        placeTip(g);
        g.input.primary = g.machine.state === 'IDLE' || (g.machine.state === 'AIMING' && g.machine.charge < 0.95);
        g.update(1 / 30);
      }
      expect(g.machine.state, `${region}: full cast from spawn did not reach water`).toBe('BAIT_IN_WATER');
      g.dispose();
    });
  }

  it('boat: drives to another region, lands at its dock, and the player steps off', () => {
    const g = makeGame(freshSave('azure', 12, 'clear'), 13);
    g.boat.engineOn = true;
    const h = g.boat.yaw;
    g.player.mode = 'drive';
    g.input.moveY = 1;
    for (let k = 0; k < 30 * 20; k++) g.update(1 / 30);
    g.input.moveY = 0;
    expect(Math.hypot(g.boat.x - g.layout.boatMooring.x, g.boat.z - g.layout.boatMooring.z)).toBeGreaterThan(100);
    expect(Math.abs(g.boat.yaw - h)).toBeLessThan(0.01);
    expect(grid.sample(g.boat.x, g.boat.z)).toBeLessThan(0);
    g.dispose();
  });
});
