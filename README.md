# TIDELINE

**English** · [繁體中文](./README.zh-TW.md)

> An **immersive first-person 3D fishing simulator** for desktop web, mobile web, and PWA: cast, fight, collect, sail, and stay by the water

**This project is released under the MIT License**, an explicit exception to an all-rights-reserved default. Full text: [LICENSE](./LICENSE).

<p align="center">
  <img src="./docs/preview.png" alt="First-person view on a wooden dock at dusk, rod in hand over a stylized sea" width="720" />
</p>

<p align="center">
  <a href="https://reikama414.github.io/tideline-fishing/">Play</a>
  ·
  <a href="https://github.com/ReiKama414/tideline-fishing">Star</a>
  ·
  <a href="https://reikama414.vercel.app/">Portfolio</a>
  ·
  <a href="#quick-start">Quick start</a>
  ·
  <a href="#license--rights">License</a>
</p>

---

## Why

The sea should feel like a place to linger: wind, waves, sunset, and the wait for a bite. Fishing is a full loop with real fish in the world, not a random timer behind a flat water plane.

---

## Highlights

- **Five connected regions** — Azure Bay, Lantern Point, Coral Lagoon, Deepwater Passage, and Moonlit Cove share one continuous archipelago
- **A real cast-to-land loop** — charge, fly the bait, watch shadows and ripples, set the hook, manage tension, land or lose the fish
- **Thirty-four species** — small reef fish through large pelagics; gear upgrades change the numbers that matter
- **Boat and dive camera** — ferry between docks, drive your own skiff, or look under the surface once unlocked
- **Desktop, phone, and PWA** — keyboard and mouse, touch controls, IndexedDB saves, and offline cache of the built game

---

## Tech stack

| Layer | Choice |
| --- | --- |
| App | React · TypeScript · Vite · PWA |
| 3D | Three.js · React Three Fiber · Drei |
| Physics | Rapier |
| State | Zustand |
| Persistence | IndexedDB (`idb`) |
| Audio | Web Audio API (procedural) |
| Tests | Vitest · Playwright |

---

## Quick start

Node.js 24 is the development target.

```bash
npm install
npm run dev
```

Open the local URL printed by Vite. The game needs a WebGL2 browser.

| Command | Purpose |
| --- | --- |
| `npm run dev` | Dev server |
| `npm run build` | Typecheck and production build |
| `npm run preview` | Preview the build |
| `npm run typecheck` | Typecheck only |
| `npm test` | Vitest unit and soak tests |
| `npm run test:e2e` | Playwright against `dist/` (build first) |

`dist/` is static files with relative paths, so it can sit on any static host or under a subpath.

First E2E run also needs Chromium:

```bash
npx playwright install chromium
```

Playwright is configured for the Windows D3D11 GPU backend. On other systems, adjust `launchOptions.args` in `playwright.config.ts`.

---

## Controls

| Action | Desktop | Phone |
| --- | --- | --- |
| Move / run | WASD / Shift | Left stick; push fully to run |
| Look | Mouse or left/right arrows | Drag on empty space |
| Cast | Hold LMB to charge, release | Hold Cast |
| Reel | Hold LMB or Space | Hold Reel |
| Hookset | RMB or Space | Hookset |
| Fight pressure | A / D | Left stick |
| Drag | Q / E | Drag − / Drag + |
| Interact | F | On-screen prompt |
| Crouch / jump / stow rod | C / Space / H | Not on phone yet |
| Stand and fish / return to helm | R | On-screen prompt |
| Boat | W / S throttle, A / D steer | Left stick |
| Dive camera / photo | U / P | On-screen buttons |
| Journal / map / pause | J / M / Esc | Top-right menu |

Without pointer lock, moving the mouse still turns the view; the screen edge keeps turning. Look speed is adjustable from Esc.

### Night docks

Do not linger alone after dark. Moonlit Cove triggers every night; other docks sometimes do. Turn off night haunt events in settings if you prefer not to be startled. Events include sudden visuals and sharp audio.

### Crossing islands

Every dock has ferryman Lao Zhou for 30 coins; the chart (M) can ferry you too. To drive yourself, walk to the boat and press F. The white triangle on the minimap is your boat.

### Reading the water

- Shadows move under the surface; ripples gather when fish approach the float
- A soft twitch is a tease; setting then scares the fish
- When the float is pulled under and the HUD says to set, that is the real bite

### Fighting

- Do not grind through a run. Drag protects the line; hard reeling loosens the hook or snaps the line
- Reel when the fish pauses or tires
- Pressure the rod against the run to drain stamina faster
- Ease off during jumps or the hook may pull free
- Leave the line slack too long and the fish can throw the hook

---

## Project structure

```
tideline-fishing/
├── src/
│   ├── core/         # Math, RNG, event bus
│   ├── data/         # Fish, gear, quests, regions
│   ├── world/        # Terrain, layout, Rapier, boat, props
│   ├── ocean/        # Shared Gerstner params, ocean shader, planar reflection
│   ├── weather/      # Time, weather, sky
│   ├── player/       # Input, first-person rod and arms
│   ├── fishing/      # Cast, bite, fight state machine
│   ├── fishai/       # Steering, fish state machines, schools
│   ├── equipment/    # Gear stats
│   ├── economy/      # Trade, repair, consumables
│   ├── progression/  # XP, quests, daily challenges, achievements
│   ├── persistence/  # IndexedDB, migrations, import/export
│   ├── audio/        # Procedural Web Audio
│   ├── rendering/    # R3F scene, fish meshes, effects, quality
│   ├── game/         # Game loop, boot, UI store
│   └── ui/           # HUD, touch, menus
├── tests/unit/       # Vitest rule and world tests
├── tests/e2e/        # Playwright playthroughs
├── tools/            # Asset and dev helpers
├── docs/             # Assets note, QA report, preview image
├── LICENSE
├── README.md
└── README.zh-TW.md
```

Design notes:

- Game rules are pure functions or explicit state machines, testable without rendering
- One 1025×1025 height field drives terrain, Rapier, water depth, and fish AI
- Per-frame HUD values update the DOM through refs, not React state

---

## Regenerating assets

```bash
npm run assets:models
npm run assets:textures
node tools/encode-ktx2.mjs
```

Set `BLENDER` if the Blender executable is not on `PATH`.

---

## Docs

| | |
| --- | --- |
| Asset sources and licenses | [docs/ASSETS.md](./docs/ASSETS.md) |
| QA report | [docs/QA_REPORT.md](./docs/QA_REPORT.md) |

---

## Third-party code

The application source is MIT. Dependencies in `package.json`, Poly Haven CC0 textures, the SIL OFL hand font, and the bundled Basis transcoder keep their own terms. Details: [docs/ASSETS.md](./docs/ASSETS.md).

---

## Links

| | |
| --- | --- |
| Play | [GitHub Pages](https://reikama414.github.io/tideline-fishing/) |
| Repository | [tideline-fishing](https://github.com/ReiKama414/tideline-fishing) |
| Author | [ReiKama414](https://github.com/ReiKama414) |
| Portfolio | [Personal site](https://reikama414.vercel.app/) |
| Full license text | [LICENSE](./LICENSE) |

---

## License / Rights

**This project is released under the MIT License**, an explicit exception to an all-rights-reserved default.

Copyright (c) 2026 ReiKama414.

Third-party libraries and media keep their own licenses. See [docs/ASSETS.md](./docs/ASSETS.md).

- [GitHub](https://github.com/ReiKama414/tideline-fishing)
- [Portfolio](https://reikama414.vercel.app/)
- [Full license text](./LICENSE)

---

<sub>TIDELINE · ReiKama414 · MIT License</sub>
