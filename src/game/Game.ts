import { angleDiff, clamp, damp, dist2d, hash2, mulberry32, type Rng, type Vec3 } from '@/core/math';
import { EventBus } from '@/core/events';
import { FERRY_FEE, NPCS } from '@/data/npcs';
import { regionAt, getRegion, REGIONS } from '@/data/regions';
import type { RegionId, WeatherId } from '@/data/types';
import { BOAT_SUMMON_FEE, consumeTackle, fishValue, wearGear } from '@/economy/economy';
import { canCast, computeLoadout, type Loadout } from '@/equipment/loadout';
import { biteProbability, biteRate, sensingRadius } from '@/fishing/bite';
import { classifyLanding, planCast } from '@/fishing/cast';
import { FishingMachine, type MachineEvent, type RigInfo, type WaterQuery } from '@/fishing/machine';
import { setBehavior, type AgentEnv, type FishAgent } from '@/fishai/agent';
import { FishPopulation, pickSpecies } from '@/fishai/population';
import { waveHeight, waveSlope } from '@/ocean/gerstner';
import { clampPitch, emptyInput, endFrame, type InputState } from '@/player/input';
import { writeSave } from '@/persistence/db';
import type { CaughtFish, SaveData } from '@/persistence/schema';
import { applyEvent, catchXp, recordCatch, type GameEvent, type Notice } from '@/progression/progression';
import { blendWeather, computeEnv, timeSlot, weatherAt, WEATHERS, type Env, type WeatherParams } from '@/weather/environment';
import { boatForward, boatLocalToWorld, createBoat, stepBoat, type BoatState } from '@/world/boat';
import { computeLayout, DOCK_DECK_Y, DOCK_SEGMENT, dockDeckAt, dockEnd, scatterProps, type Layout, type PropTable } from '@/world/layout';
import { PhysicsWorld } from '@/world/physics';
import { HALF, HeightGrid } from '@/world/terrain';
import { newHaunt, stepHaunt, type HauntState } from './haunting';
import { hud, useUi, type CatchCard, type PlayerMode } from './store';

export type SfxName =
  | 'cast-whoosh' | 'splash-small' | 'splash-big' | 'bite' | 'hookset' | 'line-snap' | 'fish-jump' | 'catch-chime' | 'escape'
  | 'nibble' | 'danger' | 'surge' | 'ghost-step' | 'ghost-whisper' | 'ghost-scare' | 'ghost-gone' | 'level-up' | 'quest' | 'ui-click' | 'ui-buy' | 'ui-sell' | 'ui-deny' | 'photo' | 'engine-start' | 'dive-in';

export interface GameEvents {
  sfx: { name: SfxName; gain?: number };
  ripple: { x: number; z: number; strength: number };
  splash: { x: number; y: number; z: number; size: number };
  regionChanged: { id: RegionId };
}

export const EYE_HEIGHT = 1.62;
const HOUR_PER_SECOND = 1 / 120;
const AUTOSAVE_SECONDS = 30;
const DIVE_RANGE = 45;
const WORLD_LIMIT = HALF - 60;
/** Boat-local positions for the driver and for a standing angler (x, y, z toward stern). */
const DRIVER_SEAT = { x: 0.05, y: 0.34, z: 1.05 };
const STAND_SPOT = { x: 0, y: 0.34, z: -1.15 };

export interface Player {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  vx: number;
  vz: number;
  vy: number;
  speed: number;
  grounded: boolean;
  bobPhase: number;
  mode: PlayerMode;
  /** 0 standing, 1 fully crouched; eased, so the view sinks smoothly. */
  crouch: number;
}

export interface HookedView {
  agent: FishAgent;
  jumpT: number;
  jumpDur: number;
  dirX: number;
  dirZ: number;
}

export class Game {
  readonly grid: HeightGrid;
  readonly layout: Layout;
  readonly props: PropTable;
  readonly physics: PhysicsWorld;
  readonly bus = new EventBus<GameEvents>();
  readonly input: InputState = emptyInput();
  readonly machine: FishingMachine;
  readonly population: FishPopulation;
  readonly foamPoints: { x: number; z: number; r: number }[] = [];
  readonly boat: BoatState;
  readonly player: Player = { x: 0, y: 0, z: 0, yaw: 0, pitch: -0.04, vx: 0, vz: 0, vy: 0, speed: 0, grounded: true, bobPhase: 0, mode: 'walk', crouch: 0 };
  boatY = 0;
  boatPitch = 0;
  boatRoll = 0;
  time = 0;
  hour = 17.6;
  day = 1;
  env: Env;
  weather: WeatherParams = WEATHERS.clear;
  weatherId: WeatherId = 'clear';
  rodTip: Vec3 = { x: 0, y: 3, z: 0 };
  hooked: HookedView | null = null;
  /** Fish held up for the player after landing. */
  showcase: CaughtFish | null = null;
  diveOrigin = { x: 0, z: 0 };
  diveYaw = 0;
  divePitch = -0.2;
  camera = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 };
  aimPoint = { x: 0, z: 0, valid: false, visible: false };
  threats: { pos: Vec3; radius: number }[] = [];
  paused = true;
  /** Camera impulse, 0..1, decaying. Read by the renderer. */
  shake = 0;
  /** Eases toward 1 while fighting, for the slight zoom. */
  focus = 0;
  /** Game speed multiplier: drops briefly for a jump. */
  slowmo = 1;
  /** Float twitch, 0..1, decaying. */
  baitTap = 0;
  /** Set by the renderer: where the landed fish's mouth is, so the line can end there. */
  lineEnd: Vec3 | null = null;
  /** World point a landed fish rises from, and seconds since. */
  landFrom: Vec3 = { x: 0, y: 0, z: 0 };
  landTime = 0;
  /** The thing on the dock. */
  haunt: HauntState = newHaunt();
  hauntPos: Vec3 = { x: 0, y: 0, z: 0 };
  hauntYaw = 0;
  /** True while the rod is put away. */
  rodStowed = false;
  /** Patches of fish feeding at the surface. */
  boils: { x: number; z: number; until: number; next: number }[] = [];
  npcs: { x: number; z: number }[] = [];

  private rng: Rng;
  private loadout: Loadout;
  private region: RegionId = 'azure';
  private regionTimer = 0;
  private autosaveTimer = AUTOSAVE_SECONDS;
  private promptTimer = 0;
  private boatMeters = 0;
  private lastMachineState = 'IDLE';
  private agentEnv: AgentEnv;
  private baitAI: Vec3 = { x: 0, y: 0, z: 0 };
  private rippleTimer = 0;
  private dirty = false;
  private water: WaterQuery;
  private castReleased = false;
  private wasPrimary = false;
  private jumpAccum = 0;
  private fightStart = 0;

  constructor(save: SaveData, grid: HeightGrid, seed = (Date.now() & 0xffff) + 1) {
    this.rng = mulberry32(seed);
    this.grid = grid;
    this.layout = computeLayout(grid);
    const scattered = scatterProps(grid, this.layout);
    this.props = scattered.props;
    this.npcs = this.layout.npcs;
    const people = this.layout.npcs.map((n) => ({ x: n.x, y: n.y, z: n.z, radius: 0.34, height: 1.8 }));
    this.physics = new PhysicsWorld(grid, this.layout, [...scattered.colliders, ...people]);
    this.machine = new FishingMachine(this.rng);
    this.population = new FishPopulation(this.rng, { maxAgents: 110, spawnRadius: [12, 70], despawnRadius: 130 });
    this.loadout = computeLoadout(save);
    this.env = computeEnv(this.hour, this.weather);

    for (const d of this.layout.docks) {
      for (let i = 0; i <= d.segments; i++) {
        for (const s of [-1, 1]) this.foamPoints.push({ x: d.x + d.dirX * i * 4 - d.dirZ * 1.4 * s, z: d.z + d.dirZ * i * 4 + d.dirX * 1.4 * s, r: 0.5 });
      }
    }
    for (const list of ['rock_a', 'rock_b', 'rock_c', 'rock_d']) {
      for (const p of this.props[list] ?? []) {
        if (p.y > -2.5 && p.y + p.scale * 0.6 > -0.3 && p.y < 2.5) this.foamPoints.push({ x: p.x, z: p.z, r: p.scale * 1.1 });
      }
    }

    const moor = this.layout.boatMooring;
    const w = save.world;
    const hasBoatPos = Number.isFinite(save.boat.x) && Number.isFinite(save.boat.z);
    this.boat = createBoat(hasBoatPos ? save.boat.x : moor.x, hasBoatPos ? save.boat.z : moor.z, hasBoatPos ? save.boat.yaw : moor.yaw);

    this.water = {
      groundY: (x, z) => this.grid.sample(x, z),
      surfaceY: (x, z) => this.surfaceY(x, z),
      structureY: (x, z) => this.structureY(x, z),
      wind: { x: 0, z: 0 },
    };

    this.agentEnv = {
      groundY: (x, z) => this.grid.sample(x, z),
      surfaceY: () => 0,
      bait: null,
      threats: this.threats,
      wantsBait: (a, tick) => this.wantsBait(a, tick),
      onReachBait: (a) => this.onReachBait(a),
      onTap: () => this.onBaitTap(),
    };

    this.hour = w.hour;
    this.day = w.day;
    this.region = w.region;
    if (Number.isFinite(w.x) && Number.isFinite(w.z)) {
      this.player.x = w.x;
      this.player.y = w.y;
      this.player.z = w.z;
      this.player.yaw = w.yaw;
      this.physics.placePlayer(w.x, w.y, w.z);
      if (w.onBoat) this.setMode('stand');
    } else {
      this.teleport(w.region);
    }
    this.syncWeather(true);
    useUi.getState().set({ region: this.region, mode: this.player.mode, fishing: 'IDLE', weather: this.weatherId });
  }

  get save(): SaveData {
    return useUi.getState().save;
  }

  private commit(next: SaveData): void {
    useUi.getState().setSave(next);
    this.loadout = computeLoadout(next);
    this.dirty = true;
  }

  /** Called when gear changes from a menu, so the next cast uses the new numbers. */
  refreshLoadout(): void {
    this.loadout = computeLoadout(this.save);
    this.dirty = true;
  }

  private notify(notices: Notice[]): void {
    const ui = useUi.getState();
    for (const n of notices) {
      ui.toast({ kind: n.kind, title: n.title, detail: n.detail });
      if (n.kind === 'level') this.sfx('level-up');
      if (n.kind === 'quest' || n.kind === 'achievement' || n.kind === 'daily') this.sfx('quest');
    }
  }

  fire(ev: GameEvent): void {
    const out = applyEvent(this.save, ev);
    this.commit(out.save);
    this.notify(out.notices);
  }

  sfx(name: SfxName, gain?: number): void {
    this.bus.emit('sfx', { name, gain });
  }

  /** Water surface at a point including waves, matching the shader. */
  surfaceY(x: number, z: number): number {
    const depth = Math.max(-this.grid.sample(x, z), 0);
    return waveHeight(x, z, this.time, this.env.waveScale, depth);
  }

  /** Top of a dock or the boat at a point. Bait cannot land on or pass through these. */
  structureY(x: number, z: number): number | null {
    const deck = dockDeckAt(this.layout, x, z);
    if (deck !== null) return deck;
    const b = this.boat;
    const dx = x - b.x;
    const dz = z - b.z;
    const c = Math.cos(b.yaw);
    const s = Math.sin(b.yaw);
    const right = dx * c - dz * s;
    const aft = dx * s + dz * c;
    return Math.abs(right) < 1.15 && Math.abs(aft) < 3.2 ? this.boatY + 0.9 : null;
  }

  /** True if a dock, hull or land stands between the camera and this point on the water. */
  sightBlocked(x: number, z: number): boolean {
    const c = this.camera;
    for (let t = 0.3; t < 1; t += 0.1) {
      const px = c.x + (x - c.x) * t;
      const pz = c.z + (z - c.z) * t;
      const height = c.y * (1 - t);
      // Docks carry crates and barrels, so they block sight well above the planks.
      const solid = this.structureY(px, pz);
      if ((solid !== null && height < solid + 1.1) || height < this.grid.sample(px, pz)) return true;
    }
    return false;
  }

  // ---------- modes and travel ----------

  private setMode(mode: PlayerMode): void {
    this.player.mode = mode;
    useUi.getState().set({ mode });
  }

  teleport(id: RegionId): void {
    const s = this.layout.spawns[id];
    this.machine.forceReset();
    this.clearHooked();
    this.pendingCard = null;
    this.showcase = null;
    this.player.x = s.x;
    this.player.y = s.y;
    this.player.z = s.z;
    this.player.yaw = s.yaw;
    this.player.pitch = -0.04;
    this.player.vy = 0;
    this.physics.placePlayer(s.x, s.y + 0.02, s.z);
    this.setMode('walk');
    this.region = id;
    this.population.clear();
    this.boils.length = 0;
    this.haunt = newHaunt();
    useUi.getState().set({ region: id });
    this.showRegionBanner(id);
    this.markVisited(id);
    this.bus.emit('regionChanged', { id });
  }

  /** Replaces the running world state with a save, used by new game and JSON import. */
  loadSave(save: SaveData): void {
    useUi.getState().setSave(save);
    this.loadout = computeLoadout(save);
    this.machine.forceReset();
    this.clearHooked();
    this.showcase = null;
    this.pendingCard = null;
    useUi.getState().set({ catchCard: null });
    const moor = this.layout.boatMooring;
    const hasBoat = Number.isFinite(save.boat.x) && Number.isFinite(save.boat.z);
    this.boat.x = hasBoat ? save.boat.x : moor.x;
    this.boat.z = hasBoat ? save.boat.z : moor.z;
    this.boat.yaw = hasBoat ? save.boat.yaw : moor.yaw;
    this.boat.speed = 0;
    this.boat.engineOn = false;
    const w = save.world;
    this.hour = w.hour;
    this.day = w.day;
    if (Number.isFinite(w.x) && Number.isFinite(w.z)) {
      const p = this.player;
      p.x = w.x;
      p.y = w.y;
      p.z = w.z;
      p.yaw = w.yaw;
      this.physics.placePlayer(w.x, w.y, w.z);
      this.region = w.region;
      this.setMode(w.onBoat ? 'stand' : 'walk');
      useUi.getState().set({ region: w.region });
      this.bus.emit('regionChanged', { id: w.region });
    } else {
      this.teleport(w.region);
    }
    this.syncWeather(true);
  }

  /** Pays the ferryman and crosses. Also what the chart's travel button does. */
  ferryTo(id: RegionId): boolean {
    const s = this.save;
    if (s.player.coins < FERRY_FEE) {
      useUi.getState().toast({ kind: 'warn', title: `渡船要 ${FERRY_FEE} 金幣` });
      this.sfx('ui-deny');
      return false;
    }
    const next = structuredClone(s);
    next.player.coins -= FERRY_FEE;
    next.stats.coinsSpent += FERRY_FEE;
    this.commit(next);
    useUi.getState().set({ fadeKey: Date.now() });
    this.sfx('engine-start', 0.6);
    this.teleport(id);
    return true;
  }

  private nearestNpc(): { id: string; dist: number } | null {
    const p = this.player;
    let best: { id: string; dist: number } | null = null;
    for (const n of this.layout.npcs) {
      if (n.id === 'guide_moon' && this.env.night > 0.5) continue;
      const d = dist2d(p.x, p.z, n.x, n.z);
      if (d < 3.4 && (!best || d < best.dist)) best = { id: n.id, dist: d };
    }
    return best;
  }

  nearShop(): boolean {
    return dist2d(this.player.x, this.player.z, this.layout.shop.x, this.layout.shop.z) < 8 && this.player.mode === 'walk';
  }

  /** Quick travel to the shop front, from the shop menu. */
  travelToShop(): void {
    const az = this.layout.docks.find((d) => d.region === 'azure')!;
    this.teleport('azure');
    const p = this.player;
    p.x = this.layout.shop.x;
    p.z = this.layout.shop.z;
    p.y = DOCK_DECK_Y + 0.05;
    // Face the shop counter.
    p.yaw = Math.atan2(az.dirZ, -az.dirX);
    this.physics.placePlayer(p.x, p.y, p.z);
  }

  private showRegionBanner(id: RegionId): void {
    const r = getRegion(id);
    useUi.getState().set({ banner: { title: r.nameZh, subtitle: r.nameEn, key: Date.now() } });
  }

  private markVisited(id: RegionId): void {
    if (!this.save.stats.regionsVisited.includes(id)) this.fire({ type: 'visited', region: id });
  }

  summonBoat(): boolean {
    const s = this.save;
    if (s.player.coins < BOAT_SUMMON_FEE) return false;
    let best = this.layout.docks[0]!;
    let bd = Infinity;
    for (const d of this.layout.docks) {
      const e = dockEnd(d);
      const dd = dist2d(e.x, e.z, this.player.x, this.player.z);
      if (dd < bd) {
        bd = dd;
        best = d;
      }
    }
    const end = dockEnd(best);
    const sx = -best.dirZ;
    const sz = best.dirX;
    for (const side of [1, -1]) {
      const x = end.x + sx * side * 6.5 - best.dirX * 8;
      const z = end.z + sz * side * 6.5 - best.dirZ * 8;
      if (!this.physics.boatBlocked(x, z, 0)) {
        this.boat.x = x;
        this.boat.z = z;
        this.boat.yaw = Math.atan2(best.dirX, best.dirZ);
        this.boat.speed = 0;
        this.boat.engineOn = false;
        const next = structuredClone(s);
        next.player.coins -= BOAT_SUMMON_FEE;
        next.stats.coinsSpent += BOAT_SUMMON_FEE;
        this.commit(next);
        return true;
      }
    }
    return false;
  }

  /** Whether the player can step off the boat here, and where. */
  private disembarkPoint(): { x: number; y: number; z: number } | null {
    for (const d of this.layout.docks) {
      const len = d.segments * 4;
      const px = this.boat.x - d.x;
      const pz = this.boat.z - d.z;
      const t = clamp(px * d.dirX + pz * d.dirZ, 0, len);
      const qx = d.x + d.dirX * t;
      const qz = d.z + d.dirZ * t;
      if (dist2d(qx, qz, this.boat.x, this.boat.z) < 9) return { x: qx, y: DOCK_DECK_Y + 0.02, z: qz };
    }
    const f = boatForward(this.boat.yaw);
    for (let d = 3; d < 14; d += 1) {
      const x = this.boat.x + f.x * d;
      const z = this.boat.z + f.z * d;
      const h = this.grid.sample(x, z);
      if (h > 0.1) return { x, y: h + 0.02, z };
    }
    return null;
  }

  private tryInteract(): void {
    const p = this.player;
    const st = this.machine.state;
    if (st !== 'IDLE') return;
    if (p.mode === 'walk') {
      const person = this.nearestNpc();
      if (person) {
        useUi.getState().set({ dialog: person.id });
        this.sfx('ui-click');
        return;
      }
      if (dist2d(p.x, p.z, this.boat.x, this.boat.z) < 8) {
        this.setMode('drive');
        p.yaw = this.boat.yaw;
        p.pitch = -0.05;
        this.boat.engineOn = true;
        this.sfx('engine-start');
        return;
      }
      if (dist2d(p.x, p.z, this.layout.shop.x, this.layout.shop.z) < 6) {
        useUi.getState().set({ dialog: 'shop' });
      }
      return;
    }
    if (p.mode === 'drive' || p.mode === 'stand') {
      const out = this.disembarkPoint();
      if (!out) {
        useUi.getState().toast({ kind: 'warn', title: '請先靠近碼頭或岸邊' });
        return;
      }
      this.boat.engineOn = false;
      p.x = out.x;
      p.y = out.y;
      p.z = out.z;
      this.physics.placePlayer(out.x, out.y, out.z);
      this.setMode('walk');
    }
  }

  private toggleStand(): void {
    const p = this.player;
    if (this.machine.state !== 'IDLE') return;
    if (p.mode === 'drive') {
      if (Math.abs(this.boat.speed) > 1.2) {
        useUi.getState().toast({ kind: 'warn', title: '先把船停下來' });
        return;
      }
      this.boat.engineOn = false;
      this.setMode('stand');
    } else if (p.mode === 'stand') {
      this.boat.engineOn = true;
      this.sfx('engine-start');
      this.setMode('drive');
    }
  }

  private toggleDive(): void {
    const p = this.player;
    if (p.mode === 'dive') {
      this.setMode(this.diveReturn);
      return;
    }
    if (!this.save.unlocks.diveCam) {
      useUi.getState().toast({ kind: 'warn', title: '需要潛水攝影機', detail: '可在釣具店購買' });
      return;
    }
    if (this.machine.state !== 'IDLE') {
      useUi.getState().toast({ kind: 'warn', title: '收線後才能使用攝影機' });
      return;
    }
    if (p.mode === 'drive') return;
    this.diveReturn = p.mode;
    const f = boatForward(p.yaw);
    let x = p.x;
    let z = p.z;
    for (let d = 0; d < 24; d += 1) {
      x = p.x + f.x * d;
      z = p.z + f.z * d;
      if (this.grid.sample(x, z) < -2) break;
    }
    if (this.grid.sample(x, z) > -1.2) {
      useUi.getState().toast({ kind: 'warn', title: '這裡水太淺' });
      return;
    }
    this.diveOrigin = { x, z };
    this.camera.x = x;
    this.camera.z = z;
    this.camera.y = -1.4;
    this.diveYaw = p.yaw;
    this.divePitch = -0.15;
    this.sfx('dive-in');
    this.setMode('dive');
  }

  private diveReturn: PlayerMode = 'walk';

  private takePhoto(): void {
    if (this.player.mode !== 'dive') return;
    this.sfx('photo');
    const c = this.camera;
    const fx = -Math.sin(c.yaw) * Math.cos(c.pitch);
    const fy = Math.sin(c.pitch);
    const fz = -Math.cos(c.yaw) * Math.cos(c.pitch);
    let best: FishAgent | null = null;
    let bestScore = 0;
    for (const a of this.population.agents) {
      const dx = a.pos.x - c.x;
      const dy = a.pos.y - c.y;
      const dz = a.pos.z - c.z;
      const d = Math.hypot(dx, dy, dz);
      if (d > 20 || d < 0.2) continue;
      const dot = (dx * fx + dy * fy + dz * fz) / d;
      if (dot < 0.86) continue;
      const score = dot / (1 + d * 0.1);
      if (score > bestScore) {
        bestScore = score;
        best = a;
      }
    }
    if (!best) {
      useUi.getState().toast({ kind: 'info', title: '畫面裡沒有魚' });
      return;
    }
    const id = best.species.id;
    const next = structuredClone(this.save);
    const entry = next.dex[id];
    if (entry) entry.sighted = true;
    else next.dex[id] = { count: 0, released: 0, bestWeightKg: 0, bestLengthCm: 0, firstCaughtAt: 0, sighted: true };
    this.commit(next);
    useUi.getState().toast({ kind: 'info', title: `已拍攝：${best.species.nameZh}`, detail: best.species.nameEn });
    this.fire({ type: 'photo', speciesId: id });
  }

  // ---------- fish decisions ----------

  private wantsBait(a: FishAgent, tick: number): boolean {
    const st = this.machine.state;
    if (st !== 'BAIT_IN_WATER') return false;
    const tackle = this.loadout.tackle;
    if (!tackle) return false;
    const bait = this.baitAI;
    const d = Math.hypot(a.pos.x - bait.x, a.pos.y - bait.y, a.pos.z - bait.z);
    if (d > sensingRadius(a.species, tackle)) return false;
    const rate = biteRate({
      species: a.species,
      tackle,
      baitDepth: this.machine.baitDepth,
      distanceToBait: d,
      time: this.env.slot,
      weather: this.weatherId,
      retrieveSpeed: this.machine.retrieveSpeed,
      alert: a.alert,
      noise: this.noiseLevel(),
      lineVisibility: this.loadout.lineVisibility,
      weightKg: a.weightKg,
    });
    return this.rng() < biteProbability(rate, tick);
  }

  private noiseLevel(): number {
    const p = this.player;
    if (p.mode === 'drive' || this.boat.engineOn) return 1;
    return clamp(p.speed / 6, 0, 1) * 0.6 * (1 - p.crouch * 0.7);
  }

  private onReachBait(a: FishAgent): void {
    const ok = this.machine.registerBite({ species: a.species, weightKg: a.weightKg, lengthCm: a.lengthCm, agentId: a.id });
    if (!ok) setBehavior(a, 'evade');
  }

  private onBaitTap(): void {
    if (this.machine.state !== 'BAIT_IN_WATER') return;
    const b = this.machine.bait.pos;
    this.baitTap = 1;
    hud.nibbleAt = this.time;
    this.bus.emit('ripple', { x: b.x, z: b.z, strength: 0.34 });
    this.sfx('nibble');
    this.vibrate(12);
  }

  /** Phone haptics; silently unavailable elsewhere. */
  private vibrate(ms: number): void {
    if (useUi.getState().touch && typeof navigator !== 'undefined') navigator.vibrate?.(ms);
  }

  private kick(amount: number): void {
    this.shake = Math.max(this.shake, amount);
  }

  private clearHooked(): void {
    if (this.hooked) {
      this.population.remove(this.hooked.agent);
      this.hooked = null;
    }
  }

  private handleMachineEvent(e: MachineEvent): void {
    const ui = useUi.getState();
    switch (e.type) {
      case 'state':
        ui.set({ fishing: e.to });
        break;
      case 'cast':
        this.sfx('cast-whoosh', 0.5 + e.charge * 0.5);
        break;
      case 'splash': {
        this.bus.emit('ripple', { x: e.pos.x, z: e.pos.z, strength: 1 });
        this.bus.emit('splash', { x: e.pos.x, y: 0, z: e.pos.z, size: 0.5 });
        this.sfx('splash-small');
        ui.toast({ kind: 'info', title: `落水 ${e.distance.toFixed(1)} 公尺` });
        this.fire({ type: 'cast', meters: e.distance });
        // A splash close to fish scares them for a moment.
        this.threats.push({ pos: { x: e.pos.x, y: -1, z: e.pos.z }, radius: 3.2 });
        break;
      }
      case 'invalid-landing':
        ui.toast({ kind: 'warn', title: e.kind === 'structure' ? '落在碼頭或船上，請拋遠一點' : e.kind === 'land' ? '落在陸地上，請換個方向' : '水太淺，釣不到魚' });
        break;
      case 'bite': {
        this.sfx('bite');
        this.kick(0.3);
        this.vibrate(45);
        const b = this.machine.bait.pos;
        this.bus.emit('ripple', { x: b.x, z: b.z, strength: 1 });
        this.bus.emit('splash', { x: b.x, y: 0, z: b.z, size: 0.3 });
        break;
      }
      case 'missed-bite': {
        const a = this.population.find(e.candidate.agentId);
        if (a) {
          if (a.state === 'nibble') setBehavior(a, 'evade');
          this.population.alarmSchool(a);
        }
        const next = structuredClone(this.save);
        next.stats.missedBites += 1;
        if (e.stolen && this.loadout.tackle?.kind === 'bait') {
          this.commit(consumeTackle(next, this.loadout.tackle.id, false));
          ui.toast({ kind: 'warn', title: '魚餌被偷吃了' });
        } else {
          this.commit(next);
          ui.toast({ kind: 'info', title: '沒有打中，魚跑了' });
        }
        break;
      }
      case 'hookset': {
        this.sfx('hookset');
        const m = this.machine;
        const a = m.candidate ? this.population.find(m.candidate.agentId) : undefined;
        if (a) {
          this.population.alarmSchool(a);
          setBehavior(a, 'hooked');
          const dx = a.pos.x - this.rodTip.x;
          const dz = a.pos.z - this.rodTip.z;
          const l = Math.hypot(dx, dz) || 1;
          this.hooked = { agent: a, jumpT: 0, jumpDur: 0, dirX: dx / l, dirZ: dz / l };
        }
        const t = this.loadout.tackle;
        if (t) this.commit(consumeTackle(this.save, t.id, false));
        this.fightStart = this.time;
        this.jumpAccum = 0;
        this.kick(1);
        this.vibrate(120);
        if (a) {
          // The strike rips the water open where the fish was.
          this.bus.emit('splash', { x: a.pos.x, y: 0, z: a.pos.z, size: 0.7 + a.lengthCm / 220 });
          this.bus.emit('ripple', { x: a.pos.x, z: a.pos.z, strength: 1.4 });
          this.sfx('splash-big', 0.8);
        }
        break;
      }
      case 'fight': {
        const f = e.state;
        for (const ev of f.events) {
          if (ev === 'jump') this.beginJump();
          if (ev === 'surge') {
            this.kick(0.55);
            this.sfx('surge');
            this.vibrate(60);
          }
          if (ev === 'shake') this.kick(0.35);
          if (ev === 'splash' && this.hooked) {
            const p = this.hooked.agent.pos;
            this.bus.emit('splash', { x: p.x, y: 0, z: p.z, size: 0.35 });
          }
        }
        break;
      }
      case 'landed':
        this.onLanded(e.candidate.species.id, e.candidate.weightKg, e.candidate.lengthCm, e.fight.jumps, e.fight.tension);
        break;
      case 'escaped':
        this.sfx('escape');
        ui.toast({ kind: 'warn', title: e.reason === 'spit' ? '沒有鉤牢，魚吐鉤了' : '脫鉤了' });
        this.onFightEnded('escape');
        break;
      case 'broken': {
        this.sfx('line-snap');
        this.kick(1);
        this.vibrate(200);
        ui.toast({ kind: 'warn', title: e.reason === 'spool' ? '線被魚拉光了' : '魚線斷了' });
        this.onFightEnded('break');
        break;
      }
      case 'retrieved':
        break;
    }
  }

  private onFightEnded(kind: 'escape' | 'break'): void {
    const next = structuredClone(this.save);
    if (kind === 'break') {
      next.stats.lineBreaks += 1;
      const t = this.loadout.tackle;
      this.commit(wearGear(t?.kind === 'lure' ? consumeTackle(next, t.id, true) : next, 6));
    } else {
      next.stats.escapes += 1;
      this.commit(wearGear(next, 1));
    }
    if (this.hooked) {
      const a = this.hooked.agent;
      this.hooked = null;
      setBehavior(a, 'evade');
      a.pos.y = Math.min(a.pos.y, -0.5);
      a.alert = 1;
    }
    if (!canCast(this.save)) useUi.getState().toast({ kind: 'warn', title: '這個餌用完了', detail: '請到裝備頁更換' });
  }

  private onLanded(speciesId: string, weightKg: number, lengthCm: number, jumps: number, tension: number): void {
    this.sfx('splash-big');
    const fish: CaughtFish = { uid: `${Date.now().toString(36)}-${Math.floor(this.rng() * 1e6).toString(36)}`, speciesId, weightKg, lengthCm, regionId: this.region, caughtAt: Date.now() };
    const a = this.hooked?.agent;
    this.landFrom = a ? { x: a.pos.x, y: 0, z: a.pos.z } : { ...this.machine.bait.pos };
    this.bus.emit('splash', { x: this.landFrom.x, y: 0, z: this.landFrom.z, size: 0.9 + lengthCm / 180 });
    this.bus.emit('ripple', { x: this.landFrom.x, z: this.landFrom.z, strength: 1.5 });
    this.kick(0.5);
    this.clearHooked();
    this.showcase = fish;
    this.landTime = 0;
    this.pendingJumps = jumps;
    const dex = this.save.dex[speciesId];
    const load = 1 + (tension / Math.max(this.loadout.lineBreakKg, 0.1)) * 3;
    this.commit(wearGear(this.save, load));
    this.pendingCard = {
      fish,
      value: fishValue(speciesId, weightKg),
      xp: catchXp(speciesId, weightKg),
      isNew: !dex || dex.count === 0,
      isRecord: !!dex && dex.count > 0 && weightKg > dex.bestWeightKg,
      fightSeconds: this.time - this.fightStart,
      coolerFull: this.save.cooler.length >= this.loadout.coolerSlots,
    };
  }

  private pendingCard: CatchCard | null = null;
  private wakeTimer = 0;

  private pendingJumps = 0;

  /** Player dismisses the catch card. Writes dex, cooler and quest progress in one step. */
  resolveCatch(release: boolean): void {
    const card = useUi.getState().catchCard;
    if (!card) return;
    const out = recordCatch(this.save, card.fish, { time: this.env.slot, weather: this.weatherId, jumps: this.pendingJumps, released: release, coolerSlots: this.loadout.coolerSlots });
    this.commit(out.save);
    this.notify(out.notices);
    if (!release && card.coolerFull) useUi.getState().toast({ kind: 'warn', title: '保冷箱已滿，魚放回海裡了' });
    if (release) this.sfx('splash-small');
    useUi.getState().set({ catchCard: null });
    this.showcase = null;
    this.machine.acknowledge();
    void this.saveNow();
  }

  private beginJump(): void {
    if (!this.hooked) return;
    const h = this.hooked;
    h.jumpT = 0;
    h.jumpDur = 1.35;
    this.jumpAccum += 1;
    this.sfx('fish-jump');
    this.kick(0.8);
    this.vibrate(90);
    if (!this.save.settings.reducedMotion) this.slowmo = 0.42;
    this.bus.emit('splash', { x: h.agent.pos.x, y: 0, z: h.agent.pos.z, size: 0.9 + h.agent.lengthCm / 200 });
    this.bus.emit('ripple', { x: h.agent.pos.x, z: h.agent.pos.z, strength: 1.3 });
  }

  /** Places the hooked fish in the world from the abstract fight state. */
  private updateHookedFish(dt: number): void {
    const f = this.machine.fight;
    const h = this.hooked;
    if (!f || !h) return;
    const a = h.agent;
    const swing = f.fishSide * 0.55;
    const c = Math.cos(swing * Math.min(1, f.lineOut / 30));
    const s = Math.sin(swing * Math.min(1, f.lineOut / 30));
    const dx = h.dirX * c - h.dirZ * s;
    const dz = h.dirX * s + h.dirZ * c;
    const horiz = Math.sqrt(Math.max(f.lineOut * f.lineOut - f.fishDepth * f.fishDepth, 1));
    const tx = this.rodTip.x + dx * horiz;
    const tz = this.rodTip.z + dz * horiz;
    let ty = -f.fishDepth;
    const ground = this.grid.sample(tx, tz);
    ty = Math.max(ty, ground + 0.3);
    if (h.jumpDur > 0) {
      h.jumpT += dt;
      const u = h.jumpT / h.jumpDur;
      if (u >= 1) {
        h.jumpDur = 0;
        this.bus.emit('splash', { x: a.pos.x, y: 0, z: a.pos.z, size: 1.2 + a.lengthCm / 160 });
        this.bus.emit('ripple', { x: a.pos.x, z: a.pos.z, strength: 1.5 });
        this.sfx('splash-big');
      } else {
        const height = 0.8 + Math.min(a.lengthCm / 110, 2.6);
        ty = 4 * height * u * (1 - u) - 0.2;
      }
    }
    const k = 1 - Math.exp(-dt * 6);
    const px = a.pos.x;
    const pz = a.pos.z;
    const py = a.pos.y;
    a.pos.x += (tx - a.pos.x) * k;
    a.pos.z += (tz - a.pos.z) * k;
    a.pos.y += (ty - a.pos.y) * (h.jumpDur > 0 ? 1 : k);
    a.vel.x = (a.pos.x - px) / Math.max(dt, 1e-3);
    a.vel.y = (a.pos.y - py) / Math.max(dt, 1e-3);
    a.vel.z = (a.pos.z - pz) / Math.max(dt, 1e-3);
    a.phase += dt * (6 + 10 * f.stamina);
    if (h.jumpDur > 0) {
      // Fish clear the water sideways on to the rod, so show the whole length of the leap.
      const side = f.fishSide >= 0 ? 1 : -1;
      a.vel.x = -dz * side * 3;
      a.vel.z = dx * side * 3;
      a.phase += dt * 16;
    }
    this.machine.bait.pos.x = a.pos.x;
    this.machine.bait.pos.z = a.pos.z;
    this.machine.bait.pos.y = a.pos.y;
    this.rippleTimer -= dt;
    const speed = Math.hypot(a.vel.x, a.vel.z);
    if (a.pos.y > -1.3 && this.rippleTimer <= 0) {
      // Close to the top a running fish throws a line of spray, and a thrashing one boils the water.
      const thrash = f.phase === 'shake' || f.phase === 'tired';
      this.rippleTimer = thrash ? 0.2 : Math.max(0.12, 0.5 - speed * 0.08);
      const size = (0.16 + a.lengthCm / 420) * (thrash ? 1.5 : Math.min(speed / 3, 1.2));
      if (size > 0.05) this.bus.emit('splash', { x: a.pos.x, y: 0, z: a.pos.z, size });
      this.bus.emit('ripple', { x: a.pos.x, z: a.pos.z, strength: thrash ? 0.8 : 0.55 });
      if (thrash && this.rng() < 0.25) this.sfx('splash-small');
    }
    // Keep the fight in view: the head turns with the fish, and the mouse can still look around.
    const p = this.player;
    const bearing = Math.atan2(-(a.pos.x - p.x), -(a.pos.z - p.z));
    p.yaw += angleDiff(p.yaw, bearing) * (1 - Math.exp(-dt * 2.2));
    const dist = Math.max(Math.hypot(a.pos.x - p.x, a.pos.z - p.z), 3);
    p.pitch = damp(p.pitch, Math.atan2(a.pos.y - (p.y + 1.6), dist) * 0.85, 2.2, dt);
  }

  // ---------- per-frame ----------

  private syncWeather(instant: boolean): void {
    const s = this.save.world;
    const id = s.freeMode ? s.freeWeather : weatherAt(this.day, this.hour);
    if (id !== this.weatherId) {
      this.weatherId = id;
      useUi.getState().set({ weather: id });
    }
    this.weather = instant ? WEATHERS[id] : blendWeather(this.weather, WEATHERS[id], 0.01);
  }

  private updateClock(dt: number): void {
    if (!this.save.world.freeMode) {
      this.hour += dt * HOUR_PER_SECOND;
      if (this.hour >= 24) {
        this.hour -= 24;
        this.day += 1;
      }
    } else {
      this.hour = this.save.world.hour;
    }
    this.syncWeather(false);
    this.env = computeEnv(this.hour, this.weather);
    const dread = this.haunt.level;
    if (dread > 0.01) {
      // The sea goes flat, the wind dies and the air thickens as it gets closer.
      const e = this.env;
      e.waveScale *= 1 - dread * 0.75;
      e.wind *= 1 - dread * 0.9;
      e.fogDensity += dread * dread * 0.012;
      e.fogColor = [e.fogColor[0] * (1 - dread * 0.7), e.fogColor[1] * (1 - dread * 0.45), e.fogColor[2] * (1 - dread * 0.5)];
      e.ambIntensity *= 1 - dread * 0.35;
    }
    hud.hour = this.hour;
    hud.day = this.day;
  }

  private updateStance(dt: number): void {
    const p = this.player;
    const i = this.input;
    p.crouch = damp(p.crouch, i.crouch && p.mode === 'walk' ? 1 : 0, 9, dt);
    if (i.toggleStow && this.machine.state === 'IDLE') {
      this.rodStowed = !this.rodStowed;
      this.sfx('ui-click');
    }
  }

  private updateLook(dt: number): void {
    const p = this.player;
    const i = this.input;
    const sens = this.save.settings.mouseSensitivity;
    const turn = i.turn * 1.9 * sens * dt;
    const tilt = i.turnY * 1.1 * sens * dt;
    if (p.mode === 'dive') {
      this.diveYaw -= i.lookX + turn;
      this.divePitch = clampPitch(this.divePitch - i.lookY - tilt);
    } else {
      p.yaw -= i.lookX + turn;
      p.pitch = clampPitch(p.pitch - i.lookY - tilt);
    }
  }

  private updateWalk(dt: number): void {
    const p = this.player;
    const i = this.input;
    const fishing = this.machine.state !== 'IDLE';
    const mx = fishing ? 0 : i.moveX;
    const my = fishing ? 0 : i.moveY;
    const len = Math.hypot(mx, my);
    const speed = (i.run && !i.crouch ? 5.6 : 3.1) * (1 - p.crouch * 0.55);
    const s = Math.sin(p.yaw);
    const c = Math.cos(p.yaw);
    // Forward is (-sin, -cos) and right is (cos, -sin) for this yaw convention.
    const wx = len > 0 ? ((-s * my + c * mx) / Math.max(len, 1)) * speed : 0;
    const wz = len > 0 ? ((-c * my - s * mx) / Math.max(len, 1)) * speed : 0;
    const accel = len > 0 ? 10 : 14;
    p.vx = damp(p.vx, wx, accel, dt);
    p.vz = damp(p.vz, wz, accel, dt);
    p.vy = p.grounded ? -1.2 : Math.max(p.vy - 18 * dt, -30);
    if (i.strike && !fishing && p.grounded && p.crouch < 0.3) {
      p.vy = 5.4;
      p.grounded = false;
    }
    const r = this.physics.movePlayer(p.vx * dt, p.vy * dt, p.vz * dt);
    p.speed = Math.hypot(p.vx, p.vz);
    p.x = r.x;
    p.y = r.y;
    p.z = r.z;
    p.grounded = r.grounded;
    if (p.grounded) p.bobPhase += p.speed * dt * 2.4;
    // Nothing should lead here, but a stale save or a bad step must not leave the player drowned.
    if (p.y < -1.4) {
      this.teleport(this.region);
      useUi.getState().toast({ kind: 'info', title: '回到碼頭' });
    }
  }

  private updateBoat(dt: number): void {
    const p = this.player;
    const i = this.input;
    const b = this.boat;
    const driving = p.mode === 'drive';
    const yawBefore = b.yaw;
    const moved = stepBoat(b, { throttle: driving ? i.moveY : 0, steer: driving ? i.moveX : 0 }, dt, (x, z, yaw) => {
      if (Math.abs(x) > WORLD_LIMIT || Math.abs(z) > WORLD_LIMIT) return true;
      return this.physics.boatBlocked(x, z, yaw);
    });
    // The view turns with the hull while aboard, on top of the player's own look.
    if (p.mode === 'drive' || p.mode === 'stand') p.yaw += b.yaw - yawBefore;
    this.boatMeters += moved;
    if (this.boatMeters >= 50) {
      this.fire({ type: 'boat', meters: Math.round(this.boatMeters) });
      this.boatMeters = 0;
    }
    const depth = Math.max(-this.grid.sample(b.x, b.z), 0);
    const y = waveHeight(b.x, b.z, this.time, this.env.waveScale, depth);
    const slope = waveSlope(b.x, b.z, this.time, this.env.waveScale * 0.7, depth);
    const f = boatForward(b.yaw);
    const fwdSlope = slope.dx * f.x + slope.dz * f.z;
    const sideSlope = slope.dx * -f.z + slope.dz * f.x;
    // Hull inertia smooths wave motion; a planing bow lift is added with speed.
    const planing = clamp(Math.abs(b.speed) / 10, 0, 1) * 0.06;
    this.boatY = damp(this.boatY, y + 0.02, 5, dt);
    this.boatPitch = damp(this.boatPitch, clamp(Math.atan(fwdSlope), -0.14, 0.14) + planing, 3.2, dt);
    this.boatRoll = damp(this.boatRoll, clamp(Math.atan(sideSlope), -0.14, 0.14) - b.rudder * clamp(b.speed / 12, 0, 1) * 0.08, 3.2, dt);
    this.rippleTimer -= dt;
    hud.boatSpeed = Math.abs(b.speed);
    hud.engineOn = b.engineOn;
    if (p.mode === 'drive' || p.mode === 'stand') {
      const spot = p.mode === 'drive' ? DRIVER_SEAT : STAND_SPOT;
      const out = { x: 0, y: 0, z: 0 };
      boatLocalToWorld(b, spot.x, spot.y, spot.z, out);
      p.x = out.x;
      p.z = out.z;
      p.y = this.boatY + spot.y;
      p.speed = 0;
    }
  }

  private updateCameraPose(dt: number): void {
    const c = this.camera;
    const p = this.player;
    if (p.mode === 'dive') {
      const i = this.input;
      const fx = -Math.sin(this.diveYaw) * Math.cos(this.divePitch);
      const fy = Math.sin(this.divePitch);
      const fz = -Math.cos(this.diveYaw) * Math.cos(this.divePitch);
      const rx = Math.cos(this.diveYaw);
      const rz = -Math.sin(this.diveYaw);
      const speed = i.run ? 4.5 : 2.2;
      c.x += (fx * i.moveY + rx * i.moveX) * speed * dt;
      c.y += (fy * i.moveY + i.ascend * 0.8) * speed * dt;
      c.z += (fz * i.moveY + rz * i.moveX) * speed * dt;
      // Tethered to the entry point so it cannot be used to scout whole regions.
      const dx = c.x - this.diveOrigin.x;
      const dz = c.z - this.diveOrigin.z;
      const dist = Math.hypot(dx, dz);
      if (dist > DIVE_RANGE) {
        c.x = this.diveOrigin.x + (dx / dist) * DIVE_RANGE;
        c.z = this.diveOrigin.z + (dz / dist) * DIVE_RANGE;
      }
      const ground = this.grid.sample(c.x, c.z);
      c.y = clamp(c.y, Math.max(ground + 0.5, -60), this.surfaceY(c.x, c.z) - 0.35);
      c.yaw = this.diveYaw;
      c.pitch = this.divePitch;
      c.roll = 0;
      hud.diveDepth = -c.y;
      hud.diveRange = DIVE_RANGE - dist;
      return;
    }
    const onBoat = p.mode === 'drive' || p.mode === 'stand';
    const motion = this.save.settings.reducedMotion ? 0 : 1;
    const bobY = onBoat ? 0 : Math.sin(p.bobPhase * 2) * 0.022 * clamp(p.speed / 3, 0, 1) * motion;
    const bobX = onBoat ? 0 : Math.cos(p.bobPhase) * 0.012 * clamp(p.speed / 3, 0, 1) * motion;
    c.x = p.x + Math.cos(p.yaw) * bobX;
    c.y = p.y + EYE_HEIGHT - p.crouch * 0.62 + bobY;
    c.z = p.z - Math.sin(p.yaw) * bobX;
    c.yaw = p.yaw;
    // Only a fraction of the hull's motion reaches the view, to keep sea-sickness away.
    const camTilt = onBoat ? 0.35 * motion : 0;
    c.pitch = p.pitch + this.boatPitch * camTilt;
    c.roll = this.boatRoll * camTilt;
  }

  private updateFishing(dt: number): void {
    const i = this.input;
    const m = this.machine;
    const p = this.player;
    const canFish = p.mode === 'walk' || p.mode === 'stand';
    const reelHeld = i.primary || (i.reelKey && m.state !== 'IDLE' && m.state !== 'AIMING');

    // Primary button: hold to charge in IDLE/AIMING, hold to reel afterwards.
    if (canFish && !useUi.getState().catchCard) {
      const pressed = i.primary && !this.wasPrimary;
      if (m.state === 'IDLE' && pressed && this.rodStowed) {
        // The first press takes the rod back in hand.
        this.rodStowed = false;
        this.sfx('ui-click');
      } else if (m.state === 'IDLE' && pressed) {
        if (!canCast(this.save)) {
          useUi.getState().toast({ kind: 'warn', title: '沒有魚餌了', detail: '到裝備頁換餌，或去釣具店購買' });
          this.sfx('ui-deny');
        } else {
          m.beginAim();
          this.castReleased = false;
        }
      } else if (m.state === 'AIMING' && !i.primary && !this.castReleased) {
        const rig: RigInfo = {
          castDistance: this.loadout.castDistance,
          floatDepth: this.loadout.floatDepth,
          floatSensitivity: this.loadout.floatSensitivity,
          tackle: this.loadout.tackle,
          fightGear: this.loadout.fightGear,
        };
        const wind = this.env.wind * 0.2;
        const windVec = { x: wind * 0.7, z: wind * 0.7 };
        this.water.wind = windVec;
        m.releaseCast({ ...this.rodTip }, p.yaw, p.pitch, rig, windVec);
        this.castReleased = true;
      }
      if (i.strike) {
        if (!m.strike() && m.state === 'BAIT_IN_WATER') {
          // A strike with no bite jerks the bait, which spooks nearby fish.
          this.threats.push({ pos: { ...this.baitAI }, radius: 2.5 });
          this.bus.emit('ripple', { x: m.bait.pos.x, z: m.bait.pos.z, strength: 0.4 });
        }
      }
    }
    this.wasPrimary = reelHeld;

    const side = m.state === 'FIGHTING' ? i.moveX : 0;
    m.update(dt, { reel: reelHeld && m.state !== 'AIMING', side, dragDelta: i.dragDelta, rodTip: this.rodTip }, this.water);
    for (const e of m.drainEvents()) this.handleMachineEvent(e);

    if (m.state === 'FIGHTING') this.updateHookedFish(dt);
    if (m.state === 'LANDED') {
      this.landTime += dt;
      if (this.pendingCard && this.landTime > 1.5) {
        this.sfx('catch-chime');
        useUi.getState().set({ catchCard: this.pendingCard });
        this.pendingCard = null;
      }
    }
    this.focus = damp(this.focus, m.state === 'FIGHTING' || m.state === 'HOOKED' ? 1 : 0, 2.5, dt);
    this.shake = Math.max(0, this.shake - dt * 2.4);
    this.baitTap = Math.max(0, this.baitTap - dt * 4);
    const wasDanger = hud.fightDanger;
    // Aim readout.
    if (m.state === 'AIMING') {
      const plan = planCast({ charge: m.charge, yaw: p.yaw, pitch: p.pitch, origin: this.rodTip, maxDistance: this.loadout.castDistance });
      const g = this.grid.sample(plan.landing.x, plan.landing.z);
      this.aimPoint.x = plan.landing.x;
      this.aimPoint.z = plan.landing.z;
      this.aimPoint.valid = classifyLanding(g, 0, this.structureY(plan.landing.x, plan.landing.z)) === 'water';
      this.aimPoint.visible = true;
      hud.aimDistance = plan.range;
      hud.aimValid = this.aimPoint.valid;
      hud.waterDepth = Math.max(-g, 0);
    } else {
      this.aimPoint.visible = false;
    }
    hud.charge = m.state === 'AIMING' ? m.charge : 0;

    const f = m.fight;
    if (m.state === 'FIGHTING' && f) {
      hud.tension = m.tensionRatio;
      hud.rodLoad = f.tension / f.gear.rodPowerKg;
      hud.lineOut = f.lineOut;
      hud.lineCapacity = f.gear.lineCapacity;
      hud.fishStamina = f.stamina;
      hud.dragPercent = Math.round(f.dragSetting * 100);
      hud.slipping = f.slipping;
      hud.fightDanger = m.tensionRatio > 0.85;
      if (hud.fightDanger && !wasDanger) {
        this.sfx('danger');
        this.vibrate(40);
      }
      hud.fightHint = f.phase === 'jump' ? '鬆手' : f.phase === 'run' || f.phase === 'dive' ? '放線' : f.phase === 'shake' ? '穩住' : f.phase === 'tired' ? '快收' : '收線';
      hud.fightSide = f.phase === 'run' || f.phase === 'dive' ? (f.fishSide > 0 ? -1 : 1) : 0;
    } else {
      hud.tension = 0;
      hud.rodLoad = m.state === 'HOOKED' ? 0.6 : 0;
      hud.fightHint = '';
      hud.fightSide = 0;
      hud.fightDanger = false;
      hud.slipping = false;
    }
    if (m.state === 'BITE') hud.biteLeft = 1 - m.stateTime / m.strikeWindowSec;
    hud.baitDepth = m.baitDepth;

    if (m.state !== this.lastMachineState) {
      if (this.lastMachineState === 'BAIT_IN_WATER' && m.state === 'BITE') this.bus.emit('ripple', { x: m.bait.pos.x, z: m.bait.pos.z, strength: 0.7 });
      this.lastMachineState = m.state;
    }
    if (m.state === 'BAIT_IN_WATER') {
      this.rippleTimer -= dt;
      if (this.rippleTimer <= 0) {
        this.rippleTimer = 1.6;
        this.bus.emit('ripple', { x: m.bait.pos.x, z: m.bait.pos.z, strength: 0.16 });
      }
    }
  }

  private updateFish(dt: number): void {
    const m = this.machine;
    const inWater = m.state === 'BAIT_IN_WATER' || m.state === 'BITE';
    const bait = m.bait.pos;
    if (inWater) {
      this.baitAI.x = bait.x;
      this.baitAI.z = bait.z;
      this.baitAI.y = -m.baitDepth;
      this.agentEnv.bait = this.baitAI;
    } else {
      this.agentEnv.bait = null;
    }
    const p = this.player;
    const focus = inWater ? this.baitAI : this.player.mode === 'dive' ? { x: this.camera.x, y: 0, z: this.camera.z } : { x: p.x + -Math.sin(p.yaw) * 22, y: 0, z: p.z - Math.cos(p.yaw) * 22 };
    // A bait in the water draws fish in: schools arrive closer, and far-off ones stop taking up slots.
    const cfg = this.population.config;
    cfg.spawnRadius = inWater ? [7, 38] : [12, 70];
    cfg.despawnRadius = inWater ? 85 : 130;
    const slot = timeSlot(this.hour);
    const weather = this.weatherId;
    this.population.update(dt, focus, (x, z) => ({ region: regionAt(x, z).id, time: slot, weather }), this.agentEnv);
    this.threats.length = 0;
    if (this.boat.engineOn && Math.abs(this.boat.speed) > 1) this.threats.push({ pos: { x: this.boat.x, y: -1, z: this.boat.z }, radius: 9 });

    // Fish working toward the bait push a bow wave ahead of them: rings that close in on the float.
    this.wakeTimer -= dt;
    if (this.wakeTimer <= 0) {
      this.wakeTimer = 0.55;
      const moving = this.population.agents.filter((a) => (a.state === 'approach' || a.state === 'inspect') && a.pos.y > -7);
      const pick = moving[Math.floor(this.rng() * moving.length)];
      if (pick) this.bus.emit('ripple', { x: pick.pos.x, z: pick.pos.z, strength: 0.42 });
      // Schools just under the top show as nervous water.
      else {
        const near = this.population.agents.find((a) => a.pos.y > -1.6 && a.state !== 'hooked');
        if (near) this.bus.emit('ripple', { x: near.pos.x, z: near.pos.z, strength: 0.2 });
      }
    }

    // Breaching fish throw up a splash at the surface.
    for (const a of this.population.agents) {
      if (a.state === 'leap' && a.vel.y > 0 && a.pos.y > -0.2 && a.pos.y < 0.15) {
        this.bus.emit('splash', { x: a.pos.x, y: 0, z: a.pos.z, size: 0.25 + a.lengthCm / 300 });
        this.bus.emit('ripple', { x: a.pos.x, z: a.pos.z, strength: 0.5 });
      }
    }
  }

  /**
   * Every so often a school pushes bait to the top nearby: spray, leaping fish and rings on the
   * chart. It gives the sea something happening, and gives the player somewhere to cast.
   */
  private updateBoils(dt: number): void {
    this.boilTimer -= dt;
    const p = this.player;
    if (this.boilTimer <= 0) {
      this.boilTimer = 16 + this.rng() * 22;
      for (let tries = 0; tries < 8 && this.boils.length < 3; tries++) {
        const a = this.rng() * Math.PI * 2;
        const r = 24 + this.rng() * 60;
        const x = p.x + Math.cos(a) * r;
        const z = p.z + Math.sin(a) * r;
        const water = -this.grid.sample(x, z);
        if (water < 3 || this.structureY(x, z) !== null) continue;
        const sp = pickSpecies({ region: regionAt(x, z).id, time: this.env.slot, weather: this.weatherId, waterDepth: water }, this.rng);
        if (!sp) continue;
        this.population.spawnSchool({ x, y: 0, z }, sp, this.agentEnv, Math.min(1.4, water - 0.6));
        this.boils.push({ x, z, until: this.time + 26 + this.rng() * 18, next: 0 });
        break;
      }
    }
    for (let i = this.boils.length - 1; i >= 0; i--) {
      const b = this.boils[i]!;
      if (this.time > b.until) {
        this.boils.splice(i, 1);
        continue;
      }
      if (this.time < b.next) continue;
      b.next = this.time + 0.3 + this.rng() * 0.5;
      const x = b.x + (this.rng() - 0.5) * 7;
      const z = b.z + (this.rng() - 0.5) * 7;
      this.bus.emit('splash', { x, y: 0, z, size: 0.14 + this.rng() * 0.2 });
      this.bus.emit('ripple', { x, z, strength: 0.6 });
      if (dist2d(x, z, p.x, p.z) < 60 && this.rng() < 0.3) this.sfx('splash-small', 0.3);
    }
  }

  private boilTimer = 6;

  /** It keeps to one dock a night. Moonlit Cove is always haunted, the others only sometimes. */
  private hauntedTonight(): boolean {
    if (this.region === 'moon') return true;
    return hash2(this.day, REGIONS.findIndex((r) => r.id === this.region), 66) < 0.4;
  }

  private updateHaunt(dt: number): void {
    const p = this.player;
    const dock = this.layout.docks.find((d) => d.region === this.region)!;
    const length = dock.segments * DOCK_SEGMENT;
    const along = (p.x - dock.x) * dock.dirX + (p.z - dock.z) * dock.dirZ;
    const playerT = clamp(along / length, 0, 1);
    const nearDock = dist2d(p.x, p.z, dock.x + dock.dirX * length * playerT, dock.z + dock.dirZ * length * playerT) < 30;
    const eligible = this.save.settings.horror && this.env.night > 0.6 && nearDock && p.mode === 'walk' && this.machine.state !== 'FIGHTING' && this.hauntedTonight();
    const h = this.haunt;
    const gx = dock.x + dock.dirX * length * h.t;
    const gz = dock.z + dock.dirZ * length * h.t;
    const c = this.camera;
    const dx = gx - c.x;
    const dz = gz - c.z;
    const dist = Math.hypot(dx, dz);
    const facing = (-Math.sin(c.yaw) * dx - Math.cos(c.yaw) * dz) / Math.max(dist, 0.01);
    const events = stepHaunt(h, { eligible, dist, inView: facing > 0.55, playerT, dockLength: length }, dt, this.rng);
    this.hauntPos.x = dock.x + dock.dirX * length * h.t;
    this.hauntPos.y = DOCK_DECK_Y;
    this.hauntPos.z = dock.z + dock.dirZ * length * h.t;
    // Sitting, it fishes off the side of the dock like anyone else.
    this.hauntYaw = Math.atan2(-dock.dirX, -dock.dirZ) + Math.PI / 2;
    for (const e of events) {
      if (e === 'appear') this.sfx('ghost-whisper', 0.5);
      if (e === 'step') this.sfx('ghost-step');
      if (e === 'whisper') this.sfx('ghost-whisper');
      if (e === 'scare') this.onGhostStrike();
      if (e === 'vanish') this.onGhostGone();
    }
  }

  private onGhostStrike(): void {
    this.sfx('ghost-scare');
    this.kick(1);
    this.vibrate(400);
    // It takes your line with it.
    if (this.machine.state !== 'IDLE') this.machine.forceReset();
    this.rodStowed = false;
  }

  private onGhostGone(): void {
    this.sfx('ghost-gone');
    const next = structuredClone(this.save);
    next.player.coins += 120;
    next.stats.coinsEarned += 120;
    this.commit(next);
    useUi.getState().toast({ kind: 'info', title: '牠不見了', detail: '碼頭上留著幾枚濕透的硬幣 +120' });
    this.fire({ type: 'ghost' });
  }

  private updateRegion(dt: number): void {
    this.regionTimer -= dt;
    if (this.regionTimer > 0) return;
    this.regionTimer = 1;
    const p = this.player;
    const r = regionAt(p.x, p.z);
    if (r.id !== this.region && dist2d(p.x, p.z, r.center[0], r.center[1]) < r.radius) {
      this.region = r.id;
      useUi.getState().set({ region: r.id });
      this.showRegionBanner(r.id);
      this.markVisited(r.id);
      this.bus.emit('regionChanged', { id: r.id });
    }
  }

  private updatePrompts(dt: number): void {
    this.promptTimer -= dt;
    if (this.promptTimer > 0) return;
    this.promptTimer = 0.2;
    const p = this.player;
    const st = this.machine.state;
    const prompts: { key: string; label: string; action: 'interact' | 'stand' }[] = [];
    if (st === 'IDLE') {
      if (p.mode === 'walk') {
        const person = this.nearestNpc();
        const def = person ? NPCS.find((n) => n.id === person.id) : undefined;
        if (def) prompts.push({ key: 'F', label: `與${def.name}交談`, action: 'interact' });
        else if (dist2d(p.x, p.z, this.boat.x, this.boat.z) < 8) prompts.push({ key: 'F', label: '上船', action: 'interact' });
        else if (dist2d(p.x, p.z, this.layout.shop.x, this.layout.shop.z) < 6) prompts.push({ key: 'F', label: '進入釣具店', action: 'interact' });
      } else if (p.mode === 'drive') {
        if (this.disembarkPoint()) prompts.push({ key: 'F', label: '下船', action: 'interact' });
        prompts.push({ key: 'R', label: '起身釣魚', action: 'stand' });
      } else if (p.mode === 'stand') {
        if (this.disembarkPoint()) prompts.push({ key: 'F', label: '下船', action: 'interact' });
        prompts.push({ key: 'R', label: '回到駕駛座', action: 'stand' });
      }
    }
    const cur = useUi.getState().prompts;
    if (cur.length !== prompts.length || cur.some((c, i) => c.label !== prompts[i]?.label)) useUi.getState().set({ prompts });
  }

  update(dtRaw: number): void {
    this.slowmo = Math.min(1, this.slowmo + Math.min(dtRaw, 0.05) * 0.7);
    const dt = Math.min(dtRaw, 0.05) * this.slowmo;
    const ui = useUi.getState();
    this.time += dt;
    this.updateClock(dt);
    if (ui.menu !== null || ui.dialog !== null || this.paused) {
      // World keeps breathing behind menus, but the player is frozen and no input is consumed.
      if (this.machine.state === 'AIMING') {
        this.machine.cancelAim();
        for (const e of this.machine.drainEvents()) this.handleMachineEvent(e);
      }
      this.updateBoat(dt);
      this.updateCameraPose(dt);
      if (this.paused) this.camera.yaw += Math.sin(this.time * 0.06) * 0.1;
      endFrame(this.input);
      return;
    }
    this.save.player.playSeconds += dt;
    const i = this.input;
    if (i.interact) this.tryInteract();
    if (i.toggleStand) this.toggleStand();
    if (i.toggleDive) this.toggleDive();
    if (i.photo) this.takePhoto();
    this.updateStance(dt);
    this.updateLook(dt);
    if (this.player.mode === 'walk') this.updateWalk(dt);
    this.updateBoat(dt);
    this.updateCameraPose(dt);
    if (this.player.mode !== 'dive' && this.player.mode !== 'drive') this.updateFishing(dt);
    this.updateFish(dt);
    this.updateBoils(dt);
    this.updateHaunt(dt);
    this.updateRegion(dt);
    this.updatePrompts(dt);
    endFrame(i);

    this.autosaveTimer -= dt;
    if (this.autosaveTimer <= 0) {
      this.autosaveTimer = AUTOSAVE_SECONDS;
      void this.saveNow();
    }
  }

  private collectWorldState(): SaveData {
    const s = structuredClone(this.save);
    const p = this.player;
    const onBoat = p.mode === 'drive' || p.mode === 'stand';
    s.world = { ...s.world, region: this.region, x: p.x, y: p.y, z: p.z, yaw: p.yaw, hour: this.hour, day: this.day, onBoat };
    s.boat = { x: this.boat.x, z: this.boat.z, yaw: this.boat.yaw };
    return s;
  }

  async saveNow(): Promise<void> {
    const s = this.collectWorldState();
    useUi.getState().setSave(s);
    await writeSave(s);
    this.dirty = false;
    useUi.getState().set({ savedAt: Date.now() });
  }

  get hasUnsaved(): boolean {
    return this.dirty;
  }

  unlockedRegions(): RegionId[] {
    return REGIONS.filter((r) => this.save.player.level >= r.unlockLevel).map((r) => r.id);
  }

  dispose(): void {
    this.bus.clear();
    this.physics.dispose();
  }
}

