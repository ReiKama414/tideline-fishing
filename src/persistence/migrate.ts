import { FISH_BY_ID } from '@/data/fish';
import { GEAR_BY_ID, TACKLE_BY_ID } from '@/data/gear';
import { REGION_BY_ID } from '@/data/regions';
import type { RegionId, WeatherId } from '@/data/types';
import { defaultSettings, emptyStats, newSave, SAVE_VERSION, type CaughtFish, type SaveData } from './schema';

type Raw = Record<string, unknown>;

const isObj = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown, fallback: number, min = -Infinity, max = Infinity): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
const strArr = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const WEATHER: readonly WeatherId[] = ['clear', 'partly', 'overcast', 'drizzle', 'storm', 'mist'];

/** v1 stored coins and level at the top level and had no boat or settings. */
function migrate1to2(s: Raw): Raw {
  const player = { level: s.level ?? 1, xp: s.xp ?? 0, coins: s.coins ?? 0, playSeconds: 0 };
  const { level: _l, xp: _x, coins: _c, ...rest } = s;
  return { ...rest, player, version: 2 };
}

/** v2 kept a flat bait count, v3 moved it into `tackle` and added the unlocks block. */
function migrate2to3(s: Raw): Raw {
  const baits = isObj(s.baits) ? s.baits : {};
  const { baits: _b, ...rest } = s;
  return { ...rest, tackle: s.tackle ?? { counts: baits, equipped: Object.keys(baits)[0] ?? 'worm' }, unlocks: s.unlocks ?? { diveCam: false }, version: 3 };
}

const MIGRATIONS: Record<number, (s: Raw) => Raw> = { 1: migrate1to2, 2: migrate2to3 };

export class SaveFormatError extends Error {}

export function migrate(raw: unknown): Raw {
  if (!isObj(raw)) throw new SaveFormatError('存檔不是有效的物件');
  let s = raw;
  let v = num(s.version, 1);
  if (v > SAVE_VERSION) throw new SaveFormatError(`存檔版本 ${v} 比遊戲新`);
  while (v < SAVE_VERSION) {
    const step = MIGRATIONS[v];
    if (!step) throw new SaveFormatError(`無法從版本 ${v} 遷移`);
    s = step(s);
    v = num(s.version, v + 1);
  }
  return s;
}

function sanitizeCooler(v: unknown): CaughtFish[] {
  if (!Array.isArray(v)) return [];
  const out: CaughtFish[] = [];
  for (const f of v) {
    if (!isObj(f) || typeof f.speciesId !== 'string' || !FISH_BY_ID.has(f.speciesId)) continue;
    out.push({
      uid: typeof f.uid === 'string' ? f.uid : `f${out.length}-${Math.floor(num(f.caughtAt, 0))}`,
      speciesId: f.speciesId,
      weightKg: num(f.weightKg, 0.1, 0.001, 2000),
      lengthCm: num(f.lengthCm, 10, 1, 1000),
      regionId: REGION_BY_ID.has(f.regionId as RegionId) ? (f.regionId as RegionId) : 'azure',
      caughtAt: num(f.caughtAt, 0, 0),
    });
  }
  return out;
}

/**
 * Validates an already-migrated save field by field. Unknown ids are dropped and out-of-range
 * numbers are clamped, so a damaged save degrades instead of crashing the game.
 */
export function sanitize(raw: Raw): SaveData {
  const base = newSave(num(raw.createdAt, Date.now()));
  const p = isObj(raw.player) ? raw.player : {};
  base.player = {
    level: Math.floor(num(p.level, 1, 1, 30)),
    xp: num(p.xp, 0, 0),
    coins: Math.floor(num(p.coins, 0, 0, 1e9)),
    playSeconds: num(p.playSeconds, 0, 0),
  };

  const g = isObj(raw.gear) ? raw.gear : {};
  const owned = strArr(g.owned).filter((id) => GEAR_BY_ID.has(id));
  base.gear.owned = [...new Set([...base.gear.owned, ...owned])];
  const eq = isObj(g.equipped) ? g.equipped : {};
  for (const slot of Object.keys(base.gear.equipped) as (keyof typeof base.gear.equipped)[]) {
    const id = eq[slot];
    if (typeof id === 'string' && base.gear.owned.includes(id) && GEAR_BY_ID.get(id)?.slot === slot) base.gear.equipped[slot] = id;
  }
  for (const [id, lv] of Object.entries(isObj(g.upgrades) ? g.upgrades : {})) {
    const item = GEAR_BY_ID.get(id);
    if (item) base.gear.upgrades[id] = Math.floor(num(lv, 0, 0, item.upgradeCosts.length));
  }
  for (const [id, d] of Object.entries(isObj(g.durability) ? g.durability : {})) {
    if (GEAR_BY_ID.has(id)) base.gear.durability[id] = num(d, 0, 0, 10000);
  }

  const t = isObj(raw.tackle) ? raw.tackle : {};
  const counts: Record<string, number> = {};
  for (const [id, n] of Object.entries(isObj(t.counts) ? t.counts : {})) {
    if (TACKLE_BY_ID.has(id)) counts[id] = Math.floor(num(n, 0, 0, 9999));
  }
  base.tackle = { counts: Object.keys(counts).length ? counts : base.tackle.counts, equipped: typeof t.equipped === 'string' && TACKLE_BY_ID.has(t.equipped) ? t.equipped : 'worm' };

  base.cooler = sanitizeCooler(raw.cooler);

  for (const [id, e] of Object.entries(isObj(raw.dex) ? raw.dex : {})) {
    if (!FISH_BY_ID.has(id) || !isObj(e)) continue;
    base.dex[id] = {
      count: Math.floor(num(e.count, 0, 0)),
      released: Math.floor(num(e.released, 0, 0)),
      bestWeightKg: num(e.bestWeightKg, 0, 0),
      bestLengthCm: num(e.bestLengthCm, 0, 0),
      firstCaughtAt: num(e.firstCaughtAt, 0, 0),
      ...(e.sighted === true ? { sighted: true } : {}),
    };
  }

  const q = isObj(raw.quests) ? raw.quests : {};
  for (const [id, v] of Object.entries(isObj(q.progress) ? q.progress : {})) base.quests.progress[id] = num(v, 0, 0);
  base.quests.claimed = strArr(q.claimed);

  const d = isObj(raw.daily) ? raw.daily : {};
  base.daily.dateKey = typeof d.dateKey === 'string' ? d.dateKey : '';
  for (const [id, v] of Object.entries(isObj(d.progress) ? d.progress : {})) base.daily.progress[id] = num(v, 0, 0);
  base.daily.claimed = strArr(d.claimed);

  for (const [id, v] of Object.entries(isObj(raw.achievements) ? raw.achievements : {})) base.achievements[id] = num(v, 0, 0);

  const st = isObj(raw.stats) ? raw.stats : {};
  const def = emptyStats();
  for (const k of Object.keys(def) as (keyof typeof def)[]) {
    const dv = def[k];
    if (typeof dv === 'number') (base.stats as unknown as Record<string, number>)[k] = num(st[k], 0, 0);
  }
  base.stats.regionsVisited = strArr(st.regionsVisited).filter((r): r is RegionId => REGION_BY_ID.has(r as RegionId));
  base.stats.regionCatches = isObj(st.regionCatches) ? (st.regionCatches as typeof base.stats.regionCatches) : {};
  base.stats.weatherCatches = isObj(st.weatherCatches) ? (st.weatherCatches as typeof base.stats.weatherCatches) : {};

  const b = isObj(raw.boat) ? raw.boat : {};
  base.boat = { x: num(b.x, Number.NaN, -1300, 1300), z: num(b.z, Number.NaN, -1300, 1300), yaw: num(b.yaw, 0) };

  const w = isObj(raw.world) ? raw.world : {};
  base.world = {
    region: REGION_BY_ID.has(w.region as RegionId) ? (w.region as RegionId) : 'azure',
    x: num(w.x, Number.NaN, -1300, 1300),
    y: num(w.y, 0, -50, 200),
    z: num(w.z, Number.NaN, -1300, 1300),
    yaw: num(w.yaw, 0),
    hour: num(w.hour, 17.4, 0, 24),
    day: Math.floor(num(w.day, 1, 1)),
    freeMode: w.freeMode === true,
    freeWeather: WEATHER.includes(w.freeWeather as WeatherId) ? (w.freeWeather as WeatherId) : 'clear',
    onBoat: w.onBoat === true,
  };

  base.unlocks.diveCam = isObj(raw.unlocks) && raw.unlocks.diveCam === true;

  const s = isObj(raw.settings) ? raw.settings : {};
  const ds = defaultSettings();
  const vol = isObj(s.volumes) ? s.volumes : {};
  base.settings = {
    quality: (['auto', 'high', 'medium', 'low'] as const).find((x) => x === s.quality) ?? ds.quality,
    shadows: (['off', 'low', 'high'] as const).find((x) => x === s.shadows) ?? ds.shadows,
    theme: (['light', 'dark', 'system'] as const).find((x) => x === s.theme) ?? ds.theme,
    touchSensitivity: num(s.touchSensitivity, 1, 0.3, 3),
    mouseSensitivity: num(s.mouseSensitivity, 1, 0.2, 3),
    invertY: s.invertY === true,
    volumes: {
      master: num(vol.master, ds.volumes.master, 0, 1),
      ambient: num(vol.ambient, ds.volumes.ambient, 0, 1),
      sfx: num(vol.sfx, ds.volumes.sfx, 0, 1),
      ui: num(vol.ui, ds.volumes.ui, 0, 1),
    },
    muted: s.muted === true,
    reducedMotion: s.reducedMotion === true,
    horror: s.horror !== false,
  };

  base.updatedAt = num(raw.updatedAt, Date.now());
  base.version = SAVE_VERSION;
  return base;
}

export function loadSaveObject(raw: unknown): SaveData {
  return sanitize(migrate(raw));
}

export function exportSave(save: SaveData): string {
  return JSON.stringify({ format: 'tideline-save', ...save }, (_k, v) => (typeof v === 'number' && Number.isNaN(v) ? null : v), 2);
}

export function importSave(text: string): SaveData {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new SaveFormatError('檔案不是有效的 JSON');
  }
  if (!isObj(parsed) || parsed.format !== 'tideline-save') throw new SaveFormatError('這不是 TIDELINE 存檔');
  const { format: _f, ...rest } = parsed;
  return loadSaveObject(rest);
}
