// Dev helper: stages the haunting at Moonlit Cove and photographs each stage.
// usage: node tools/dev/ghostshot.mjs <out-dir>   (needs: npx vite --port 5199)
import { chromium } from '@playwright/test';
const [dir] = process.argv.slice(2);
const b = await chromium.launch({ args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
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
await p.evaluate(() => { const u = __tideline.ui.getState(); const s = structuredClone(u.save); s.world.freeMode = true; s.world.hour = 23; s.world.freeWeather = 'clear'; u.setSave(s); __tideline.game.teleport('moon'); });
await p.waitForTimeout(1500);
const lookAt = () => p.evaluate(() => { const g = __tideline.game; const q = g.hauntPos; g.player.yaw = Math.atan2(-(q.x - g.player.x), -(q.z - g.player.z)); g.player.pitch = 0; });
await lookAt();
await p.waitForTimeout(1600);
await p.screenshot({ path: `${dir}/1-sit.png` });
console.log(await p.evaluate(() => __tideline.game.haunt));
// Turn away, wait, turn back: it should be closer and standing.
await p.evaluate(() => { const g = __tideline.game; g.haunt.phase = 'stalking'; g.haunt.t = 0.62; g.haunt.level = 0.75; });
await lookAt();
await p.waitForTimeout(1200);
await p.screenshot({ path: `${dir}/2-stalk.png` });
await p.evaluate(() => { const g = __tideline.game; const d = g.layout.docks.find((k) => k.region === 'moon'); const along = (g.player.x - d.x) * d.dirX + (g.player.z - d.z) * d.dirZ; g.haunt.t = (along - 4.2) / (d.segments * 4); g.haunt.level = 0.95; });
await lookAt();
await p.waitForTimeout(250);
await p.screenshot({ path: `${dir}/3-near.png` });
await p.evaluate(() => { const g = __tideline.game; g.haunt.phase = 'scare'; g.haunt.timer = 0; g.haunt.beside = 0; });
await p.waitForTimeout(420);
await p.screenshot({ path: `${dir}/4-scare.png` });
console.log(logs.join('\n'));
await b.close();
