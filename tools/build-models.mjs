// Rebuilds public/assets/models/*.glb using a headless Blender.
// Set BLENDER to the binary path if it is not at the default Steam location.
import { spawnSync } from 'node:child_process';

const blender = process.env.BLENDER ?? 'C:/Program Files (x86)/Steam/steamapps/common/Blender/blender.exe';
const run = spawnSync(blender, ['--background', '--factory-startup', '--python-exit-code', '1', '--python', 'tools/blender/build_assets.py', '--', 'public/assets/models'], { stdio: 'inherit' });
process.exit(run.status ?? 1);
