export type GearSlot = 'rod' | 'reel' | 'line' | 'hook' | 'float' | 'toolbox';

export interface GearStats {
  castDistance: number;
  rodPowerKg: number;
  rodFlex: number;
  reelSpeed: number;
  dragKg: number;
  lineCapacity: number;
  lineBreakKg: number;
  lineVisibility: number;
  hookHold: number;
  floatDepth: number;
  floatSensitivity: number;
  coolerSlots: number;
  tackleSlots: number;
}

export interface GearItem {
  id: string;
  slot: GearSlot;
  nameZh: string;
  nameEn: string;
  desc: string;
  price: number;
  unlockLevel: number;
  stats: Partial<GearStats>;
  /** Cost per upgrade level; length is the maximum upgrade level. */
  upgradeCosts: number[];
  durability?: number;
}

export interface TackleItem {
  id: string;
  kind: 'bait' | 'lure';
  nameZh: string;
  nameEn: string;
  desc: string;
  /** Pack price for bait, unit price for lures. */
  price: number;
  packSize: number;
  unlockLevel: number;
  attract: number;
  /** Sweet spot of target fish weight (kg); larger baits discourage tiny fish. */
  targetKg: number;
  /** Depth the lure runs at while retrieved; undefined means it follows the float rig. */
  runDepth?: number;
}

export const GEAR: readonly GearItem[] = [
  { id: 'rod_reed', slot: 'rod', nameZh: '蘆葦入門竿', nameEn: 'Reed Starter', desc: '輕巧好拋，負荷有限。', price: 0, unlockLevel: 1, stats: { castDistance: 34, rodPowerKg: 7, rodFlex: 0.7 }, upgradeCosts: [160, 320, 640], durability: 100 },
  { id: 'rod_harbor', slot: 'rod', nameZh: '港灣磯釣竿', nameEn: 'Harbor Iso', desc: '軟調竿身，吸收衝擊的能力好。', price: 900, unlockLevel: 3, stats: { castDistance: 46, rodPowerKg: 14, rodFlex: 0.85 }, upgradeCosts: [420, 820, 1500], durability: 130 },
  { id: 'rod_surf', slot: 'rod', nameZh: '長灘遠投竿', nameEn: 'Longshore Surf', desc: '拋投距離最遠的岸釣竿。', price: 2600, unlockLevel: 5, stats: { castDistance: 78, rodPowerKg: 22, rodFlex: 0.6 }, upgradeCosts: [900, 1800, 3200], durability: 150 },
  { id: 'rod_jigging', slot: 'rod', nameZh: '鐵板船釣竿', nameEn: 'Ironback Jigger', desc: '硬調船竿，能壓住中大型魚。', price: 6800, unlockLevel: 7, stats: { castDistance: 52, rodPowerKg: 48, rodFlex: 0.5 }, upgradeCosts: [2200, 4200, 7800], durability: 200 },
  { id: 'rod_bluewater', slot: 'rod', nameZh: '藍水巨物竿', nameEn: 'Bluewater Titan', desc: '為旗魚與鮪魚打造的重型竿。', price: 24000, unlockLevel: 10, stats: { castDistance: 60, rodPowerKg: 120, rodFlex: 0.62 }, upgradeCosts: [7000, 13000, 24000], durability: 280 },

  { id: 'reel_1000', slot: 'reel', nameZh: '1000 型紡車輪', nameEn: 'Tern 1000', desc: '入門小型捲線器。', price: 0, unlockLevel: 1, stats: { reelSpeed: 2.2, dragKg: 3.5, lineCapacity: 120 }, upgradeCosts: [140, 280, 560], durability: 100 },
  { id: 'reel_3000', slot: 'reel', nameZh: '3000 型紡車輪', nameEn: 'Tern 3000', desc: '岸釣全能款。', price: 780, unlockLevel: 3, stats: { reelSpeed: 3.0, dragKg: 7, lineCapacity: 200 }, upgradeCosts: [380, 760, 1400], durability: 130 },
  { id: 'reel_6000', slot: 'reel', nameZh: '6000 型重磯輪', nameEn: 'Breakwater 6000', desc: '防水封裝與大容量線杯。', price: 3400, unlockLevel: 6, stats: { reelSpeed: 3.5, dragKg: 16, lineCapacity: 320 }, upgradeCosts: [1100, 2200, 4000], durability: 170 },
  { id: 'reel_conv', slot: 'reel', nameZh: '雙軸鼓輪', nameEn: 'Deepline Conventional', desc: '高扭力鼓式輪。', price: 9500, unlockLevel: 8, stats: { reelSpeed: 3.2, dragKg: 34, lineCapacity: 520 }, upgradeCosts: [3000, 5600, 9800], durability: 230 },
  { id: 'reel_big', slot: 'reel', nameZh: '大物雙速輪', nameEn: 'Titan Two-Speed', desc: '頂級洩力與 900 公尺線容量。', price: 30000, unlockLevel: 11, stats: { reelSpeed: 3.8, dragKg: 70, lineCapacity: 900 }, upgradeCosts: [9000, 16000, 28000], durability: 300 },

  { id: 'line_mono6', slot: 'line', nameZh: '6 磅尼龍線', nameEn: 'Mono 6lb', desc: '便宜但能見度較高。', price: 0, unlockLevel: 1, stats: { lineBreakKg: 5.5, lineVisibility: 0.8 }, upgradeCosts: [90, 180, 360], durability: 100 },
  { id: 'line_mono15', slot: 'line', nameZh: '15 磅尼龍線', nameEn: 'Mono 15lb', desc: '中型魚的基本盤。', price: 420, unlockLevel: 2, stats: { lineBreakKg: 11, lineVisibility: 0.7 }, upgradeCosts: [240, 480, 900], durability: 120 },
  { id: 'line_fluoro', slot: 'line', nameZh: '碳氟隱形線', nameEn: 'Fluoro 20lb', desc: '水中幾乎看不見，警戒魚的剋星。', price: 1500, unlockLevel: 4, stats: { lineBreakKg: 14, lineVisibility: 0.25 }, upgradeCosts: [600, 1200, 2200], durability: 110 },
  { id: 'line_pe4', slot: 'line', nameZh: 'PE 4 號編織線', nameEn: 'Braid PE4', desc: '強度與重量比出色。', price: 4200, unlockLevel: 6, stats: { lineBreakKg: 28, lineVisibility: 0.55 }, upgradeCosts: [1400, 2600, 4800], durability: 160 },
  { id: 'line_pe10', slot: 'line', nameZh: 'PE 10 號巨物線', nameEn: 'Braid PE10', desc: '能承受遠洋巨物的衝擊。', price: 15000, unlockLevel: 9, stats: { lineBreakKg: 62, lineVisibility: 0.6 }, upgradeCosts: [4800, 9000, 16000], durability: 220 },

  { id: 'hook_small', slot: 'hook', nameZh: '袖鉤 8 號', nameEn: 'Sode #8', desc: '小型魚通用。', price: 0, unlockLevel: 1, stats: { hookHold: 0.85 }, upgradeCosts: [80, 160, 320] },
  { id: 'hook_chinu', slot: 'hook', nameZh: '千又鉤 3 號', nameEn: 'Chinu #3', desc: '鉤尖銳利，打擊更穩。', price: 360, unlockLevel: 2, stats: { hookHold: 1.0 }, upgradeCosts: [220, 440, 800] },
  { id: 'hook_circle', slot: 'hook', nameZh: '圓型鉤 5/0', nameEn: 'Circle 5/0', desc: '不易脫鉤，適合大魚。', price: 2200, unlockLevel: 6, stats: { hookHold: 1.2 }, upgradeCosts: [800, 1500, 2800] },
  { id: 'hook_forged', slot: 'hook', nameZh: '鍛造巨鉤 10/0', nameEn: 'Forged 10/0', desc: '不會變形的鍛造鋼鉤。', price: 8200, unlockLevel: 9, stats: { hookHold: 1.4 }, upgradeCosts: [2600, 5000, 9000] },

  { id: 'float_none', slot: 'float', nameZh: '鉛墜沉底', nameEn: 'Bottom Rig', desc: '不用浮標，讓餌沉到海底。', price: 0, unlockLevel: 1, stats: { floatDepth: 999, floatSensitivity: 0.6 }, upgradeCosts: [] },
  { id: 'float_small', slot: 'float', nameZh: '棒型小浮標', nameEn: 'Stick Float', desc: '餌深 1.5 公尺，咬餌訊號清楚。', price: 0, unlockLevel: 1, stats: { floatDepth: 1.5, floatSensitivity: 1.15 }, upgradeCosts: [] },
  { id: 'float_mid', slot: 'float', nameZh: '阿波浮標', nameEn: 'Awa Float', desc: '餌深 4 公尺。', price: 320, unlockLevel: 2, stats: { floatDepth: 4, floatSensitivity: 1.25 }, upgradeCosts: [] },
  { id: 'float_deep', slot: 'float', nameZh: '遠投大浮標', nameEn: 'Long-range Float', desc: '餌深 12 公尺。', price: 1400, unlockLevel: 5, stats: { floatDepth: 12, floatSensitivity: 1.05 }, upgradeCosts: [] },
  { id: 'float_balloon', slot: 'float', nameZh: '氣球遠洋浮具', nameEn: 'Balloon Rig', desc: '餌深 40 公尺，遠洋專用。', price: 5200, unlockLevel: 8, stats: { floatDepth: 40, floatSensitivity: 0.95 }, upgradeCosts: [] },

  { id: 'box_small', slot: 'toolbox', nameZh: '摺疊小工具箱', nameEn: 'Fold Box', desc: '保冷 8 尾、釣組 3 格。', price: 0, unlockLevel: 1, stats: { coolerSlots: 8, tackleSlots: 3 }, upgradeCosts: [260, 520] },
  { id: 'box_mid', slot: 'toolbox', nameZh: '防水工具箱', nameEn: 'Dry Box', desc: '保冷 16 尾、釣組 5 格。', price: 1200, unlockLevel: 4, stats: { coolerSlots: 16, tackleSlots: 5 }, upgradeCosts: [700, 1400] },
  { id: 'box_big', slot: 'toolbox', nameZh: '遠征冰箱組', nameEn: 'Expedition Cooler', desc: '保冷 30 尾、釣組 8 格。', price: 5600, unlockLevel: 7, stats: { coolerSlots: 30, tackleSlots: 8 }, upgradeCosts: [2400, 4600] },
];

export const TACKLE: readonly TackleItem[] = [
  { id: 'worm', kind: 'bait', nameZh: '沙蠶', nameEn: 'Sandworm', desc: '萬用小餌，小型魚的最愛。', price: 40, packSize: 12, unlockLevel: 1, attract: 1.0, targetKg: 0.4 },
  { id: 'shrimp', kind: 'bait', nameZh: '南極蝦', nameEn: 'Krill Shrimp', desc: '岸釣常備，中小型魚都吃。', price: 70, packSize: 10, unlockLevel: 1, attract: 1.1, targetKg: 1.5 },
  { id: 'crab', kind: 'bait', nameZh: '小螃蟹', nameEn: 'Shore Crab', desc: '磯釣黑鯛與底棲魚的利器。', price: 130, packSize: 8, unlockLevel: 2, attract: 1.0, targetKg: 3 },
  { id: 'cut_bait', kind: 'bait', nameZh: '鯖魚切片', nameEn: 'Cut Mackerel', desc: '氣味濃郁，吸引掠食魚。', price: 180, packSize: 8, unlockLevel: 3, attract: 1.1, targetKg: 8 },
  { id: 'squid', kind: 'bait', nameZh: '全身魷魚', nameEn: 'Whole Squid', desc: '大型底棲與深海魚的主食。', price: 320, packSize: 6, unlockLevel: 5, attract: 1.15, targetKg: 30 },
  { id: 'live_bait', kind: 'bait', nameZh: '活鰺餌', nameEn: 'Live Scad', desc: '掙扎的活餌，巨物難以抗拒。', price: 620, packSize: 5, unlockLevel: 7, attract: 1.3, targetKg: 80 },
  { id: 'spoon', kind: 'lure', nameZh: '金屬湯匙', nameEn: 'Silver Spoon', desc: '收線時閃爍，全水層通吃。', price: 260, packSize: 1, unlockLevel: 2, attract: 1.05, targetKg: 2, runDepth: 3 },
  { id: 'minnow', kind: 'lure', nameZh: '米諾', nameEn: 'Slim Minnow', desc: '模仿受傷小魚，慢收抽停。', price: 480, packSize: 1, unlockLevel: 3, attract: 1.1, targetKg: 4, runDepth: 1.5 },
  { id: 'popper', kind: 'lure', nameZh: '波趴', nameEn: 'Surface Popper', desc: '水面炸水，挑逗大型掠食魚。', price: 720, packSize: 1, unlockLevel: 4, attract: 1.1, targetKg: 10, runDepth: 0.2 },
  { id: 'jig', kind: 'lure', nameZh: '鐵板', nameEn: 'Metal Jig', desc: '快速沉到深層，上下抽動。', price: 980, packSize: 1, unlockLevel: 6, attract: 1.15, targetKg: 15, runDepth: 30 },
  { id: 'skirt', kind: 'lure', nameZh: '拖釣章魚裙', nameEn: 'Trolling Skirt', desc: '遠洋大型魚專用，收線時才有效。', price: 2400, packSize: 1, unlockLevel: 8, attract: 1.25, targetKg: 60, runDepth: 2 },
];

export const GEAR_BY_ID: ReadonlyMap<string, GearItem> = new Map(GEAR.map((g) => [g.id, g]));
export const TACKLE_BY_ID: ReadonlyMap<string, TackleItem> = new Map(TACKLE.map((t) => [t.id, t]));

export const SLOT_LABEL: Record<GearSlot, string> = { rod: '釣竿', reel: '捲線器', line: '魚線', hook: '魚鉤', float: '浮標', toolbox: '工具箱' };

/** Non-consumable item that is always available and never appears in the shop. */
export const DIVE_CAM_PRICE = 1800;
export const DIVE_CAM_LEVEL = 3;

export function getGear(id: string): GearItem {
  const g = GEAR_BY_ID.get(id);
  if (!g) throw new Error(`unknown gear: ${id}`);
  return g;
}

export function getTackle(id: string): TackleItem {
  const t = TACKLE_BY_ID.get(id);
  if (!t) throw new Error(`unknown tackle: ${id}`);
  return t;
}
