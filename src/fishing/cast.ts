import { clamp, clamp01, type Vec3 } from '@/core/math';

export const GRAVITY = 9.81;

export interface CastRequest {
  charge: number;
  yaw: number;
  pitch: number;
  origin: Vec3;
  maxDistance: number;
  wind?: { x: number; z: number };
}

export interface CastPlan {
  /** Horizontal range the lure is aimed at, before wind drift. */
  range: number;
  launch: Vec3;
  flightTime: number;
  landing: Vec3;
}

/** Cast charge curve: light taps stay close, but the last 15% still adds distance. */
export function castRangeForCharge(charge: number, maxDistance: number): number {
  const c = clamp01(charge);
  return maxDistance * (0.1 + 0.9 * Math.pow(c, 1.25));
}

/**
 * Yaw 0 faces -Z, positive yaw turns left, matching the camera convention
 * (forward = (-sin yaw, 0, -cos yaw)).
 */
export function forwardFromYaw(yaw: number): { x: number; z: number } {
  return { x: -Math.sin(yaw), z: -Math.cos(yaw) };
}

export function planCast(req: CastRequest): CastPlan {
  // Looking up lobs the bait, looking down flattens the trajectory and shortens it a little.
  const elevation = clamp(0.62 + req.pitch * 0.55, 0.18, 1.05);
  const pitchEfficiency = clamp(1 + req.pitch * 0.35, 0.72, 1.08);
  const range = castRangeForCharge(req.charge, req.maxDistance) * pitchEfficiency;
  const h = req.origin.y;
  // Solve for launch speed so the ballistic arc from height h reaches the requested range at y = 0.
  const tan = Math.tan(elevation);
  const cos = Math.cos(elevation);
  const denom = 2 * cos * cos * (range * tan + h);
  const speed = Math.sqrt((GRAVITY * range * range) / Math.max(denom, 1e-3));
  const f = forwardFromYaw(req.yaw);
  const vh = speed * cos;
  const launch = { x: f.x * vh, y: speed * Math.sin(elevation), z: f.z * vh };
  const flightTime = range / Math.max(vh, 1e-3);
  const drift = req.wind ?? { x: 0, z: 0 };
  const landing = {
    x: req.origin.x + f.x * range + drift.x * flightTime * 0.35,
    y: 0,
    z: req.origin.z + f.z * range + drift.z * flightTime * 0.35,
  };
  return { range, launch, flightTime, landing };
}

export interface BaitBody {
  pos: Vec3;
  vel: Vec3;
}

export function stepBait(b: BaitBody, dt: number, wind?: { x: number; z: number }): void {
  b.vel.y -= GRAVITY * dt;
  if (wind) {
    b.vel.x += wind.x * 0.35 * dt;
    b.vel.z += wind.z * 0.35 * dt;
  }
  b.pos.x += b.vel.x * dt;
  b.pos.y += b.vel.y * dt;
  b.pos.z += b.vel.z * dt;
}

export type LandingKind = 'water' | 'shallow' | 'land' | 'structure';

/** Minimum water depth for a valid fishing spot. */
export const MIN_FISHING_DEPTH = 0.6;

/** `structureY` is the top of a dock or hull over this point, or null over open ground and water. */
export function classifyLanding(groundY: number, surfaceY: number, structureY: number | null = null): LandingKind {
  if (structureY !== null) return 'structure';
  const depth = surfaceY - groundY;
  if (depth <= 0) return 'land';
  return depth < MIN_FISHING_DEPTH ? 'shallow' : 'water';
}

/** Depth at which the bait settles, given the rig and the local water column. */
export function restingBaitDepth(waterDepth: number, floatDepth: number, lureRunDepth?: number): number {
  const wanted = lureRunDepth ?? floatDepth;
  return clamp(wanted, 0.1, Math.max(waterDepth - 0.25, 0.1));
}
