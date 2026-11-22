import { clamp, clamp01, smoothstep } from '@/core/math';
import type { TackleItem } from '@/data/gear';
import type { FishSpecies, TimeSlot, WeatherId } from '@/data/types';

export interface BiteContext {
  species: FishSpecies;
  tackle: TackleItem;
  baitDepth: number;
  distanceToBait: number;
  time: TimeSlot;
  weather: WeatherId;
  /** m/s the bait is being moved at. Lures need motion, natural bait prefers stillness. */
  retrieveSpeed: number;
  /** 0 = calm, 1 = fish was just scared. Decays over time. */
  alert: number;
  /** 0..1 of nearby disturbance (footsteps, engine, splashing). */
  noise: number;
  lineVisibility: number;
  weightKg: number;
}

export interface BiteFactors {
  tackle: number;
  depth: number;
  time: number;
  weather: number;
  action: number;
  alert: number;
  line: number;
  proximity: number;
  size: number;
}

/** Baseline probability, per second, of a fully-keen fish committing to the bait. */
export const BASE_BITE_RATE = 0.85;

export function tackleFactor(species: FishSpecies, tackle: TackleItem): number {
  const idx = species.preferred.indexOf(tackle.id);
  if (idx === 0) return 2.4 * tackle.attract;
  if (idx > 0) return 1.8 * tackle.attract;
  return 0.34 * tackle.attract;
}

export function depthFactor(species: FishSpecies, baitDepth: number): number {
  const [lo, hi] = species.depth;
  if (baitDepth >= lo && baitDepth <= hi) return 1;
  const off = baitDepth < lo ? lo - baitDepth : baitDepth - hi;
  const tolerance = 1.5 + (hi - lo) * 0.15;
  return clamp(1 - off / tolerance, 0, 1) ** 2;
}

export function timeFactor(species: FishSpecies, time: TimeSlot): number {
  return species.activeTimes.includes(time) ? 1.3 : 0.25;
}

export function weatherFactor(species: FishSpecies, weather: WeatherId): number {
  const general: Record<WeatherId, number> = { clear: 1, partly: 1.05, overcast: 1.1, drizzle: 1.15, storm: 0.8, mist: 1.05 };
  return general[weather] * (species.weatherBonus?.[weather] ?? 1);
}

export function actionFactor(tackle: TackleItem, retrieveSpeed: number): number {
  if (tackle.kind === 'lure') {
    // Lures do nothing when dead-sticked, and work best at a steady walking retrieve.
    if (retrieveSpeed < 0.15) return 0.08;
    return 0.6 + 0.8 * smoothstep(0.15, 0.9, retrieveSpeed) - 0.5 * smoothstep(2.6, 4.2, retrieveSpeed);
  }
  return 1 - 0.75 * smoothstep(0.1, 1.2, retrieveSpeed);
}

/** Big baits are ignored by tiny fish; tiny baits are less interesting to giants. */
export function sizeFactor(tackle: TackleItem, weightKg: number): number {
  const ratio = Math.log2(Math.max(weightKg, 0.01) / tackle.targetKg);
  if (ratio >= 0) return clamp(1 - ratio * 0.09, 0.4, 1);
  return clamp(1 + ratio * 0.17, 0.12, 1);
}

export function biteFactors(ctx: BiteContext): BiteFactors {
  const w = ctx.species.wariness;
  return {
    tackle: tackleFactor(ctx.species, ctx.tackle),
    depth: depthFactor(ctx.species, ctx.baitDepth),
    time: timeFactor(ctx.species, ctx.time),
    weather: weatherFactor(ctx.species, ctx.weather),
    action: actionFactor(ctx.tackle, ctx.retrieveSpeed),
    alert: (1 - clamp01(ctx.alert)) * (1 - clamp01(ctx.noise) * (0.3 + 0.65 * w)),
    line: 1 - ctx.lineVisibility * w * 0.75,
    proximity: 1 - smoothstep(0, 1, ctx.distanceToBait / sensingRadius(ctx.species, ctx.tackle)) * 0.85,
    size: sizeFactor(ctx.tackle, ctx.weightKg),
  };
}

/** Per-second hazard rate that a fish in range commits to biting. */
export function biteRate(ctx: BiteContext): number {
  const f = biteFactors(ctx);
  return BASE_BITE_RATE * f.tackle * f.depth * f.time * f.weather * f.action * f.alert * f.line * f.proximity * f.size;
}

/** Converts a hazard rate into a probability for a time step of dt seconds. */
export function biteProbability(rate: number, dt: number): number {
  return 1 - Math.exp(-rate * dt);
}

export function sensingRadius(species: FishSpecies, tackle: TackleItem): number {
  const predator = species.category === 'predator' || species.category === 'pelagic' ? 1.5 : 1;
  const scent = tackle.kind === 'bait' ? 15 : 18;
  return scent * predator * tackle.attract;
}

/** Strike window in seconds. Wary, small-mouthed fish spit the bait quickly. */
export function strikeWindow(species: FishSpecies, floatSensitivity: number): number {
  const base = 1.5 - species.wariness * 0.7;
  return clamp(base * floatSensitivity, 0.55, 2.2);
}
