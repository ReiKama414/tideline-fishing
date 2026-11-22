import { spawn, type ChildProcess } from 'node:child_process';
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { clearSave, open, startNew } from './helpers';

test.use({ viewport: { width: 1024, height: 640 } });

test('PWA: reloads offline from the service worker cache and keeps the save', async ({ page, context }) => {
  await clearSave(page);
  await open(page);
  await expect.poll(() => page.evaluate(async () => {
    const r = await navigator.serviceWorker.ready;
    return r.active?.state;
  }), { timeout: 30_000 }).toBe('activated');
  await page.reload();
  await page.waitForSelector('[data-testid=title]', { timeout: 60_000 });
  await startNew(page);
  await page.waitForTimeout(800);

  await context.setOffline(true);
  await page.reload();
  await page.waitForSelector('[data-testid=title]', { timeout: 60_000 });
  await page.getByTestId('continue').click();
  await expect(page.getByTestId('hud')).toBeVisible();
  await context.setOffline(false);
});

test('runs from a sub-path, as on GitHub Pages or a CDN folder', async ({ page }) => {
  const root = 'test-results/subpath';
  rmSync(root, { recursive: true, force: true });
  mkdirSync(`${root}/games`, { recursive: true });
  cpSync('dist', `${root}/games/tideline`, { recursive: true });
  const server: ChildProcess = spawn('npx', ['vite', 'preview', '--outDir', root, '--port', '5197', '--strictPort'], { shell: true, stdio: 'ignore' });
  try {
    await expect.poll(async () => (await fetch('http://localhost:5197/games/tideline/index.html').catch(() => null))?.status ?? 0, { timeout: 20_000 }).toBe(200);
    const failed: string[] = [];
    page.on('response', (r) => {
      if (r.status() >= 400) failed.push(`${r.status()} ${r.url()}`);
    });
    await page.goto('http://localhost:5197/games/tideline/index.html?debug=1');
    await page.waitForSelector('[data-testid=title]', { timeout: 60_000 });
    expect(failed).toEqual([]);
  } finally {
    spawn('taskkill', ['/F', '/T', '/PID', String(server.pid)], { shell: true, stdio: 'ignore' });
  }
});
