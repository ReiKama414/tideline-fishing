import { clamp, damp, randRange, type Rng } from '@/core/math';

/**
 * The drowned angler. Pure state machine, so its rules can be tested without a renderer.
 *
 * It sits on the dock behind the player. It never moves while watched: each time it is out of
 * view it comes closer. Once beside the player it strikes, and is gone for the night.
 */
export type HauntPhase = 'none' | 'sitting' | 'stalking' | 'scare' | 'done';

export interface HauntState {
  phase: HauntPhase;
  /** Position along the dock, 0 at the shore, 1 at the end. */
  t: number;
  /** Dread, 0..1: drives fog, sound and flickering lamps. */
  level: number;
  cooldown: number;
  timer: number;
  /** Seconds it has been within reach. */
  beside: number;
}

export type HauntEvent = 'appear' | 'step' | 'whisper' | 'scare' | 'vanish';

export interface HauntInput {
  /** Night, horror enabled, player on foot and a dock nearby. */
  eligible: boolean;
  dist: number;
  /** True while the ghost is on screen and not hidden by anything. */
  inView: boolean;
  /** Player's position along the same dock. */
  playerT: number;
  dockLength: number;
}

export const SCARE_SECONDS = 1.5;
export const REACH = 3.2;
const FORGET_DISTANCE = 75;

export function newHaunt(): HauntState {
  return { phase: 'none', t: 0, level: 0, cooldown: 0, timer: 0, beside: 0 };
}

export function stepHaunt(h: HauntState, i: HauntInput, dt: number, rng: Rng): HauntEvent[] {
  const out: HauntEvent[] = [];
  h.timer += dt;
  let want = 0;
  switch (h.phase) {
    case 'none':
      if (i.eligible) {
        // Somewhere behind the player, toward the shore, so it is not there and then it is.
        h.phase = 'sitting';
        h.t = clamp(i.playerT - 0.55, 0.05, 0.5);
        h.timer = 0;
        h.cooldown = randRange(rng, 9, 16);
        out.push('appear');
      }
      break;
    case 'sitting':
      want = 0.25 + clamp(1 - i.dist / 40, 0, 1) * 0.25;
      if (!i.eligible || i.dist > FORGET_DISTANCE) {
        h.phase = 'none';
      } else if (!i.inView) {
        h.cooldown -= dt;
        if (h.cooldown <= 0) {
          h.phase = 'stalking';
          h.cooldown = 0;
        }
      }
      break;
    case 'stalking': {
      want = 0.55 + clamp(1 - i.dist / 22, 0, 1) * 0.45;
      if (!i.eligible || i.dist > FORGET_DISTANCE) {
        h.phase = 'none';
        break;
      }
      if (!i.inView) {
        h.cooldown -= dt;
        if (h.cooldown <= 0 && i.dist > REACH * 0.6) {
          // Always closes a large part of the gap, however fast the player walks.
          const gap = i.playerT - h.t;
          h.t += gap * 0.55;
          h.cooldown = randRange(rng, 3.5, 7);
          out.push('step');
          if (rng() < 0.5) out.push('whisper');
        }
      }
      if (i.dist < REACH) {
        h.beside += dt;
        // Turning to look is what sets it off. Refusing to look only delays it.
        if (i.inView || h.beside > 7) {
          h.phase = 'scare';
          h.timer = 0;
          out.push('scare');
        }
      }
      break;
    }
    case 'scare':
      want = 1;
      if (h.timer > SCARE_SECONDS) {
        h.phase = 'done';
        out.push('vanish');
      }
      break;
    case 'done':
      if (!i.eligible) {
        h.phase = 'none';
        h.beside = 0;
      }
      break;
  }
  h.level = damp(h.level, want, h.phase === 'scare' ? 20 : 0.7, dt);
  return out;
}
