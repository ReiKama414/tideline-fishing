// Downloads CC0 PBR textures from Poly Haven and re-encodes them to 1024px WebP.
// Writes public/assets/textures/manifest.json so docs/ASSETS.md can cite exact sources.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const OUT = 'public/assets/textures';
const SETS = [
  { key: 'sand', id: 'coast_sand_01' },
  { key: 'rock', id: 'cliff_side' },
  { key: 'grass', id: 'aerial_grass_rock' },
  { key: 'wood', id: 'brown_planks_05' },
];
const MAPS = { Diffuse: 'albedo', nor_gl: 'normal' };

mkdirSync(OUT, { recursive: true });
const tmp = join(tmpdir(), `tideline-tex-${Date.now()}`);
mkdirSync(tmp, { recursive: true });
const manifest = [];

for (const set of SETS) {
  const files = await (await fetch(`https://api.polyhaven.com/files/${set.id}`)).json();
  const info = await (await fetch(`https://api.polyhaven.com/info/${set.id}`)).json();
  for (const [map, suffix] of Object.entries(MAPS)) {
    const entry = files[map]?.['1k']?.jpg ?? files[map]?.['2k']?.jpg;
    if (!entry) throw new Error(`no ${map} for ${set.id}`);
    const src = join(tmp, `${set.key}_${suffix}.jpg`);
    writeFileSync(src, Buffer.from(await (await fetch(entry.url)).arrayBuffer()));
    const dest = join(OUT, `${set.key}_${suffix}.webp`);
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', src, '-vf', 'scale=1024:1024', '-quality', '82', dest]);
    if (!existsSync(dest)) throw new Error(`encode failed ${dest}`);
    manifest.push({ file: `${set.key}_${suffix}.webp`, source: entry.url, page: `https://polyhaven.com/a/${set.id}`, authors: Object.keys(info.authors ?? {}), license: 'CC0-1.0' });
  }
  console.log('ok', set.id);
}
writeFileSync(join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2));
rmSync(tmp, { recursive: true, force: true });
