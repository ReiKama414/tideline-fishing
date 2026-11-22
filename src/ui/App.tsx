import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type * as THREE from 'three';
import { AudioEngine } from '@/audio/AudioEngine';
import { bootGame, type Assets } from '@/game/boot';
import type { Game } from '@/game/Game';
import { hud, useUi } from '@/game/store';
import { DesktopInput } from '@/player/input';
import { GameCanvas } from '@/rendering/GameCanvas';
import { Dialog } from './Dialog';
import { Hud } from './Hud';
import { Menu } from './Menus';
import { Loading, Title } from './Title';
import { TouchControls } from './TouchControls';

const params = new URLSearchParams(location.search);

function detectTouch(): boolean {
  if (params.has('touch')) return params.get('touch') !== '0';
  return matchMedia('(pointer: coarse)').matches;
}

function ContextLost(): React.JSX.Element | null {
  const lost = useUi((s) => s.contextLost);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!lost) {
      setSlow(false);
      return;
    }
    const t = setTimeout(() => setSlow(true), 6000);
    return () => clearTimeout(t);
  }, [lost]);
  if (!lost) return null;
  return (
    <div className="ctx-lost" data-testid="context-lost">
      <p>圖形裝置暫時中斷，正在恢復。</p>
      {slow ? <button type="button" className="btn btn-primary" onClick={() => location.reload()}>重新載入遊戲</button> : null}
    </div>
  );
}

function CrossingFade(): React.JSX.Element | null {
  const key = useUi((s) => s.fadeKey);
  return key ? <div key={key} className="crossing" /> : null;
}

export function App(): React.JSX.Element {
  const [world, setWorld] = useState<{ game: Game; assets: Assets } | null>(null);
  const [failed, setFailed] = useState('');
  const audio = useMemo(() => new AudioEngine(), []);
  const [gl, setGl] = useState<THREE.WebGLRenderer | null>(null);
  const desktop = useRef<DesktopInput | null>(null);
  const screen = useUi((s) => s.screen);
  const touch = useUi((s) => s.touch);
  const menu = useUi((s) => s.menu);
  const theme = useUi((s) => s.save.settings.theme);

  useEffect(() => {
    useUi.getState().set({ touch: detectTouch(), screen: 'loading' });
    let live = true;
    bootGame()
      .then((w) => {
        if (live) setWorld(w);
      })
      .catch((e: unknown) => {
        console.error(e);
        setFailed(e instanceof Error ? e.message : String(e));
      });
    return () => {
      live = false;
    };
  }, []);

  const onRenderer = useCallback((r: THREE.WebGLRenderer) => {
    setGl(r);
    // Two frames in, so the title fades over a rendered world instead of a black canvas.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (useUi.getState().screen === 'loading') useUi.getState().set({ screen: 'title' });
    }));
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    const apply = (): void => {
      const dark = theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
      root.dataset.scheme = dark ? 'dark' : 'light';
    };
    apply();
    const mq = matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [theme]);

  // Keyboard and mouse.
  useEffect(() => {
    if (!world || !gl) return;
    const g = world.game;
    const ui = useUi.getState;
    const input = new DesktopInput(gl.domElement, g.input, {
      allowLock: () => !ui().touch,
      onLockChange: (locked) => ui().set({ mouseFree: !locked }),
      sensitivity: () => ui().save.settings.mouseSensitivity,
      invertY: () => ui().save.settings.invertY,
      isActive: () => ui().screen === 'play' && ui().menu === null && !ui().catchCard && ui().dialog === null,
      onMenuKey: (key) => {
        const s = ui();
        if (s.screen !== 'play') return;
        if (s.dialog) {
          if (key === 'pause') s.set({ dialog: null });
          return;
        }
        if (key === 'pause') s.set({ menu: s.menu ? null : 'pause' });
        else if (key === 'journal') s.set({ menu: s.menu === 'journal' ? null : 'journal' });
        else s.set({ menu: s.menu === 'map' ? null : 'map' });
      },
      onPointerLockLost: () => {
        const s = ui();
        if (s.screen === 'play' && !s.menu && !s.catchCard && !s.dialog) s.set({ menu: 'pause' });
      },
    });
    desktop.current = input;
    return () => {
      input.dispose();
      desktop.current = null;
    };
  }, [world, gl]);

  // Menus and shop prompts need the cursor back.
  const catchCard = useUi((s) => s.catchCard);
  const dialog = useUi((s) => s.dialog);
  useEffect(() => {
    if (menu || catchCard || dialog) desktop.current?.releaseLock();
    // Closing them was a click, so the browser normally lets the mouse be captured again.
    else if (useUi.getState().screen === 'play') desktop.current?.requestLock();
  }, [menu, catchCard, dialog]);
  // The cursor belongs to menus. In the world it is hidden even if the mouse could not be locked.
  const cursorHidden = screen === 'play' && !menu && !catchCard && !dialog && !touch;
  useEffect(() => {
    document.body.classList.toggle('in-world', cursorHidden);
  }, [cursorHidden]);

  // Save and pause when the tab is hidden; rAF stops by itself, so the GPU goes idle too.
  useEffect(() => {
    if (!world) return;
    const onHide = (): void => {
      if (document.visibilityState !== 'hidden') return;
      const s = useUi.getState();
      if (s.screen === 'play') {
        void world.game.saveNow();
        if (!s.menu) s.set({ menu: 'pause' });
      }
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onHide);
    };
  }, [world]);

  useEffect(() => {
    if (!world) return;
    audio.applySettings(useUi.getState().save.settings);
    return useUi.subscribe((s, prev) => {
      if (s.save.settings !== prev.save.settings) audio.applySettings(s.save.settings);
    });
  }, [world, audio]);

  // Debug handle for automated tests. Read-only use: tests still drive the game with real input.
  useEffect(() => {
    if (!world || !gl) return;
    if (params.has('debug') || import.meta.env.DEV) {
      (window as unknown as { __tideline: unknown }).__tideline = { game: world.game, hud, ui: useUi, renderer: { current: gl }, audio };
    }
  }, [world, gl, audio]);

  const start = useCallback(() => {
    if (!world) return;
    audio.resume();
    audio.applySettings(useUi.getState().save.settings);
    world.game.paused = false;
    useUi.getState().set({ screen: 'play', hasSave: true });
    void world.game.saveNow();
    if (!useUi.getState().touch) desktop.current?.requestLock();
  }, [world, audio]);

  const exit = useCallback(() => {
    if (!world) return;
    world.game.paused = true;
    useUi.getState().set({ screen: 'title', menu: null });
  }, [world]);

  const openMenu = useCallback(() => useUi.getState().set({ menu: 'pause' }), []);

  const ctx = useMemo(() => (world ? { game: world.game, audio, renderer: gl, onExit: exit } : null), [world, audio, gl, exit]);

  if (failed) {
    return (
      <div className="ctx-lost">
        <p>遊戲無法啟動：{failed}</p>
        <p>此遊戲需要支援 WebGL2 的瀏覽器。</p>
      </div>
    );
  }

  return (
    <>
      {world ? <GameCanvas game={world.game} assets={world.assets} audio={audio} onRenderer={onRenderer} /> : null}
      {screen === 'loading' || !world ? <Loading /> : null}
      {world && screen === 'title' ? <Title game={world.game} onStart={start} /> : null}
      {world && screen === 'play' ? (
        <>
          {touch && !menu ? <TouchControls game={world.game} /> : null}
          <Hud game={world.game} onMenu={openMenu} />
          <Dialog game={world.game} />
          <CrossingFade />
        </>
      ) : null}
      {ctx && screen === 'play' ? <Menu c={ctx} /> : null}
      <ContextLost />
    </>
  );
}
