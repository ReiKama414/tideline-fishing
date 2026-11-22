import { expect, test, type Page } from '@playwright/test';
import { clearSave, layoutProblems, noHorizontalOverflow, open, overlaps, startNew, state } from './helpers';

const SIZES = [
  { name: 'phone-320', width: 320, height: 640 },
  { name: 'phone-390', width: 390, height: 844 },
  { name: 'phone-landscape', width: 844, height: 390 },
  { name: 'tablet', width: 820, height: 1180 },
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'wide', width: 2560, height: 1440 },
];

const HUD_BLOCKS = ['.hud-tl', '.hud-tr', '.hud-bottom', '.hud-gear', '.joy', '.tcluster', '.minimap'];

async function checkMenu(page: Page): Promise<void> {
  for (const tab of ['journal', 'gear', 'shop', 'quests', 'map', 'settings']) {
    await page.getByTestId(`tab-${tab}`).click();
    await page.waitForTimeout(120);
    expect(await noHorizontalOverflow(page), `${tab} overflow`).toBe(true);
    const inner = await page.evaluate(() => {
      const b = document.querySelector<HTMLElement>('.menu-body')!;
      return b.scrollWidth <= b.clientWidth + 1;
    });
    expect(inner, `${tab} inner overflow`).toBe(true);
    const bad = await layoutProblems(page, '.menu header, .menu nav button, .menu-x');
    expect(bad.filter((b) => !b.includes('nav') && !b.includes('tab-')), tab).toEqual([]);
  }
}

for (const s of SIZES) {
  const touch = s.width < 900;
  test.describe(s.name, () => {
    test.use({ viewport: { width: s.width, height: s.height }, hasTouch: touch });

    test('title, HUD and menus fit', async ({ page }) => {
      await clearSave(page);
      await open(page, touch ? 'touch=1' : 'touch=0');
      expect(await noHorizontalOverflow(page)).toBe(true);
      await startNew(page);
      await page.waitForTimeout(800);
      expect(await noHorizontalOverflow(page)).toBe(true);
      expect(await layoutProblems(page, '.hud-tl, .hud-tr, .hud-bottom, .joy, .tcluster, .tbtn, .tprompt')).toEqual([]);
      expect(await overlaps(page, HUD_BLOCKS)).toEqual([]);
      if (touch) {
        await page.locator('.hud-menu').click();
      } else {
        await page.keyboard.press('Escape');
      }
      await expect(page.getByTestId('pause-screen')).toBeVisible();
      expect(await noHorizontalOverflow(page)).toBe(true);
      expect(await layoutProblems(page, '.pause-list button, .pause-side')).toEqual([]);
      await page.getByTestId('tab-journal').click();
      await expect(page.getByTestId('journal')).toBeVisible();
      await checkMenu(page);
    });
  });
}

test.describe('touch play', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('joystick moves, look pad turns, cast and reel buttons work, rotation keeps layout', async ({ page, browser }) => {
    await clearSave(page);
    await open(page, 'touch=1');
    await startNew(page);
    await page.waitForTimeout(500);
    const start = await state(page);

    // Pointer events dispatched through CDP are genuine touches, with separate ids per finger.
    const cdp = await page.context().newCDPSession(page);
    const joy = (await page.getByTestId('joystick').boundingBox())!;
    const cx = joy.x + joy.width / 2;
    const cy = joy.y + joy.height / 2;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx, y: cy, id: 1 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cx, y: cy + 44, id: 1 }] });
    await page.waitForTimeout(900);
    const moved = await state(page);
    expect(Math.hypot(moved.x - start.x, moved.z - start.z)).toBeGreaterThan(0.5);

    // Second finger on the look pad while the first still holds the stick.
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx, y: cy + 44, id: 1 }, { x: 300, y: 300, id: 2 }] });
    for (let i = 1; i <= 6; i++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cx, y: cy + 44, id: 1 }, { x: 300 - i * 12, y: 300, id: 2 }] });
      await page.waitForTimeout(16);
    }
    await page.waitForTimeout(80);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    const looked = await state(page);
    expect(looked.yaw).not.toBe(moved.yaw);

    // Face the water again and cast with the on-screen button.
    await page.evaluate(() => {
      const g = (window as never as { __tideline: { game: any } }).__tideline.game;
      g.player.yaw = g.layout.spawns.azure.yaw;
    });
    const cast = (await page.getByTestId('btn-cast').boundingBox())!;
    const bx = cast.x + cast.width / 2;
    const by = cast.y + cast.height / 2;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: bx, y: by, id: 3 }] });
    await expect.poll(async () => (await state(page)).fishing).toBe('AIMING');
    await page.waitForTimeout(700);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect.poll(async () => (await state(page)).fishing, { timeout: 8000 }).toBe('BAIT_IN_WATER');
    await expect(page.getByTestId('btn-reel')).toBeVisible();
    await expect(page.getByTestId('btn-strike')).toBeVisible();

    const reel = (await page.getByTestId('btn-reel').boundingBox())!;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: reel.x + 20, y: reel.y + 20, id: 4 }] });
    await expect.poll(async () => (await state(page)).fishing, { timeout: 40_000 }).toBe('IDLE');
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });

    // Portrait to landscape and back.
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForTimeout(400);
    expect(await noHorizontalOverflow(page)).toBe(true);
    expect(await layoutProblems(page, '.hud-tl, .hud-tr, .joy, .tcluster')).toEqual([]);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);
    expect(await layoutProblems(page, '.hud-tl, .hud-tr, .joy, .tcluster')).toEqual([]);
    void browser;
  });
});

test.describe('fight layout on phones', () => {
  for (const v of [{ width: 390, height: 844 }, { width: 844, height: 390 }, { width: 320, height: 568 }]) {
    test.describe(`${v.width}x${v.height}`, () => {
      test.use({ viewport: v, hasTouch: true });

      test('the tension panel never covers the fishing buttons', async ({ page }) => {
        await clearSave(page);
        await open(page, 'touch=1');
        await startNew(page);
        await page.waitForTimeout(400);
        await page.evaluate(() => {
          (window as never as { __tideline: { game: any } }).__tideline.game.input.primary = true;
        });
        await page.waitForTimeout(600);
        await page.evaluate(() => {
          (window as never as { __tideline: { game: any } }).__tideline.game.input.primary = false;
        });
        await expect.poll(async () => (await state(page)).fishing, { timeout: 8000 }).toBe('BAIT_IN_WATER');
        // Layout needs a live fight, so a nearby fish is handed the bait directly.
        await expect.poll(() => page.evaluate(() => {
          const g = (window as never as { __tideline: { game: any } }).__tideline.game;
          const a = g.population.agents[0];
          if (!a) return false;
          a.state = 'nibble';
          return g.machine.registerBite({ species: a.species, weightKg: a.weightKg, lengthCm: a.lengthCm, agentId: a.id });
        }), { timeout: 20_000 }).toBe(true);
        const strike = (await page.getByTestId('btn-strike').boundingBox())!;
        await page.touchscreen.tap(strike.x + 20, strike.y + 20);
        await expect(page.getByTestId('fish-on')).toBeVisible();
        await expect(page.getByTestId('fight-panel')).toBeVisible();
        expect(await overlaps(page, ['.meter-fight', '.tcluster', '.joy', '.hud-tl', '.hud-tr'])).toEqual([]);
        expect(await layoutProblems(page, '.meter-fight, .tbtn')).toEqual([]);
      });
    });
  }
});

test.describe('webgl lifecycle', () => {
  test.use({ viewport: { width: 1280, height: 720 } });

  test('recovers from context loss and frees GPU resources on quality change', async ({ page }) => {
    const shaderErrors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error' && /shader|program|WebGL/i.test(m.text())) shaderErrors.push(m.text().slice(0, 300));
    });
    await clearSave(page);
    await open(page);
    await startNew(page);
    await page.waitForTimeout(800);

    const info = (): Promise<{ geometries: number; textures: number }> => page.evaluate(() => {
      const r = (window as never as { __tideline: { renderer: { current: any } } }).__tideline.renderer.current;
      return { geometries: r.info.memory.geometries, textures: r.info.memory.textures };
    });

    const lose = await page.evaluate(() => {
      const r = (window as never as { __tideline: { renderer: { current: any } } }).__tideline.renderer.current;
      const ext = r.getContext().getExtension('WEBGL_lose_context');
      if (!ext) return false;
      ext.loseContext();
      (window as never as { __restore: () => void }).__restore = () => ext.restoreContext();
      return true;
    });
    expect(lose).toBe(true);
    await expect(page.getByTestId('context-lost')).toBeVisible();
    await page.evaluate(() => (window as never as { __restore: () => void }).__restore());
    await expect(page.getByTestId('context-lost')).toBeHidden({ timeout: 10_000 });
    await page.waitForTimeout(800);
    const fps = await page.evaluate(() => (window as never as { __tideline: { hud: { fps: number } } }).__tideline.hud.fps);
    expect(fps).toBeGreaterThan(5);

    // Switching quality tears the whole scene down and rebuilds it. Repeat to catch leaks.
    const seen: number[] = [];
    await page.keyboard.press('Escape');
    await page.getByTestId('tab-settings').click();
    for (const label of ['低', '高', '低', '高']) {
      await page.getByRole('radiogroup', { name: '畫質' }).getByRole('radio', { name: label, exact: true }).click();
      await page.waitForTimeout(1500);
      seen.push((await info()).geometries);
    }
    // A fresh Canvas owns a fresh renderer, so its counts should be stable, not climbing.
    expect(seen[3]!).toBeLessThanOrEqual(seen[1]! * 1.2 + 10);

    // Every quality tier compiles its own shader variants; each must link.
    await page.getByRole('radiogroup', { name: '畫質' }).getByRole('radio', { name: '中', exact: true }).click();
    await page.waitForTimeout(1500);
    expect(shaderErrors).toEqual([]);
  });
});
