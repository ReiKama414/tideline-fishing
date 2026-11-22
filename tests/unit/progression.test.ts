import { describe, expect, it } from 'vitest';
import { getFish } from '@/data/fish';
import { GEAR, TACKLE, getGear } from '@/data/gear';
import { ACHIEVEMENTS, QUESTS } from '@/data/quests';
import { buyDiveCam, buyGear, buyTackle, consumeTackle, equipGear, equipTackle, fishValue, repairCost, repairGear, sellFish, upgradeCost, upgradeGear, wearGear } from '@/economy/economy';
import { canCast, computeLoadout, durabilityOf, WORN_PENALTY } from '@/equipment/loadout';
import { applyEvent, catchXp, claimDaily, claimQuest, dailyChallenges, objectiveTarget, recordCatch, refreshDaily, xpForLevel } from '@/progression/progression';
import { newSave, type CaughtFish, type SaveData } from '@/persistence/schema';

const fish = (o: Partial<CaughtFish> = {}): CaughtFish => ({ uid: `u${Math.random()}`, speciesId: 'seabass', weightKg: 2, lengthCm: 50, regionId: 'azure', caughtAt: 1, ...o });
const ctx = { time: 'dusk' as const, weather: 'clear' as const, jumps: 0, released: false, coolerSlots: 8 };
const rich = (coins = 1e6, level = 30): SaveData => {
  const s = newSave(1);
  s.player.coins = coins;
  s.player.level = level;
  return s;
};
const ok = <T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> => {
  expect(r.ok).toBe(true);
  return r as Extract<T, { ok: true }>;
};

describe('coins and selling', () => {
  it('pays more for heavier and pricier fish', () => {
    expect(fishValue('seabass', 5)).toBeGreaterThan(fishValue('seabass', 1));
    expect(fishValue('bluefin', 100)).toBeGreaterThan(fishValue('sardine', 0.1) * 100);
  });

  it('selling moves fish out of the cooler and adds exact coins', () => {
    let s = newSave(1);
    const a = fish({ uid: 'a' });
    const b = fish({ uid: 'b', speciesId: 'red_seabream', weightKg: 3 });
    s = recordCatch(s, a, ctx).save;
    s = recordCatch(s, b, ctx).save;
    const before = s.player.coins;
    const r = ok(sellFish(s, ['a', 'b']));
    expect(r.save.player.coins).toBe(before + fishValue('seabass', 2) + fishValue('red_seabream', 3));
    expect(r.save.cooler).toHaveLength(0);
    expect(r.save.stats.sold).toBe(2);
    expect(s.cooler).toHaveLength(2);
  });

  it('refuses to sell nothing', () => {
    expect(sellFish(newSave(1), ['x']).ok).toBe(false);
  });
});

describe('gear purchase and stats', () => {
  it('buying deducts coins and adds ownership', () => {
    const s = rich(5000);
    const r = ok(buyGear(s, 'rod_harbor'));
    expect(r.save.player.coins).toBe(5000 - getGear('rod_harbor').price);
    expect(r.save.gear.owned).toContain('rod_harbor');
  });

  it('enforces funds, level and duplicates', () => {
    expect(buyGear(rich(10), 'rod_harbor').ok).toBe(false);
    expect(buyGear(rich(1e6, 1), 'rod_harbor').ok).toBe(false);
    expect(buyGear(newSave(1), 'rod_reed').ok).toBe(false);
  });

  it('equipping a better rod really changes cast distance and fight limits', () => {
    const s = ok(buyGear(rich(), 'rod_surf')).save;
    const before = computeLoadout(s);
    const after = computeLoadout(ok(equipGear(s, 'rod_surf')).save);
    expect(after.castDistance).toBeGreaterThan(before.castDistance * 2);
    expect(after.fightGear.rodPowerKg).toBeGreaterThan(before.fightGear.rodPowerKg);
  });

  it('cannot equip unowned gear', () => {
    expect(equipGear(newSave(1), 'rod_bluewater').ok).toBe(false);
  });

  it('upgrades affect calculation and respect the cost table', () => {
    const s = rich();
    const base = computeLoadout(s);
    const line = ok(upgradeGear(s, 'line_mono6')).save;
    expect(computeLoadout(line).fightGear.lineBreakKg).toBeGreaterThan(base.fightGear.lineBreakKg);
    const reel = ok(upgradeGear(s, 'reel_1000')).save;
    expect(computeLoadout(reel).fightGear.dragMaxKg).toBeGreaterThan(base.fightGear.dragMaxKg);
    expect(computeLoadout(reel).fightGear.reelSpeed).toBeGreaterThan(base.fightGear.reelSpeed);
    expect(reel.player.coins).toBe(s.player.coins - getGear('reel_1000').upgradeCosts[0]!);
  });

  it('stops at the maximum upgrade level', () => {
    let s = rich();
    for (let i = 0; i < 3; i++) s = ok(upgradeGear(s, 'rod_reed')).save;
    expect(upgradeCost(s, 'rod_reed')).toBeNull();
    expect(upgradeGear(s, 'rod_reed').ok).toBe(false);
  });

  it('a toolbox upgrade raises cooler capacity', () => {
    const s = rich();
    expect(computeLoadout(ok(upgradeGear(s, 'box_small')).save).coolerSlots).toBe(computeLoadout(s).coolerSlots + 4);
  });

  it('worn gear underperforms until repaired', () => {
    const s = rich();
    const fresh = computeLoadout(s);
    const worn = wearGear(s, 1000);
    expect(durabilityOf(worn, 'line_mono6')).toBe(0);
    expect(computeLoadout(worn).fightGear.lineBreakKg).toBeCloseTo(fresh.fightGear.lineBreakKg * WORN_PENALTY);
    expect(repairCost(worn, 'line_mono6')).toBeGreaterThan(0);
    const fixed = ok(repairGear(worn, 'line_mono6')).save;
    expect(computeLoadout(fixed).fightGear.lineBreakKg).toBeCloseTo(fresh.fightGear.lineBreakKg);
  });

  it('catalogues the required categories', () => {
    for (const slot of ['rod', 'reel', 'line', 'hook', 'float', 'toolbox']) expect(GEAR.filter((g) => g.slot === slot).length).toBeGreaterThanOrEqual(3);
    expect(TACKLE.filter((t) => t.kind === 'bait').length).toBeGreaterThanOrEqual(4);
    expect(TACKLE.filter((t) => t.kind === 'lure').length).toBeGreaterThanOrEqual(4);
  });
});

describe('tackle', () => {
  it('bait is consumed, a lure only when lost', () => {
    let s = rich();
    s = ok(buyTackle(s, 'spoon')).save;
    expect(consumeTackle(s, 'spoon', false).tackle.counts.spoon).toBe(1);
    expect(consumeTackle(s, 'spoon', true).tackle.counts.spoon).toBe(0);
    expect(consumeTackle(s, 'worm', false).tackle.counts.worm).toBe(23);
  });

  it('needs something to fish with', () => {
    const s = newSave(1);
    expect(canCast(s)).toBe(true);
    s.tackle.counts = {};
    expect(canCast(s)).toBe(false);
    expect(equipTackle(s, 'worm').ok).toBe(false);
  });

  it('the toolbox limits how many kinds of tackle can be carried', () => {
    let s = rich();
    s = ok(buyTackle(s, 'crab')).save;
    expect(buyTackle(s, 'squid').ok).toBe(false);
    expect(buyTackle(s, 'worm').ok).toBe(true);
  });

  it('the dive camera is a real purchase', () => {
    const s = rich(5000, 5);
    const r = ok(buyDiveCam(s));
    expect(r.save.unlocks.diveCam).toBe(true);
    expect(r.save.player.coins).toBeLessThan(5000);
    expect(buyDiveCam(r.save).ok).toBe(false);
  });
});

describe('dex', () => {
  it('registers a new species and tracks personal bests', () => {
    let s = newSave(1);
    const first = recordCatch(s, fish({ weightKg: 2, lengthCm: 50 }), ctx, 100);
    s = first.save;
    expect(first.notices.some((n) => n.kind === 'dex')).toBe(true);
    expect(s.dex.seabass).toMatchObject({ count: 1, bestWeightKg: 2, firstCaughtAt: 100 });
    const second = recordCatch(s, fish({ weightKg: 5, lengthCm: 70 }), ctx, 200);
    expect(second.notices.some((n) => n.kind === 'record')).toBe(true);
    expect(second.save.dex.seabass).toMatchObject({ count: 2, bestWeightKg: 5, bestLengthCm: 70, firstCaughtAt: 100 });
    const smaller = recordCatch(second.save, fish({ weightKg: 1 }), ctx, 300);
    expect(smaller.save.dex.seabass!.bestWeightKg).toBe(5);
  });

  it('releasing updates the dex but keeps the cooler empty and pays more XP', () => {
    const kept = recordCatch(newSave(1), fish(), ctx);
    const freed = recordCatch(newSave(1), fish(), { ...ctx, released: true });
    expect(freed.save.cooler).toHaveLength(0);
    expect(freed.save.dex.seabass!.released).toBe(1);
    expect(freed.save.stats.releases).toBe(1);
    expect(freed.save.player.xp).toBeGreaterThan(kept.save.player.xp);
  });

  it('a full cooler still records the dex entry', () => {
    const r = recordCatch(newSave(1), fish(), { ...ctx, coolerSlots: 0 });
    expect(r.save.cooler).toHaveLength(0);
    expect(r.save.dex.seabass!.count).toBe(1);
  });
});

describe('xp and levels', () => {
  it('rarer, bigger fish pay more', () => {
    expect(catchXp('blue_marlin', 200)).toBeGreaterThan(catchXp('sardine', 0.1) * 10);
  });

  it('levels up and carries the remainder', () => {
    let s = newSave(1);
    s.player.xp = xpForLevel(1) - 1;
    const r = recordCatch(s, fish({ speciesId: 'sardine', weightKg: 0.1 }), ctx);
    s = r.save;
    expect(s.player.level).toBe(2);
    expect(s.player.xp).toBeGreaterThanOrEqual(0);
    expect(s.player.xp).toBeLessThan(xpForLevel(2));
    expect(r.notices.some((n) => n.kind === 'level')).toBe(true);
  });
});

describe('quests', () => {
  it('has enough quests, each with a real target', () => {
    expect(QUESTS.length).toBeGreaterThanOrEqual(15);
    expect(new Set(QUESTS.map((q) => q.id)).size).toBe(QUESTS.length);
    for (const q of QUESTS) {
      expect(objectiveTarget(q.objective)).toBeGreaterThan(0);
      if (q.requires) expect(QUESTS.some((x) => x.id === q.requires)).toBe(true);
    }
    expect(ACHIEVEMENTS.length).toBeGreaterThanOrEqual(10);
  });

  it('completes on the actual event and pays exactly once', () => {
    let s = recordCatch(newSave(1), fish(), ctx).save;
    expect(s.quests.progress.q_first_catch).toBe(1);
    const coins = s.player.coins;
    const claimed = claimQuest(s, 'q_first_catch');
    expect(claimed).not.toBeNull();
    s = claimed!.save;
    expect(s.player.coins).toBe(coins + 120);
    expect(claimQuest(s, 'q_first_catch')).toBeNull();
  });

  it('cannot claim unfinished quests', () => {
    expect(claimQuest(newSave(1), 'q_ten')).toBeNull();
  });

  it('locked quests do not advance until their prerequisite is claimed', () => {
    const s = applyEvent(newSave(1), { type: 'sold', coins: 500 }).save;
    expect(s.quests.progress.q_sell ?? 0).toBe(0);
  });

  it('tracks each objective kind from the right event', () => {
    let s = newSave(1);
    s = applyEvent(s, { type: 'cast', meters: 31 }).save;
    expect(s.quests.progress.q_long_cast).toBe(31);
    s = applyEvent(s, { type: 'cast', meters: 12 }).save;
    expect(s.quests.progress.q_long_cast).toBe(31);
    s = applyEvent(s, { type: 'boat', meters: 120 }).save;
    s = applyEvent(s, { type: 'boat', meters: 80 }).save;
    expect(s.quests.progress.q_boat).toBe(200);
    s = applyEvent(s, { type: 'visited', region: 'azure' }).save;
    s = applyEvent(s, { type: 'visited', region: 'azure' }).save;
    s = applyEvent(s, { type: 'visited', region: 'lantern' }).save;
    expect(s.quests.progress.q_explore).toBe(2);
    s = recordCatch(s, fish({ speciesId: 'black_seabream', regionId: 'lantern' }), { ...ctx, weather: 'drizzle', time: 'night' }).save;
    expect(s.quests.progress.q_seabream).toBe(1);
    expect(s.quests.progress.q_lantern).toBe(1);
    expect(s.quests.progress.q_rain).toBe(1);
    expect(s.quests.progress.q_night).toBe(1);
  });

  it('rarity quests count anything of that rank or better', () => {
    const r = recordCatch(newSave(1), fish({ speciesId: 'yellowfin', weightKg: 40 }), ctx).save;
    expect(r.quests.progress.q_rare).toBe(1);
    expect(r.quests.progress.q_heavy).toBe(40);
  });

  it('quest tackle rewards land in the inventory', () => {
    let s = applyEvent(newSave(1), { type: 'cast', meters: 40 }).save;
    s = claimQuest(s, 'q_long_cast')!.save;
    expect(s.tackle.counts.shrimp).toBe(16);
  });
});

describe('daily challenges', () => {
  it('are deterministic per day and differ between days', () => {
    expect(dailyChallenges('2026-11-05')).toEqual(dailyChallenges('2026-11-05'));
    expect(dailyChallenges('2026-11-05')).toHaveLength(3);
    const a = dailyChallenges('2026-11-05').map((d) => d.title).join();
    const others = ['2026-11-06', '2026-11-07', '2026-11-08'].map((k) => dailyChallenges(k).map((d) => d.title).join());
    expect(others.some((o) => o !== a)).toBe(true);
  });

  it('reset on a new date and pay once', () => {
    let s = refreshDaily(newSave(1), '2026-11-05');
    const catchDaily = dailyChallenges('2026-11-05')[0]!;
    s.daily.progress[catchDaily.id] = objectiveTarget(catchDaily.objective);
    const coins = s.player.coins;
    s = claimDaily(s, catchDaily.id)!.save;
    expect(s.player.coins).toBe(coins + catchDaily.reward.coins);
    expect(claimDaily(s, catchDaily.id)).toBeNull();
    expect(refreshDaily(s, '2026-11-06').daily.claimed).toHaveLength(0);
  });
});

describe('achievements', () => {
  it('unlock from real conditions and only once', () => {
    const first = recordCatch(newSave(1), fish(), ctx, 500);
    expect(first.save.achievements.a_first).toBe(500);
    const again = recordCatch(first.save, fish(), ctx, 900);
    expect(again.save.achievements.a_first).toBe(500);
    expect(again.notices.some((n) => n.kind === 'achievement' && n.title === '開竿')).toBe(false);
  });

  it('sees through to legendary and storm catches', () => {
    const r = recordCatch(newSave(1), fish({ speciesId: 'blue_marlin', weightKg: 150 }), { ...ctx, weather: 'storm', jumps: 4 }, 5);
    expect(r.save.achievements).toMatchObject({ a_legend: 5, a_100kg: 5, a_storm: 5, a_leap: 5 });
    expect(getFish('blue_marlin').rarity).toBe('legendary');
  });
});
