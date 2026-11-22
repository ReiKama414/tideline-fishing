import { useRef, type ReactNode } from 'react';

/** Custom controls: the game UI never uses native select or checkbox inputs. */

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { id: T; label: string }[]; onChange(v: T): void; label: string }): React.JSX.Element {
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={value === o.id} className={value === o.id ? 'seg-on' : ''} onClick={() => onChange(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Toggle({ on, onChange, label }: { on: boolean; onChange(v: boolean): void; label: string }): React.JSX.Element {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} className={`toggle ${on ? 'toggle-on' : ''}`} onClick={() => onChange(!on)}>
      <span />
    </button>
  );
}

export function Slider({ value, min, max, step = 0.01, onChange, label, format }: { value: number; min: number; max: number; step?: number; onChange(v: number): void; label: string; format?(v: number): string }): React.JSX.Element {
  const track = useRef<HTMLDivElement>(null);
  const t = (value - min) / (max - min);
  const setFrom = (clientX: number): void => {
    const el = track.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const u = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
    const raw = min + u * (max - min);
    onChange(Math.round(raw / step) * step);
  };
  return (
    <div
      ref={track}
      className="slider"
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={format?.(value)}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        setFrom(e.clientX);
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) setFrom(e.clientX);
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') onChange(Math.max(min, value - step * 5));
        if (e.key === 'ArrowRight') onChange(Math.min(max, value + step * 5));
      }}
    >
      <div className="slider-fill" style={{ width: `${t * 100}%` }} />
      <div className="slider-knob" style={{ left: `${t * 100}%` }} />
    </div>
  );
}

export function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }): React.JSX.Element {
  return (
    <div className="row">
      <div className="row-label">
        <span>{label}</span>
        {hint ? <small>{hint}</small> : null}
      </div>
      <div className="row-control">{children}</div>
    </div>
  );
}

export function Bar({ value, tone = 'accent' }: { value: number; tone?: 'accent' | 'good' }): React.JSX.Element {
  return (
    <div className={`bar bar-${tone}`}>
      <span style={{ width: `${Math.min(100, Math.max(0, value * 100))}%` }} />
    </div>
  );
}

export const coins = (n: number): string => n.toLocaleString('en-US');
