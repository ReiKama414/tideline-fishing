export type RegionId = 'lantern' | 'azure' | 'coral' | 'deep' | 'moon';
export type TimeSlot = 'dawn' | 'morning' | 'noon' | 'dusk' | 'night';
export type WeatherId = 'clear' | 'partly' | 'overcast' | 'drizzle' | 'storm' | 'mist';
export type Rarity = 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary';
export type FishCategory = 'small' | 'reef' | 'predator' | 'pelagic';
/** How a fish fights: drives phase selection inside the fight simulation. */
export type FightStyle = 'darter' | 'bulldog' | 'runner' | 'sounder' | 'leaper';

export type BodyShape = 'fusiform' | 'deep' | 'slender' | 'flat' | 'disc' | 'billfish' | 'shark' | 'eel' | 'tuna' | 'grouper';
export type FishPattern = 'plain' | 'bars' | 'stripes' | 'spots' | 'mottled' | 'neon' | 'bands';

export interface FishLook {
  shape: BodyShape;
  top: string;
  side: string;
  belly: string;
  accent: string;
  pattern: FishPattern;
  fin: string;
  glow?: boolean;
}

export interface FishSpecies {
  id: string;
  nameZh: string;
  nameEn: string;
  category: FishCategory;
  rarity: Rarity;
  regions: RegionId[];
  depth: [number, number];
  activeTimes: TimeSlot[];
  weatherBonus?: Partial<Record<WeatherId, number>>;
  preferred: string[];
  weightKg: [number, number];
  lengthCm: [number, number];
  speed: number;
  strength: number;
  stamina: number;
  wariness: number;
  fight: FightStyle;
  pricePerKg: number;
  school: [number, number];
  look: FishLook;
  note: string;
}
