import type { GearSlot } from '@/data/gear';
import type { RegionId, WeatherId } from '@/data/types';

export const SAVE_VERSION = 3;

export interface CaughtFish {
  uid: string;
  speciesId: string;
  weightKg: number;
  lengthCm: number;
  regionId: RegionId;
  caughtAt: number;
}

export interface DexEntry {
  count: number;
  released: number;
  bestWeightKg: number;
  bestLengthCm: number;
  firstCaughtAt: number;
  sighted?: boolean;
}

export interface Stats {
  casts: number;
  catches: number;
  releases: number;
  sold: number;
  coinsEarned: number;
  coinsSpent: number;
  longestCastM: number;
  biggestKg: number;
  lineBreaks: number;
  escapes: number;
  missedBites: number;
  photos: number;
  boatMeters: number;
  regionCatches: Partial<Record<RegionId, number>>;
  weatherCatches: Partial<Record<WeatherId, number>>;
  nightCatches: number;
  regionsVisited: RegionId[];
  gearBought: number;
  upgrades: number;
  jumpFightsWon: number;
  ghostMeetings: number;
}

export interface Settings {
  quality: 'auto' | 'high' | 'medium' | 'low';
  shadows: 'off' | 'low' | 'high';
  theme: 'light' | 'dark' | 'system';
  touchSensitivity: number;
  mouseSensitivity: number;
  invertY: boolean;
  volumes: { master: number; ambient: number; sfx: number; ui: number };
  muted: boolean;
  reducedMotion: boolean;
  horror: boolean;
}

export interface SaveData {
  version: number;
  createdAt: number;
  updatedAt: number;
  player: { level: number; xp: number; coins: number; playSeconds: number };
  gear: {
    owned: string[];
    equipped: Record<GearSlot, string>;
    upgrades: Record<string, number>;
    durability: Record<string, number>;
  };
  tackle: { counts: Record<string, number>; equipped: string };
  cooler: CaughtFish[];
  dex: Record<string, DexEntry>;
  quests: { progress: Record<string, number>; claimed: string[] };
  daily: { dateKey: string; progress: Record<string, number>; claimed: string[] };
  achievements: Record<string, number>;
  stats: Stats;
  boat: { x: number; z: number; yaw: number };
  world: { region: RegionId; x: number; y: number; z: number; yaw: number; hour: number; day: number; freeMode: boolean; freeWeather: WeatherId; onBoat: boolean };
  unlocks: { diveCam: boolean };
  settings: Settings;
}

export function defaultSettings(): Settings {
  return {
    quality: 'auto',
    shadows: 'high',
    theme: 'system',
    touchSensitivity: 1,
    mouseSensitivity: 1,
    invertY: false,
    volumes: { master: 0.8, ambient: 0.8, sfx: 0.9, ui: 0.7 },
    muted: false,
    reducedMotion: false,
    horror: true,
  };
}

export function emptyStats(): Stats {
  return {
    casts: 0, catches: 0, releases: 0, sold: 0, coinsEarned: 0, coinsSpent: 0, longestCastM: 0, biggestKg: 0,
    lineBreaks: 0, escapes: 0, missedBites: 0, photos: 0, boatMeters: 0, regionCatches: {}, weatherCatches: {},
    nightCatches: 0, regionsVisited: [], gearBought: 0, upgrades: 0, jumpFightsWon: 0, ghostMeetings: 0,
  };
}

export function newSave(now = Date.now()): SaveData {
  return {
    version: SAVE_VERSION,
    createdAt: now,
    updatedAt: now,
    player: { level: 1, xp: 0, coins: 300, playSeconds: 0 },
    gear: {
      owned: ['rod_reed', 'reel_1000', 'line_mono6', 'hook_small', 'float_small', 'float_none', 'box_small'],
      equipped: { rod: 'rod_reed', reel: 'reel_1000', line: 'line_mono6', hook: 'hook_small', float: 'float_small', toolbox: 'box_small' },
      upgrades: {},
      durability: {},
    },
    tackle: { counts: { worm: 24, shrimp: 10 }, equipped: 'worm' },
    cooler: [],
    dex: {},
    quests: { progress: {}, claimed: [] },
    daily: { dateKey: '', progress: {}, claimed: [] },
    achievements: {},
    stats: emptyStats(),
    boat: { x: Number.NaN, z: Number.NaN, yaw: 0 },
    world: { region: 'azure', x: Number.NaN, y: 0, z: Number.NaN, yaw: 0, hour: 17.4, day: 1, freeMode: false, freeWeather: 'clear', onBoat: false },
    unlocks: { diveCam: false },
    settings: defaultSettings(),
  };
}
