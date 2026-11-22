import { clamp, clamp01, hash2, lerp, smoothstep } from '@/core/math';
import type { TimeSlot, WeatherId } from '@/data/types';

export type RGB = [number, number, number];

interface SkyKey {
  h: number;
  zenith: RGB;
  horizon: RGB;
  halo: RGB;
  sun: RGB;
  sunI: number;
  ambSky: RGB;
  ambGround: RGB;
  ambI: number;
  deep: RGB;
  shallow: RGB;
  cloudLit: RGB;
  cloudDark: RGB;
}

const hex = (s: string): RGB => {
  const n = parseInt(s.slice(1), 16);
  const lin = (v: number): number => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return [lin((n >> 16) & 255), lin((n >> 8) & 255), lin(n & 255)];
};

const K = (h: number, zenith: string, horizon: string, halo: string, sun: string, sunI: number, ambSky: string, ambGround: string, ambI: number, deep: string, shallow: string, cloudLit: string, cloudDark: string): SkyKey => ({
  h, zenith: hex(zenith), horizon: hex(horizon), halo: hex(halo), sun: hex(sun), sunI, ambSky: hex(ambSky), ambGround: hex(ambGround), ambI, deep: hex(deep), shallow: hex(shallow), cloudLit: hex(cloudLit), cloudDark: hex(cloudDark),
});

/** Hand-tuned palette around the clock, in sRGB, converted to linear at load. */
const KEYS: readonly SkyKey[] = [
  K(0.0, '#0a1430', '#1e3050', '#1c2c4c', '#9fb5e0', 0.95, '#3f5f8e', '#1c2433', 0.62, '#0a1e36', '#1a5266', '#46587a', '#0a1020'),
  K(4.6, '#0e1834', '#26344f', '#2a3656', '#9fb5e0', 0.8, '#425f8c', '#1c2433', 0.6, '#0a1e36', '#1a5266', '#4a5c7c', '#0c1324'),
  K(5.7, '#2a3a6a', '#d88a68', '#f6a877', '#ffae74', 0.5, '#65708f', '#3a3236', 0.55, '#102338', '#1f6464', '#f2b08e', '#4a4560'),
  K(6.6, '#5c84bd', '#f4c49c', '#ffd2a0', '#ffc78e', 1.5, '#9db0cc', '#6b5e50', 0.8, '#123a55', '#2f8c86', '#ffe2c0', '#7c7e92'),
  K(9.0, '#3f7fc8', '#bcdcf0', '#e8f2fa', '#fff1dc', 2.7, '#a9c8e8', '#7a7664', 1.0, '#0e4a70', '#2fb2ac', '#ffffff', '#a0adbd'),
  K(12.5, '#2f74c4', '#b2d8f0', '#eef6fc', '#fffaf0', 3.1, '#b4d0ec', '#868470', 1.1, '#0b5280', '#2fc4bc', '#ffffff', '#a8b4c2'),
  K(16.0, '#3a78c0', '#c6dcec', '#f6e8d0', '#fff0d4', 2.7, '#b0c8e0', '#807660', 1.0, '#0f4c72', '#2db0a8', '#fffaf0', '#a0a8b8'),
  K(17.3, '#2f4590', '#f0a868', '#f6a860', '#ffb860', 2.3, '#8f92b8', '#6a5448', 0.78, '#10264e', '#1e5a66', '#ffcf94', '#6a5c88'),
  K(18.2, '#2a2a78', '#ee7f4a', '#ff8a3e', '#ff8a3a', 1.7, '#7a6f9c', '#4e3a3c', 0.62, '#0e1638', '#1b3f58', '#ffa860', '#54407a'),
  K(18.9, '#1a1d58', '#b24a50', '#e0603e', '#ff6a30', 0.6, '#4c4a76', '#322a34', 0.48, '#0a1030', '#163246', '#d87460', '#352c58'),
  K(19.7, '#0e1638', '#3a3556', '#4c3d60', '#9fb5e0', 0.2, '#2e3a58', '#14161f', 0.38, '#050e20', '#0f303e', '#5c5578', '#10142c'),
  K(21.0, '#0a1430', '#1e3050', '#1e2c4c', '#9fb5e0', 0.95, '#3f5f8e', '#1c2433', 0.62, '#0a1e36', '#1a5266', '#46587a', '#0a1020'),
  K(24.0, '#0a1430', '#1e3050', '#1c2c4c', '#9fb5e0', 0.95, '#3f5f8e', '#1c2433', 0.62, '#0a1e36', '#1a5266', '#46587a', '#0a1020'),
];

const mix3 = (a: RGB, b: RGB, t: number): RGB => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const scale3 = (a: RGB, k: number): RGB => [a[0] * k, a[1] * k, a[2] * k];
const luma = (c: RGB): number => c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;
const desat = (c: RGB, t: number): RGB => {
  const l = luma(c);
  return mix3(c, [l, l, l], t);
};

export interface WeatherParams {
  cloud: number;
  rain: number;
  fog: number;
  wave: number;
  wind: number;
  light: number;
  desat: number;
}

export const WEATHERS: Record<WeatherId, WeatherParams> = {
  clear: { cloud: 0.32, rain: 0, fog: 0.00011, wave: 0.8, wind: 3, light: 1, desat: 0 },
  partly: { cloud: 0.58, rain: 0, fog: 0.00014, wave: 1, wind: 5, light: 0.92, desat: 0.08 },
  overcast: { cloud: 0.9, rain: 0, fog: 0.0003, wave: 1.15, wind: 7, light: 0.42, desat: 0.5 },
  drizzle: { cloud: 0.94, rain: 0.35, fog: 0.0007, wave: 1.25, wind: 8, light: 0.34, desat: 0.6 },
  storm: { cloud: 1, rain: 1, fog: 0.0016, wave: 1.9, wind: 15, light: 0.2, desat: 0.72 },
  mist: { cloud: 0.7, rain: 0, fog: 0.0062, wave: 0.55, wind: 1.5, light: 0.5, desat: 0.5 },
};

export const WEATHER_LABEL: Record<WeatherId, string> = { clear: '晴天', partly: '多雲', overcast: '陰天', drizzle: '小雨', storm: '大雨', mist: '薄霧' };
export const TIME_LABEL: Record<TimeSlot, string> = { dawn: '清晨', morning: '上午', noon: '正午', dusk: '黃昏', night: '夜晚' };

export function timeSlot(hour: number): TimeSlot {
  const h = ((hour % 24) + 24) % 24;
  if (h >= 5 && h < 8) return 'dawn';
  if (h >= 8 && h < 11) return 'morning';
  if (h >= 11 && h < 16.5) return 'noon';
  if (h >= 16.5 && h < 19.7) return 'dusk';
  return 'night';
}

export function blendWeather(a: WeatherParams, b: WeatherParams, t: number): WeatherParams {
  return {
    cloud: lerp(a.cloud, b.cloud, t),
    rain: lerp(a.rain, b.rain, t),
    fog: lerp(a.fog, b.fog, t),
    wave: lerp(a.wave, b.wave, t),
    wind: lerp(a.wind, b.wind, t),
    light: lerp(a.light, b.light, t),
    desat: lerp(a.desat, b.desat, t),
  };
}

/** Deterministic forecast: each 6 in-game hours gets a weather drawn from a weighted table. */
export function weatherAt(day: number, hour: number): WeatherId {
  // The first evening is always fair, so a new player meets the islands at their best.
  if (day === 1) return hour < 21 ? 'clear' : 'partly';
  const slot = Math.floor(hour / 6);
  const r = hash2(day, slot, 4242);
  if (r < 0.34) return 'clear';
  if (r < 0.6) return 'partly';
  if (r < 0.76) return 'overcast';
  if (r < 0.87) return 'drizzle';
  if (r < 0.93) return 'storm';
  return 'mist';
}

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

/** The sun climbs from this bearing and sets opposite it. */
export const SUN_RISE_AXIS = { x: 0.447, y: 0, z: 0.894 };
const SUN_UP_AXIS = { x: 0, y: 0.93, z: 0.37 };

export function sunDirection(hour: number): Vec3Like {
  const th = ((hour - 6.3) / 12.2) * Math.PI;
  const c = Math.cos(th);
  const s = Math.sin(th);
  const x = SUN_RISE_AXIS.x * c + SUN_UP_AXIS.x * s;
  const y = SUN_RISE_AXIS.y * c + SUN_UP_AXIS.y * s;
  const z = SUN_RISE_AXIS.z * c + SUN_UP_AXIS.z * s;
  const l = Math.hypot(x, y, z);
  return { x: x / l, y: y / l, z: z / l };
}

export interface Env {
  hour: number;
  slot: TimeSlot;
  sunDir: Vec3Like;
  moonDir: Vec3Like;
  /** Direction of the light that casts shadows, sun by day and moon by night. */
  lightDir: Vec3Like;
  zenith: RGB;
  horizon: RGB;
  halo: RGB;
  sunColor: RGB;
  sunIntensity: number;
  sunVisible: number;
  ambSky: RGB;
  ambGround: RGB;
  ambIntensity: number;
  deepWater: RGB;
  shallowWater: RGB;
  cloudLit: RGB;
  cloudDark: RGB;
  fogColor: RGB;
  fogDensity: number;
  cloud: number;
  rain: number;
  waveScale: number;
  wind: number;
  stars: number;
  night: number;
  /** 0..1 of how far the player can read the water, used by gameplay. */
  visibility: number;
}

export function computeEnv(hourIn: number, w: WeatherParams): Env {
  const hour = ((hourIn % 24) + 24) % 24;
  let i = 0;
  while (i < KEYS.length - 2 && KEYS[i + 1]!.h <= hour) i++;
  const a = KEYS[i]!;
  const b = KEYS[i + 1]!;
  const t = clamp01((hour - a.h) / (b.h - a.h));

  const sunDir = sunDirection(hour);
  const moonDir = { x: -sunDir.x * 0.8 + 0.2, y: Math.abs(-sunDir.y) * 0.9 + 0.1, z: -sunDir.z * 0.8 - 0.3 };
  const ml = Math.hypot(moonDir.x, moonDir.y, moonDir.z);
  moonDir.x /= ml;
  moonDir.y /= ml;
  moonDir.z /= ml;
  const day = smoothstep(-0.08, 0.04, sunDir.y);
  const night = 1 - smoothstep(-0.16, 0.02, sunDir.y);
  const greyTop: RGB = scale3([0.52, 0.56, 0.62], 0.04 + 0.96 * Math.max(day, 0.02));
  const greyHorizon: RGB = scale3([0.68, 0.71, 0.75], 0.05 + 0.95 * Math.max(day, 0.02));
  const cover = smoothstep(0.55, 1, w.cloud);

  // Heavy cloud darkens the whole sky, which a tint alone cannot do.
  const dim = 0.34 + 0.66 * w.light;
  const zenith = scale3(mix3(desat(mix3(a.zenith, b.zenith, t), w.desat * 0.7), greyTop, cover * 0.85), dim);
  const horizon = scale3(mix3(desat(mix3(a.horizon, b.horizon, t), w.desat * 0.7), greyHorizon, cover * 0.8), 0.25 + 0.75 * dim);
  const lightScale = w.light;
  const sunI = lerp(a.sunI, b.sunI, t) * lightScale;
  const ambI = lerp(a.ambI, b.ambI, t) * (0.55 + 0.45 * lightScale);
  const fogColor = mix3(horizon, zenith, 0.12);

  return {
    hour,
    slot: timeSlot(hour),
    sunDir,
    moonDir,
    lightDir: sunDir.y > -0.03 ? sunDir : moonDir,
    zenith,
    horizon,
    halo: desat(mix3(a.halo, b.halo, t), w.desat),
    sunColor: desat(mix3(a.sun, b.sun, t), w.desat * 0.8),
    sunIntensity: sunI,
    sunVisible: 1 - cover * 0.95,
    ambSky: desat(mix3(a.ambSky, b.ambSky, t), w.desat * 0.6),
    ambGround: mix3(a.ambGround, b.ambGround, t),
    ambIntensity: ambI,
    deepWater: desat(mix3(a.deep, b.deep, t), w.desat * 0.55),
    shallowWater: desat(mix3(a.shallow, b.shallow, t), w.desat * 0.4),
    cloudLit: scale3(desat(mix3(a.cloudLit, b.cloudLit, t), w.desat * 0.7), dim),
    cloudDark: scale3(desat(mix3(a.cloudDark, b.cloudDark, t), w.desat * 0.7), (1 - cover * 0.35) * dim),
    fogColor,
    fogDensity: w.fog,
    cloud: w.cloud,
    rain: w.rain,
    waveScale: w.wave,
    wind: w.wind,
    stars: night * (1 - cover),
    night,
    visibility: clamp(1 - w.fog * 120 - w.rain * 0.25 - night * 0.35, 0.1, 1),
  };
}
