import { useRef } from 'react';
import type { Game } from '@/game/Game';
import { useUi } from '@/game/store';

/** Thumb stick. Pointer capture keeps it locked to its finger even when it leaves the base. */
function Joystick({ game }: { game: Game }): React.JSX.Element {
  const knob = useRef<HTMLDivElement>(null);
  const origin = useRef({ x: 0, y: 0, id: -1 });
  const R = 52;
  const move = (dx: number, dy: number): void => {
    const l = Math.hypot(dx, dy);
    const k = l > R ? R / l : 1;
    const x = dx * k;
    const y = dy * k;
    if (knob.current) knob.current.style.transform = `translate(${x}px, ${y}px)`;
    game.input.moveX = x / R;
    game.input.moveY = -y / R;
    game.input.run = l > R * 1.25;
  };
  const end = (): void => {
    origin.current.id = -1;
    if (knob.current) knob.current.style.transform = '';
    game.input.moveX = 0;
    game.input.moveY = 0;
    game.input.run = false;
  };
  return (
    <div
      className="joy"
      data-testid="joystick"
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        const r = e.currentTarget.getBoundingClientRect();
        origin.current = { x: r.left + r.width / 2, y: r.top + r.height / 2, id: e.pointerId };
        move(e.clientX - origin.current.x, e.clientY - origin.current.y);
      }}
      onPointerMove={(e) => {
        if (e.pointerId === origin.current.id) move(e.clientX - origin.current.x, e.clientY - origin.current.y);
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
    >
      <div ref={knob} className="joy-knob" />
    </div>
  );
}

/** Any finger that lands on empty space steers the camera. */
function LookPad({ game }: { game: Game }): React.JSX.Element {
  const last = useRef(new Map<number, { x: number; y: number }>());
  return (
    <div
      className="look"
      data-testid="look-pad"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        last.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }}
      onPointerMove={(e) => {
        const p = last.current.get(e.pointerId);
        if (!p) return;
        const s = useUi.getState().save.settings;
        const k = 0.0052 * s.touchSensitivity;
        game.input.lookX += (e.clientX - p.x) * k;
        game.input.lookY += (e.clientY - p.y) * k * (s.invertY ? -1 : 1);
        p.x = e.clientX;
        p.y = e.clientY;
      }}
      onPointerUp={(e) => last.current.delete(e.pointerId)}
      onPointerCancel={(e) => last.current.delete(e.pointerId)}
    />
  );
}

/** Press-and-hold button that drives a boolean input until its finger lifts. */
function HoldButton({ label, testId, className, onDown, onUp }: { label: string; testId: string; className?: string; onDown(): void; onUp(): void }): React.JSX.Element {
  return (
    <button
      type="button"
      className={`tbtn ${className ?? ''}`}
      data-testid={testId}
      onContextMenu={(e) => e.preventDefault()}
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        onDown();
      }}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onLostPointerCapture={onUp}
    >
      {label}
    </button>
  );
}

export function TouchControls({ game }: { game: Game }): React.JSX.Element {
  const st = useUi((s) => s.fishing);
  const mode = useUi((s) => s.mode);
  const prompts = useUi((s) => s.prompts);
  const diveCam = useUi((s) => s.save.unlocks.diveCam);
  const catchCard = useUi((s) => s.catchCard);
  const i = game.input;
  const canFish = mode === 'walk' || mode === 'stand';
  const inWater = st === 'BAIT_IN_WATER' || st === 'BITE' || st === 'HOOKED' || st === 'FIGHTING';
  const primary = (v: boolean) => (): void => {
    i.primary = v;
  };
  const strikeNow = (): void => {
    i.strike = true;
  };
  if (catchCard) return <LookPad game={game} />;
  return (
    <div className="touch" data-testid="touch-controls">
      <LookPad game={game} />
      <Joystick game={game} />
      <div className="tcluster">
        {canFish && (st === 'IDLE' || st === 'AIMING') ? <HoldButton label={st === 'AIMING' ? '放開拋竿' : '拋竿'} testId="btn-cast" className="tbtn-main" onDown={primary(true)} onUp={primary(false)} /> : null}
        {canFish && inWater ? <HoldButton label="收線" testId="btn-reel" className="tbtn-main" onDown={primary(true)} onUp={primary(false)} /> : null}
        {canFish && inWater ? <HoldButton label="揚竿" testId="btn-strike" className={`tbtn-strike ${st === 'BITE' ? 'tbtn-alert' : ''}`} onDown={strikeNow} onUp={() => undefined} /> : null}
        {st === 'FIGHTING' ? (
          <div className="tdrag">
            <HoldButton label="洩力-" testId="btn-drag-down" className="tbtn-small" onDown={() => { i.dragDelta = -1; }} onUp={() => { i.dragDelta = 0; }} />
            <HoldButton label="洩力+" testId="btn-drag-up" className="tbtn-small" onDown={() => { i.dragDelta = 1; }} onUp={() => { i.dragDelta = 0; }} />
          </div>
        ) : null}
        {mode === 'dive' ? (
          <>
            <HoldButton label="拍照" testId="btn-photo" className="tbtn-main" onDown={() => { i.photo = true; }} onUp={() => undefined} />
            <div className="tdrag">
              <HoldButton label="上升" testId="btn-up" className="tbtn-small" onDown={() => { i.ascend = 1; }} onUp={() => { i.ascend = 0; }} />
              <HoldButton label="下潛" testId="btn-down" className="tbtn-small" onDown={() => { i.ascend = -1; }} onUp={() => { i.ascend = 0; }} />
            </div>
          </>
        ) : null}
      </div>
      <div className="tprompts">
        {prompts.map((p) => (
          <button
            key={p.label}
            type="button"
            className="tprompt"
            onClick={() => {
              if (p.action === 'interact') i.interact = true;
              else i.toggleStand = true;
            }}
          >
            {p.label}
          </button>
        ))}
        {diveCam && st === 'IDLE' && (mode === 'walk' || mode === 'stand' || mode === 'dive') ? (
          <button type="button" className="tprompt" onClick={() => { i.toggleDive = true; }}>{mode === 'dive' ? '離開水下' : '水下攝影'}</button>
        ) : null}
      </div>
    </div>
  );
}
