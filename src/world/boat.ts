import { clamp, damp, type Vec3 } from '@/core/math';

export const BOAT_MAX_SPEED = 12;
export const BOAT_MAX_REVERSE = 3.5;

export interface BoatState {
  x: number;
  z: number;
  yaw: number;
  speed: number;
  rudder: number;
  engineOn: boolean;
  throttle: number;
}

export interface BoatInput {
  /** -1 reverse, 0 idle, +1 forward. */
  throttle: number;
  /** -1 left, +1 right. */
  steer: number;
}

export function createBoat(x: number, z: number, yaw: number): BoatState {
  return { x, z, yaw, speed: 0, rudder: 0, engineOn: false, throttle: 0 };
}

export function boatForward(yaw: number): { x: number; z: number } {
  return { x: -Math.sin(yaw), z: -Math.cos(yaw) };
}

/** Steps the hull; `blocked` answers whether a pose collides. Returns metres travelled. */
export function stepBoat(s: BoatState, input: BoatInput, dt: number, blocked: (x: number, z: number, yaw: number) => boolean): number {
  const t = s.engineOn ? clamp(input.throttle, -1, 1) : 0;
  s.throttle = damp(s.throttle, t, 2.4, dt);
  const target = s.throttle >= 0 ? s.throttle * BOAT_MAX_SPEED : s.throttle * BOAT_MAX_REVERSE;
  // Water resists more than the engine pushes, so coasting decays faster than it accelerates.
  s.speed = damp(s.speed, target, s.engineOn && Math.abs(input.throttle) > 0.01 ? 0.75 : 0.45, dt);
  if (Math.abs(s.speed) < 0.01 && t === 0) s.speed = 0;
  s.rudder = damp(s.rudder, clamp(input.steer, -1, 1), 5, dt);
  const authority = clamp(Math.abs(s.speed) / 3, s.engineOn ? 0.35 : 0.05, 1) * (s.speed < -0.1 ? -1 : 1);
  const newYaw = s.yaw - s.rudder * 0.62 * authority * dt;
  const f = boatForward(newYaw);
  const nx = s.x + f.x * s.speed * dt;
  const nz = s.z + f.z * s.speed * dt;
  if (blocked(nx, nz, newYaw)) {
    s.speed = -s.speed * 0.25;
    return 0;
  }
  const moved = Math.hypot(nx - s.x, nz - s.z);
  s.x = nx;
  s.z = nz;
  s.yaw = newYaw;
  return moved;
}

/** World position of a point given in boat-local metres: x right, z toward the stern. */
export function boatLocalToWorld(s: { x: number; z: number; yaw: number }, lx: number, ly: number, lz: number, out: Vec3): void {
  const c = Math.cos(s.yaw);
  const n = Math.sin(s.yaw);
  out.x = s.x + lx * c + lz * n;
  out.y = ly;
  out.z = s.z - lx * n + lz * c;
}
