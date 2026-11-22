import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { deleteSave, readSave, resetDbConnection, writeSave } from '@/persistence/db';
import { exportSave, importSave, loadSaveObject, migrate, SaveFormatError } from '@/persistence/migrate';
import { newSave, SAVE_VERSION, type SaveData } from '@/persistence/schema';
import { recordCatch } from '@/progression/progression';
import { buyGear, equipGear } from '@/economy/economy';

const progressed = (): SaveData => {
  let s = newSave(1000);
  s.player.coins = 5000;
  s.player.level = 4;
  s = recordCatch(s, { uid: 'x', speciesId: 'red_seabream', weightKg: 2.5, lengthCm: 44, regionId: 'lantern', caughtAt: 2 }, { time: 'dusk', weather: 'clear', jumps: 0, released: false, coolerSlots: 8 }).save;
  const b = buyGear(s, 'rod_harbor');
  if (!b.ok) throw new Error(b.reason);
  const e = equipGear(b.save, 'rod_harbor');
  if (!e.ok) throw new Error(e.reason);
  s = e.save;
  s.boat = { x: 120, z: -40, yaw: 1.2 };
  s.world = { ...s.world, x: 12, y: 3, z: 40, region: 'lantern', hour: 6.5, day: 3 };
  s.settings.volumes.master = 0.33;
  return s;
};

describe('IndexedDB save and load', () => {
  beforeEach(async () => {
    resetDbConnection();
    await deleteSave();
  });

  it('starts empty', async () => {
    expect(await readSave()).toBeNull();
  });

  it('round-trips everything the player has earned', async () => {
    const s = progressed();
    await writeSave(s);
    resetDbConnection();
    const back = await readSave();
    expect(back).not.toBeNull();
    expect(back!.player).toEqual(s.player);
    expect(back!.gear.equipped.rod).toBe('rod_harbor');
    expect(back!.gear.owned).toContain('rod_harbor');
    expect(back!.cooler).toEqual(s.cooler);
    expect(back!.dex).toEqual(s.dex);
    expect(back!.quests).toEqual(s.quests);
    expect(back!.achievements).toEqual(s.achievements);
    expect(back!.boat).toEqual(s.boat);
    expect(back!.world.region).toBe('lantern');
    expect(back!.world.x).toBe(12);
    expect(back!.settings.volumes.master).toBe(0.33);
  });

  it('keeps unset positions unset', async () => {
    await writeSave(newSave(1));
    const back = await readSave();
    expect(Number.isNaN(back!.world.x)).toBe(true);
    expect(Number.isNaN(back!.boat.x)).toBe(true);
  });

  it('keeps the previous save as a backup', async () => {
    const a = newSave(1);
    a.player.coins = 111;
    await writeSave(a);
    const b = newSave(1);
    b.player.coins = 222;
    await writeSave(b);
    expect((await readSave())!.player.coins).toBe(222);
  });
});

describe('export and import', () => {
  it('round-trips through JSON', () => {
    const s = progressed();
    const back = importSave(exportSave(s));
    expect(back.player).toEqual(s.player);
    expect(back.dex).toEqual(s.dex);
    expect(back.cooler).toEqual(s.cooler);
    expect(back.boat).toEqual(s.boat);
  });

  it('rejects non-JSON and foreign JSON', () => {
    expect(() => importSave('nope')).toThrow(SaveFormatError);
    expect(() => importSave('{"a":1}')).toThrow(SaveFormatError);
  });

  it('rejects saves from a newer game version', () => {
    expect(() => importSave(JSON.stringify({ format: 'tideline-save', version: SAVE_VERSION + 1 }))).toThrow(SaveFormatError);
  });
});

describe('migration', () => {
  it('upgrades a v1 save step by step', () => {
    const v1 = { version: 1, level: 7, xp: 40, coins: 900, baits: { shrimp: 5 }, dex: { sardine: { count: 3, released: 0, bestWeightKg: 0.2, bestLengthCm: 20, firstCaughtAt: 5 } } };
    const s = loadSaveObject(v1);
    expect(s.version).toBe(SAVE_VERSION);
    expect(s.player).toMatchObject({ level: 7, xp: 40, coins: 900 });
    expect(s.tackle.counts.shrimp).toBe(5);
    expect(s.tackle.equipped).toBe('shrimp');
    expect(s.dex.sardine!.count).toBe(3);
    expect(s.unlocks.diveCam).toBe(false);
  });

  it('treats a missing version as v1', () => {
    expect(migrate({ coins: 5 }).version).toBe(SAVE_VERSION);
  });

  it('throws on garbage', () => {
    expect(() => migrate(null)).toThrow(SaveFormatError);
    expect(() => migrate([1, 2])).toThrow(SaveFormatError);
  });
});

describe('abnormal data validation', () => {
  it('clamps numbers and drops unknown ids', () => {
    const raw = JSON.parse(JSON.stringify(newSave(1))) as Record<string, any>;
    raw.player = { level: 9999, xp: -5, coins: 'lots', playSeconds: null };
    raw.gear.owned.push('rod_of_cheating');
    raw.gear.equipped.rod = 'rod_of_cheating';
    raw.gear.equipped.reel = 'rod_reed';
    raw.gear.upgrades = { rod_reed: 99, nothing: 2 };
    raw.tackle = { counts: { worm: -3, plutonium: 9 }, equipped: 'plutonium' };
    raw.cooler = [{ speciesId: 'dragon', weightKg: 1 }, { speciesId: 'sardine', weightKg: 1e9, lengthCm: 'x', regionId: 'mars' }, 'junk'];
    raw.dex = { dragon: { count: 1 }, sardine: 7 };
    raw.world.region = 'atlantis';
    raw.world.hour = 99;
    raw.settings = { quality: 'ultra9000', volumes: { master: 8 }, touchSensitivity: -1 };
    const s = loadSaveObject(raw);
    expect(s.player).toMatchObject({ level: 30, xp: 0, coins: 0 });
    expect(s.gear.owned).not.toContain('rod_of_cheating');
    expect(s.gear.equipped.rod).toBe('rod_reed');
    expect(s.gear.equipped.reel).toBe('reel_1000');
    expect(s.gear.upgrades).toEqual({ rod_reed: 3 });
    expect(s.tackle.counts).toEqual({ worm: 0 });
    expect(s.tackle.equipped).toBe('worm');
    expect(s.cooler).toHaveLength(1);
    expect(s.cooler[0]!.weightKg).toBe(2000);
    expect(s.cooler[0]!.regionId).toBe('azure');
    expect(s.dex).toEqual({});
    expect(s.world.region).toBe('azure');
    expect(s.world.hour).toBe(24);
    expect(s.settings.quality).toBe('auto');
    expect(s.settings.volumes.master).toBe(1);
    expect(s.settings.touchSensitivity).toBe(0.3);
  });

  it('fills in every missing section', () => {
    const s = loadSaveObject({ version: SAVE_VERSION });
    expect(s.gear.equipped.rod).toBe('rod_reed');
    expect(s.player.level).toBe(1);
    expect(s.stats.catches).toBe(0);
  });
});
