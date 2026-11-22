// Dev helper: photographs every region at four times of day, plus the view back toward land.
// usage: node tools/dev/audit.mjs <out-dir>   (needs: npx vite --port 5199)
import { chromium } from '@playwright/test';
const [dir] = process.argv.slice(2);
const b = await chromium.launch({ args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: 960, height: 540 } });
const logs = [];
p.on('console', (m) => { if (m.type() === 'error') logs.push(m.text().slice(0, 300)); });
p.on('pageerror', (e) => logs.push(e.message.slice(0, 300)));
await p.goto('http://localhost:5199/?debug=1');
await p.waitForSelector('[data-testid=title]', { timeout: 60000 });
await p.click('[data-testid=new-game]');
await p.waitForTimeout(100);
const again = await p.$('[data-testid=new-game]');
if (again) await again.click();
await p.click('[data-testid=start-azure]');
await p.waitForTimeout(600);
await p.addStyleTag({ content: '.hud{display:none}' });
const free = (hour, w) => p.evaluate(([hour, w]) => { const u = __tideline.ui.getState(); const s = structuredClone(u.save); s.world.freeMode = true; s.world.hour = hour; s.world.freeWeather = w; u.setSave(s); }, [hour, w]);
for (const r of ['azure', 'lantern', 'coral', 'moon', 'deep']) {
  for (const [h, name] of [[6.6, 'dawn'], [12, 'noon'], [18.2, 'dusk'], [23, 'night']]) {
    await free(h, 'clear');
    await p.evaluate((id) => __tideline.game.teleport(id), r);
    await p.waitForTimeout(1500);
    await p.screenshot({ path: `${dir}/${r}-${name}.png` });
  }
  await free(12, 'clear');
  // Stand at the dock root and look inland.
  await p.evaluate((id) => {
    const g = __tideline.game;
    g.teleport(id);
    const d = g.layout.docks.find((k) => k.region === id);
    g.player.x = d.x + d.dirX * 6; g.player.z = d.z + d.dirZ * 6;
    g.physics.placePlayer(g.player.x, 1.72, g.player.z);
    g.player.yaw = Math.atan2(d.dirX, d.dirZ);
  }, r);
  await p.waitForTimeout(1500);
  await p.screenshot({ path: `${dir}/${r}-land.png` });
}
// Shop front and boat from outside.
await p.evaluate(() => __tideline.game.travelToShop());
await p.waitForTimeout(1200);
await p.screenshot({ path: `${dir}/shop.png` });
await p.evaluate(() => { const g = __tideline.game; g.teleport('azure'); const m = g.boat; const d = g.layout.docks.find((k) => k.region === 'azure'); g.player.x = d.x + d.dirX * 36; g.player.z = d.z + d.dirZ * 36; g.physics.placePlayer(g.player.x, 1.72, g.player.z); g.player.yaw = Math.atan2(g.player.x - m.x, g.player.z - m.z); });
await p.waitForTimeout(1200);
await p.screenshot({ path: `${dir}/boat.png` });
console.log('errors', [...new Set(logs)]);
await b.close();
