import { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { PerformanceMonitor } from '@react-three/drei';
import * as THREE from 'three';
import { clamp, smoothstep } from '@/core/math';
import type { Assets } from '@/game/boot';
import type { Game } from '@/game/Game';
import { hud, useUi } from '@/game/store';
import type { AudioEngine } from '@/audio/AudioEngine';
import { getRegion } from '@/data/regions';
import { OceanSystem } from '@/ocean/OceanSystem';
import { FIRST_PERSON_LAYER, RodRig } from '@/player/RodRig';
import { SkySystem } from '@/weather/SkySystem';
import { PropsSystem, StructuresSystem } from '@/world/PropsSystem';
import { TerrainSystem } from '@/world/TerrainSystem';
import { EffectsSystem } from './Effects';
import { FishRenderer } from './FishRenderer';
import { GhostSystem } from './Ghost';
import { resolveQuality, shadowEnabled, shadowSize, type QualityProfile } from './quality';

interface Systems {
  sky: SkySystem;
  ocean: OceanSystem;
  terrain: TerrainSystem;
  props: PropsSystem;
  structures: StructuresSystem;
  rig: RodRig;
  fish: FishRenderer;
  fx: EffectsSystem;
  ghost: GhostSystem;
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  boat: THREE.Group;
  boatProp: THREE.Object3D;
  fog: THREE.FogExp2;
}

function createSystems(game: Game, assets: Assets, q: QualityProfile, scene: THREE.Scene, camera: THREE.PerspectiveCamera): Systems {
  const settings = game.save.settings;
  const shadows = shadowEnabled(settings);
  const sky = new SkySystem(q.cloudOctaves, q.cloudLighting);
  scene.add(sky.mesh);

  const t = assets.textures;
  const terrain = new TerrainSystem(game.grid, { sand: t.sand, rock: t.rock, grass: t.grass, rockNormal: t.rockN, sandNormal: t.sandN }, q.terrainLod);
  terrain.warm(game.player.x, game.player.z);
  scene.add(terrain.group);

  const props = new PropsSystem(assets.nature, game.props, q.propView, shadows);
  scene.add(props.group);

  const structures = new StructuresSystem(assets.hero, game.layout, t.wood, t.woodN, q.lanternLights);
  scene.add(structures.group);

  const ocean = new OceanSystem(game.grid, game.foamPoints, q.ocean);
  scene.add(ocean.mesh);

  const boat = new THREE.Group();
  const hullMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.46 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0xa8c8d8, roughness: 0.06, metalness: 0.2, transparent: true, opacity: 0.12, side: THREE.DoubleSide });
  const hull = new THREE.Mesh((assets.hero.getObjectByName('boat') as THREE.Mesh).geometry, hullMat);
  const glass = new THREE.Mesh((assets.hero.getObjectByName('boat_glass') as THREE.Mesh).geometry, glassMat);
  const propSrc = assets.hero.getObjectByName('boat_prop') as THREE.Mesh;
  const boatProp = new THREE.Mesh(propSrc.geometry, hullMat);
  boatProp.position.copy(propSrc.position);
  hull.castShadow = shadows;
  hull.receiveShadow = true;
  boat.add(hull, glass, boatProp);
  boat.rotation.order = 'YXZ';
  scene.add(boat);

  const rig = new RodRig(assets.hero);
  camera.add(rig.root);
  scene.add(rig.world);

  const fish = new FishRenderer();
  scene.add(fish.group);

  const gullAnchors: [number, number][] = [[20, 60], [-520, 340], [640, 420], [640, -560], [-420, -720]];
  const fx = new EffectsSystem(assets.hero, q.rain, gullAnchors);
  scene.add(fx.group);

  const ghost = new GhostSystem(assets.hero, camera);
  scene.add(ghost.group);

  const sun = new THREE.DirectionalLight(0xffffff, 2);
  sun.castShadow = shadows;
  sun.shadow.mapSize.setScalar(shadowSize(settings, q));
  const r = q.shadowRange;
  sun.shadow.camera.left = -r;
  sun.shadow.camera.right = r;
  sun.shadow.camera.top = r;
  sun.shadow.camera.bottom = -r;
  sun.shadow.camera.near = 10;
  sun.shadow.camera.far = 700;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.5;
  scene.add(sun, sun.target);
  const hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1);
  scene.add(hemi);

  const fog = new THREE.FogExp2(0x88aacc, 0.0002);
  scene.fog = fog;

  return { sky, ocean, terrain, props, structures, rig, fish, fx, ghost, sun, hemi, boat, boatProp, fog };
}

function disposeSystems(s: Systems, scene: THREE.Scene, camera: THREE.Camera): void {
  camera.remove(s.rig.root);
  scene.clear();
  scene.add(camera);
  s.sky.dispose();
  s.ocean.dispose();
  s.terrain.dispose();
  s.props.dispose();
  s.structures.dispose();
  s.rig.dispose();
  s.fish.dispose();
  s.fx.dispose();
  s.ghost.dispose();
  s.boat.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.Material | undefined;
    m?.dispose();
  });
  s.sun.shadow.map?.dispose();
  s.sun.dispose();
}

interface WorldProps {
  game: Game;
  assets: Assets;
  audio: AudioEngine;
  quality: QualityProfile;
  onRenderer(gl: THREE.WebGLRenderer): void;
}

function World({ game, assets, audio, quality, onRenderer }: WorldProps): null {
  const { gl, scene, camera } = useThree();
  const cam = camera as THREE.PerspectiveCamera;
  const systems = useRef<Systems | null>(null);
  const tint = useMemo(() => new THREE.Color(), []);
  const skip = useRef(0);
  const fpsAcc = useRef({ t: 0, n: 0 });
  const warmed = useRef(false);
  const lastBoatRipple = useRef(0);

  useEffect(() => {
    gl.toneMapping = THREE.ACESFilmicToneMapping;
    gl.toneMappingExposure = 1.02;
    gl.outputColorSpace = THREE.SRGBColorSpace;
    gl.shadowMap.enabled = shadowEnabled(game.save.settings);
    gl.shadowMap.type = THREE.PCFShadowMap;
    gl.autoClear = true;
    cam.rotation.order = 'YXZ';
    cam.layers.enable(FIRST_PERSON_LAYER);
    scene.add(cam);
    const s = createSystems(game, assets, quality, scene, cam);
    systems.current = s;
    onRenderer(gl);

    const offRipple = game.bus.on('ripple', (r) => s.ocean.addRipple(r.x, r.z, r.strength));
    const offSplash = game.bus.on('splash', (p) => s.fx.splash(p.x, p.y, p.z, p.size, game.time));
    const offSfx = game.bus.on('sfx', (e) => audio.play(e.name, e.gain));
    const offRegion = game.bus.on('regionChanged', (e) => {
      audio.setAmbience(getRegion(e.id).ambience);
      s.terrain.warm(game.player.x, game.player.z);
    });
    audio.setAmbience(getRegion(useUi.getState().region).ambience);

    const canvas = gl.domElement;
    const lost = (e: Event): void => {
      e.preventDefault();
      useUi.getState().set({ contextLost: true });
    };
    const restored = (): void => useUi.getState().set({ contextLost: false });
    canvas.addEventListener('webglcontextlost', lost);
    canvas.addEventListener('webglcontextrestored', restored);

    return () => {
      offRipple();
      offSplash();
      offSfx();
      offRegion();
      canvas.removeEventListener('webglcontextlost', lost);
      canvas.removeEventListener('webglcontextrestored', restored);
      disposeSystems(s, scene, cam);
      systems.current = null;
    };
  }, [game, assets, quality, audio, gl, scene, cam, onRenderer]);

  useFrame((_, dtRaw) => {
    const s = systems.current;
    if (!s) return;
    const ui = useUi.getState();
    if (ui.contextLost) return;
    const dt = Math.min(dtRaw, 0.05);
    game.update(dt);

    const env = game.env;
    const c = game.camera;
    // Portrait screens get a taller vertical field, so the horizontal view stays usable.
    // A fight also pulls the view in a little, which narrows attention onto the fish.
    const motion = game.save.settings.reducedMotion ? 0 : 1;
    const fov = (cam.aspect < 1 ? 82 : 64) - game.focus * 7 * motion;
    if (Math.abs(cam.fov - fov) > 0.01) {
      cam.fov = fov;
      cam.updateProjectionMatrix();
    }
    const m0 = game.machine;
    const strain = m0.state === 'FIGHTING' ? clamp(m0.tensionRatio - 0.45, 0, 0.8) * 0.5 : 0;
    const q = (game.shake * game.shake + strain) * motion;
    const t0 = game.time;
    cam.position.set(c.x + Math.sin(t0 * 47) * 0.012 * q, c.y + Math.sin(t0 * 53 + 1) * 0.014 * q, c.z + Math.cos(t0 * 43) * 0.012 * q);
    cam.rotation.set(c.pitch + Math.sin(t0 * 39) * 0.011 * q, c.yaw + Math.cos(t0 * 31) * 0.011 * q, c.roll + Math.sin(t0 * 27) * 0.012 * q);
    cam.updateMatrixWorld();

    const inMenu = ui.menu !== null || ui.screen !== 'play';
    const surface = game.surfaceY(c.x, c.z);
    const underwater = c.y < surface - 0.02;

    tint.setRGB(...env.shallowWater).lerp(new THREE.Color().setRGB(...env.deepWater), 0.35);

    // Lights.
    const ld = env.lightDir;
    s.sun.position.set(c.x + ld.x * 300, Math.max(ld.y, 0.08) * 300, c.z + ld.z * 300);
    s.sun.target.position.set(c.x, 0, c.z);
    s.sun.color.setRGB(...env.sunColor);
    const lowSun = smoothstep(-0.03, 0.1, ld.y);
    s.sun.intensity = env.sunIntensity * lowSun * (underwater ? 0.5 : 1);
    s.hemi.color.setRGB(...env.ambSky);
    s.hemi.groundColor.setRGB(...env.ambGround);
    s.hemi.intensity = env.ambIntensity * 2.3 + env.night * 0.9;

    // Fog, swapped for dense water haze below the surface.
    if (underwater) {
      s.fog.color.copy(tint).multiplyScalar(0.72);
      s.fog.density = 0.03;
    } else {
      s.fog.color.setRGB(...env.fogColor);
      s.fog.density = Math.max(env.fogDensity, 0.00013);
    }

    s.sky.update(env, game.time);
    s.sky.mesh.visible = !underwater;

    const bioNear = smoothstep(420, 200, Math.hypot(c.x - 700, c.z + 620));
    s.ocean.update(env, game.time, cam, underwater, env.night * bioNear);
    const b = game.boat;
    const f = { x: -Math.sin(b.yaw), z: -Math.cos(b.yaw) };
    s.ocean.setBoat(b.x, b.z, f.x, f.z, Math.abs(b.speed));
    if (Math.abs(b.speed) < 3 && game.time - lastBoatRipple.current > 1.4) {
      lastBoatRipple.current = game.time;
      s.ocean.addRipple(b.x, b.z, 0.14);
    }

    s.terrain.update(dt, cam.position, game.time, tint, (1 - env.night * 0.9) * 1.7);
    s.props.update(dt, cam.position, game.time);
    const dusk = 1 - smoothstep(-0.02, 0.16, env.sunDir.y) * (1 - smoothstep(0.85, 1, env.cloud) * 0.6);
    // Lamps gutter as it comes near, and go out altogether when it is close.
    const dread = game.haunt.level;
    const gutter = dread > 0.2 ? (Math.sin(game.time * 23) * Math.sin(game.time * 7.1) > 0.15 - dread * 0.9 ? 0.04 : 1) : 1;
    s.structures.update(dt, cam.position, game.time, dusk * gutter, (x, z) => game.surfaceY(x, z), env.night > 0.5);
    s.ghost.update(dt, game);

    s.boat.position.set(b.x, game.boatY, b.z);
    s.boat.rotation.set(game.boatPitch, b.yaw, game.boatRoll);
    s.boatProp.rotation.y += b.speed * dt * 4;

    s.rig.update(dt, game, cam);
    s.fish.update(game.population.agents, game.time);
    s.fish.updateShadows(game.population.agents, cam.position, (x, z) => game.surfaceY(x, z), underwater, game.time, (x, z) => game.sightBlocked(x, z));
    const show = game.showcase;
    const held = s.fish.showcase(show?.speciesId ?? null, cam, dt, show?.lengthCm ?? 50, game.landTime, game.landFrom);
    game.lineEnd = held ? s.fish.mouth : null;
    s.fx.update(game.time, cam.position, c.yaw, env, underwater, tint, gl.domElement.height);

    // Cast aim marker in screen space, for the HUD distance label.
    if (game.aimPoint.visible) {
      const v = new THREE.Vector3(game.aimPoint.x, 0.3, game.aimPoint.z).project(cam);
      hud.aimOnScreen = v.z < 1 && Math.abs(v.x) < 1 && Math.abs(v.y) < 1;
      hud.aimScreenX = v.x * 0.5 + 0.5;
      hud.aimScreenY = 0.5 - v.y * 0.5;
    } else {
      hud.aimOnScreen = false;
    }

    const m = game.machine;
    const fight = m.fight;
    audio.update(dt, {
      windSpeed: env.wind,
      rain: env.rain,
      underwater,
      engine: clamp(Math.abs(b.speed) / 12, 0, 1),
      engineOn: b.engineOn,
      reeling: game.input.primary && (m.state === 'FIGHTING' || m.state === 'BAIT_IN_WATER'),
      slipping: fight !== null && m.state === 'FIGHTING' && fight.slipping,
      tension: m.state === 'FIGHTING' ? clamp(m.tensionRatio, 0, 1.2) : 0,
      night: env.night,
      dread: game.haunt.level,
      dreadPan: clamp(Math.sin(c.yaw) * (game.hauntPos.z - c.z) / 20 - Math.cos(c.yaw) * (game.hauntPos.x - c.x) / 20 * -1, -1, 1),
      coast: clamp(1 - Math.max(-game.grid.sample(c.x, c.z), 0) / 22, 0, 1),
      paused: inMenu,
    });

    // Menus over a live world do not need full frame rate.
    if (ui.menu !== null) {
      skip.current = (skip.current + 1) % 3;
      if (skip.current !== 0) return;
    }

    if (!inMenu || !warmed.current) s.ocean.renderReflection(gl, scene, cam);
    gl.render(scene, cam);
    warmed.current = true;

    const fa = fpsAcc.current;
    fa.t += dtRaw;
    fa.n += 1;
    if (fa.t >= 0.5) {
      hud.fps = fa.n / fa.t;
      hud.drawCalls = gl.info.render.calls;
      hud.triangles = gl.info.render.triangles;
      fa.t = 0;
      fa.n = 0;
    }
  }, 1);

  return null;
}

interface Props {
  game: Game;
  assets: Assets;
  audio: AudioEngine;
  onRenderer(gl: THREE.WebGLRenderer): void;
}

export function GameCanvas({ game, assets, audio, onRenderer }: Props): React.JSX.Element {
  const qualitySetting = useUi((s) => s.save.settings.quality);
  const shadowSetting = useUi((s) => s.save.settings.shadows);
  const quality = useMemo(() => resolveQuality(useUi.getState().save.settings), [qualitySetting, shadowSetting]);
  const [dpr, setDpr] = useState(() => Math.min(window.devicePixelRatio, quality.maxDpr));

  useEffect(() => {
    setDpr(Math.min(window.devicePixelRatio, quality.maxDpr));
    game.population.config.maxAgents = quality.maxFish;
  }, [quality, game]);

  return (
    <Canvas
      key={quality.level + shadowSetting}
      className="game-canvas"
      dpr={dpr}
      gl={{ antialias: quality.antialias, powerPreference: 'high-performance', stencil: false }}
      camera={{ fov: 64, near: 0.12, far: 12000, position: [0, 3, 0] }}
      frameloop="always"
    >
      <PerformanceMonitor
        flipflops={3}
        onChange={({ factor }) => setDpr(Math.min(window.devicePixelRatio, quality.minDpr + (quality.maxDpr - quality.minDpr) * factor))}
      />
      <World game={game} assets={assets} audio={audio} quality={quality} onRenderer={onRenderer} />
    </Canvas>
  );
}
