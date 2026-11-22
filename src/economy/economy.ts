import { getFish } from '@/data/fish';
import { DIVE_CAM_LEVEL, DIVE_CAM_PRICE, getGear, getTackle, type GearSlot } from '@/data/gear';
import { durabilityOf, maxDurability, upgradeLevel, computeLoadout } from '@/equipment/loadout';
import type { CaughtFish, SaveData } from '@/persistence/schema';

export type TxResult = { ok: true; save: SaveData } | { ok: false; reason: string };

const fail = (reason: string): TxResult => ({ ok: false, reason });
const clone = (s: SaveData): SaveData => structuredClone(s);

/** Sale value: price per kg with a soft floor for tiny fish and a size premium for trophies. */
export function fishValue(speciesId: string, weightKg: number): number {
  const s = getFish(speciesId);
  const t = (weightKg - s.weightKg[0]) / Math.max(s.weightKg[1] - s.weightKg[0], 0.001);
  const premium = 1 + Math.max(0, t - 0.6) * 1.2;
  const floor = s.pricePerKg * 0.12;
  return Math.max(1, Math.round(Math.max(s.pricePerKg * weightKg, floor) * premium));
}

export function sellFish(save: SaveData, uids: readonly string[]): TxResult {
  const set = new Set(uids);
  const sold: CaughtFish[] = save.cooler.filter((f) => set.has(f.uid));
  if (sold.length === 0) return fail('沒有可販售的魚');
  const next = clone(save);
  const total = sold.reduce((a, f) => a + fishValue(f.speciesId, f.weightKg), 0);
  next.cooler = next.cooler.filter((f) => !set.has(f.uid));
  next.player.coins += total;
  next.stats.sold += sold.length;
  next.stats.coinsEarned += total;
  return { ok: true, save: next };
}

export function buyGear(save: SaveData, id: string): TxResult {
  const item = getGear(id);
  if (save.gear.owned.includes(id)) return fail('已擁有此裝備');
  if (save.player.level < item.unlockLevel) return fail(`需要等級 ${item.unlockLevel}`);
  if (save.player.coins < item.price) return fail('金幣不足');
  const next = clone(save);
  next.player.coins -= item.price;
  next.gear.owned.push(id);
  next.stats.gearBought += 1;
  next.stats.coinsSpent += item.price;
  return { ok: true, save: next };
}

export function equipGear(save: SaveData, id: string): TxResult {
  const item = getGear(id);
  if (!save.gear.owned.includes(id)) return fail('尚未擁有此裝備');
  const next = clone(save);
  next.gear.equipped[item.slot as GearSlot] = id;
  return { ok: true, save: next };
}

export function upgradeCost(save: SaveData, id: string): number | null {
  const level = upgradeLevel(save, id);
  return getGear(id).upgradeCosts[level] ?? null;
}

export function upgradeGear(save: SaveData, id: string): TxResult {
  if (!save.gear.owned.includes(id)) return fail('尚未擁有此裝備');
  const cost = upgradeCost(save, id);
  if (cost === null) return fail('已達最高等級');
  if (save.player.coins < cost) return fail('金幣不足');
  const next = clone(save);
  next.player.coins -= cost;
  next.gear.upgrades[id] = upgradeLevel(save, id) + 1;
  // Upgrading also tops up durability to the new maximum.
  delete next.gear.durability[id];
  next.stats.upgrades += 1;
  next.stats.coinsSpent += cost;
  return { ok: true, save: next };
}

export function repairCost(save: SaveData, id: string): number {
  const max = maxDurability(id, upgradeLevel(save, id));
  if (max === 0) return 0;
  const missing = max - durabilityOf(save, id);
  return Math.ceil((missing / max) * Math.max(getGear(id).price * 0.12, 30));
}

export function repairGear(save: SaveData, id: string): TxResult {
  const cost = repairCost(save, id);
  if (cost <= 0) return fail('不需要維修');
  if (save.player.coins < cost) return fail('金幣不足');
  const next = clone(save);
  next.player.coins -= cost;
  delete next.gear.durability[id];
  next.stats.coinsSpent += cost;
  return { ok: true, save: next };
}

/** Wears the equipped rod, reel and line in proportion to how hard the fight was. */
export function wearGear(save: SaveData, load: number): SaveData {
  const next = clone(save);
  for (const slot of ['rod', 'reel', 'line'] as const) {
    const id = next.gear.equipped[slot];
    next.gear.durability[id] = Math.max(0, durabilityOf(next, id) - load);
  }
  return next;
}

export function buyTackle(save: SaveData, id: string): TxResult {
  const t = getTackle(id);
  if (save.player.level < t.unlockLevel) return fail(`需要等級 ${t.unlockLevel}`);
  if (save.player.coins < t.price) return fail('金幣不足');
  const distinct = Object.entries(save.tackle.counts).filter(([, n]) => n > 0).length;
  const has = (save.tackle.counts[id] ?? 0) > 0;
  if (!has && distinct >= computeLoadout(save).tackleSlots) return fail('工具箱釣組格已滿');
  const next = clone(save);
  next.player.coins -= t.price;
  next.tackle.counts[id] = (next.tackle.counts[id] ?? 0) + t.packSize;
  next.stats.coinsSpent += t.price;
  return { ok: true, save: next };
}

export function equipTackle(save: SaveData, id: string): TxResult {
  if ((save.tackle.counts[id] ?? 0) <= 0) return fail('沒有這個餌');
  const next = clone(save);
  next.tackle.equipped = id;
  return { ok: true, save: next };
}

/** Removes one unit. Lures survive normal use, so callers only pass `lost` when one is actually gone. */
export function consumeTackle(save: SaveData, id: string, lost: boolean): SaveData {
  const t = getTackle(id);
  if (t.kind === 'lure' && !lost) return save;
  const next = clone(save);
  next.tackle.counts[id] = Math.max(0, (next.tackle.counts[id] ?? 0) - 1);
  return next;
}

export function buyDiveCam(save: SaveData): TxResult {
  if (save.unlocks.diveCam) return fail('已擁有');
  if (save.player.level < DIVE_CAM_LEVEL) return fail(`需要等級 ${DIVE_CAM_LEVEL}`);
  if (save.player.coins < DIVE_CAM_PRICE) return fail('金幣不足');
  const next = clone(save);
  next.player.coins -= DIVE_CAM_PRICE;
  next.unlocks.diveCam = true;
  next.stats.coinsSpent += DIVE_CAM_PRICE;
  return { ok: true, save: next };
}

export const BOAT_SUMMON_FEE = 40;
