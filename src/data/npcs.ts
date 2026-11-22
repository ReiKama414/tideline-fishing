import { FISH } from './fish';
import { TACKLE_BY_ID } from './gear';
import { getRegion } from './regions';
import type { FishSpecies, RegionId, TimeSlot, WeatherId } from './types';

export type NpcKind = 'shop' | 'ferry' | 'guide';

export interface NpcDef {
  id: string;
  name: string;
  title: string;
  kind: NpcKind;
  region: RegionId;
  model: string;
  /** Sitting and leaning figures keep their pose; standing ones turn to face the player. */
  still: boolean;
  greet: string[];
}

export const FERRY_FEE = 30;

const ferryman = (region: RegionId): NpcDef => ({
  id: `ferry_${region}`,
  name: '老周',
  title: '渡船',
  kind: 'ferry',
  region,
  model: 'npc_ferry',
  still: false,
  greet: ['要過海嗎？島跟島之間靠我這條船，不然你自己開也行。', '風向不錯，上船吧。想去哪？', '這片海我跑了四十年，閉著眼都到得了。'],
});

export const NPCS: readonly NpcDef[] = [
  { id: 'shop', name: '阿海', title: '潮線釣具店老闆', kind: 'shop', region: 'azure', model: 'npc_shop', still: true, greet: ['來啦。魚賣我，餌跟我買，這島上就我一家。', '剛到一批鐵板，要看看嗎？', '線斷了別怪線，先看看你的洩力。'] },
  ...(['azure', 'lantern', 'coral', 'moon', 'deep'] as const).map(ferryman),
  { id: 'guide_azure', name: '小舟', title: '碼頭釣客', kind: 'guide', region: 'azure', model: 'npc_guide', still: false, greet: ['我每天都在這。問我就對了。'] },
  { id: 'guide_lantern', name: '林伯', title: '燈塔看守', kind: 'guide', region: 'lantern', model: 'npc_old', still: true, greet: ['這座燈亮了六十年。燈要是自己閃，就快回家。', '夜裡碼頭上如果有人坐著，那不是我。'] },
  { id: 'guide_coral', name: '阿珊', title: '潛水員', kind: 'guide', region: 'coral', model: 'npc_diver', still: false, greet: ['水下我全看過了。想知道牠們在哪，問我。'] },
  { id: 'guide_moon', name: '夜叔', title: '夜釣客', kind: 'guide', region: 'moon', model: 'npc_old', still: true, greet: ['入夜就別留在碼頭了。聽到木板響，別回頭。', '二十年前有個人在這裡釣魚，後來就一直沒回家。他還在釣。', '你身後要是多了個人，不要看他。'] },
  { id: 'guide_deep', name: '船長', title: '老遠洋船長', kind: 'guide', region: 'deep', model: 'npc_guide', still: false, greet: ['這條海溝底下有你沒見過的東西。沒帶夠線就別惹牠們。'] },
];

/** Best-biting species here and now: what a local would tell you. */
export function whatsBiting(region: RegionId, time: TimeSlot, weather: WeatherId): FishSpecies[] {
  const rank = (s: FishSpecies): number => (s.activeTimes.includes(time) ? 2 : 0) + (s.weatherBonus?.[weather] ?? 1) - ['common', 'uncommon', 'rare', 'epic', 'legendary'].indexOf(s.rarity) * 0.35;
  return FISH.filter((s) => s.regions.includes(region) && s.activeTimes.includes(time)).sort((a, b) => rank(b) - rank(a)).slice(0, 3);
}

export function biteTip(region: RegionId, time: TimeSlot, weather: WeatherId): string {
  const list = whatsBiting(region, time, weather);
  const here = getRegion(region).nameZh;
  if (list.length === 0) return `這個時間${here}沒什麼動靜，換個時段或換個地方吧。`;
  const names = list.map((s) => s.nameZh).join('、');
  const top = list[0]!;
  const bait = TACKLE_BY_ID.get(top.preferred[0]!)?.nameZh ?? top.preferred[0];
  return `現在${here}${names}比較活躍。想釣${top.nameZh}，用${bait}，水深 ${top.depth[0]} 到 ${Math.min(top.depth[1], 40)} 公尺。`;
}

export const GUIDE_TIPS: readonly string[] = [
  '浮標輕輕抖是魚在試探，別急。整個被拖下去才揚竿。',
  '魚衝的時候別硬收，鉤會鬆。牠停下來你再收。',
  '水面突然冒泡、海鳥在叫，就是魚群上來了，往那邊拋。',
  '魚跳起來要放手，線繃著一定脫鉤。',
  '想跨島，找碼頭的老周，或是開你那條小船。',
  '蹲著走魚比較不怕你。按 C 試試。',
  '半夜一個人待在碼頭？你比我勇敢。',
];
