import { describe, expect, it } from 'vitest';
import { mulberry32 } from '@/core/math';
import { newHaunt, REACH, SCARE_SECONDS, stepHaunt, type HauntInput, type HauntState } from '@/game/haunting';

const base: HauntInput = { eligible: true, dist: 30, inView: false, playerT: 0.8, dockLength: 50 };

function run(h: HauntState, seconds: number, input: (h: HauntState) => HauntInput, seed = 1): string[] {
  const rng = mulberry32(seed);
  const seen: string[] = [];
  for (let t = 0; t < seconds; t += 1 / 30) seen.push(...stepHaunt(h, input(h), 1 / 30, rng));
  return seen;
}

describe('the haunting', () => {
  it('does nothing unless the conditions are right', () => {
    const h = newHaunt();
    run(h, 30, () => ({ ...base, eligible: false }));
    expect(h.phase).toBe('none');
    expect(h.level).toBe(0);
  });

  it('appears behind the player', () => {
    const h = newHaunt();
    expect(run(h, 0.1, () => base)).toContain('appear');
    expect(h.phase).toBe('sitting');
    expect(h.t).toBeLessThan(base.playerT);
  });

  it('never moves while it is being watched', () => {
    const h = newHaunt();
    run(h, 20, () => base);
    expect(h.phase).toBe('stalking');
    const t = h.t;
    const events = run(h, 40, () => ({ ...base, inView: true }));
    expect(h.t).toBe(t);
    expect(events).not.toContain('step');
  });

  it('closes in whenever the player looks away', () => {
    const h = newHaunt();
    const seen = run(h, 40, (s) => ({ ...base, dist: Math.abs(base.playerT - s.t) * 50 + 0.5 }));
    expect(seen.filter((e) => e === 'step').length).toBeGreaterThan(1);
  });

  it('dread rises with distance closed and stays bounded', () => {
    const h = newHaunt();
    run(h, 5, () => ({ ...base, dist: 35 }));
    const far = h.level;
    run(h, 25, () => ({ ...base, dist: 8 }));
    expect(h.level).toBeGreaterThan(far);
    expect(h.level).toBeLessThanOrEqual(1);
  });

  it('turning to look at it within reach sets it off', () => {
    const h = newHaunt();
    run(h, 20, () => base);
    expect(run(h, 0.2, () => ({ ...base, dist: REACH - 0.5, inView: true }))).toContain('scare');
    expect(h.phase).toBe('scare');
  });

  it('refusing to look only delays it', () => {
    const h = newHaunt();
    run(h, 20, () => base);
    expect(run(h, 8, () => ({ ...base, dist: REACH - 0.5 }))).toContain('scare');
  });

  it('strikes once a night, then is gone until the next', () => {
    const h = newHaunt();
    run(h, 20, () => base);
    const events = run(h, SCARE_SECONDS + 9, () => ({ ...base, dist: 1, inView: true }));
    expect(events.filter((e) => e === 'scare')).toHaveLength(1);
    expect(events.filter((e) => e === 'vanish')).toHaveLength(1);
    expect(h.phase).toBe('done');
    run(h, 0.1, () => ({ ...base, eligible: false }));
    expect(h.phase).toBe('none');
  });

  it('lets go if the player leaves', () => {
    const h = newHaunt();
    run(h, 20, () => base);
    run(h, 0.1, () => ({ ...base, dist: 120 }));
    expect(h.phase).toBe('none');
  });
});
