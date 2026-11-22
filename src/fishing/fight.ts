import { clamp, clamp01, lerp, type Rng } from '@/core/math';
import type { FightStyle, FishSpecies } from '@/data/types';

export interface FightGear {
  lineBreakKg: number;
  dragMaxKg: number;
  reelSpeed: number;
  lineCapacity: number;
  rodPowerKg: number;
  rodFlex: number;
  hookHold: number;
}

export interface FightInput {
  reel: boolean;
  /** -1 rod swung left, +1 right. */
  side: number;
  /** Change drag setting per second, -1..1. */
  dragDelta: number;
}

export type FightPhase = 'run' | 'hold' | 'shake' | 'dive' | 'jump' | 'tired';
export type FightOutcome = 'landed' | 'escaped' | 'broken' | 'spooled' | null;
export type FightEvent = 'jump' | 'splash' | 'surge' | 'drag-slip' | 'shake';

export interface FightState {
  species: FishSpecies;
  weightKg: number;
  gear: FightGear;
  strengthKg: number;
  staminaScale: number;
  stamina: number;
  lineOut: number;
  tension: number;
  phase: FightPhase;
  phaseTime: number;
  /** Fish lateral heading, -1 left .. +1 right, relative to the rod. */
  fishSide: number;
  fishDepth: number;
  maxDepth: number;
  dragSetting: number;
  hookHold: number;
  overload: number;
  slackTime: number;
  elapsed: number;
  jumps: number;
  outcome: FightOutcome;
  slipping: boolean;
  events: FightEvent[];
}

export const LAND_DISTANCE = 3;
const LAND_STAMINA = 0.3;

/** Peak pull of a fresh fish in kilograms of line tension. */
export function fishPullKg(species: FishSpecies, weightKg: number): number {
  return species.strength * (1.2 + 1.35 * Math.pow(weightKg, 0.62));
}

export function createFight(species: FishSpecies, weightKg: number, gear: FightGear, lineOut: number, fishDepth: number, maxDepth: number, hookQuality: number, rng: Rng): FightState {
  const state: FightState = {
    species,
    weightKg,
    gear,
    strengthKg: fishPullKg(species, weightKg),
    staminaScale: species.stamina * (1 + Math.log(1 + weightKg) * 0.3),
    stamina: 1,
    lineOut,
    tension: 0.3,
    phase: 'run',
    phaseTime: 2 + rng() * 2,
    fishSide: rng() < 0.5 ? -1 : 1,
    fishDepth,
    maxDepth,
    dragSetting: 0.6,
    hookHold: clamp01(0.55 + 0.45 * hookQuality) * gear.hookHold,
    overload: 0,
    slackTime: 0,
    elapsed: 0,
    jumps: 0,
    outcome: null,
    slipping: false,
    events: [],
  };
  return state;
}

interface PhaseSpec {
  pull: number;
  speed: number;
}

const PHASE: Record<FightPhase, PhaseSpec> = {
  run: { pull: 1.05, speed: 1 },
  dive: { pull: 1.15, speed: 0.75 },
  shake: { pull: 0.8, speed: 0.15 },
  hold: { pull: 0.55, speed: 0.1 },
  jump: { pull: 0.9, speed: 0.4 },
  tired: { pull: 0.28, speed: 0 },
};

/** Phase weights by style. Big-game species behave clearly differently from panfish. */
const STYLE_WEIGHTS: Record<FightStyle, Partial<Record<FightPhase, number>>> = {
  darter: { run: 3, shake: 3, hold: 2 },
  bulldog: { dive: 4, shake: 2, hold: 3 },
  runner: { run: 6, hold: 2, shake: 1 },
  sounder: { dive: 7, hold: 3 },
  leaper: { run: 3, jump: 5, shake: 2, hold: 1 },
};

function nextPhase(s: FightState, rng: Rng): void {
  if (s.stamina < 0.14) {
    s.phase = 'tired';
    s.phaseTime = 2 + rng() * 2;
    return;
  }
  const w = STYLE_WEIGHTS[s.species.fight];
  // As stamina falls, the fish spends more time resting between efforts.
  const rest = (1 - s.stamina) * 5;
  const entries = (Object.entries(w) as [FightPhase, number][]).map(([p, v]) => [p, p === 'hold' ? v + rest : v] as [FightPhase, number]);
  const total = entries.reduce((a, [, v]) => a + v, 0);
  let roll = rng() * total;
  let chosen: FightPhase = 'hold';
  for (const [p, v] of entries) {
    roll -= v;
    if (roll <= 0) {
      chosen = p;
      break;
    }
  }
  s.phase = chosen;
  s.phaseTime = chosen === 'jump' ? 1.5 : chosen === 'hold' ? 1.4 + rng() * 2 : 1.6 + rng() * 2.6;
  if (chosen === 'run' || chosen === 'dive') {
    s.events.push('surge');
    if (rng() < 0.6) s.fishSide = -s.fishSide;
  }
  if (chosen === 'jump') {
    s.jumps += 1;
    s.events.push('jump');
  }
  if (chosen === 'shake') s.events.push('shake');
}

/** Advances the fight by dt. Pure with respect to everything except the state object and rng. */
export function stepFight(s: FightState, input: FightInput, dt: number, rng: Rng): FightState {
  s.events.length = 0;
  if (s.outcome) return s;
  s.elapsed += dt;
  s.phaseTime -= dt;
  s.dragSetting = clamp(s.dragSetting + input.dragDelta * dt * 0.4, 0.15, 1);
  if (s.phaseTime <= 0) nextPhase(s, rng);

  const g = s.gear;
  const spec = PHASE[s.phase];
  const vigor = 0.3 + 0.7 * s.stamina;
  const jitter = s.phase === 'shake' ? 0.35 * Math.sin(s.elapsed * 19) : 0.07 * Math.sin(s.elapsed * 7.3);
  const pull = s.strengthKg * spec.pull * vigor * (1 + jitter);
  const fishSpeed = s.species.speed * spec.speed * vigor;
  const drag = g.dragMaxKg * s.dragSetting;

  // Winding against a moving fish loads the line far beyond what the fish alone produces.
  const winding = input.reel ? 1 : 0;
  const reelLoad = winding * (s.strengthKg * 0.3 * (0.25 + fishSpeed / Math.max(s.species.speed, 0.1)) + 0.15);
  // Side pressure: leaning the rod opposite the fish's heading steers it and spares the line.
  const sideMatch = clamp(-input.side * s.fishSide, -1, 1);
  const sideLoad = sideMatch < 0 ? -sideMatch * pull * 0.14 : 0;
  // With the reel idle, line only tightens as far as the fish is actually pulling on it.
  // Bowing to a jumping fish (no winding) drops the load the same way.
  const idleFactor = input.reel || (s.phase !== 'tired' && s.phase !== 'jump') ? 1 : 0.35;
  const target = (pull + reelLoad + sideLoad) * idleFactor;

  let tension = target;
  const slip = target > drag;
  s.slipping = slip;
  if (slip) {
    // Drag protects the line, unless the angler keeps cranking through the slip.
    tension = drag + (target - drag) * (input.reel ? 0.8 : 0.22);
    if (rng() < dt * 6) s.events.push('drag-slip');
  }
  // A softer rod spreads out shock loads.
  const response = lerp(14, 5, clamp01(g.rodFlex));
  s.tension += (tension - s.tension) * (1 - Math.exp(-response * dt));

  // Line flow: fish takes line through the drag; the reel only gains line when drag holds.
  const slipSpeed = slip ? fishSpeed * 0.75 + ((target - drag) / Math.max(s.strengthKg, 0.1)) * 3.2 : 0;
  const gain = !slip && input.reel ? g.reelSpeed * (0.55 + 0.45 * (1 - spec.speed)) : 0;
  s.lineOut += (slipSpeed - gain) * dt;
  if (s.lineOut < LAND_DISTANCE && s.stamina > LAND_STAMINA) {
    // The fish sees the boat or shore and bolts.
    s.lineOut = LAND_DISTANCE;
    if (s.phase === 'hold' || s.phase === 'tired') {
      s.phase = s.species.fight === 'sounder' ? 'dive' : 'run';
      s.phaseTime = 2;
      s.events.push('surge');
    }
  }

  // Fish depth response.
  // Runs and head-shakes happen near the top, where the angler can see them.
  const surfaceRunner = s.species.fight !== 'sounder' && s.species.fight !== 'bulldog';
  const depthTarget = s.phase === 'dive' ? s.maxDepth
    : s.phase === 'jump' ? 0
    : s.phase === 'tired' ? 0.5
    : s.phase === 'shake' ? 0.3
    : s.phase === 'run' && surfaceRunner ? 0.7
    : s.fishDepth;
  s.fishDepth += clamp(depthTarget - s.fishDepth, -fishSpeed * dt - 1.6 * dt, fishSpeed * dt + 0.6 * dt);
  if (input.reel && !slip) s.fishDepth = Math.max(s.fishDepth - g.reelSpeed * 0.3 * dt, 0.3);

  // Stamina: real pressure tires a fish, especially with correct side pressure.
  const pressure = clamp(s.tension / Math.max(s.strengthKg, 0.1), 0, 1.25);
  const sideBonus = 1 + 0.75 * Math.max(sideMatch, 0) - 0.4 * Math.max(-sideMatch, 0);
  const drain = (0.04 * pressure * sideBonus) / s.staminaScale;
  const recover = pressure < 0.15 ? 0.03 : 0;
  s.stamina = clamp01(s.stamina - drain * dt + recover * dt);

  const ratio = s.tension / g.lineBreakKg;

  // Jumps: a tight line during the leap tears the hook out or snaps the line.
  if (s.phase === 'jump') {
    if (input.reel || ratio > 0.55) {
      s.hookHold -= (0.24 + ratio * 0.28) * dt;
      s.tension += s.strengthKg * 0.8 * dt;
    }
    if (rng() < dt * 2) s.events.push('splash');
  }

  // Winding through a surge tears at the hook hold no matter how strong the tackle is.
  if (input.reel && spec.speed >= 0.15 && s.phase !== 'jump') {
    s.hookHold -= 0.07 * vigor * (0.5 + spec.speed) * dt;
  }

  // Slack line lets the hook fall out. Slack is judged against this fish, not the line rating.
  if (s.tension < s.strengthKg * 0.12 && s.phase !== 'jump') {
    s.slackTime += dt;
    if (s.slackTime > 1.6) s.hookHold -= 0.5 * dt;
  } else {
    s.slackTime = Math.max(0, s.slackTime - dt * 2);
  }

  // Sustained heavy load slowly widens the hook hole.
  if (ratio > 0.72) s.hookHold -= (ratio - 0.72) * 0.22 * dt;

  // Overload accumulates beyond the rated breaking strain and can be recovered from.
  if (ratio >= 1) {
    s.overload += dt * (1 + (ratio - 1) * 3) * (1.25 - g.rodFlex * 0.6);
  } else {
    s.overload = Math.max(0, s.overload - dt * 0.6);
  }

  if (s.overload > 0.55) s.outcome = 'broken';
  else if (s.lineOut >= g.lineCapacity) s.outcome = 'spooled';
  else if (s.hookHold <= 0) s.outcome = 'escaped';
  else if (s.lineOut <= LAND_DISTANCE && s.stamina <= LAND_STAMINA) s.outcome = 'landed';
  return s;
}

export function fightTensionRatio(s: FightState): number {
  return s.tension / s.gear.lineBreakKg;
}

export function rodLoad(s: FightState): number {
  return clamp(s.tension / s.gear.rodPowerKg, 0, 1.4);
}
