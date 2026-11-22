import * as THREE from 'three';
import { lerp, TAU } from '@/core/math';
import type { BodyShape, FishLook, FishSpecies } from '@/data/types';

/**
 * Procedural fish. Each species gets a lofted body from its outline curves, real fin geometry and
 * a painted texture, so 34 species need no downloaded art. Length is normalised to 1 along +Z (nose).
 */

interface Outline {
  /** Half height along the body, nose (t=0) to peduncle (t=1). */
  h: number[];
  /** Half width as a fraction of half height. */
  wide: number;
  /** Vertical offset of the centre line, as fraction of half height. */
  arch?: number;
  caudal: 'fork' | 'lunate' | 'round' | 'none';
  dorsal: 'low' | 'long' | 'sail' | 'tall' | 'split' | 'shark' | 'none';
  bill?: number;
  tailHeight: number;
}

const OUTLINES: Record<BodyShape, Outline> = {
  fusiform: { h: [0.012, 0.06, 0.095, 0.115, 0.118, 0.105, 0.08, 0.052, 0.03, 0.022], wide: 0.55, caudal: 'fork', dorsal: 'split', tailHeight: 0.2 },
  slender: { h: [0.008, 0.035, 0.055, 0.066, 0.07, 0.066, 0.056, 0.042, 0.028, 0.018], wide: 0.62, caudal: 'fork', dorsal: 'split', tailHeight: 0.14 },
  deep: { h: [0.02, 0.1, 0.17, 0.205, 0.21, 0.195, 0.15, 0.095, 0.05, 0.03], wide: 0.34, caudal: 'fork', dorsal: 'long', tailHeight: 0.22 },
  disc: { h: [0.02, 0.14, 0.235, 0.285, 0.3, 0.285, 0.23, 0.14, 0.065, 0.034], wide: 0.2, caudal: 'round', dorsal: 'long', tailHeight: 0.2 },
  tuna: { h: [0.014, 0.075, 0.125, 0.15, 0.158, 0.145, 0.11, 0.062, 0.026, 0.013], wide: 0.78, caudal: 'lunate', dorsal: 'split', tailHeight: 0.3 },
  grouper: { h: [0.03, 0.105, 0.145, 0.16, 0.16, 0.145, 0.12, 0.088, 0.058, 0.042], wide: 0.66, caudal: 'round', dorsal: 'long', tailHeight: 0.18 },
  billfish: { h: [0.012, 0.042, 0.072, 0.09, 0.094, 0.085, 0.066, 0.044, 0.024, 0.012], wide: 0.56, caudal: 'lunate', dorsal: 'sail', bill: 0.24, tailHeight: 0.26 },
  shark: { h: [0.018, 0.06, 0.09, 0.105, 0.108, 0.095, 0.072, 0.048, 0.03, 0.02], wide: 0.85, caudal: 'lunate', dorsal: 'shark', tailHeight: 0.3 },
  eel: { h: [0.012, 0.03, 0.034, 0.035, 0.035, 0.034, 0.032, 0.028, 0.022, 0.012], wide: 0.74, caudal: 'none', dorsal: 'long', tailHeight: 0 },
  flat: { h: [0.012, 0.03, 0.04, 0.044, 0.046, 0.044, 0.038, 0.03, 0.022, 0.016], wide: 5.2, caudal: 'round', dorsal: 'none', tailHeight: 0.13 },
};

function sampleOutline(h: number[], t: number): number {
  const f = t * (h.length - 1);
  const i = Math.min(Math.floor(f), h.length - 2);
  const u = f - i;
  // Catmull-Rom keeps the silhouette free of polygon corners.
  const p0 = h[Math.max(i - 1, 0)]!;
  const p1 = h[i]!;
  const p2 = h[i + 1]!;
  const p3 = h[Math.min(i + 2, h.length - 1)]!;
  return 0.5 * (2 * p1 + (p2 - p0) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u * u + (3 * p1 - p0 - 3 * p2 + p3) * u * u * u);
}

class MeshBuilder {
  pos: number[] = [];
  uv: number[] = [];
  idx: number[] = [];

  vert(x: number, y: number, z: number, u: number, v: number): number {
    this.pos.push(x, y, z);
    this.uv.push(u, v);
    return this.pos.length / 3 - 1;
  }

  quad(a: number, b: number, c: number, d: number): void {
    this.idx.push(a, b, c, a, c, d);
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    return g;
  }
}

/** Texture atlas: the left 3/4 is the body (u along the fish), the right 1/4 is fin membrane. */
const FIN_U0 = 0.76;

function addFin(m: MeshBuilder, spine: [number, number, number][], tip: [number, number, number][], rows = 4): void {
  const n = spine.length;
  const grid: number[][] = [];
  for (let r = 0; r <= rows; r++) {
    const row: number[] = [];
    const t = r / rows;
    for (let i = 0; i < n; i++) {
      const a = spine[i]!;
      const b = tip[i]!;
      row.push(m.vert(lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t), lerp(FIN_U0, 0.99, i / (n - 1)), 0.05 + t * 0.9));
    }
    grid.push(row);
  }
  for (let r = 0; r < rows; r++) {
    for (let i = 0; i < n - 1; i++) {
      const a = grid[r]![i]!;
      const b = grid[r]![i + 1]!;
      const c = grid[r + 1]![i + 1]!;
      const d = grid[r + 1]![i]!;
      m.quad(a, b, c, d);
      m.quad(a, d, c, b);
    }
  }
}

export function buildFishGeometry(look: FishLook, detail = 1): THREE.BufferGeometry {
  const o = OUTLINES[look.shape];
  const m = new MeshBuilder();
  const rings = Math.round(26 * detail);
  const sides = Math.round(14 * detail);
  const bodyLen = look.shape === 'eel' ? 1 : look.shape === 'billfish' ? 0.68 : 0.82;
  const noseZ = look.shape === 'billfish' ? 0.24 : 0.5;
  const zAt = (t: number): number => noseZ - t * bodyLen;
  const grid: number[][] = [];
  for (let r = 0; r <= rings; r++) {
    const t = r / rings;
    const hh = sampleOutline(o.h, t);
    const w = hh * o.wide;
    const row: number[] = [];
    for (let s = 0; s <= sides; s++) {
      const a = (s / sides) * TAU;
      const c = Math.cos(a);
      const sn = Math.sin(a);
      // Slightly flatter belly and a keel at the top, closer to a real fish section than an ellipse.
      const y = c * hh * (c > 0 ? 1.04 : 0.92);
      const x = sn * w * (1 - 0.12 * c * c);
      row.push(m.vert(x, y, zAt(t), t * 0.74 + 0.002, Math.acos(c) / Math.PI));
    }
    grid.push(row);
  }
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < sides; s++) {
      m.quad(grid[r]![s]!, grid[r]![s + 1]!, grid[r + 1]![s + 1]!, grid[r + 1]![s]!);
    }
  }
  const noseCap = m.vert(0, 0, zAt(0) + 0.004, 0.002, 0.5);
  for (let s = 0; s < sides; s++) m.idx.push(noseCap, grid[0]![s + 1]!, grid[0]![s]!);

  const tailZ = zAt(1);
  const pedH = sampleOutline(o.h, 1);
  const spineTop = (t: number): number => sampleOutline(o.h, t) * 1.04;
  const line = (a: number, b: number, n: number, fn: (t: number) => [number, number, number]): [number, number, number][] => {
    const out: [number, number, number][] = [];
    for (let i = 0; i < n; i++) out.push(fn(lerp(a, b, i / (n - 1))));
    return out;
  };

  // Caudal fin.
  if (o.caudal !== 'none') {
    const th = o.tailHeight;
    const shape = (u: number): number => {
      const s = Math.abs(u * 2 - 1);
      if (o.caudal === 'lunate') return 0.13 + 0.5 * s * s * s - 0.08 * (1 - s);
      if (o.caudal === 'fork') return 0.06 + 0.26 * s * s;
      return 0.17 - 0.05 * s * s;
    };
    const n = 11;
    const spine: [number, number, number][] = [];
    const tip: [number, number, number][] = [];
    for (let i = 0; i < n; i++) {
      const u = i / (n - 1);
      spine.push([0, (u * 2 - 1) * pedH * 0.95, tailZ + 0.01]);
      tip.push([0, (u * 2 - 1) * th, tailZ - shape(u) * (th / 0.2) * 0.72 - 0.015]);
    }
    addFin(m, spine, tip, 3);
  }

  // Dorsal.
  if (o.dorsal === 'split') {
    const first = line(0.27, 0.5, 8, (t) => [0, spineTop(t) * 0.97, zAt(t)]);
    addFin(m, first, first.map(([x, y, z], i) => [x, y + 0.075 * Math.sin((i / 7) * 2.6 + 0.3), z - 0.03]));
    const second = line(0.58, 0.8, 6, (t) => [0, spineTop(t) * 0.97, zAt(t)]);
    const tall = look.shape === 'tuna' ? 0.1 : 0.055;
    addFin(m, second, second.map(([x, y, z], i) => [x, y + tall * (1 - i / 5) ** 1.3 + 0.005, z - 0.05]));
  } else if (o.dorsal === 'long') {
    const d = line(0.25, 0.9, 14, (t) => [0, spineTop(t) * 0.97, zAt(t)]);
    const peak = look.shape === 'disc' ? 0.11 : look.shape === 'grouper' ? 0.06 : 0.055;
    addFin(m, d, d.map(([x, y, z], i) => [x, y + peak * (0.75 + 0.4 * Math.sin(i * 0.9)) * Math.sin((i / 13) * 2.7 + 0.2), z - 0.03]));
  } else if (o.dorsal === 'sail') {
    const d = line(0.14, 0.82, 16, (t) => [0, spineTop(t) * 0.97, zAt(t)]);
    const sail = look.accent === '#2f6fd0' ? 0.3 : 0.14;
    addFin(m, d, d.map(([x, y, z], i) => {
      const u = i / 15;
      return [x, y + sail * Math.pow(Math.sin(Math.min(u * 1.25, 1) * Math.PI * 0.92), 0.7) * (1 - u * 0.55) + 0.01, z - 0.05];
    }));
  } else if (o.dorsal === 'shark') {
    const d = line(0.38, 0.58, 7, (t) => [0, spineTop(t) * 0.97, zAt(t)]);
    addFin(m, d, d.map(([x, y, z], i) => [x, y + 0.14 * (1 - i / 6) ** 0.5, z - 0.1]));
  }

  // Anal fin.
  if (o.dorsal !== 'none') {
    const a = line(0.6, 0.88, 7, (t) => [0, -sampleOutline(o.h, t) * 0.9, zAt(t)]);
    addFin(m, a, a.map(([x, y, z], i) => [x, y - 0.055 * Math.sin((i / 6) * 2.6 + 0.3), z - 0.03]));
  } else {
    // Flatfish: a long frill around the disc.
    for (const s of [-1, 1]) {
      const f = line(0.1, 0.92, 14, (t) => [s * sampleOutline(o.h, t) * o.wide * 0.96, 0, zAt(t)]);
      addFin(m, f, f.map(([x, y, z]) => [x + s * 0.035, y, z - 0.01]), 2);
    }
  }

  // Pectoral and pelvic pairs.
  if (look.shape !== 'eel' && look.shape !== 'flat') {
    const tp = 0.24;
    const hp = sampleOutline(o.h, tp);
    const wp = hp * o.wide;
    for (const s of [-1, 1]) {
      const base = line(-0.5, 0.2, 5, (u) => [s * wp * 0.96, u * hp * 0.7 - hp * 0.2, zAt(tp)]);
      const span = look.shape === 'shark' ? 0.2 : look.shape === 'disc' ? 0.07 : 0.11;
      addFin(m, base, base.map(([x, y, z], i) => [x + s * span * 0.6, y - 0.03 - span * 0.25, z - span * (0.8 + 0.3 * (i / 4))]), 3);
      const tv = 0.38;
      const hv = sampleOutline(o.h, tv);
      const pelvic = line(-0.1, 0.1, 3, (u) => [s * hv * o.wide * 0.4 + u * 0.02, -hv * 0.9, zAt(tv)]);
      addFin(m, pelvic, pelvic.map(([x, y, z]) => [x + s * 0.02, y - 0.05, z - 0.05]), 2);
    }
  }

  // Bill.
  if (o.bill) {
    const n = 6;
    const rows: number[][] = [];
    for (let r = 0; r <= n; r++) {
      const t = r / n;
      const rad = lerp(0.014, 0.0015, t);
      const row: number[] = [];
      for (let s = 0; s <= 6; s++) {
        const a = (s / 6) * TAU;
        row.push(m.vert(Math.sin(a) * rad, Math.cos(a) * rad * 0.8 + 0.003, zAt(0) - 0.01 + t * o.bill, 0.004, 0.06));
      }
      rows.push(row);
    }
    for (let r = 0; r < n; r++) for (let s = 0; s < 6; s++) m.quad(rows[r]![s]!, rows[r]![s + 1]!, rows[r + 1]![s + 1]!, rows[r + 1]![s]!);
  }

  // Domed eyes, sitting proud of the head.
  const te = look.shape === 'eel' ? 0.03 : 0.1;
  const he = sampleOutline(o.h, te);
  const eyeR = look.shape === 'grouper' ? 0.017 : look.shape === 'tuna' ? 0.016 : look.shape === 'deep' ? 0.02 : 0.015 + he * 0.03;
  for (const s of [-1, 1]) {
    const cx = s * he * o.wide * 0.9;
    const cy = look.shape === 'flat' ? he * 1.1 : he * 0.38;
    const cz = zAt(te);
    const ringN = 10;
    const center = m.vert(cx + s * eyeR * 0.55, cy, cz, 0.745, 0.5);
    const edge: number[] = [];
    for (let i = 0; i < ringN; i++) {
      const a = (i / ringN) * TAU;
      edge.push(m.vert(cx, cy + Math.cos(a) * eyeR, cz + Math.sin(a) * eyeR, 0.745, 0.5));
    }
    for (let i = 0; i < ringN; i++) {
      const a = edge[i]!;
      const b = edge[(i + 1) % ringN]!;
      if (s > 0) m.idx.push(center, b, a);
      else m.idx.push(center, a, b);
    }
  }

  return m.build();
}

const seeded = (n: number): (() => number) => {
  let a = n;
  return () => {
    a = (a * 1664525 + 1013904223) >>> 0;
    return a / 4294967296;
  };
};

/** Paints the body and fin atlas for a species onto a canvas. */
export function paintFishTexture(look: FishLook, id: string): HTMLCanvasElement {
  const W = 512;
  const H = 256;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const x = c.getContext('2d');
  if (!x) throw new Error('no 2d context');
  const bodyW = W * FIN_U0;
  const g = x.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, look.top);
  g.addColorStop(0.3, look.top);
  g.addColorStop(0.5, look.side);
  g.addColorStop(0.78, look.belly);
  g.addColorStop(1, look.belly);
  x.fillStyle = g;
  x.fillRect(0, 0, W, H);

  let seed = 0;
  for (const ch of id) seed = (seed * 33 + ch.charCodeAt(0)) >>> 0;
  const r = seeded(seed);

  x.globalAlpha = 0.85;
  x.fillStyle = look.accent;
  x.strokeStyle = look.accent;
  switch (look.pattern) {
    case 'bars':
      for (let i = 0; i < 12; i++) {
        const px = bodyW * (0.14 + 0.8 * (i / 12)) + r() * 8;
        x.lineWidth = 7 + r() * 8;
        x.globalAlpha = 0.45;
        x.beginPath();
        x.moveTo(px, 0);
        x.bezierCurveTo(px + 10, H * 0.2, px - 8, H * 0.38, px + r() * 6, H * 0.58);
        x.stroke();
      }
      break;
    case 'bands':
      for (let i = 0; i < 6; i++) {
        x.globalAlpha = 0.9;
        x.fillRect(bodyW * (0.08 + i * 0.16), 0, 15 + r() * 15, H);
      }
      break;
    case 'stripes':
      for (let i = 0; i < 5; i++) {
        x.globalAlpha = 0.5;
        x.fillRect(bodyW * 0.12, H * (0.42 + i * 0.075), bodyW * 0.85, 5);
      }
      break;
    case 'spots':
      for (let i = 0; i < 150; i++) {
        const py = H * (0.08 + 0.6 * r());
        x.globalAlpha = 0.75;
        x.beginPath();
        x.arc(bodyW * (0.1 + r() * 0.86), py, 1.5 + r() * 3.5, 0, TAU);
        x.fill();
      }
      break;
    case 'mottled':
      for (let i = 0; i < 90; i++) {
        x.globalAlpha = 0.28;
        x.beginPath();
        x.ellipse(bodyW * r(), H * r() * 0.75, 7 + r() * 24, 5 + r() * 16, r() * 3, 0, TAU);
        x.fill();
      }
      break;
    case 'neon': {
      x.globalAlpha = 0.9;
      const ng = x.createLinearGradient(0, H * 0.36, 0, H * 0.5);
      ng.addColorStop(0, 'rgba(0,0,0,0)');
      ng.addColorStop(0.5, look.accent);
      ng.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = ng;
      x.fillRect(bodyW * 0.1, H * 0.34, bodyW * 0.88, H * 0.18);
      break;
    }
    default:
      break;
  }

  // Scale shimmer.
  x.globalAlpha = 0.09;
  x.strokeStyle = '#ffffff';
  x.lineWidth = 1;
  for (let py = 0; py < H; py += 7) {
    for (let px = (py / 7) % 2 === 0 ? 0 : 5; px < bodyW; px += 10) {
      x.beginPath();
      x.arc(px, py, 5.5, -1.1, 1.1);
      x.stroke();
    }
  }

  // Gill cover, lateral line and mouth.
  x.globalAlpha = 0.34;
  x.strokeStyle = '#141414';
  x.lineWidth = 2.5;
  x.beginPath();
  x.arc(bodyW * 0.1, H * 0.48, H * 0.3, -1.05, 1.05);
  x.stroke();
  x.globalAlpha = 0.22;
  x.lineWidth = 1.6;
  x.beginPath();
  x.moveTo(bodyW * 0.17, H * 0.34);
  x.bezierCurveTo(bodyW * 0.4, H * 0.29, bodyW * 0.7, H * 0.42, bodyW * 0.99, H * 0.49);
  x.stroke();
  x.globalAlpha = 0.6;
  x.lineWidth = 2;
  x.beginPath();
  x.moveTo(0, H * 0.58);
  x.lineTo(bodyW * 0.055, H * 0.6);
  x.stroke();

  // Fin membrane with rays.
  x.globalAlpha = 1;
  x.fillStyle = look.fin;
  x.fillRect(W * FIN_U0, 0, W * (1 - FIN_U0), H);
  x.globalAlpha = 0.32;
  x.strokeStyle = '#ffffff';
  x.lineWidth = 1;
  for (let i = 0; i < 24; i++) {
    const px = W * FIN_U0 + (i / 24) * W * (1 - FIN_U0);
    x.beginPath();
    x.moveTo(px, 0);
    x.lineTo(px, H);
    x.stroke();
  }

  // Eye swatch at u = 0.745.
  x.globalAlpha = 1;
  const ex = W * 0.745;
  x.fillStyle = '#0b0b0d';
  x.fillRect(ex - 4, H * 0.42, 8, H * 0.16);
  return c;
}

export function makeFishMaterial(sp: FishSpecies, canvas: HTMLCanvasElement): THREE.MeshStandardMaterial {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return new THREE.MeshStandardMaterial({
    map: tex,
    roughness: 0.34,
    metalness: 0.28,
    side: THREE.DoubleSide,
    emissive: sp.look.glow ? new THREE.Color(sp.look.accent) : new THREE.Color(0),
    emissiveIntensity: sp.look.glow ? 0.5 : 0,
    emissiveMap: sp.look.glow ? tex : null,
  });
}
