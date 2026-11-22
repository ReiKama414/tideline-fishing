// Compresses the terrain and wood textures to Basis Universal KTX2, next to the WebP fallbacks.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, statSync } from 'node:fs';
import { encodeToKTX2 } from 'ktx2-encoder';

const DIR = 'public/assets/textures';
const NAMES = ['sand_albedo', 'rock_albedo', 'grass_albedo', 'wood_albedo', 'rock_normal', 'sand_normal', 'wood_normal'];
const SIZE = 1024;

for (const name of NAMES) {
  const src = `${DIR}/${name}.webp`;
  const rgba = execFileSync('ffmpeg', ['-v', 'error', '-i', src, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 64 * 1024 * 1024 });
  const isNormal = name.endsWith('normal');
  const out = await encodeToKTX2(new Uint8Array(readFileSync(src)), {
    isUASTC: false,
    generateMipmap: true,
    isKTX2File: true,
    isSetKTX2SRGBTransferFunc: !isNormal,
    isNormalMap: isNormal,
    qualityLevel: 180,
    compressionLevel: 2,
    imageDecoder: async () => ({ width: SIZE, height: SIZE, data: new Uint8Array(rgba) }),
  });
  const dest = `${DIR}/${name}.ktx2`;
  writeFileSync(dest, out);
  console.log(name, statSync(src).size, '->', statSync(dest).size);
}
