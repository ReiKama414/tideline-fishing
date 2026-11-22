import { getGear, GEAR_BY_ID, TACKLE_BY_ID, type GearSlot, type GearStats, type TackleItem } from '@/data/gear';
import type { FightGear } from '@/fishing/fight';
import type { SaveData } from '@/persistence/schema';

export const UPGRADE_STEP = 0.12;
/** A worn-out item keeps working, at reduced performance, until it is repaired. */
export const WORN_PENALTY = 0.65;

export interface Loadout extends GearStats {
  tackle: TackleItem | null;
  fightGear: FightGear;
}

export function upgradeLevel(save: SaveData, id: string): number {
  return save.gear.upgrades[id] ?? 0;
}

export function maxDurability(id: string, level: number): number {
  const base = GEAR_BY_ID.get(id)?.durability ?? 0;
  return Math.round(base * (1 + level * 0.15));
}

export function durabilityOf(save: SaveData, id: string): number {
  return save.gear.durability[id] ?? maxDurability(id, upgradeLevel(save, id));
}

function itemFactor(save: SaveData, slot: GearSlot): number {
  const id = save.gear.equipped[slot];
  const item = getGear(id);
  const up = 1 + upgradeLevel(save, id) * UPGRADE_STEP;
  const worn = item.durability !== undefined && durabilityOf(save, id) <= 0 ? WORN_PENALTY : 1;
  return up * worn;
}

export function computeLoadout(save: SaveData): Loadout {
  const eq = save.gear.equipped;
  const rod = getGear(eq.rod).stats;
  const reel = getGear(eq.reel).stats;
  const line = getGear(eq.line).stats;
  const hook = getGear(eq.hook).stats;
  const float = getGear(eq.float).stats;
  const box = getGear(eq.toolbox).stats;
  const kRod = itemFactor(save, 'rod');
  const kReel = itemFactor(save, 'reel');
  const kLine = itemFactor(save, 'line');
  const kHook = itemFactor(save, 'hook');
  const boxLevel = upgradeLevel(save, eq.toolbox);

  const stats: GearStats = {
    castDistance: (rod.castDistance ?? 30) * (1 + (kRod - 1) * 0.6),
    rodPowerKg: (rod.rodPowerKg ?? 5) * kRod,
    rodFlex: rod.rodFlex ?? 0.6,
    reelSpeed: (reel.reelSpeed ?? 2) * (1 + (kReel - 1) * 0.5),
    dragKg: (reel.dragKg ?? 3) * kReel,
    lineCapacity: (reel.lineCapacity ?? 100) * (1 + (kReel - 1) * 0.5),
    lineBreakKg: (line.lineBreakKg ?? 4) * kLine,
    lineVisibility: line.lineVisibility ?? 0.8,
    hookHold: (hook.hookHold ?? 0.8) * (1 + (kHook - 1) * 0.5),
    floatDepth: float.floatDepth ?? 1.5,
    floatSensitivity: float.floatSensitivity ?? 1,
    coolerSlots: (box.coolerSlots ?? 8) + boxLevel * 4,
    tackleSlots: (box.tackleSlots ?? 3) + boxLevel,
  };
  const tackle = TACKLE_BY_ID.get(save.tackle.equipped) ?? null;
  const fightGear: FightGear = {
    lineBreakKg: stats.lineBreakKg,
    dragMaxKg: stats.dragKg,
    reelSpeed: stats.reelSpeed,
    lineCapacity: stats.lineCapacity,
    rodPowerKg: stats.rodPowerKg,
    rodFlex: stats.rodFlex,
    hookHold: stats.hookHold,
  };
  return { ...stats, tackle, fightGear };
}

/** True when the rig has something to fish with. */
export function canCast(save: SaveData): boolean {
  const t = TACKLE_BY_ID.get(save.tackle.equipped);
  if (!t) return false;
  return (save.tackle.counts[t.id] ?? 0) > 0;
}
