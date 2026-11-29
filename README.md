# OpenCode Office OS

A retro 2D isometric office UI for [OpenCode](https://opencode.ai) agents. Each
live agent becomes a character in a pixel-art office: working agents sit at desks
tapping at lit CRT monitors, idle agents lounge on the sofas, and status bubbles
above their heads show what they are doing. Multi-room, zoomable, click-to-open
session terminals.

![Screenshot](docs/screenshot.jpg)

> **Unofficial.** This project is not affiliated with or endorsed by OpenCode.

## How it works

The Electron **main process** (`electron/`) manages a local OpenCode server:
it spawns `opencode serve`, proxies HTTP + Server-Sent-Events over an IPC bridge,
and persists workspace recents. The React **renderer** (`src/`) subscribes to
session events, maps the live agent tree to a physical office (`src/lib/scene.ts`),
and draws everything to a `<canvas>` (`src/ui/OfficeCanvas.tsx`).

- Working agent → seated at a desk, monitor ON.
- Idle agent → on one of the five sofa spots.
- More than 10 working agents → a second fitted room with zoom controls.
- More than 5 idle agents → capped at the sofas with a "+N waiting" indicator.

## Requirements

- **Node.js ≥ 22**
- The **`opencode` CLI** on your `PATH` (or set `OFFICE_OPENCODE_BIN` to its path).
- macOS, Windows, or Linux.

## Run from source

```bash
npm install
npm run dev        # Vite dev server + Electron (hot reload)
# or run the built app:
npm run start      # vite build && electron .
```

On launch the app starts `opencode serve` in the selected workspace and streams
its events.

### Environment variables

| Variable | Purpose |
| --- | --- |
| `OFFICE_WORKSPACE` | Workspace directory to open on launch (defaults to the last recent). |
| `OFFICE_OPENCODE_BIN` | Path to the `opencode` binary (default `opencode`). |
| `OFFICE_STATE_DIR` | Override where `state.json` (workspace recents) is stored. |
| `OPENCODE_SERVER_USERNAME` / `OPENCODE_SERVER_PASSWORD` | Basic-auth credentials for the local server (if it requires auth). |
| `VITE_DEV_SERVER_URL` | Set by the dev tooling to load the renderer from Vite. |

## Build & package

```bash
npm run build:web   # renderer only -> dist/
npm run build       # typecheck + vite build + electron-builder installers
npm run build:dir   # unpacked build (fast) -> release/
```

Packaging is configured by the `build` block in `package.json`; the app icon is
generated from `build/icon.png`.

## Test & verify

```bash
npm run typecheck     # tsc --noEmit
npm run test:unit     # Vitest (jsdom + node)
npm run test:e2e      # Playwright against real Electron + a mock OpenCode server
npm run verify:visual # sharp-based pixel checks against a captured canvas render
npm run smoke         # boot Electron, assert server spawn/health/reap
```

> **e2e caveat:** the Playwright suite launches real Electron windows, which steal
> OS focus. Run it intentionally (e.g. `npx playwright test tests/e2e/specs/<spec>`)
> rather than on every change; prefer `typecheck` + `test:unit` for routine checks.

## Project layout

```
electron/            main process + preload bridge (server lifecycle, SSE, config)
src/shared/types.ts  IPC + OpenCode API contract (types only)
src/lib/             pure helpers (scene mapping, hit-testing, animation, format)
src/data/            calibrated scene data (desks, chairs, sofas, animation, sprites)
src/ui/              canvas renderer + UI components
src/state/store.ts   Zustand store (sessions, events, actions)
public/assets/       optimized runtime art (.webp) + fonts
public/sprites/      chroma-keyed sprite atlas + manifest.json
scripts/             asset calibration + verification tooling
tests/               unit (Vitest) + e2e (Playwright Electron)
```

## Privacy

This app runs everything locally. The optional usage battery reads your **local**
OpenCode credentials (`~/.local/share/opencode/auth.json` and `opencode.db`) only
to query your own usage/quota from `opencode.ai`, and sends no telemetry. No data
leaves your machine except those explicit usage lookups and the requests you make
through the OpenCode server itself.

## Assets & licensing

- **Code** is released under the [MIT License](LICENSE).
- **Fonts** (`public/assets/fonts`) are third-party assets under the **SIL Open Font
  License 1.1**, which **permits commercial use** (bundle/embed/sell with the software;
  not sold standalone): *Press Start 2P* (© 2012 The Press Start 2P Project Authors,
  Reserved Font Name "Press Start 2P") and *VT323* (© 2011 The VT323 Project Authors).
  Full text + attribution: `public/assets/fonts/OFL.txt` and `LICENSE.md`.
- **Pixel art** (the office plates and character sprites) is bundled for the app
  to run. Redistribution rights for the art are **not** covered by the MIT license;
  confirm you hold the rights before republishing. Large source art (`.jpeg`) is
  intentionally **not** committed — only optimized `.webp` runtime assets ship. To
  regenerate them, place the originals in `assets-src/` (git-ignored) and run the
  asset scripts.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Please report security issues per
[SECURITY.md](SECURITY.md).
