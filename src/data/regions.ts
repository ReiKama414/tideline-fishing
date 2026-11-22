import type { RegionId } from './types';

export interface RegionDef {
  id: RegionId;
  nameZh: string;
  nameEn: string;
  blurb: string;
  center: [number, number];
  radius: number;
  unlockLevel: number;
  ambience: 'rocky' | 'harbor' | 'reef' | 'open' | 'cove';
}

export const REGIONS: readonly RegionDef[] = [
  { id: 'azure', nameZh: '蔚藍灣', nameEn: 'Azure Bay', blurb: '明亮的海灣與木製碼頭，釣具店與船隻都在這裡。', center: [0, 0], radius: 420, unlockLevel: 1, ambience: 'harbor' },
  { id: 'lantern', nameZh: '燈塔岬', nameEn: 'Lantern Point', blurb: '燈塔下的岩岸，黃昏時適合磯釣。', center: [-660, 400], radius: 400, unlockLevel: 1, ambience: 'rocky' },
  { id: 'coral', nameZh: '珊瑚潟湖', nameEn: 'Coral Lagoon', blurb: '環礁內的淺水珊瑚礁，遍布熱帶魚。', center: [640, 430], radius: 400, unlockLevel: 3, ambience: 'reef' },
  { id: 'moon', nameZh: '月影灣', nameEn: 'Moonlit Cove', blurb: '峭壁環抱的海灣，夜裡海水會發光。', center: [700, -620], radius: 380, unlockLevel: 5, ambience: 'cove' },
  { id: 'deep', nameZh: '深海水道', nameEn: 'Deepwater Passage', blurb: '兩座海蝕柱之間的深海溝，大型遠洋魚的通道。', center: [-420, -700], radius: 480, unlockLevel: 7, ambience: 'open' },
];

export const REGION_BY_ID: ReadonlyMap<RegionId, RegionDef> = new Map(REGIONS.map((r) => [r.id, r]));

export function getRegion(id: RegionId): RegionDef {
  const r = REGION_BY_ID.get(id);
  if (!r) throw new Error(`unknown region ${id}`);
  return r;
}

export function regionAt(x: number, z: number): RegionDef {
  let best = REGIONS[0]!;
  let bd = Infinity;
  for (const r of REGIONS) {
    const d = Math.hypot(x - r.center[0], z - r.center[1]) / r.radius;
    if (d < bd) {
      bd = d;
      best = r;
    }
  }
  return best;
}
