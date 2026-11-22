import type { Vec3 } from '@/core/math';

export interface Steerable {
  pos: Vec3;
  vel: Vec3;
}

export const vlen = (v: Vec3): number => Math.hypot(v.x, v.y, v.z);

export function addScaled(out: Vec3, v: Vec3, k: number): void {
  out.x += v.x * k;
  out.y += v.y * k;
  out.z += v.z * k;
}

export function truncate(v: Vec3, max: number): void {
  const l = vlen(v);
  if (l > max && l > 0) {
    const k = max / l;
    v.x *= k;
    v.y *= k;
    v.z *= k;
  }
}

export function seek(a: Steerable, target: Vec3, maxSpeed: number): Vec3 {
  const d = { x: target.x - a.pos.x, y: target.y - a.pos.y, z: target.z - a.pos.z };
  const l = vlen(d) || 1;
  return { x: (d.x / l) * maxSpeed - a.vel.x, y: (d.y / l) * maxSpeed - a.vel.y, z: (d.z / l) * maxSpeed - a.vel.z };
}

/** Seek that slows within slowRadius, so fish settle on a point instead of orbiting it. */
export function arrive(a: Steerable, target: Vec3, maxSpeed: number, slowRadius: number): Vec3 {
  const d = { x: target.x - a.pos.x, y: target.y - a.pos.y, z: target.z - a.pos.z };
  const l = vlen(d) || 1;
  const s = l < slowRadius ? maxSpeed * (l / slowRadius) : maxSpeed;
  return { x: (d.x / l) * s - a.vel.x, y: (d.y / l) * s - a.vel.y, z: (d.z / l) * s - a.vel.z };
}

export function flee(a: Steerable, threat: Vec3, maxSpeed: number): Vec3 {
  const s = seek(a, threat, maxSpeed);
  return { x: -s.x - 2 * a.vel.x, y: -s.y - 2 * a.vel.y, z: -s.z - 2 * a.vel.z };
}

/** Wander on a horizontal circle, so fish meander with mostly level bodies. */
export function wander(a: Steerable, angle: number, maxSpeed: number): Vec3 {
  const l = Math.hypot(a.vel.x, a.vel.z) || 1;
  const fx = a.vel.x / l;
  const fz = a.vel.z / l;
  const cx = fx * 2 + Math.cos(angle);
  const cz = fz * 2 + Math.sin(angle);
  const n = Math.hypot(cx, cz) || 1;
  return { x: (cx / n) * maxSpeed - a.vel.x, y: -a.vel.y * 0.5, z: (cz / n) * maxSpeed - a.vel.z };
}

export function separation(a: Steerable, others: readonly Steerable[], radius: number): Vec3 {
  const out = { x: 0, y: 0, z: 0 };
  for (const o of others) {
    if (o === a) continue;
    const dx = a.pos.x - o.pos.x;
    const dy = a.pos.y - o.pos.y;
    const dz = a.pos.z - o.pos.z;
    const d = Math.hypot(dx, dy, dz);
    if (d > 0 && d < radius) {
      const k = (radius - d) / (radius * d);
      out.x += dx * k;
      out.y += dy * k;
      out.z += dz * k;
    }
  }
  return out;
}

export function alignment(a: Steerable, others: readonly Steerable[]): Vec3 {
  const out = { x: 0, y: 0, z: 0 };
  let n = 0;
  for (const o of others) {
    if (o === a) continue;
    out.x += o.vel.x;
    out.y += o.vel.y;
    out.z += o.vel.z;
    n++;
  }
  if (n === 0) return out;
  return { x: out.x / n - a.vel.x, y: out.y / n - a.vel.y, z: out.z / n - a.vel.z };
}

export function cohesion(a: Steerable, others: readonly Steerable[]): Vec3 {
  const c = { x: 0, y: 0, z: 0 };
  let n = 0;
  for (const o of others) {
    if (o === a) continue;
    c.x += o.pos.x;
    c.y += o.pos.y;
    c.z += o.pos.z;
    n++;
  }
  if (n === 0) return c;
  return { x: c.x / n - a.pos.x, y: c.y / n - a.pos.y, z: c.z / n - a.pos.z };
}
