import { smoothstep, TAU } from '@/core/math';

/** Waves shared by the vertex shader and the CPU, so floats sit on the surface the player sees. */
export interface Wave {
  dirX: number;
  dirZ: number;
  k: number;
  omega: number;
  amp: number;
  q: number;
  phase: number;
}

const G = 9.81;

function makeWave(angle: number, wavelength: number, amp: number, steep: number, phase: number): Wave {
  const k = TAU / wavelength;
  return { dirX: Math.cos(angle), dirZ: Math.sin(angle), k, omega: Math.sqrt(G * k), amp, q: steep / (k * amp * 8), phase };
}

export const WAVES: readonly Wave[] = [
  makeWave(0.55, 62, 0.34, 0.5, 0.0),
  makeWave(0.95, 37, 0.21, 0.55, 1.7),
  makeWave(0.2, 23, 0.14, 0.6, 3.1),
  makeWave(1.35, 14.5, 0.085, 0.6, 4.4),
  makeWave(-0.25, 9.3, 0.052, 0.55, 2.2),
  makeWave(1.85, 6.1, 0.032, 0.5, 5.6),
  makeWave(0.75, 3.9, 0.018, 0.45, 0.9),
  makeWave(-0.7, 2.4, 0.011, 0.4, 3.8),
];

/** Waves shorten and shrink as water shoals, which also keeps docks and beaches from flooding. */
export function shoreFactor(depth: number): number {
  return 0.12 + 0.88 * smoothstep(0.2, 14, depth);
}

/**
 * Surface height under (x, z). Gerstner waves move points sideways, so one fixed-point step
 * finds the undisplaced sample that lands near (x, z).
 */
export function waveHeight(x: number, z: number, t: number, scale: number, depth: number): number {
  const a = scale * shoreFactor(depth);
  let dx = 0;
  let dz = 0;
  for (const w of WAVES) {
    const c = Math.cos(w.k * (w.dirX * x + w.dirZ * z) - w.omega * t + w.phase);
    const s = w.q * w.amp * a * c;
    dx += s * w.dirX;
    dz += s * w.dirZ;
  }
  const sx = x - dx;
  const sz = z - dz;
  let y = 0;
  for (const w of WAVES) y += w.amp * a * Math.sin(w.k * (w.dirX * sx + w.dirZ * sz) - w.omega * t + w.phase);
  return y;
}

/** Slope of the surface, used to tilt the boat and bobber. */
export function waveSlope(x: number, z: number, t: number, scale: number, depth: number): { dx: number; dz: number } {
  const a = scale * shoreFactor(depth);
  let dx = 0;
  let dz = 0;
  for (const w of WAVES) {
    const c = w.k * w.amp * a * Math.cos(w.k * (w.dirX * x + w.dirZ * z) - w.omega * t + w.phase);
    dx += w.dirX * c;
    dz += w.dirZ * c;
  }
  return { dx, dz };
}
