import { useEffect, useRef } from 'react';
import type { Game } from '@/game/Game';
import { useUi } from '@/game/store';
import { HALF } from '@/world/terrain';

const BASE = 640;

/** Paints the islands once as a sea chart: pale shallows, depth bands and sandy land. */
function paintChart(game: Game): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = BASE;
  c.height = BASE;
  const x = c.getContext('2d')!;
  const img = x.createImageData(BASE, BASE);
  const span = HALF * 2;
  for (let j = 0; j < BASE; j++) {
    for (let i = 0; i < BASE; i++) {
      const h = game.grid.sample((i / BASE - 0.5) * span, (j / BASE - 0.5) * span);
      const k = (j * BASE + i) * 4;
      let r: number;
      let g: number;
      let b: number;
      if (h > 2.4) {
        const t = Math.min(h / 44, 1);
        r = 118 + t * 40;
        g = 122 + t * 22;
        b = 82 + t * 30;
      } else if (h > 0) {
        r = 214;
        g = 196;
        b = 146;
      } else {
        // Banded like soundings on a chart, not a smooth gradient.
        const band = Math.floor(Math.min(-h, 60) / 6) / 10;
        r = 96 - band * 74;
        g = 164 - band * 106;
        b = 172 - band * 86;
      }
      img.data[k] = r;
      img.data[k + 1] = g;
      img.data[k + 2] = b;
      img.data[k + 3] = 255;
    }
  }
  x.putImageData(img, 0, 0);
  return c;
}

/** Heading-up radar in a brass ring, the way a boat's plotter reads. */
export function Minimap({ game }: { game: Game }): React.JSX.Element {
  const ref = useRef<HTMLCanvasElement>(null);
  const mode = useUi((s) => s.mode);
  const modeRef = useRef(mode);
  modeRef.current = mode;

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const chart = paintChart(game);
    let raf = 0;
    let last = 0;
    const draw = (t: number): void => {
      raf = requestAnimationFrame(draw);
      if (t - last < 33) return;
      last = t;
      const dpr = Math.min(window.devicePixelRatio, 2);
      const css = canvas.clientWidth;
      if (canvas.width !== Math.round(css * dpr)) {
        canvas.width = Math.round(css * dpr);
        canvas.height = canvas.width;
      }
      const S = canvas.width;
      const R = S / 2;
      const p = game.player;
      const onBoat = modeRef.current === 'drive' || modeRef.current === 'stand';
      // Metres from centre to rim: wider at sea, where things are far apart.
      const reach = onBoat ? 420 : 170;
      const zoom = (R / reach) * ((HALF * 2) / BASE);
      const yaw = p.yaw;
      ctx.clearRect(0, 0, S, S);
      ctx.save();
      ctx.beginPath();
      ctx.arc(R, R, R - 1, 0, Math.PI * 2);
      ctx.clip();
      ctx.fillStyle = '#21404f';
      ctx.fillRect(0, 0, S, S);
      ctx.save();
      ctx.translate(R, R);
      ctx.rotate(yaw);
      ctx.scale(zoom, zoom);
      ctx.translate(-((p.x + HALF) / (HALF * 2)) * BASE, -((p.z + HALF) / (HALF * 2)) * BASE);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(chart, 0, 0);
      ctx.restore();

      const toMap = (wx: number, wz: number): [number, number] => {
        const dx = ((wx - p.x) / reach) * R;
        const dz = ((wz - p.z) / reach) * R;
        const c = Math.cos(yaw);
        const s = Math.sin(yaw);
        return [R + dx * c - dz * s, R + dx * s + dz * c];
      };
      const pin = (wx: number, wz: number, draw2: (x: number, y: number) => void): void => {
        let [x, y] = toMap(wx, wz);
        const d = Math.hypot(x - R, y - R);
        const lim = R - S * 0.06;
        if (d > lim) {
          x = R + ((x - R) / d) * lim;
          y = R + ((y - R) / d) * lim;
        }
        draw2(x, y);
      };
      const u = S / 170;

      // Docks.
      ctx.strokeStyle = '#6b4a2c';
      ctx.lineWidth = 3 * u;
      for (const d of game.layout.docks) {
        const [ax, ay] = toMap(d.x, d.z);
        const [bx, by] = toMap(d.x + d.dirX * d.segments * 4, d.z + d.dirZ * d.segments * 4);
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
      }
      // Surface activity: rings that pulse like birds working over bait.
      for (const b of game.boils) {
        pin(b.x, b.z, (x, y) => {
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.6 * u;
          ctx.beginPath();
          ctx.arc(x, y, (4 + (t / 160) % 6) * u, 0, Math.PI * 2);
          ctx.stroke();
        });
      }
      // People.
      ctx.fillStyle = '#ffe9a8';
      for (const n of game.npcs) {
        if (Math.hypot(n.x - p.x, n.z - p.z) > reach) continue;
        pin(n.x, n.z, (x, y) => {
          ctx.beginPath();
          ctx.arc(x, y, 3 * u, 0, Math.PI * 2);
          ctx.fill();
        });
      }
      // Shop.
      pin(game.layout.shop.x, game.layout.shop.z, (x, y) => {
        ctx.fillStyle = '#c94a34';
        ctx.fillRect(x - 4 * u, y - 4 * u, 8 * u, 8 * u);
      });
      // Boat: always shown, clamped to the rim, so it can always be found.
      pin(game.boat.x, game.boat.z, (x, y) => {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(yaw - game.boat.yaw);
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#123';
        ctx.lineWidth = 1 * u;
        ctx.beginPath();
        ctx.moveTo(0, -7 * u);
        ctx.lineTo(4 * u, 5 * u);
        ctx.lineTo(-4 * u, 5 * u);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      });
      // The player, fixed at the centre and pointing up.
      ctx.fillStyle = '#ff5a3c';
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.2 * u;
      ctx.beginPath();
      ctx.moveTo(R, R - 8 * u);
      ctx.lineTo(R + 5.5 * u, R + 6 * u);
      ctx.lineTo(R, R + 3 * u);
      ctx.lineTo(R - 5.5 * u, R + 6 * u);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      // Rim and north marker.
      ctx.strokeStyle = 'rgba(30, 24, 14, 0.9)';
      ctx.lineWidth = S * 0.035;
      ctx.beginPath();
      ctx.arc(R, R, R - S * 0.018, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = '#d7b26a';
      ctx.lineWidth = S * 0.012;
      ctx.beginPath();
      ctx.arc(R, R, R - S * 0.018, 0, Math.PI * 2);
      ctx.stroke();
      for (let i = 0; i < 36; i++) {
        const a = (i / 36) * Math.PI * 2 + yaw;
        const r0 = R - S * (i % 9 === 0 ? 0.075 : 0.05);
        ctx.strokeStyle = '#e9d6a6';
        ctx.lineWidth = 1 * u;
        ctx.beginPath();
        ctx.moveTo(R + Math.sin(a) * r0, R - Math.cos(a) * r0);
        ctx.lineTo(R + Math.sin(a) * (R - S * 0.03), R - Math.cos(a) * (R - S * 0.03));
        ctx.stroke();
      }
      const nx = R + Math.sin(yaw) * (R - S * 0.1);
      const ny = R - Math.cos(yaw) * (R - S * 0.1);
      ctx.fillStyle = '#fff';
      ctx.font = `700 ${S * 0.1}px "Tideline Hand", serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('北', nx, ny);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [game]);

  return <canvas ref={ref} className="minimap" data-testid="minimap" aria-label="小地圖" />;
}
