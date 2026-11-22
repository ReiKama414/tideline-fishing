import type { RegionId, Rarity, TimeSlot, WeatherId } from './types';

export type Objective =
  | { kind: 'catch_any'; count: number }
  | { kind: 'catch_species'; species: string; count: number }
  | { kind: 'catch_region'; region: RegionId; count: number }
  | { kind: 'catch_rarity'; rarity: Rarity; count: number }
  | { kind: 'catch_weight'; kg: number }
  | { kind: 'catch_time'; time: TimeSlot; count: number }
  | { kind: 'catch_weather'; weather: WeatherId; count: number }
  | { kind: 'cast_distance'; meters: number }
  | { kind: 'sell_coins'; coins: number }
  | { kind: 'buy_gear'; count: number }
  | { kind: 'upgrade'; count: number }
  | { kind: 'visit_regions'; count: number }
  | { kind: 'boat_distance'; meters: number }
  | { kind: 'release'; count: number }
  | { kind: 'photo'; count: number }
  | { kind: 'dex_count'; count: number };

export interface Reward {
  coins: number;
  xp: number;
  tackle?: Record<string, number>;
}

export interface QuestDef {
  id: string;
  title: string;
  desc: string;
  objective: Objective;
  reward: Reward;
  requires?: string;
}

export const QUESTS: readonly QuestDef[] = [
  { id: 'q_first_catch', title: '第一尾魚', desc: '釣到任意一尾魚。', objective: { kind: 'catch_any', count: 1 }, reward: { coins: 120, xp: 60 } },
  { id: 'q_sell', title: '市場初體驗', desc: '在釣具店賣魚賺到 200 金幣。', objective: { kind: 'sell_coins', coins: 200 }, reward: { coins: 150, xp: 80 }, requires: 'q_first_catch' },
  { id: 'q_long_cast', title: '越拋越遠', desc: '單次拋投達到 30 公尺。', objective: { kind: 'cast_distance', meters: 30 }, reward: { coins: 150, xp: 80, tackle: { shrimp: 6 } } },
  { id: 'q_ten', title: '上手了', desc: '累積釣到 10 尾魚。', objective: { kind: 'catch_any', count: 10 }, reward: { coins: 300, xp: 200 }, requires: 'q_first_catch' },
  { id: 'q_buy', title: '添購新裝備', desc: '購買 1 件裝備。', objective: { kind: 'buy_gear', count: 1 }, reward: { coins: 200, xp: 120 }, requires: 'q_sell' },
  { id: 'q_upgrade', title: '磨刀不誤砍柴工', desc: '升級任意裝備 1 次。', objective: { kind: 'upgrade', count: 1 }, reward: { coins: 240, xp: 150 }, requires: 'q_sell' },
  { id: 'q_seabream', title: '磯邊的黑影', desc: '釣到 3 尾黑鯛。', objective: { kind: 'catch_species', species: 'black_seabream', count: 3 }, reward: { coins: 420, xp: 260, tackle: { crab: 8 } } },
  { id: 'q_lantern', title: '燈塔守望', desc: '在燈塔岬釣到 5 尾魚。', objective: { kind: 'catch_region', region: 'lantern', count: 5 }, reward: { coins: 500, xp: 320 } },
  { id: 'q_explore', title: '海圖繪製者', desc: '造訪 3 個區域。', objective: { kind: 'visit_regions', count: 3 }, reward: { coins: 450, xp: 300 } },
  { id: 'q_boat', title: '出港', desc: '駕船航行 500 公尺。', objective: { kind: 'boat_distance', meters: 500 }, reward: { coins: 300, xp: 200 } },
  { id: 'q_release', title: '留給下一代', desc: '放流 5 尾魚。', objective: { kind: 'release', count: 5 }, reward: { coins: 280, xp: 260 }, requires: 'q_first_catch' },
  { id: 'q_rain', title: '雨中作釣', desc: '在小雨中釣到 3 尾魚。', objective: { kind: 'catch_weather', weather: 'drizzle', count: 3 }, reward: { coins: 420, xp: 320 } },
  { id: 'q_night', title: '夜行者', desc: '在夜晚釣到 5 尾魚。', objective: { kind: 'catch_time', time: 'night', count: 5 }, reward: { coins: 520, xp: 380 } },
  { id: 'q_lagoon', title: '潟湖的色彩', desc: '在珊瑚潟湖釣到 6 尾魚。', objective: { kind: 'catch_region', region: 'coral', count: 6 }, reward: { coins: 700, xp: 500 } },
  { id: 'q_rare', title: '稀有獵手', desc: '釣到 1 尾稀有魚。', objective: { kind: 'catch_rarity', rarity: 'rare', count: 1 }, reward: { coins: 800, xp: 600 } },
  { id: 'q_heavy', title: '十公斤俱樂部', desc: '釣到 10 公斤以上的魚。', objective: { kind: 'catch_weight', kg: 10 }, reward: { coins: 1000, xp: 700 } },
  { id: 'q_photo', title: '水下攝影師', desc: '用潛水攝影機拍下 5 尾魚。', objective: { kind: 'photo', count: 5 }, reward: { coins: 600, xp: 420 } },
  { id: 'q_cove', title: '月影傳聞', desc: '在月影灣釣到 8 尾魚。', objective: { kind: 'catch_region', region: 'moon', count: 8 }, reward: { coins: 1600, xp: 1100 } },
  { id: 'q_dex', title: '魚類學者', desc: '圖鑑收錄 15 種魚。', objective: { kind: 'dex_count', count: 15 }, reward: { coins: 2500, xp: 1500 } },
  { id: 'q_epic', title: '深海的傳說', desc: '釣到 1 尾史詩級魚。', objective: { kind: 'catch_rarity', rarity: 'epic', count: 1 }, reward: { coins: 4000, xp: 2400 } },
  { id: 'q_marlin', title: '老人與海', desc: '釣到黑皮旗魚。', objective: { kind: 'catch_species', species: 'blue_marlin', count: 1 }, reward: { coins: 15000, xp: 8000 } },
];

export interface DailyTemplate {
  id: string;
  make(r: () => number): { title: string; objective: Objective; reward: Reward };
}

const pick = <T,>(list: readonly T[], r: () => number): T => list[Math.floor(r() * list.length)]!;

const DAILY_REGIONS: readonly [RegionId, string][] = [['azure', '蔚藍灣'], ['lantern', '燈塔岬']];

export const DAILY_TEMPLATES: readonly DailyTemplate[] = [
  { id: 'd_catch', make: (r) => { const n = 4 + Math.floor(r() * 5); return { title: `今天釣到 ${n} 尾魚`, objective: { kind: 'catch_any', count: n }, reward: { coins: 80 * n, xp: 50 * n } }; } },
  { id: 'd_region', make: (r) => { const [id, name] = pick(DAILY_REGIONS, r); return { title: `在${name}釣到 3 尾魚`, objective: { kind: 'catch_region', region: id, count: 3 }, reward: { coins: 300, xp: 220 } }; } },
  { id: 'd_cast', make: (r) => { const m = 20 + Math.floor(r() * 3) * 5; return { title: `單次拋投 ${m} 公尺`, objective: { kind: 'cast_distance', meters: m }, reward: { coins: 180, xp: 120 } }; } },
  { id: 'd_release', make: () => ({ title: '放流 2 尾魚', objective: { kind: 'release', count: 2 }, reward: { coins: 200, xp: 200 } }) },
  { id: 'd_sell', make: (r) => { const c = 300 + Math.floor(r() * 4) * 100; return { title: `賣魚賺 ${c} 金幣`, objective: { kind: 'sell_coins', coins: c }, reward: { coins: Math.round(c * 0.4), xp: 180 } }; } },
  { id: 'd_dusk', make: () => ({ title: '在黃昏釣到 2 尾魚', objective: { kind: 'catch_time', time: 'dusk', count: 2 }, reward: { coins: 260, xp: 200 } }) },
];

export interface AchievementDef {
  id: string;
  title: string;
  desc: string;
}

export const ACHIEVEMENTS: readonly AchievementDef[] = [
  { id: 'a_first', title: '開竿', desc: '釣到第一尾魚' },
  { id: 'a_50', title: '老手', desc: '累積釣到 50 尾魚' },
  { id: 'a_200', title: '海的朋友', desc: '累積釣到 200 尾魚' },
  { id: 'a_cast60', title: '遠投名人', desc: '單次拋投達到 60 公尺' },
  { id: 'a_100kg', title: '百公斤', desc: '釣到 100 公斤以上的魚' },
  { id: 'a_legend', title: '傳說見證者', desc: '釣到傳說級魚' },
  { id: 'a_dex10', title: '初階圖鑑', desc: '收錄 10 種魚' },
  { id: 'a_dex_all', title: '全圖鑑', desc: '收錄全部魚種' },
  { id: 'a_rich', title: '滿載而歸', desc: '累積賺到 50,000 金幣' },
  { id: 'a_regions', title: '環遊群島', desc: '造訪全部五個區域' },
  { id: 'a_leap', title: '壓竿大師', desc: '贏下一場對手跳躍 3 次以上的搏魚' },
  { id: 'a_storm', title: '風暴騎士', desc: '在大雨中釣到魚' },
  { id: 'a_lv10', title: '十級釣手', desc: '達到 10 級' },
  { id: 'a_conservation', title: '海洋守護者', desc: '放流 25 尾魚' },
  { id: 'a_photo', title: '影像紀錄', desc: '拍攝 20 尾魚' },
  { id: 'a_ghost', title: '別回頭', desc: '在夜裡的碼頭遇見牠' },
];
