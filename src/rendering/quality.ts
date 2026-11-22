import type { OceanQuality } from '@/ocean/OceanSystem';
import type { Settings } from '@/persistence/schema';

export type QualityLevel = 'high' | 'medium' | 'low';

export interface QualityProfile {
  level: QualityLevel;
  maxDpr: number;
  minDpr: number;
  ocean: OceanQuality;
  cloudOctaves: number;
  cloudLighting: boolean;
  shadowMap: number;
  shadowRange: number;
  propView: number;
  terrainLod: readonly [number, number];
  maxFish: number;
  rain: number;
  lanternLights: number;
  antialias: boolean;
}

const PROFILES: Record<QualityLevel, QualityProfile> = {
  high: {
    level: 'high', maxDpr: 2, minDpr: 1, cloudOctaves: 5, cloudLighting: true, shadowMap: 2048, shadowRange: 90,
    ocean: { rings: 200, segments: 180, fragWaves: 8, ripples: 16, reflection: true },
    propView: 1, terrainLod: [240, 680], maxFish: 110, rain: 2600, lanternLights: 3, antialias: true,
  },
  medium: {
    level: 'medium', maxDpr: 1.5, minDpr: 0.85, cloudOctaves: 4, cloudLighting: true, shadowMap: 1024, shadowRange: 70,
    ocean: { rings: 140, segments: 128, fragWaves: 5, ripples: 10, reflection: false },
    propView: 0.7, terrainLod: [190, 520], maxFish: 70, rain: 1400, lanternLights: 2, antialias: true,
  },
  low: {
    level: 'low', maxDpr: 1.15, minDpr: 0.65, cloudOctaves: 3, cloudLighting: false, shadowMap: 512, shadowRange: 45,
    ocean: { rings: 90, segments: 84, fragWaves: 3, ripples: 6, reflection: false },
    propView: 0.42, terrainLod: [140, 380], maxFish: 38, rain: 700, lanternLights: 1, antialias: false,
  },
};

/** A rough guess at the device class; PerformanceMonitor then trims DPR at runtime. */
export function detectQuality(): QualityLevel {
  const nav = navigator as Navigator & { deviceMemory?: number };
  const touch = matchMedia('(pointer: coarse)').matches;
  if (touch) return (nav.deviceMemory ?? 4) >= 6 ? 'medium' : 'low';
  if ((nav.hardwareConcurrency ?? 4) <= 4) return 'medium';
  return 'high';
}

export function resolveQuality(s: Settings): QualityProfile {
  const level = s.quality === 'auto' ? detectQuality() : s.quality;
  return PROFILES[level];
}

export function shadowEnabled(s: Settings): boolean {
  return s.shadows !== 'off';
}

export function shadowSize(s: Settings, p: QualityProfile): number {
  return s.shadows === 'high' ? p.shadowMap : Math.min(p.shadowMap, 512);
}
