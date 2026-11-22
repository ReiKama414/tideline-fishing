import { lerp, randRange, TAU, type Rng, type Vec3 } from '@/core/math';
import { FISH } from '@/data/fish';
import type { FishSpecies, Rarity, RegionId, TimeSlot, WeatherId } from '@/data/types';
import { setBehavior, stepAgent, type AgentEnv, type FishAgent } from './agent';

const RARITY_WEIGHT: Record<Rarity, number> = { common: 1, uncommon: 0.55, rare: 0.24, epic: 0.1, legendary: 0.035 };

export interface SpawnContext {
  region: RegionId;
  time: TimeSlot;
  weather: WeatherId;
  waterDepth: number;
}

export function spawnWeight(s: FishSpecies, c: SpawnContext): number {
  if (!s.regions.includes(c.region)) return 0;
  if (c.waterDepth < s.depth[0]) return 0;
  const active = s.activeTimes.includes(c.time) ? 1 : 0.12;
  const weather = s.weatherBonus?.[c.weather] ?? 1;
  return RARITY_WEIGHT[s.rarity] * active * weather;
}

export function pickSpecies(c: SpawnContext, rng: Rng): FishSpecies | null {
  let total = 0;
  const w = FISH.map((s) => {
    const v = spawnWeight(s, c);
    total += v;
    return v;
  });
  if (total <= 0) return null;
  let roll = rng() * total;
  for (let i = 0; i < FISH.length; i++) {
    roll -= w[i]!;
    if (roll <= 0) return FISH[i]!;
  }
  return null;
}

/** Most fish are small for their species; trophy sizes sit on a long tail. */
export function rollSize(s: FishSpecies, rng: Rng): { weightKg: number; lengthCm: number } {
  const t = Math.pow(rng(), 2.4);
  const weightKg = lerp(s.weightKg[0], s.weightKg[1], t);
  const lengthCm = lerp(s.lengthCm[0], s.lengthCm[1], Math.cbrt(t));
  return { weightKg: Math.round(weightKg * 100) / 100, lengthCm: Math.round(lengthCm * 10) / 10 };
}

export interface PopulationConfig {
  maxAgents: number;
  spawnRadius: [number, number];
  despawnRadius: number;
}

export class FishPopulation {
  agents: FishAgent[] = [];
  private nextId = 1;
  private nextSchool = 1;
  private spawnTimer = 0;
  private schools = new Map<number, FishAgent[]>();

  constructor(private rng: Rng, public config: PopulationConfig) {}

  spawnSchool(center: Vec3, sp: FishSpecies, env: AgentEnv, forcedDepth?: number): void {
    const count = Math.round(randRange(this.rng, sp.school[0], sp.school[1]));
    const schoolId = this.nextSchool++;
    const surface = env.surfaceY(center.x, center.z);
    const ground = env.groundY(center.x, center.z);
    const water = surface - ground;
    const lo = Math.min(sp.depth[0], water - 0.4);
    const hi = Math.min(sp.depth[1], water - 0.4);
    const depth = forcedDepth ?? randRange(this.rng, Math.max(lo, 0.3), Math.max(hi, 0.4));
    const members: FishAgent[] = [];
    for (let i = 0; i < count && this.agents.length < this.config.maxAgents; i++) {
      const size = rollSize(sp, this.rng);
      const a = this.rng() * TAU;
      const r = this.rng() * (1 + count * 0.25);
      const agent: FishAgent = {
        id: this.nextId++,
        species: sp,
        weightKg: size.weightKg,
        lengthCm: size.lengthCm,
        pos: { x: center.x + Math.cos(a) * r, y: surface - depth + randRange(this.rng, -0.3, 0.3), z: center.z + Math.sin(a) * r },
        vel: { x: Math.cos(a) * sp.speed * 0.3, y: 0, z: Math.sin(a) * sp.speed * 0.3 },
        state: count > 1 ? 'school' : 'cruise',
        stateTime: 0,
        schoolId,
        alert: 0,
        wanderAngle: a,
        cruiseDepth: surface - depth,
        decisionTimer: this.rng() * 2,
        taps: 0,
        phase: this.rng() * TAU,
        speed: 0,
      };
      this.agents.push(agent);
      members.push(agent);
    }
    if (members.length) this.schools.set(schoolId, members);
  }

  /** Attempts one spawn. Exposed so tests and the warm-up pass can fill the sea immediately. */
  trySpawn(focus: Vec3, ctx: (x: number, z: number) => Omit<SpawnContext, 'waterDepth'>, env: AgentEnv): boolean {
    if (this.agents.length >= this.config.maxAgents) return false;
    const [r0, r1] = this.config.spawnRadius;
    const a = this.rng() * TAU;
    const r = randRange(this.rng, r0, r1);
    const x = focus.x + Math.cos(a) * r;
    const z = focus.z + Math.sin(a) * r;
    const water = env.surfaceY(x, z) - env.groundY(x, z);
    if (water < 0.8) return false;
    const sp = pickSpecies({ ...ctx(x, z), waterDepth: water }, this.rng);
    if (!sp) return false;
    this.spawnSchool({ x, y: 0, z }, sp, env);
    return true;
  }

  remove(agent: FishAgent): void {
    const i = this.agents.indexOf(agent);
    if (i >= 0) this.agents.splice(i, 1);
    const school = this.schools.get(agent.schoolId);
    if (school) {
      const j = school.indexOf(agent);
      if (j >= 0) school.splice(j, 1);
      if (school.length === 0) this.schools.delete(agent.schoolId);
    }
  }

  find(id: number): FishAgent | undefined {
    return this.agents.find((a) => a.id === id);
  }

  /** Scares an entire school, used when a mate is hooked or the bait is yanked. */
  alarmSchool(agent: FishAgent): void {
    for (const m of this.schools.get(agent.schoolId) ?? []) {
      m.alert = 1;
      if (m !== agent && m.state !== 'hooked' && m.state !== 'leap' && m.state !== 'evade') setBehavior(m, 'evade');
    }
  }

  update(dt: number, focus: Vec3, ctx: (x: number, z: number) => Omit<SpawnContext, 'waterDepth'>, env: AgentEnv): void {
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0) {
      this.spawnTimer = 0.16;
      this.trySpawn(focus, ctx, env);
    }
    const limit = this.config.despawnRadius;
    for (let i = this.agents.length - 1; i >= 0; i--) {
      const a = this.agents[i]!;
      if (a.state === 'hooked') continue;
      if (Math.hypot(a.pos.x - focus.x, a.pos.z - focus.z) > limit) {
        this.remove(a);
        continue;
      }
      stepAgent(a, this.schools.get(a.schoolId) ?? [], env, dt, this.rng);
    }
  }

  clear(): void {
    this.agents.length = 0;
    this.schools.clear();
  }
}
