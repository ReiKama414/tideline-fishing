import { create } from 'zustand';
import type { FishingState } from '@/fishing/machine';
import type { Notice } from '@/progression/progression';
import type { RegionId, WeatherId } from '@/data/types';
import { newSave, type CaughtFish, type SaveData } from '@/persistence/schema';

export type Screen = 'title' | 'loading' | 'play';
export type MenuTab = 'pause' | 'journal' | 'gear' | 'shop' | 'quests' | 'map' | 'settings';

export interface Toast {
  id: number;
  kind: Notice['kind'] | 'info' | 'warn';
  title: string;
  detail?: string;
}

export interface CatchCard {
  fish: CaughtFish;
  value: number;
  xp: number;
  isNew: boolean;
  isRecord: boolean;
  fightSeconds: number;
  coolerFull: boolean;
}

export interface Banner {
  title: string;
  subtitle: string;
  key: number;
}

export interface Prompt {
  key: string;
  label: string;
  action: 'interact' | 'stand';
}

export type PlayerMode = 'walk' | 'drive' | 'stand' | 'dive';

interface UiState {
  screen: Screen;
  menu: MenuTab | null;
  save: SaveData;
  hasSave: boolean;
  loadProgress: number;
  loadLabel: string;
  fishing: FishingState;
  mode: PlayerMode;
  region: RegionId;
  weather: WeatherId;
  prompts: Prompt[];
  toasts: Toast[];
  banner: Banner | null;
  catchCard: CatchCard | null;
  contextLost: boolean;
  savedAt: number;
  touch: boolean;
  mouseFree: boolean;
  /** Id of the NPC being spoken to. */
  dialog: string | null;
  /** Changes to trigger the crossing fade. */
  fadeKey: number;
  set: (p: Partial<UiState>) => void;
  setSave: (s: SaveData) => void;
  toast: (t: Omit<Toast, 'id'>) => void;
  dropToast: (id: number) => void;
}

let toastId = 1;

export const useUi = create<UiState>((set) => ({
  screen: 'title',
  menu: null,
  save: newSave(),
  hasSave: false,
  loadProgress: 0,
  loadLabel: '',
  fishing: 'IDLE',
  mode: 'walk',
  region: 'azure',
  weather: 'clear',
  prompts: [],
  toasts: [],
  banner: null,
  catchCard: null,
  contextLost: false,
  savedAt: 0,
  touch: false,
  mouseFree: true,
  dialog: null,
  fadeKey: 0,
  set: (p) => set(p),
  setSave: (save) => set({ save }),
  toast: (t) => set((s) => ({ toasts: [...s.toasts.slice(-3), { ...t, id: toastId++ }] })),
  dropToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));

/** Per-frame readouts. Written by the simulation, read by the HUD through refs, never via React state. */
export const hud = {
  hour: 17.5,
  day: 1,
  charge: 0,
  aimDistance: 0,
  aimValid: true,
  aimScreenX: 0.5,
  aimScreenY: 0.5,
  aimOnScreen: false,
  tension: 0,
  rodLoad: 0,
  lineOut: 0,
  lineCapacity: 100,
  fishStamina: 1,
  dragPercent: 60,
  slipping: false,
  fightHint: '',
  /** Which way to lean the rod: -1 left, +1 right, 0 no need. */
  fightSide: 0,
  /** Game time of the last float twitch. */
  nibbleAt: -10,
  fightDanger: false,
  biteLeft: 0,
  baitDepth: 0,
  waterDepth: 0,
  boatSpeed: 0,
  engineOn: false,
  fps: 0,
  drawCalls: 0,
  triangles: 0,
  diveDepth: 0,
  diveRange: 0,
};
