// Measures steady frame time per region and quality tier on this machine's GPU.
// Needs a running server: npx vite preview --port 5198
import { chromium } from '@playwright/test';

const browser = await chromium.launch({ args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
await page.goto('http://localhost:5198/?debug=1');
await page.waitForSelector('[data-testid=title]', { timeout: 60000 });
await page.click('[data-testid=new-game]');
await page.waitForTimeout(100);
const again = await page.$('[data-testid=new-game]');
if (again) await again.click();
await page.click('[data-testid=start-azure]');

const setQuality = (q) => page.evaluate((quality) => {
  const u = __tideline.ui.getState();
  const s = structuredClone(u.save);
  s.settings.quality = quality;
  u.setSave(s);
}, q);

const measure = () => page.evaluate(() => new Promise((resolve) => {
  const times = [];
  let last = performance.now();
  const end = last + 3000;
  const tick = (t) => {
    times.push(t - last);
    last = t;
    if (t < end) requestAnimationFrame(tick);
    else {
      times.sort((a, b) => a - b);
      const avg = times.reduce((a, b) => a + b, 0) / times.length;
      resolve({ fps: Math.round(1000 / avg), p99ms: +times[Math.floor(times.length * 0.99)].toFixed(1), calls: __tideline.hud.drawCalls, tris: __tideline.hud.triangles });
    }
  };
  requestAnimationFrame(tick);
}));

for (const q of ['high', 'medium', 'low']) {
  await setQuality(q);
  await page.waitForTimeout(2500);
  for (const r of ['azure', 'lantern', 'coral', 'moon', 'deep']) {
    await page.evaluate((id) => __tideline.game.teleport(id), r);
    await page.waitForTimeout(2500);
    console.log(q, r, JSON.stringify(await measure()));
  }
}
await browser.close();
