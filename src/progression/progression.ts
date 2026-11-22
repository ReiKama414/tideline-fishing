import { clamp, mulberry32 } from '@/core/math';
import { FISH, getFish, RARITY_XP } from '@/data/fish';
import { ACHIEVEMENTS, DAILY_TEMPLATES, QUESTS, type Objective, type QuestDef, type Reward } from '@/data/quests';
import type { RegionId, TimeSlot, WeatherId } from '@/data/types';
import type { CaughtFish, SaveData } from '@/persistence/schema';

export const MAX_LEVEL = 30;

export function xpForLevel(level: number): number {
  return Math.round(120 * Math.pow(level, 1.65));
}

export function catchXp(speciesId: string, weightKg: number): number {
  const s = getFish(speciesId);
  return Math.round(14 * RARITY_XP[s.rarity] * (1 + Math.log2(1 + weightKg) * 0.35));
}

export interface Notice {
  kind: 'level' | 'quest' | 'achievement' | 'dex' | 'record' | 'daily';
  title: string;
  detail?: string;
}

export interface Outcome {
  save: SaveData;
  notices: Notice[];
}

export function addXp(save: SaveData, xp: number, notices: Notice[]): void {
  save.player.xp += xp;
  while (save.player.level < MAX_LEVEL && save.player.xp >= xpForLevel(save.player.level)) {
    save.player.xp -= xpForLevel(save.player.level);
    save.player.level += 1;
    notices.push({ kind: 'level', title: `升級到 ${save.player.level} 級` });
  }
}

function grant(save: SaveData, r: Reward, notices: Notice[]): void {
  save.player.coins += r.coins;
  save.stats.coinsEarned += r.coins;
  addXp(save, r.xp, notices);
  for (const [id, n] of Object.entries(r.tackle ?? {})) save.tackle.counts[id] = (save.tackle.counts[id] ?? 0) + n;
}

export function questAvailable(save: SaveData, q: QuestDef): boolean {
  return !q.requires || save.quests.claimed.includes(q.requires);
}

export type GameEvent =
  | { type: 'catch'; speciesId: string; weightKg: number; region: RegionId; time: TimeSlot; weather: WeatherId; jumps: number; released: boolean }
  | { type: 'cast'; meters: number }
  | { type: 'sold'; coins: number }
  | { type: 'bought' }
  | { type: 'upgraded' }
  | { type: 'visited'; region: RegionId }
  | { type: 'boat'; meters: number }
  | { type: 'photo'; speciesId: string }
  | { type: 'ghost' };

/** How much an event advances an objective. Returns [newProgress] for a given old value. */
export function advanceObjective(o: Objective, ev: GameEvent, progress: number, save: SaveData): number {
  switch (o.kind) {
    case 'catch_any':
      return ev.type === 'catch' ? progress + 1 : progress;
    case 'catch_species':
      return ev.type === 'catch' && ev.speciesId === o.species ? progress + 1 : progress;
    case 'catch_region':
      return ev.type === 'catch' && ev.region === o.region ? progress + 1 : progress;
    case 'catch_rarity':
      return ev.type === 'catch' && rarityRank(getFish(ev.speciesId).rarity) >= rarityRank(o.rarity) ? progress + 1 : progress;
    case 'catch_weight':
      return ev.type === 'catch' ? Math.max(progress, ev.weightKg) : progress;
    case 'catch_time':
      return ev.type === 'catch' && ev.time === o.time ? progress + 1 : progress;
    case 'catch_weather':
      return ev.type === 'catch' && ev.weather === o.weather ? progress + 1 : progress;
    case 'cast_distance':
      return ev.type === 'cast' ? Math.max(progress, ev.meters) : progress;
    case 'sell_coins':
      return ev.type === 'sold' ? progress + ev.coins : progress;
    case 'buy_gear':
      return ev.type === 'bought' ? progress + 1 : progress;
    case 'upgrade':
      return ev.type === 'upgraded' ? progress + 1 : progress;
    case 'visit_regions':
      return save.stats.regionsVisited.length;
    case 'boat_distance':
      return ev.type === 'boat' ? progress + ev.meters : progress;
    case 'release':
      return ev.type === 'catch' && ev.released ? progress + 1 : progress;
    case 'photo':
      return ev.type === 'photo' ? progress + 1 : progress;
    case 'dex_count':
      return Object.values(save.dex).filter((d) => d.count > 0).length;
  }
}

const rarityRank = (r: string): number => ['common', 'uncommon', 'rare', 'epic', 'legendary'].indexOf(r);

export function objectiveTarget(o: Objective): number {
  switch (o.kind) {
    case 'catch_weight':
      return o.kg;
    case 'cast_distance':
    case 'boat_distance':
      return o.meters;
    case 'sell_coins':
      return o.coins;
    default:
      return o.count;
  }
}

function updateStats(save: SaveData, ev: GameEvent): void {
  const s = save.stats;
  switch (ev.type) {
    case 'catch':
      s.catches += 1;
      if (ev.released) s.releases += 1;
      s.biggestKg = Math.max(s.biggestKg, ev.weightKg);
      s.regionCatches[ev.region] = (s.regionCatches[ev.region] ?? 0) + 1;
      s.weatherCatches[ev.weather] = (s.weatherCatches[ev.weather] ?? 0) + 1;
      if (ev.time === 'night') s.nightCatches += 1;
      if (ev.jumps >= 3) s.jumpFightsWon += 1;
      break;
    case 'cast':
      s.casts += 1;
      s.longestCastM = Math.max(s.longestCastM, ev.meters);
      break;
    case 'visited':
      if (!s.regionsVisited.includes(ev.region)) s.regionsVisited.push(ev.region);
      break;
    case 'boat':
      s.boatMeters += ev.meters;
      break;
    case 'photo':
      s.photos += 1;
      break;
    case 'ghost':
      s.ghostMeetings += 1;
      break;
    default:
      break;
  }
}

function checkAchievements(save: SaveData, notices: Notice[], now: number): void {
  const s = save.stats;
  const dexN = Object.values(save.dex).filter((d) => d.count > 0).length;
  const legendary = Object.entries(save.dex).some(([id, d]) => d.count > 0 && getFish(id).rarity === 'legendary');
  const conditions: Record<string, boolean> = {
    a_first: s.catches >= 1,
    a_50: s.catches >= 50,
    a_200: s.catches >= 200,
    a_cast60: s.longestCastM >= 60,
    a_100kg: s.biggestKg >= 100,
    a_legend: legendary,
    a_dex10: dexN >= 10,
    a_dex_all: dexN >= FISH.length,
    a_rich: s.coinsEarned >= 50000,
    a_regions: s.regionsVisited.length >= 5,
    a_leap: s.jumpFightsWon >= 1,
    a_storm: (s.weatherCatches.storm ?? 0) >= 1,
    a_lv10: save.player.level >= 10,
    a_conservation: s.releases >= 25,
    a_photo: s.photos >= 20,
    a_ghost: s.ghostMeetings >= 1,
  };
  for (const a of ACHIEVEMENTS) {
    if (conditions[a.id] && !save.achievements[a.id]) {
      save.achievements[a.id] = now;
      notices.push({ kind: 'achievement', title: a.title, detail: a.desc });
    }
  }
}

/** Single entry point that keeps stats, quests, daily challenges and achievements in sync. */
export function applyEvent(input: SaveData, ev: GameEvent, now = Date.now()): Outcome {
  const save = structuredClone(input);
  const notices: Notice[] = [];
  updateStats(save, ev);

  for (const q of QUESTS) {
    if (save.quests.claimed.includes(q.id) || !questAvailable(save, q)) continue;
    const old = save.quests.progress[q.id] ?? 0;
    const value = advanceObjective(q.objective, ev, old, save);
    save.quests.progress[q.id] = value;
    if (value >= objectiveTarget(q.objective) && old < objectiveTarget(q.objective)) {
      notices.push({ kind: 'quest', title: `任務可領取：${q.title}` });
    }
  }

  for (const d of dailyChallenges(save.daily.dateKey)) {
    if (save.daily.claimed.includes(d.id)) continue;
    const old = save.daily.progress[d.id] ?? 0;
    const value = advanceObjective(d.objective, ev, old, save);
    save.daily.progress[d.id] = value;
    if (value >= objectiveTarget(d.objective) && old < objectiveTarget(d.objective)) {
      notices.push({ kind: 'daily', title: `每日挑戰完成：${d.title}` });
    }
  }

  checkAchievements(save, notices, now);
  return { save, notices };
}

/** Writes a caught fish into the dex, cooler and records, then fires the catch event. */
export function recordCatch(input: SaveData, fish: CaughtFish, ctx: { time: TimeSlot; weather: WeatherId; jumps: number; released: boolean; coolerSlots: number }, now = Date.now()): Outcome {
  const save = structuredClone(input);
  const notices: Notice[] = [];
  const entry = save.dex[fish.speciesId];
  const species = getFish(fish.speciesId);
  if (!entry || entry.count === 0) {
    notices.push({ kind: 'dex', title: `新魚種：${species.nameZh}`, detail: species.nameEn });
    save.dex[fish.speciesId] = { count: 1, released: ctx.released ? 1 : 0, bestWeightKg: fish.weightKg, bestLengthCm: fish.lengthCm, firstCaughtAt: now };
  } else {
    if (fish.weightKg > entry.bestWeightKg) notices.push({ kind: 'record', title: `個人紀錄：${species.nameZh}`, detail: `${fish.weightKg.toFixed(2)} kg` });
    entry.count += 1;
    entry.released += ctx.released ? 1 : 0;
    entry.bestWeightKg = Math.max(entry.bestWeightKg, fish.weightKg);
    entry.bestLengthCm = Math.max(entry.bestLengthCm, fish.lengthCm);
  }
  if (!ctx.released && save.cooler.length < ctx.coolerSlots) save.cooler.push(fish);
  addXp(save, Math.round(catchXp(fish.speciesId, fish.weightKg) * (ctx.released ? 1.3 : 1)), notices);
  const out = applyEvent(save, { type: 'catch', speciesId: fish.speciesId, weightKg: fish.weightKg, region: fish.regionId, time: ctx.time, weather: ctx.weather, jumps: ctx.jumps, released: ctx.released }, now);
  return { save: out.save, notices: [...notices, ...out.notices] };
}

export function claimQuest(input: SaveData, id: string): Outcome | null {
  const q = QUESTS.find((x) => x.id === id);
  if (!q || input.quests.claimed.includes(id)) return null;
  if ((input.quests.progress[id] ?? 0) < objectiveTarget(q.objective)) return null;
  const save = structuredClone(input);
  const notices: Notice[] = [];
  save.quests.claimed.push(id);
  grant(save, q.reward, notices);
  checkAchievements(save, notices, Date.now());
  return { save, notices };
}

export interface DailyChallenge {
  id: string;
  title: string;
  objective: Objective;
  reward: Reward;
}

export function dateKeyOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Deterministic: the same date always yields the same three challenges. */
export function dailyChallenges(dateKey: string): DailyChallenge[] {
  if (!dateKey) return [];
  let seed = 0;
  for (const ch of dateKey) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
  const r = mulberry32(seed);
  const pool = [...DAILY_TEMPLATES];
  const out: DailyChallenge[] = [];
  for (let i = 0; i < 3; i++) {
    const idx = Math.floor(r() * pool.length);
    const [t] = pool.splice(idx, 1);
    if (t) out.push({ id: `${dateKey}:${t.id}`, ...t.make(r) });
  }
  return out;
}

export function refreshDaily(input: SaveData, dateKey: string): SaveData {
  if (input.daily.dateKey === dateKey) return input;
  const save = structuredClone(input);
  save.daily = { dateKey, progress: {}, claimed: [] };
  return save;
}

export function claimDaily(input: SaveData, id: string): Outcome | null {
  const d = dailyChallenges(input.daily.dateKey).find((x) => x.id === id);
  if (!d || input.daily.claimed.includes(id)) return null;
  if ((input.daily.progress[id] ?? 0) < objectiveTarget(d.objective)) return null;
  const save = structuredClone(input);
  const notices: Notice[] = [];
  save.daily.claimed.push(id);
  grant(save, d.reward, notices);
  return { save, notices };
}

export function levelProgress(save: SaveData): number {
  return clamp(save.player.xp / xpForLevel(save.player.level), 0, 1);
}
