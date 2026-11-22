import { clamp, randRange, TAU, type Rng, type Vec3 } from '@/core/math';
import type { FishSpecies } from '@/data/types';
import { addScaled, alignment, arrive, cohesion, flee, separation, seek, truncate, wander } from './steering';

export type FishBehavior = 'cruise' | 'school' | 'forage' | 'approach' | 'inspect' | 'nibble' | 'evade' | 'hooked' | 'leap';

export interface FishAgent {
  id: number;
  species: FishSpecies;
  weightKg: number;
  lengthCm: number;
  pos: Vec3;
  vel: Vec3;
  state: FishBehavior;
  stateTime: number;
  schoolId: number;
  alert: number;
  wanderAngle: number;
  cruiseDepth: number;
  decisionTimer: number;
  /** Mouthing taps left before this fish makes up its mind about the bait. */
  taps: number;
  /** Swim cycle phase, read by the renderer. */
  phase: number;
  speed: number;
}

/** Legal behaviour transitions; 'cruise' and 'school' are the two resting modes. */
export const BEHAVIOR_TRANSITIONS: Record<FishBehavior, readonly FishBehavior[]> = {
  cruise: ['forage', 'approach', 'evade', 'leap', 'school'],
  school: ['cruise', 'forage', 'approach', 'evade', 'leap'],
  forage: ['cruise', 'school', 'approach', 'evade'],
  approach: ['inspect', 'evade', 'cruise', 'school'],
  inspect: ['nibble', 'evade', 'cruise', 'school'],
  nibble: ['hooked', 'evade', 'cruise', 'school'],
  evade: ['cruise', 'school'],
  hooked: ['evade', 'cruise'],
  leap: ['cruise', 'school', 'evade'],
};

export function setBehavior(a: FishAgent, next: FishBehavior): void {
  if (a.state === next) return;
  if (!BEHAVIOR_TRANSITIONS[a.state].includes(next)) throw new Error(`illegal fish transition ${a.state} -> ${next}`);
  a.state = next;
  a.stateTime = 0;
}

export interface AgentEnv {
  groundY(x: number, z: number): number;
  surfaceY(x: number, z: number): number;
  bait: Vec3 | null;
  threats: readonly { pos: Vec3; radius: number }[];
  /** Decides whether this fish commits to the bait in this decision tick. */
  wantsBait(a: FishAgent, tick: number): boolean;
  onReachBait(a: FishAgent): void;
  /** The fish mouths the bait without taking it: the float twitches. */
  onTap(a: FishAgent): void;
}

const restMode = (a: FishAgent, neighbours: number): FishBehavior => (neighbours > 0 && a.species.school[1] > 1 ? 'school' : 'cruise');

function depthLimits(a: FishAgent, env: AgentEnv): { top: number; bottom: number } {
  const surface = env.surfaceY(a.pos.x, a.pos.z);
  const ground = env.groundY(a.pos.x, a.pos.z);
  const size = a.lengthCm / 100;
  return {
    top: surface - Math.max(a.species.depth[0] * 0.6, 0.35 + size * 0.15),
    bottom: Math.max(ground + 0.3 + size * 0.2, surface - a.species.depth[1]),
  };
}

/** Steering force that keeps a fish inside its depth band and away from the seabed ahead. */
function terrainAvoid(a: FishAgent, env: AgentEnv, out: Vec3): void {
  const lim = depthLimits(a, env);
  if (a.pos.y > lim.top) out.y -= (a.pos.y - lim.top) * 3;
  if (a.pos.y < lim.bottom) out.y += (lim.bottom - a.pos.y) * 4;

  const speed = Math.max(Math.hypot(a.vel.x, a.vel.z), 0.3);
  const look = 1.2 + speed * 1.8;
  const dx = a.vel.x / speed;
  const dz = a.vel.z / speed;
  const aheadGround = env.groundY(a.pos.x + dx * look, a.pos.z + dz * look);
  const clearance = a.pos.y - aheadGround;
  if (clearance < 1.2) {
    // Turn toward whichever side is deeper, as a fish following a reef edge would.
    const lx = a.pos.x - dz * look;
    const lz = a.pos.z + dx * look;
    const rx = a.pos.x + dz * look;
    const rz = a.pos.z - dx * look;
    const s = env.groundY(lx, lz) < env.groundY(rx, rz) ? 1 : -1;
    const k = (1.2 - clearance) * 2.4;
    out.x += -dz * s * k - dx * k * 0.8;
    out.z += dx * s * k - dz * k * 0.8;
    out.y += 0.6 * k;
  }
}

/** Launches a fish with exactly enough speed to clear the surface by a body length or so. */
export function startLeap(a: FishAgent, env: AgentEnv, rng: Rng): void {
  setBehavior(a, 'leap');
  const rise = env.surfaceY(a.pos.x, a.pos.z) - a.pos.y + 0.4 + (a.lengthCm / 100) * (0.5 + rng());
  a.vel.y = Math.sqrt(2 * 9.81 * Math.max(rise, 0.3));
  const h = Math.hypot(a.vel.x, a.vel.z) || 1;
  const push = Math.max(a.species.speed * 0.5, 1);
  a.vel.x = (a.vel.x / h) * push;
  a.vel.z = (a.vel.z / h) * push;
}

export function stepAgent(a: FishAgent, mates: readonly FishAgent[], env: AgentEnv, dt: number, rng: Rng): void {
  a.stateTime += dt;
  a.alert = Math.max(0, a.alert - dt * 0.05);
  a.decisionTimer -= dt;
  const sp = a.species;
  let maxSpeed = sp.speed * 0.42;
  const force: Vec3 = { x: 0, y: 0, z: 0 };

  // Threat response has priority over everything except being on the hook.
  if (a.state !== 'hooked' && a.state !== 'evade') {
    for (const t of env.threats) {
      const d = Math.hypot(t.pos.x - a.pos.x, t.pos.y - a.pos.y, t.pos.z - a.pos.z);
      if (d < t.radius) {
        a.alert = 1;
        if (a.state === 'nibble' || BEHAVIOR_TRANSITIONS[a.state].includes('evade')) setBehavior(a, 'evade');
        break;
      }
    }
  }

  switch (a.state) {
    case 'cruise':
    case 'school': {
      a.wanderAngle += randRange(rng, -1, 1) * dt * 2.2;
      addScaled(force, wander(a, a.wanderAngle, maxSpeed), 0.6);
      if (a.state === 'school') {
        addScaled(force, separation(a, mates, 0.7 + a.lengthCm / 80), 2.4);
        addScaled(force, alignment(a, mates), 0.9);
        addScaled(force, cohesion(a, mates), 0.35);
      }
      force.y += clamp(a.cruiseDepth - a.pos.y, -1, 1) * 0.4;
      // Fish that sense food drift toward its depth, which is how a school finds a suspended bait.
      if (env.bait && Math.hypot(env.bait.x - a.pos.x, env.bait.z - a.pos.z) < 22) force.y += clamp(env.bait.y - a.pos.y, -1, 1) * 0.25;
      if (a.decisionTimer <= 0) {
        a.decisionTimer = randRange(rng, 0.8, 1.6);
        const neighbours = mates.length - 1;
        if (env.bait && env.wantsBait(a, 1)) {
          setBehavior(a, 'approach');
        } else if (rng() < 0.08) {
          setBehavior(a, 'forage');
        } else if (rng() < 0.035 && sp.category !== 'reef' && env.surfaceY(a.pos.x, a.pos.z) - a.pos.y < 3) {
          startLeap(a, env, rng);
        } else {
          const want = restMode(a, neighbours);
          if (a.state !== want) setBehavior(a, want);
        }
      }
      break;
    }
    case 'forage': {
      // Nose down to the bottom, moving slowly and picking at the seabed.
      maxSpeed *= 0.55;
      a.wanderAngle += randRange(rng, -1, 1) * dt * 3.4;
      addScaled(force, wander(a, a.wanderAngle, maxSpeed), 0.7);
      const floor = env.groundY(a.pos.x, a.pos.z) + 0.6;
      force.y += clamp(floor - a.pos.y, -1.2, 1) * 0.6;
      if (a.decisionTimer <= 0) {
        a.decisionTimer = randRange(rng, 0.8, 1.4);
        if (env.bait && env.wantsBait(a, 1)) setBehavior(a, 'approach');
        else if (a.stateTime > 4 + rng() * 6) setBehavior(a, restMode(a, mates.length - 1));
      }
      break;
    }
    case 'approach': {
      if (!env.bait) {
        setBehavior(a, restMode(a, mates.length - 1));
        break;
      }
      maxSpeed = sp.speed * 0.75;
      addScaled(force, arrive(a, { x: env.bait.x, y: Math.max(env.bait.y, -3), z: env.bait.z }, maxSpeed, 2.2), 1.6);
      const d = Math.hypot(env.bait.x - a.pos.x, env.bait.z - a.pos.z);
      const reach = 2.2 + a.lengthCm / 120;
      if (d < reach) {
        setBehavior(a, 'inspect');
        // Wary fish take longer to commit, which is what makes them hard to read.
        a.taps = 1 + Math.round(rng() * 2 + sp.wariness * 2);
        a.decisionTimer = randRange(rng, 0.9, 1.7);
      } else if (a.stateTime > 22) {
        setBehavior(a, restMode(a, mates.length - 1));
      }
      break;
    }
    case 'inspect': {
      if (!env.bait) {
        setBehavior(a, restMode(a, mates.length - 1));
        break;
      }
      // Circle the bait, closing in as the fish gets surer of it.
      maxSpeed = sp.speed * 0.42;
      a.wanderAngle += dt * (1.1 + 0.6 / Math.max(a.lengthCm / 60, 0.5));
      const orbit = 0.7 + a.lengthCm / 130 + a.taps * 0.35;
      addScaled(force, arrive(a, { x: env.bait.x + Math.cos(a.wanderAngle) * orbit, y: env.bait.y, z: env.bait.z + Math.sin(a.wanderAngle) * orbit }, maxSpeed, 1.4), 1.8);
      if (a.decisionTimer <= 0) {
        a.decisionTimer = randRange(rng, 0.8, 1.6);
        a.taps -= 1;
        env.onTap(a);
        if (a.taps <= 0) {
          // Some fish turn away at the last moment.
          if (rng() < 0.9 - sp.wariness * 0.35) {
            setBehavior(a, 'nibble');
            env.onReachBait(a);
          } else {
            setBehavior(a, restMode(a, mates.length - 1));
          }
        }
      }
      break;
    }
    case 'nibble': {
      if (env.bait) addScaled(force, arrive(a, env.bait, sp.speed * 0.3, 1), 2);
      maxSpeed = sp.speed * 0.3;
      break;
    }
    case 'evade': {
      maxSpeed = sp.speed * 1.15;
      const threat = env.threats[0]?.pos ?? env.bait;
      if (threat) addScaled(force, flee(a, threat, maxSpeed), 1.2);
      else addScaled(force, seek(a, { x: a.pos.x + a.vel.x, y: a.cruiseDepth, z: a.pos.z + a.vel.z }, maxSpeed), 1);
      if (a.stateTime > 3.5) setBehavior(a, restMode(a, mates.length - 1));
      break;
    }
    case 'leap': {
      // Ballistic arc above the surface, handled below.
      break;
    }
    case 'hooked':
      return;
  }

  if (a.state === 'leap') {
    a.vel.y -= 9.81 * dt;
    a.pos.x += a.vel.x * dt;
    a.pos.y += a.vel.y * dt;
    a.pos.z += a.vel.z * dt;
    a.phase += dt * 14;
    if (a.vel.y < 0 && a.pos.y < env.surfaceY(a.pos.x, a.pos.z) - 0.4) setBehavior(a, 'cruise');
    return;
  }

  terrainAvoid(a, env, force);

  const maxForce = sp.speed * 1.4 + 0.8;
  truncate(force, maxForce);
  a.vel.x += force.x * dt;
  a.vel.y += force.y * dt;
  a.vel.z += force.z * dt;
  a.vel.y = clamp(a.vel.y, -maxSpeed * 0.55, maxSpeed * 0.55);
  truncate(a.vel, maxSpeed);
  // A little minimum speed keeps fish from stalling and spinning in place.
  const horiz = Math.hypot(a.vel.x, a.vel.z);
  if (horiz < 0.05) {
    a.vel.x += Math.cos(a.wanderAngle) * 0.1;
    a.vel.z += Math.sin(a.wanderAngle) * 0.1;
  }

  a.pos.x += a.vel.x * dt;
  a.pos.y += a.vel.y * dt;
  a.pos.z += a.vel.z * dt;

  // Hard guarantee on top of steering: never inside the seabed, never out of the water.
  const lim = depthLimits(a, env);
  const ground = env.groundY(a.pos.x, a.pos.z);
  const surface = env.surfaceY(a.pos.x, a.pos.z);
  a.pos.y = clamp(a.pos.y, ground + 0.15, Math.max(surface - 0.2, ground + 0.15));
  void lim;

  a.speed = Math.hypot(a.vel.x, a.vel.y, a.vel.z);
  a.phase = (a.phase + dt * (3 + a.speed * (7 / Math.max(a.lengthCm / 60, 0.6)))) % TAU;
}
