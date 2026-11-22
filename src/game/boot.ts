import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { readSave } from '@/persistence/db';
import { newSave } from '@/persistence/schema';
import { refreshDaily, dateKeyOf } from '@/progression/progression';
import { initPhysics } from '@/world/physics';
import { HeightGrid } from '@/world/terrain';
import { Game } from './Game';
import { useUi } from './store';

export interface Assets {
  hero: THREE.Object3D;
  nature: THREE.Object3D;
  textures: Record<'sand' | 'rock' | 'grass' | 'wood' | 'rockN' | 'sandN' | 'woodN', THREE.Texture>;
}

const base = import.meta.env.BASE_URL;

function finishTexture(t: THREE.Texture, srgb: boolean): THREE.Texture {
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  return t;
}

/**
 * Sets up GPU texture compression when the device has a suitable format. The renderer does not
 * exist yet at this point, so a throwaway context answers the capability questions.
 */
function makeKtx2Loader(): KTX2Loader | null {
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2');
  if (!gl) return null;
  const formats = ['WEBGL_compressed_texture_astc', 'WEBGL_compressed_texture_etc', 'WEBGL_compressed_texture_s3tc', 'EXT_texture_compression_bptc'];
  const supported = formats.some((f) => gl.getExtension(f) !== null);
  const extensions = { has: (n: string) => gl.getExtension(n) !== null, get: (n: string) => gl.getExtension(n) };
  let loader: KTX2Loader | null = null;
  if (supported) {
    loader = new KTX2Loader().setTranscoderPath(`${base}assets/basis/`);
    loader.detectSupport({ extensions } as unknown as THREE.WebGLRenderer);
  }
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return loader;
}

async function loadTexture(ktx2: KTX2Loader | null, plain: THREE.TextureLoader, name: string, srgb: boolean): Promise<THREE.Texture> {
  if (ktx2) {
    try {
      return finishTexture(await ktx2.loadAsync(`${base}assets/textures/${name}.ktx2`), srgb);
    } catch (e) {
      console.warn(`ktx2 fallback for ${name}`, e);
    }
  }
  return finishTexture(await plain.loadAsync(`${base}assets/textures/${name}.webp`), srgb);
}

const yieldFrame = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

/** Runs the startup pipeline, reporting progress to the store. */
export async function bootGame(): Promise<{ game: Game; assets: Assets }> {
  const ui = useUi.getState();
  const step = (p: number, label: string): void => ui.set({ loadProgress: p, loadLabel: label });

  step(0.04, '讀取存檔');
  const stored = await readSave().catch((e: unknown) => {
    console.warn('save read failed', e);
    return null;
  });
  const save = refreshDaily(stored ?? newSave(), dateKeyOf(new Date()));
  ui.set({ save, hasSave: stored !== null });

  step(0.1, '載入模型與貼圖');
  const gltf = new GLTFLoader();
  const tex = new THREE.TextureLoader();
  const ktx2 = makeKtx2Loader();
  const assetsPromise = Promise.all([
    gltf.loadAsync(`${base}assets/models/hero.glb`),
    gltf.loadAsync(`${base}assets/models/nature.glb`),
    loadTexture(ktx2, tex, 'sand_albedo', true),
    loadTexture(ktx2, tex, 'rock_albedo', true),
    loadTexture(ktx2, tex, 'grass_albedo', true),
    loadTexture(ktx2, tex, 'wood_albedo', true),
    loadTexture(ktx2, tex, 'rock_normal', false),
    loadTexture(ktx2, tex, 'sand_normal', false),
    loadTexture(ktx2, tex, 'wood_normal', false),
  ]);
  const physicsPromise = initPhysics();

  await yieldFrame();
  step(0.3, '生成群島地形');
  await yieldFrame();
  const grid = new HeightGrid();

  step(0.62, '建立物理世界');
  await yieldFrame();
  await physicsPromise;
  const [hero, nature, sand, rock, grass, wood, rockN, sandN, woodN] = await assetsPromise;
  ktx2?.dispose();

  step(0.78, '佈置場景');
  await yieldFrame();
  const game = new Game(save, grid);

  step(0.9, '編譯著色器');
  await yieldFrame();
  return { game, assets: { hero: hero.scene, nature: nature.scene, textures: { sand, rock, grass, wood, rockN, sandN, woodN } } };
}
