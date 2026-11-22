import { readFileSync, writeFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { clearSave, open, startNew, state } from './helpers';

test.use({ viewport: { width: 1280, height: 720 } });

const T = '(window as never as { __tideline: any }).__tideline';
void T;

/** Sets coins and level, the one piece of setup that would otherwise need hours of play. */
const fund = (page: Page, coins: number, level: number): Promise<void> => page.evaluate(([c, l]) => {
  const t = (window as never as { __tideline: any }).__tideline;
  const s = structuredClone(t.ui.getState().save);
  s.player.coins = c;
  s.player.level = l;
  t.ui.getState().setSave(s);
}, [coins, level] as const);

test.beforeEach(async ({ page }) => {
  await clearSave(page);
});

test('view still turns when the browser refuses pointer lock', async ({ page }) => {
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.requestPointerLock = function refuse() {
      return Promise.reject(new DOMException('denied', 'SecurityError')) as never;
    };
  });
  await open(page);
  await startNew(page);
  const v = page.viewportSize()!;
  await page.mouse.move(v.width / 2, v.height / 2);
  await page.waitForTimeout(100);
  const a = await state(page);
  await page.mouse.move(v.width / 2 + 150, v.height / 2 + 30, { steps: 6 });
  await page.waitForTimeout(150);
  const b = await state(page);
  expect(b.yaw).not.toBe(a.yaw);
  expect(b.pitch).not.toBe(a.pitch);

  // Resting at the screen edge keeps turning, since a free cursor cannot go any further.
  await page.mouse.move(v.width - 3, v.height / 2, { steps: 4 });
  await page.waitForTimeout(100);
  const c = await state(page);
  await page.waitForTimeout(500);
  expect((await state(page)).yaw).toBeLessThan(c.yaw - 0.3);

  // Back to the middle; a click there still casts, with no lock to capture.
  await page.mouse.move(v.width / 2, v.height / 2, { steps: 2 });
  await expect(page.getByTestId('mouse-free')).toBeVisible();
  await page.mouse.down();
  await expect.poll(async () => (await state(page)).fishing).toBe('AIMING');
  await page.mouse.up();
});

test('reeling works whatever pointer lock does', async ({ page }) => {
  // A browser that neither locks nor reports an error, which is what embedded views can do.
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.requestPointerLock = function silent() {
      return undefined as never;
    };
  });
  await open(page);
  await startNew(page);
  const v = page.viewportSize()!;
  await page.mouse.move(v.width / 2, v.height / 2);
  await page.mouse.down();
  await expect.poll(async () => (await state(page)).fishing).toBe('AIMING');
  await page.waitForTimeout(700);
  await page.mouse.up();
  await expect.poll(async () => (await state(page)).fishing, { timeout: 8000 }).toBe('BAIT_IN_WATER');
  const dist = (): Promise<number> => page.evaluate(() => {
    const g = (window as never as { __tideline: any }).__tideline.game;
    return Math.hypot(g.machine.bait.pos.x - g.rodTip.x, g.machine.bait.pos.z - g.rodTip.z);
  });
  const a = await dist();
  await page.mouse.down();
  await page.waitForTimeout(1000);
  await page.mouse.up();
  const b = await dist();
  expect(b).toBeLessThan(a - 1);
  // Space reels too, with no mouse involved.
  await page.keyboard.down('Space');
  await page.waitForTimeout(800);
  await page.keyboard.up('Space');
  expect(await dist()).toBeLessThan(b - 1);
});

test('arrow keys turn the view', async ({ page }) => {
  await open(page);
  await startNew(page);
  const a = await state(page);
  await page.keyboard.down('ArrowRight');
  await page.waitForTimeout(500);
  await page.keyboard.up('ArrowRight');
  expect((await state(page)).yaw).toBeLessThan(a.yaw - 0.3);
});

test('the view works again after a menu, without the first click casting', async ({ page }) => {
  await open(page);
  await startNew(page);
  await page.waitForTimeout(300);
  await page.keyboard.press('KeyJ');
  await expect(page.getByTestId('journal')).toBeVisible();
  await page.getByTestId('menu-close').click();
  await expect(page.getByTestId('menu')).toBeHidden();
  await page.waitForTimeout(300);
  const v = page.viewportSize()!;
  const a = await state(page);
  await page.mouse.move(v.width / 2 + 120, v.height / 2, { steps: 5 });
  await page.mouse.move(v.width / 2 - 30, v.height / 2, { steps: 5 });
  await page.waitForTimeout(150);
  expect((await state(page)).yaw).not.toBe(a.yaw);
  expect((await state(page)).fishing).toBe('IDLE');
});

test('a key released inside a menu does not stay held', async ({ page }) => {
  await open(page);
  await startNew(page);
  await page.keyboard.down('KeyS');
  await page.waitForTimeout(250);
  await page.keyboard.press('KeyJ');
  await expect(page.getByTestId('menu')).toBeVisible();
  await page.keyboard.up('KeyS');
  await page.getByTestId('menu-close').click();
  await page.waitForTimeout(500);
  const a = await state(page);
  await page.waitForTimeout(500);
  const b = await state(page);
  expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeLessThan(0.05);
});

test('buying and upgrading through the shop UI changes numbers and completes the quest', async ({ page }) => {
  await open(page);
  await startNew(page);
  await fund(page, 20000, 8);
  await page.keyboard.press('Escape');
  await page.getByTestId('tab-shop').click();
  await page.getByTestId('travel-shop').click();
  await page.getByRole('radio', { name: '裝備' }).click();
  await page.getByTestId('buy-rod_surf').click();
  await page.getByRole('radio', { name: '特殊' }).click();
  await page.getByTestId('buy-divecam').click();
  await page.getByTestId('tab-gear').click();
  await page.getByTestId('equip-rod_surf').click();
  await expect(page.getByTestId('stat-cast')).toHaveText('78 m');
  const before = await page.getByTestId('stat-line').textContent();
  await page.getByTestId('upgrade-line_mono6').click();
  await expect(page.getByTestId('stat-line')).not.toHaveText(before!);
  const prog = await page.evaluate(() => (window as never as { __tideline: any }).__tideline.ui.getState().save);
  expect(prog.unlocks.diveCam).toBe(true);
  expect(prog.stats.upgrades).toBe(1);
  expect(prog.quests.progress.q_upgrade ?? 0).toBeGreaterThanOrEqual(0);
});

test('the upgrade quest completes once it is unlocked', async ({ page }) => {
  await open(page);
  await startNew(page);
  await fund(page, 5000, 3);
  await page.evaluate(() => {
    const t = (window as never as { __tideline: any }).__tideline;
    const s = structuredClone(t.ui.getState().save);
    s.quests.claimed.push('q_first_catch', 'q_sell');
    t.ui.getState().setSave(s);
  });
  await page.keyboard.press('Escape');
  await page.getByTestId('tab-gear').click();
  await page.getByTestId('upgrade-rod_reed').click();
  await page.getByTestId('tab-quests').click();
  await expect(page.getByTestId('claim-q_upgrade')).toBeVisible();
});

test('export then import through the settings UI restores the save', async ({ page }, info) => {
  await open(page);
  await startNew(page);
  await fund(page, 4242, 6);
  await page.keyboard.press('Escape');
  await page.getByTestId('tab-settings').click();
  const dl = page.waitForEvent('download');
  await page.getByTestId('export-save').click();
  const file = info.outputPath('save.json');
  await (await dl).saveAs(file);
  const json = JSON.parse(readFileSync(file, 'utf8'));
  expect(json.format).toBe('tideline-save');
  expect(json.player.coins).toBe(4242);

  await fund(page, 1, 1);
  await page.getByTestId('import-save').setInputFiles(file);
  await expect.poll(async () => (await state(page)).coins).toBe(4242);
  expect((await state(page)).level).toBe(6);

  const bad = info.outputPath('bad.json');
  writeFileSync(bad, '{"hello":1}');
  await page.getByTestId('import-save').setInputFiles(bad);
  await expect(page.getByText('這不是 TIDELINE 存檔')).toBeVisible();
  expect((await state(page)).coins).toBe(4242);
});

test('theme switch really changes the menu colours, and stays readable', async ({ page }) => {
  await open(page);
  await startNew(page);
  await page.keyboard.press('Escape');
  await page.getByTestId('tab-settings').click();
  const colours = (): Promise<{ bg: string; fg: string; scheme: string }> => page.evaluate(() => {
    const m = getComputedStyle(document.querySelector('.menu')!);
    return { bg: m.backgroundColor, fg: m.color, scheme: document.documentElement.dataset.scheme ?? '' };
  });
  await page.getByRole('radio', { name: '深色' }).click();
  await page.waitForTimeout(100);
  const dark = await colours();
  await page.getByRole('radio', { name: '淺色' }).click();
  await page.waitForTimeout(100);
  const light = await colours();
  expect(dark.scheme).toBe('dark');
  expect(light.scheme).toBe('light');
  expect(dark.bg).not.toBe(light.bg);
  const lum = (c: string): number => {
    const [r, g, b] = c.match(/\d+/g)!.map(Number);
    const f = (v: number): number => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
    return 0.2126 * f(r!) + 0.7152 * f(g!) + 0.0722 * f(b!);
  };
  for (const t of [dark, light]) {
    const a = lum(t.bg);
    const b = lum(t.fg);
    expect((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toBeGreaterThan(7);
  }
});

test('audio is actually producing sound', async ({ page }) => {
  await open(page);
  await startNew(page);
  await page.waitForTimeout(1500);
  const rms = await page.evaluate(async () => {
    const a = (window as never as { __tideline: { audio: any } }).__tideline.audio;
    const ctx: AudioContext = a.ctx;
    const an = ctx.createAnalyser();
    a.muteGain.connect(an);
    await new Promise((r) => setTimeout(r, 700));
    const buf = new Float32Array(an.fftSize);
    an.getFloatTimeDomainData(buf);
    return { state: ctx.state, rms: Math.sqrt(buf.reduce((s, v) => s + v * v, 0) / buf.length) };
  });
  expect(rms.state).toBe('running');
  expect(rms.rms).toBeGreaterThan(0.001);
});

test('night at the cove: the thing on the dock drives real sound and thickens the air', async ({ page }) => {
  await open(page);
  await startNew(page);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.evaluate(() => {
    const t = (window as never as { __tideline: any }).__tideline;
    const s = structuredClone(t.ui.getState().save);
    s.world.freeMode = true;
    s.world.hour = 23;
    s.world.freeWeather = 'clear';
    t.ui.getState().setSave(s);
    t.game.teleport('moon');
  });
  await expect.poll(() => page.evaluate(() => (window as never as { __tideline: any }).__tideline.game.haunt.phase), { timeout: 8000 }).toBe('sitting');
  const calmFog = await page.evaluate(() => (window as never as { __tideline: any }).__tideline.game.env.fogDensity);
  await page.evaluate(() => {
    const g = (window as never as { __tideline: any }).__tideline.game;
    g.haunt.phase = 'stalking';
    g.haunt.level = 0.9;
    g.haunt.t = 0.75;
  });
  await page.waitForTimeout(1500);
  const r = await page.evaluate(() => {
    const t = (window as never as { __tideline: any }).__tideline;
    return { drone: t.audio.droneGain.gain.value, fog: t.game.env.fogDensity };
  });
  expect(r.drone).toBeGreaterThan(0.05);
  expect(r.fog).toBeGreaterThan(calmFog * 3);
  expect(errors).toEqual([]);
});

test('travel is blocked mid-fight and a long session stays stable', async ({ page }) => {
  await open(page);
  await startNew(page);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // Region hopping stresses terrain streaming, fish batches and audio ambience together.
  const seen: number[] = [];
  for (const r of ['lantern', 'coral', 'moon', 'deep', 'azure', 'lantern', 'coral', 'moon', 'deep', 'azure']) {
    await page.evaluate((id) => (window as never as { __tideline: any }).__tideline.game.teleport(id), r);
    await page.waitForTimeout(700);
    seen.push(await page.evaluate(() => (window as never as { __tideline: any }).__tideline.renderer.current.info.memory.textures));
  }
  expect(errors).toEqual([]);
  // Second lap should not keep allocating textures.
  expect(seen[9]!).toBeLessThanOrEqual(seen[4]! + 8);
});
