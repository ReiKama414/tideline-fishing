// Dev helper: drives the running game in Chromium on the real GPU and takes screenshots.
// usage: node tools/dev/shot.mjs <out.png> [js-to-eval] [width] [height] [wait-ms]
import { chromium } from '@playwright/test';
const [out, js = '', w = '1600', h = '900', wait = '2500', url = 'http://localhost:5199/?debug=1'] = process.argv.slice(2);
const browser = await chromium.launch({ headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-webgpu'] });
const page = await browser.newPage({ viewport: { width: +w, height: +h } });
const logs = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(m.type() + ': ' + m.text().slice(0, 600)); });
page.on('pageerror', (e) => logs.push('pageerror: ' + e.message.slice(0, 600)));
await page.goto(url);
await page.waitForFunction(() => window.__tideline?.renderer?.current, null, { timeout: 60000 });
await page.waitForTimeout(1500);
if (js) { const r = await page.evaluate(js); if (r !== undefined) console.log('eval:', JSON.stringify(r)); }
await page.waitForTimeout(+wait);
await page.screenshot({ path: out });
const stats = await page.evaluate(() => { const h = window.__tideline.hud; const g = window.__tideline.renderer.current; return { fps: h.fps, calls: h.drawCalls, tris: h.triangles, vendor: (() => { const c = g.getContext(); const e = c.getExtension('WEBGL_debug_renderer_info'); return e ? c.getParameter(e.UNMASKED_RENDERER_WEBGL) : ''; })() }; });
console.log(JSON.stringify(stats));
console.log([...new Set(logs)].slice(0, 12).join('\n'));
await browser.close();
