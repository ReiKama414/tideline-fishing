import { clamp, clamp01, type Rng, type Vec3 } from '@/core/math';
import type { FishSpecies } from '@/data/types';
import type { TackleItem } from '@/data/gear';
import { classifyLanding, planCast, restingBaitDepth, stepBait, type BaitBody, type CastPlan, type LandingKind } from './cast';
import { strikeWindow } from './bite';
import { createFight, fightTensionRatio, stepFight, type FightGear, type FightInput, type FightState } from './fight';

export type FishingState = 'IDLE' | 'AIMING' | 'CASTING' | 'BAIT_IN_WATER' | 'BITE' | 'HOOKED' | 'FIGHTING' | 'LANDED' | 'ESCAPED' | 'LINE_BROKEN';

/** Legal transitions, kept as data so the graph can be asserted in tests. */
export const TRANSITIONS: Record<FishingState, readonly FishingState[]> = {
  IDLE: ['AIMING'],
  AIMING: ['CASTING', 'IDLE'],
  CASTING: ['BAIT_IN_WATER', 'IDLE'],
  BAIT_IN_WATER: ['BITE', 'IDLE'],
  BITE: ['HOOKED', 'BAIT_IN_WATER', 'IDLE'],
  HOOKED: ['FIGHTING', 'ESCAPED'],
  FIGHTING: ['LANDED', 'ESCAPED', 'LINE_BROKEN'],
  LANDED: ['IDLE'],
  ESCAPED: ['IDLE'],
  LINE_BROKEN: ['IDLE'],
};

export interface RigInfo {
  castDistance: number;
  floatDepth: number;
  floatSensitivity: number;
  tackle: TackleItem | null;
  fightGear: FightGear;
}

export interface WaterQuery {
  groundY(x: number, z: number): number;
  surfaceY(x: number, z: number): number;
  /** Top of a solid structure (dock, hull) over this point, or null if there is none. */
  structureY(x: number, z: number): number | null;
  wind: { x: number; z: number };
}

export interface HookCandidate {
  species: FishSpecies;
  weightKg: number;
  lengthCm: number;
  agentId: number;
}

export type MachineEvent =
  | { type: 'state'; from: FishingState; to: FishingState }
  | { type: 'cast'; plan: CastPlan; charge: number }
  | { type: 'splash'; pos: Vec3; kind: LandingKind; distance: number }
  | { type: 'invalid-landing'; pos: Vec3; kind: LandingKind }
  | { type: 'bite'; candidate: HookCandidate }
  | { type: 'missed-bite'; candidate: HookCandidate; stolen: boolean }
  | { type: 'hookset'; quality: number }
  | { type: 'fight'; state: FightState }
  | { type: 'landed'; candidate: HookCandidate; fight: FightState }
  | { type: 'escaped'; candidate: HookCandidate; reason: 'spit' | 'hook' }
  | { type: 'broken'; candidate: HookCandidate; reason: 'line' | 'spool'; lostTackle: boolean }
  | { type: 'retrieved'; hadBait: boolean };

export const CHARGE_TIME = 1.4;
/** A click shorter than this is a click, not a cast. */
export const MIN_CAST_CHARGE = 0.1;
const HOOKSET_DELAY = 0.45;
const RESULT_HOLD = 2.2;
const RETRIEVE_DONE_DIST = 1.6;

export interface MachineInput {
  /** True on the frame the player wants to retrieve (reel held while bait in water). */
  reel: boolean;
  side: number;
  dragDelta: number;
  rodTip: Vec3;
}

export class FishingMachine {
  state: FishingState = 'IDLE';
  stateTime = 0;
  charge = 0;
  bait: BaitBody = { pos: { x: 0, y: 0, z: 0 }, vel: { x: 0, y: 0, z: 0 } };
  baitDepth = 0;
  retrieveSpeed = 0;
  castPlan: CastPlan | null = null;
  candidate: HookCandidate | null = null;
  fight: FightState | null = null;
  hookQuality = 0;
  strikeWindowSec = 0;
  private rig: RigInfo | null = null;
  private castStart: Vec3 = { x: 0, y: 0, z: 0 };
  private pendingEvents: MachineEvent[] = [];

  constructor(private rng: Rng) {}

  private emit(e: MachineEvent): void {
    this.pendingEvents.push(e);
  }

  /** Returns and clears events produced since the last call. */
  drainEvents(): MachineEvent[] {
    const out = this.pendingEvents;
    this.pendingEvents = [];
    return out;
  }

  private go(to: FishingState): void {
    if (!TRANSITIONS[this.state].includes(to)) throw new Error(`illegal fishing transition ${this.state} -> ${to}`);
    const from = this.state;
    this.state = to;
    this.stateTime = 0;
    this.emit({ type: 'state', from, to });
  }

  beginAim(): boolean {
    if (this.state !== 'IDLE') return false;
    this.charge = 0;
    this.go('AIMING');
    return true;
  }

  cancelAim(): void {
    if (this.state === 'AIMING') this.go('IDLE');
  }

  /** Called on button release. Direction comes from the view at the moment of release. */
  releaseCast(origin: Vec3, yaw: number, pitch: number, rig: RigInfo, wind?: { x: number; z: number }): CastPlan | null {
    if (this.state !== 'AIMING') return null;
    if (this.charge < MIN_CAST_CHARGE) {
      this.go('IDLE');
      return null;
    }
    this.rig = rig;
    const plan = planCast({ charge: this.charge, yaw, pitch, origin, maxDistance: rig.castDistance, wind });
    this.castPlan = plan;
    this.castStart = { ...origin };
    this.bait.pos = { ...origin };
    this.bait.vel = { ...plan.launch };
    this.go('CASTING');
    this.emit({ type: 'cast', plan, charge: this.charge });
    return plan;
  }

  /** AI calls this when a fish takes the bait. Returns false if the bait is not available. */
  registerBite(candidate: HookCandidate): boolean {
    if (this.state !== 'BAIT_IN_WATER' || !this.rig) return false;
    this.candidate = candidate;
    this.strikeWindowSec = strikeWindow(candidate.species, this.rig.floatSensitivity);
    this.go('BITE');
    this.emit({ type: 'bite', candidate });
    return true;
  }

  /** Player sets the hook. Earlier in the window means a better hook-up. */
  strike(): boolean {
    if (this.state === 'BITE') {
      this.hookQuality = clamp01(1 - (this.stateTime / this.strikeWindowSec) * 0.7);
      this.go('HOOKED');
      this.emit({ type: 'hookset', quality: this.hookQuality });
      return true;
    }
    return false;
  }

  /** Cuts the line while waiting, or clears a result screen. */
  acknowledge(): void {
    if (this.state === 'LANDED' || this.state === 'ESCAPED' || this.state === 'LINE_BROKEN') this.resetRig();
  }

  /** Forces the rig back to idle (changing region, boarding, opening the dive camera). */
  abort(): void {
    if (this.state === 'BAIT_IN_WATER' || this.state === 'CASTING') this.go('IDLE');
    else if (this.state === 'AIMING') this.go('IDLE');
    else if (this.state === 'BITE') {
      this.candidate = null;
      this.go('IDLE');
    }
  }

  /** Clears everything at once, for loading a save or leaving mid-fight. Not a gameplay transition. */
  forceReset(): void {
    const from = this.state;
    this.candidate = null;
    this.fight = null;
    this.castPlan = null;
    this.charge = 0;
    this.state = 'IDLE';
    this.stateTime = 0;
    if (from !== 'IDLE') this.emit({ type: 'state', from, to: 'IDLE' });
  }

  private resetRig(): void {
    this.candidate = null;
    this.fight = null;
    this.castPlan = null;
    this.go('IDLE');
  }

  get tensionRatio(): number {
    return this.fight ? fightTensionRatio(this.fight) : 0;
  }

  update(dt: number, input: MachineInput, world: WaterQuery): void {
    this.stateTime += dt;
    switch (this.state) {
      case 'AIMING':
        this.charge = clamp01(this.charge + dt / CHARGE_TIME);
        break;
      case 'CASTING':
        this.updateCasting(dt, world);
        break;
      case 'BAIT_IN_WATER':
        this.updateBait(dt, input, world);
        break;
      case 'BITE':
        this.updateBite(dt, world);
        break;
      case 'HOOKED':
        if (this.stateTime >= HOOKSET_DELAY) this.startFight(world, input);
        break;
      case 'FIGHTING':
        this.updateFight(dt, input);
        break;
      case 'LANDED':
        break;
      case 'ESCAPED':
      case 'LINE_BROKEN':
        if (this.stateTime >= RESULT_HOLD) this.resetRig();
        break;
      default:
        break;
    }
  }

  private updateCasting(dt: number, world: WaterQuery): void {
    stepBait(this.bait, dt, world.wind);
    const { x, z } = this.bait.pos;
    const surface = world.surfaceY(x, z);
    const ground = world.groundY(x, z);
    const structure = world.structureY(x, z);
    const floor = Math.max(surface, ground, structure ?? -Infinity);
    if (this.bait.pos.y > floor) return;
    const kind = classifyLanding(ground, surface, structure);
    const distance = Math.hypot(x - this.castStart.x, z - this.castStart.z);
    this.bait.pos.y = floor;
    if (kind === 'water') {
      const depth = surface - ground;
      const lure = this.rig?.tackle?.kind === 'lure' ? this.rig.tackle.runDepth : undefined;
      this.baitDepth = restingBaitDepth(depth, this.rig?.floatDepth ?? 1, lure);
      this.bait.vel = { x: 0, y: 0, z: 0 };
      this.go('BAIT_IN_WATER');
      this.emit({ type: 'splash', pos: { ...this.bait.pos }, kind, distance });
    } else {
      this.emit({ type: 'invalid-landing', pos: { ...this.bait.pos }, kind });
      this.go('IDLE');
    }
  }

  private updateBait(dt: number, input: MachineInput, world: WaterQuery): void {
    const b = this.bait.pos;
    const tip = input.rodTip;
    const dx = tip.x - b.x;
    const dz = tip.z - b.z;
    const dist = Math.hypot(dx, dz);
    const speed = input.reel ? this.rig?.fightGear.reelSpeed ?? 2 : 0;
    this.retrieveSpeed = speed;
    if (input.reel && dist > 0.01) {
      b.x += (dx / dist) * speed * dt;
      b.z += (dz / dist) * speed * dt;
    }
    const surface = world.surfaceY(b.x, b.z);
    const ground = world.groundY(b.x, b.z);
    b.y = surface;
    const depth = surface - ground;
    const lure = this.rig?.tackle?.kind === 'lure' ? this.rig.tackle.runDepth : undefined;
    this.baitDepth = restingBaitDepth(depth, this.rig?.floatDepth ?? 1, lure);
    // Line comes in over a dock edge or the gunwale, so the bait is home once it gets there.
    if (dist < RETRIEVE_DONE_DIST || depth < 0.1 || world.structureY(b.x, b.z) !== null) {
      this.emit({ type: 'retrieved', hadBait: true });
      this.go('IDLE');
    }
  }

  private updateBite(dt: number, world: WaterQuery): void {
    const b = this.bait.pos;
    // The float is dragged under and held there.
    b.y = world.surfaceY(b.x, b.z) - Math.min(this.stateTime * 3, 0.55);
    if (this.stateTime > this.strikeWindowSec) {
      const c = this.candidate;
      this.candidate = null;
      // Wary fish often leave with the bait.
      const stolen = c ? this.rng() < 0.3 + c.species.wariness * 0.4 : false;
      if (c) this.emit({ type: 'missed-bite', candidate: c, stolen });
      this.go('BAIT_IN_WATER');
    }
    void dt;
  }

  private startFight(world: WaterQuery, input: MachineInput): void {
    const c = this.candidate;
    if (!c || !this.rig) {
      this.go('ESCAPED');
      return;
    }
    // A very late strike can pull the hook free before the fight starts.
    if (this.hookQuality < 0.45 && this.rng() < 0.45 - this.hookQuality) {
      this.emit({ type: 'escaped', candidate: c, reason: 'spit' });
      this.go('ESCAPED');
      return;
    }
    const b = this.bait.pos;
    const lineOut = Math.hypot(input.rodTip.x - b.x, input.rodTip.z - b.z);
    const maxDepth = Math.max(world.surfaceY(b.x, b.z) - world.groundY(b.x, b.z) - 0.4, 0.5);
    this.fight = createFight(c.species, c.weightKg, this.rig.fightGear, Math.max(lineOut, 4), this.baitDepth, maxDepth, this.hookQuality, this.rng);
    this.go('FIGHTING');
  }

  private updateFight(dt: number, input: MachineInput): void {
    const f = this.fight;
    if (!f) return;
    const fi: FightInput = { reel: input.reel, side: clamp(input.side, -1, 1), dragDelta: input.dragDelta };
    stepFight(f, fi, dt, this.rng);
    this.emit({ type: 'fight', state: f });
    if (!f.outcome || !this.candidate) return;
    const c = this.candidate;
    if (f.outcome === 'landed') {
      this.emit({ type: 'landed', candidate: c, fight: f });
      this.go('LANDED');
    } else if (f.outcome === 'escaped') {
      this.emit({ type: 'escaped', candidate: c, reason: 'hook' });
      this.go('ESCAPED');
    } else {
      this.emit({ type: 'broken', candidate: c, reason: f.outcome === 'spooled' ? 'spool' : 'line', lostTackle: true });
      this.go('LINE_BROKEN');
    }
  }
}
