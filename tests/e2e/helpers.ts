import { expect, type Page } from '@playwright/test';

/** Read-only view of the running game. Tests act through real mouse, keyboard and touch input. */
export const state = (page: Page): Promise<{ fishing: string; mode: string; coins: number; catches: number; level: number; menu: string | null; x: number; z: number; yaw: number; pitch: number; speed: number }> =>
  page.evaluate(() => {
    const t = (window as never as { __tideline: { game: any; ui: any } }).__tideline;
    const s = t.ui.getState();
    return { fishing: s.fishing, mode: s.mode, coins: s.save.player.coins, catches: s.save.stats.catches, level: s.save.player.level, menu: s.menu, x: t.game.player.x, z: t.game.player.z, yaw: t.game.player.yaw, pitch: t.game.player.pitch, speed: t.game.player.speed };
  });

const fight = (page: Page): Promise<{ phase: string; ratio: number; side: number; slipping: boolean } | null> =>
  page.evaluate(() => {
    const m = (window as never as { __tideline: { game: any } }).__tideline.game.machine;
    const f = m.fight;
    return f ? { phase: f.phase, ratio: f.tension / f.gear.lineBreakKg, side: f.fishSide, slipping: f.slipping } : null;
  });

export async function open(page: Page, query = ''): Promise<void> {
  await page.goto(`/?debug=1&${query}`);
  await page.waitForSelector('[data-testid=title]', { timeout: 60_000 });
}

export async function clearSave(page: Page): Promise<void> {
  await page.goto('/?debug=1');
  await page.evaluate(() => new Promise<void>((r) => {
    const q = indexedDB.deleteDatabase('tideline');
    q.onsuccess = q.onerror = q.onblocked = () => r();
  }));
}

export async function startNew(page: Page, region: 'azure' | 'lantern' = 'azure'): Promise<void> {
  await page.getByTestId('new-game').click();
  await page.getByTestId(`start-${region}`).click();
  await expect(page.getByTestId('hud')).toBeVisible();
}

/** Clicks the sea past the HUD so the click lands on the canvas. */
const worldPoint = (page: Page): { x: number; y: number } => {
  const v = page.viewportSize()!;
  return { x: v.width * 0.5, y: v.height * 0.45 };
};

/** Holds the left button for the given time, then releases: a real cast. */
export async function castFor(page: Page, ms: number): Promise<void> {
  const p = worldPoint(page);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.waitForTimeout(ms);
  await page.mouse.up();
}

/** Plays out one bite-to-landing cycle with the same information the HUD gives a player. */
export async function fishUntilLanded(page: Page, maxMs = 200_000): Promise<'LANDED' | 'lost'> {
  const end = Date.now() + maxMs;
  let reeling = false;
  const p = worldPoint(page);
  await page.mouse.move(p.x, p.y);
  while (Date.now() < end) {
    const s = await state(page);
    if (s.fishing === 'LANDED') {
      if (reeling) await page.mouse.up();
      return 'LANDED';
    }
    if (s.fishing === 'IDLE') {
      if (reeling) {
        await page.mouse.up();
        reeling = false;
      }
      await castFor(page, 900);
      await page.waitForTimeout(400);
      continue;
    }
    if (s.fishing === 'BITE') {
      await page.keyboard.press('Space');
    }
    if (s.fishing === 'FIGHTING') {
      const f = await fight(page);
      if (f) {
        const want = (f.phase === 'hold' || f.phase === 'tired') && !f.slipping && f.ratio < 0.8;
        if (want !== reeling) {
          if (want) await page.mouse.down();
          else await page.mouse.up();
          reeling = want;
        }
      }
    }
    await page.waitForTimeout(40);
  }
  if (reeling) await page.mouse.up();
  return 'lost';
}

export function noHorizontalOverflow(page: Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
}

/** Lists elements that poke outside the viewport or clip their own text. */
export function layoutProblems(page: Page, selector: string): Promise<string[]> {
  return page.evaluate((sel) => {
    const out: string[] = [];
    const w = window.innerWidth;
    const h = window.innerHeight;
    document.querySelectorAll<HTMLElement>(sel).forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return;
      const name = el.dataset.testid ?? el.className.toString().slice(0, 30);
      if (r.left < -1 || r.right > w + 1 || r.top < -1 || r.bottom > h + 1) out.push(`${name} off-screen ${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.right)},${Math.round(r.bottom)} in ${w}x${h}`);
      if (el.scrollWidth > el.clientWidth + 2 && getComputedStyle(el).overflowX !== 'auto') out.push(`${name} clips text ${el.scrollWidth}>${el.clientWidth}`);
    });
    return out;
  }, selector);
}

/** Finds pairs of HUD blocks whose rectangles overlap. */
export function overlaps(page: Page, selectors: string[]): Promise<string[]> {
  return page.evaluate((sels) => {
    const items = sels.flatMap((s) => [...document.querySelectorAll<HTMLElement>(s)].map((el) => ({ s, r: el.getBoundingClientRect() }))).filter((i) => i.r.width > 0);
    const out: string[] = [];
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const a = items[i]!.r;
        const b = items[j]!.r;
        if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) out.push(`${items[i]!.s} x ${items[j]!.s}`);
      }
    }
    return out;
  }, selectors);
}
