import { useEffect, useRef, useState } from 'react';
import { getRegion } from '@/data/regions';
import { getFish, RARITY_COLOR, RARITY_LABEL } from '@/data/fish';
import { TACKLE_BY_ID } from '@/data/gear';
import { QUESTS } from '@/data/quests';
import type { Game } from '@/game/Game';
import { hud, useUi } from '@/game/store';
import { questAvailable } from '@/progression/progression';
import { TIME_LABEL, timeSlot, WEATHER_LABEL } from '@/weather/environment';
import { Minimap } from './Minimap';
import { coins } from './widgets';

/** Runs a callback every animation frame without touching React state. */
function useFrameLoop(cb: () => void): void {
  const ref = useRef(cb);
  ref.current = cb;
  useEffect(() => {
    let id = 0;
    const loop = (): void => {
      ref.current();
      id = requestAnimationFrame(loop);
    };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, []);
}

const clock = (h: number): string => `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.floor((h % 1) * 60)).padStart(2, '0')}`;

function TopLeft(): React.JSX.Element {
  const region = useUi((s) => s.region);
  const weather = useUi((s) => s.weather);
  const r = getRegion(region);
  const time = useRef<HTMLSpanElement>(null);
  useFrameLoop(() => {
    if (time.current) {
      const text = `${clock(hud.hour)} ${TIME_LABEL[timeSlot(hud.hour)]}`;
      if (time.current.textContent !== text) time.current.textContent = text;
    }
  });
  return (
    <div className="hud-tl">
      <div className="hud-place">{r.nameZh}</div>
      <div className="hud-meta">
        <span ref={time} data-testid="hud-time" /> {WEATHER_LABEL[weather]}
      </div>
    </div>
  );
}

function TopRight({ onMenu }: { onMenu(): void }): React.JSX.Element {
  const save = useUi((s) => s.save);
  const touch = useUi((s) => s.touch);
  const st = useUi((s) => s.fishing);
  const quest = QUESTS.find((q) => !save.quests.claimed.includes(q.id) && questAvailable(save, q));
  return (
    <div className="hud-tr">
      <div className="hud-tr-row">
        <div className="hud-stat">
          <span className="hud-coin" data-testid="hud-coins">{coins(save.player.coins)}</span>
          <span className="hud-lv">Lv {save.player.level}</span>
        </div>
        {touch ? (
          <button type="button" className="hud-menu" aria-label="開啟選單" onClick={onMenu}>
            <span /><span /><span />
          </button>
        ) : null}
      </div>
      {quest && st === 'IDLE' ? <div className="hud-quest">{quest.desc}</div> : null}
    </div>
  );
}

/** An arc that fills around the aim point, so the eyes stay on the water while charging. */
function CastMeter(): React.JSX.Element {
  const arc = useRef<SVGCircleElement>(null);
  const label = useRef<HTMLDivElement>(null);
  useFrameLoop(() => {
    if (arc.current) arc.current.style.strokeDashoffset = String(276 * (1 - hud.charge));
    if (label.current) {
      const text = hud.aimValid ? `${hud.aimDistance.toFixed(0)} 公尺` : '落不了水';
      if (label.current.textContent !== text) label.current.textContent = text;
      label.current.dataset.bad = hud.aimValid ? '0' : '1';
    }
  });
  return (
    <div className="cast" data-testid="cast-meter">
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle cx="50" cy="50" r="44" className="cast-bg" />
        <circle ref={arc} cx="50" cy="50" r="44" className="cast-arc" />
      </svg>
      <div ref={label} className="cast-text" />
    </div>
  );
}

const DIAL_R = 96;
const DIAL_CX = 120;
const DIAL_CY = 112;

const polar = (t: number, r: number): [number, number] => {
  const a = Math.PI * (1 - t);
  return [DIAL_CX + Math.cos(a) * r, DIAL_CY - Math.sin(a) * r];
};

const arcPath = (t0: number, t1: number, r: number): string => {
  const [x0, y0] = polar(t0, r);
  const [x1, y1] = polar(t1, r);
  return `M${x0.toFixed(1)} ${y0.toFixed(1)}A${r} ${r} 0 0 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`;
};

const TICKS = Array.from({ length: 21 }, (_, i) => i);

/** Tension as an analogue line gauge: the needle's movement reads faster than any number. */
function FightPanel(): React.JSX.Element {
  const needle = useRef<SVGGElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLSpanElement>(null);
  const drag = useRef<HTMLSpanElement>(null);
  const word = useRef<HTMLDivElement>(null);
  const left = useRef<HTMLSpanElement>(null);
  const right = useRef<HTMLSpanElement>(null);
  const stamina = useRef<SVGPathElement>(null);
  useFrameLoop(() => {
    // The needle trembles under load, as a real one would.
    const t = Math.min(hud.tension, 1.15) / 1.15;
    const tremble = hud.tension > 0.6 ? Math.sin(performance.now() * 0.06) * (hud.tension - 0.6) * 3 : 0;
    if (needle.current) needle.current.style.transform = `rotate(${-90 + t * 180 + tremble}deg)`;
    if (wrap.current) wrap.current.dataset.danger = hud.fightDanger ? '1' : '0';
    if (line.current) line.current.textContent = `${hud.lineOut.toFixed(1)} m`;
    if (drag.current) drag.current.textContent = `洩力 ${hud.dragPercent}${hud.slipping ? ' 放線中' : ''}`;
    const w = word.current;
    if (w && w.textContent !== hud.fightHint) {
      w.textContent = hud.fightHint;
      w.dataset.word = hud.fightHint;
      w.classList.remove('word-in');
      void w.offsetWidth;
      w.classList.add('word-in');
    }
    if (left.current) left.current.style.opacity = hud.fightSide < 0 ? '1' : '0';
    if (right.current) right.current.style.opacity = hud.fightSide > 0 ? '1' : '0';
    if (stamina.current) stamina.current.style.strokeDashoffset = String(1 - hud.fishStamina);
  });
  return (
    <div ref={wrap} className="meter-fight" data-testid="fight-panel">
      <div className="fight-call">
        <span ref={left} className="lean">◀ 壓竿</span>
        <div ref={word} className="fight-hint" />
        <span ref={right} className="lean">壓竿 ▶</span>
      </div>
      <svg viewBox="0 0 240 124" className="dial" aria-hidden="true">
        <path d={arcPath(0, 0.1, DIAL_R)} className="z z-slack" />
        <path d={arcPath(0.1, 0.56, DIAL_R)} className="z z-safe" />
        <path d={arcPath(0.56, 0.74, DIAL_R)} className="z z-warn" />
        <path d={arcPath(0.74, 1, DIAL_R)} className="z z-bad" />
        {TICKS.map((i) => {
          const [x0, y0] = polar(i / 20, DIAL_R - 7);
          const [x1, y1] = polar(i / 20, DIAL_R - (i % 5 === 0 ? 16 : 11));
          return <line key={i} x1={x0} y1={y0} x2={x1} y2={y1} className="tick" />;
        })}
        <path ref={stamina} d={arcPath(0.06, 0.94, 70)} pathLength={1} className="fish-life" />
        <g ref={needle} className="needle">
          <line x1={DIAL_CX} y1={DIAL_CY + 8} x2={DIAL_CX} y2={DIAL_CY - 90} />
        </g>
        <circle cx={DIAL_CX} cy={DIAL_CY} r="5" className="hub" />
      </svg>
      <div className="dial-read"><span ref={line} /><span ref={drag} /></div>
    </div>
  );
}

function BiteAlert(): React.JSX.Element {
  const bar = useRef<HTMLDivElement>(null);
  useFrameLoop(() => {
    if (bar.current) bar.current.style.transform = `scaleX(${Math.max(hud.biteLeft, 0)})`;
  });
  return (
    <div className="bite" data-testid="bite-alert">
      <div className="bite-text">揚竿！</div>
      <div ref={bar} className="bite-bar" />
    </div>
  );
}

/** A quiet word when the float twitches: the cue to get ready, not yet to strike. */
function NibbleCue({ game }: { game: Game }): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  useFrameLoop(() => {
    if (ref.current) ref.current.style.opacity = String(Math.max(0, 1 - (game.time - hud.nibbleAt) / 1.3));
  });
  return <div ref={ref} className="nibble" data-testid="nibble-cue">有魚在試探⋯⋯</div>;
}

function BottomInfo(): React.JSX.Element {
  const save = useUi((s) => s.save);
  const t = TACKLE_BY_ID.get(save.tackle.equipped);
  const n = save.tackle.counts[save.tackle.equipped] ?? 0;
  return <div className={`hud-gear ${n === 0 ? 'hud-warn' : ''}`}>{t?.nameZh ?? '無餌'} ×{n}</div>;
}

const HINTS: Record<string, [string, string][]> = {
  IDLE: [['按住左鍵', '拋竿'], ['H', '收竿'], ['C', '蹲下'], ['Space', '跳'], ['M', '海圖']],
  AIMING: [['放開', '拋出']],
  CASTING: [],
  BAIT_IN_WATER: [['左鍵或 Space', '收線']],
  BITE: [],
  HOOKED: [],
  FIGHTING: [['左鍵或 Space', '收線'], ['A D', '壓竿'], ['Q E', '洩力']],
};

function KeyHints(): React.JSX.Element | null {
  const st = useUi((s) => s.fishing);
  const mode = useUi((s) => s.mode);
  const prompts = useUi((s) => s.prompts);
  const unlocked = useUi((s) => s.save.unlocks.diveCam);
  const free = useUi((s) => s.mouseFree);
  let list = HINTS[st] ?? [];
  if (mode === 'drive') list = [['W S', '油門'], ['A D', '轉向']];
  if (mode === 'dive') list = [['WASD', '移動'], ['Space Ctrl', '升降'], ['P', '拍照'], ['U', '離開']];
  if (mode !== 'dive' && mode !== 'drive' && st === 'IDLE' && unlocked) list = [...list, ['U', '水下攝影']];
  return (
    <div className="hud-keys">
      {prompts.map((p) => (
        <span key={p.label} className="hud-key hud-key-main"><kbd>{p.key}</kbd>{p.label}</span>
      ))}
      {list.map(([k, v]) => (
        <span key={k} className="hud-key"><kbd>{k}</kbd>{v}</span>
      ))}
      {free && st === 'IDLE' ? <span className="hud-key" data-testid="mouse-free">滑鼠移到畫面邊緣可持續轉向</span> : null}
    </div>
  );
}

function BoatGauge(): React.JSX.Element {
  const ref = useRef<HTMLSpanElement>(null);
  useFrameLoop(() => {
    if (ref.current) ref.current.textContent = (hud.boatSpeed * 1.94).toFixed(1);
  });
  return <div className="boat-gauge"><span ref={ref} /><small>節</small></div>;
}

function DiveHud(): React.JSX.Element {
  const ref = useRef<HTMLSpanElement>(null);
  useFrameLoop(() => {
    if (ref.current) ref.current.textContent = `深度 ${hud.diveDepth.toFixed(1)} m   纜線 ${hud.diveRange.toFixed(0)} m`;
  });
  return (
    <div className="dive" data-testid="dive-hud">
      <i /><i /><i /><i />
      <span ref={ref} />
    </div>
  );
}

function CatchPanel({ game }: { game: Game }): React.JSX.Element | null {
  const card = useUi((s) => s.catchCard);
  if (!card) return null;
  const sp = getFish(card.fish.speciesId);
  return (
    <div className="catch" data-testid="catch-card">
      <div className="catch-stamp" style={{ color: RARITY_COLOR[sp.rarity] }}>{card.isNew ? '新魚種' : card.isRecord ? '個人紀錄' : RARITY_LABEL[sp.rarity]}</div>
      <div className="catch-name">{sp.nameZh}</div>
      <div className="catch-en">{sp.nameEn}</div>
      <dl>
        <div><dt>重量</dt><dd>{card.fish.weightKg.toFixed(2)} kg</dd></div>
        <div><dt>體長</dt><dd>{card.fish.lengthCm.toFixed(1)} cm</dd></div>
        <div><dt>市價</dt><dd>{coins(card.value)}</dd></div>
        <div><dt>搏魚</dt><dd>{card.fightSeconds.toFixed(0)} 秒</dd></div>
      </dl>
      <p>{sp.note}</p>
      {card.coolerFull ? <p className="catch-warn">保冷箱已滿，收下時魚會放回海裡。</p> : null}
      <div className="catch-actions">
        <button type="button" className="btn btn-primary" data-testid="catch-keep" onClick={() => game.resolveCatch(false)}>收進保冷箱</button>
        <button type="button" className="btn" data-testid="catch-release" onClick={() => game.resolveCatch(true)}>放流</button>
      </div>
    </div>
  );
}

function Toasts(): React.JSX.Element {
  const toasts = useUi((s) => s.toasts);
  const drop = useUi((s) => s.dropToast);
  useEffect(() => {
    if (toasts.length === 0) return;
    const first = toasts[0]!;
    const t = setTimeout(() => drop(first.id), first.kind === 'info' ? 2400 : 4200);
    return () => clearTimeout(t);
  }, [toasts, drop]);
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.kind}`}>
          <b>{t.title}</b>
          {t.detail ? <span>{t.detail}</span> : null}
        </div>
      ))}
    </div>
  );
}

function RegionBanner(): React.JSX.Element | null {
  const banner = useUi((s) => s.banner);
  const set = useUi((s) => s.set);
  useEffect(() => {
    if (!banner) return;
    const t = setTimeout(() => set({ banner: null }), 3600);
    return () => clearTimeout(t);
  }, [banner, set]);
  if (!banner) return null;
  return (
    <div className="banner" key={banner.key}>
      <div>{banner.title}</div>
      <small>{banner.subtitle}</small>
    </div>
  );
}

/** Stays up a little into the fight, since the hook-set itself lasts under half a second. */
function FishOn({ st }: { st: string }): React.JSX.Element | null {
  const [show, setShow] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    if (st !== 'HOOKED') return;
    setShow(true);
    timer.current = setTimeout(() => setShow(false), 1500);
  }, [st]);
  useEffect(() => () => clearTimeout(timer.current), []);
  return show ? <div className="fish-on" data-testid="fish-on">FISH ON</div> : null;
}

/** Dark closing in from the edges as it nears, then a hard cut to black at the end of the scare. */
function Dread({ game }: { game: Game }): React.JSX.Element {
  const edge = useRef<HTMLDivElement>(null);
  const cut = useRef<HTMLDivElement>(null);
  useFrameLoop(() => {
    const h = game.haunt;
    if (edge.current) edge.current.style.opacity = String(h.level * 0.95);
    if (cut.current) cut.current.style.opacity = h.phase === 'scare' && h.timer > 1.2 ? '1' : '0';
  });
  return (
    <>
      <div ref={edge} className="dread" />
      <div ref={cut} className="dread-cut" />
    </>
  );
}

/** Red edges that close in as the line nears its limit. */
function Vignette(): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  useFrameLoop(() => {
    const over = Math.max(0, Math.min((hud.tension - 0.7) / 0.35, 1));
    if (ref.current) ref.current.style.opacity = String(over * (0.72 + 0.28 * Math.sin(performance.now() * 0.012)));
  });
  return <div ref={ref} className="vignette" />;
}

export function Hud({ game, onMenu }: { game: Game; onMenu(): void }): React.JSX.Element {
  const st = useUi((s) => s.fishing);
  const mode = useUi((s) => s.mode);
  const touch = useUi((s) => s.touch);
  const talking = useUi((s) => s.dialog !== null);
  const hideWorldHud = mode === 'dive';
  return (
    <div className="hud" data-state={st} data-mode={mode} data-testid="hud">
      <Vignette />
      <Dread game={game} />
      {!hideWorldHud ? <TopLeft /> : null}
      <TopRight onMenu={onMenu} />
      <RegionBanner />
      <Toasts />
      {st === 'IDLE' && mode !== 'drive' && mode !== 'dive' ? <div className="crosshair" /> : null}
      {st === 'AIMING' ? <CastMeter /> : null}
      {st === 'BAIT_IN_WATER' ? <NibbleCue game={game} /> : null}
      {st === 'BITE' ? <BiteAlert /> : null}
      <FishOn st={st} />
      {st === 'ESCAPED' ? <div className="result-msg">脫鉤了</div> : null}
      {st === 'LINE_BROKEN' ? <div className="result-msg">斷線</div> : null}
      <div className="hud-bottom">
        {st === 'FIGHTING' ? <FightPanel /> : null}
        {mode === 'drive' ? <BoatGauge /> : null}
        {!touch && !talking ? <KeyHints /> : null}
      </div>
      {!hideWorldHud ? <Minimap game={game} /> : null}
      {!hideWorldHud && !touch && st === 'IDLE' ? <BottomInfo /> : null}
      {mode === 'dive' ? <DiveHud /> : null}
      <CatchPanel game={game} />
    </div>
  );
}
