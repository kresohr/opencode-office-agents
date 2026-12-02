# OpenCode Office OS

![OpenCode Office OS robot office](docs/hero.png)

A retro pixel-art **single-room robot office** for [OpenCode](https://opencode.ai)
agents. Your root session appears as one of the two humans baked into the room
(the orchestrator), while busy subagents take over stationary robot stands on the
checker floor. Busy robots animate, show a name/activity label, and open their
session terminal when clicked; idle robots keep animating unattended.

> **Unofficial.** This project is not affiliated with or endorsed by OpenCode.

> **Recommended companion:** Office OS is best used with the
> [**oh-my-opencode-slim**](https://github.com/alvinunreal/oh-my-opencode-slim)
> plugin. It visualizes the multi-agent session tree the plugin creates, and the
> built-in config editor targets the plugin's `oh-my-opencode-slim.json`.

## What you get

- **One isometric room** rendered from a 2752×1536 pixel-art plate — no desks,
  chairs or separate rooms to calibrate.
- **Root session = the orchestrator human.** The newest root (or the selected
  session's root) is drawn as one of the two people already in the room; a
  bubble above their head shows the agent name, model and current activity.
- **Up to six stationary robot stands.** Four are always visible; two extra
  stands appear only while additional subagents are busy.
- **Eight-frame robot animation.** Idle robots cycle the first four frames;
  working robots cycle all eight, holding each frame for a few seconds.
- **Click a busy robot** to open its session in a resizable, maximizable terminal.
- **Multi-session tabs** for every session you open, plus a searchable session
  history grouped by the current session tree.
- **Subagent config editor** with structured and raw-JSON views for
  `oh-my-opencode-slim.json` / `oh-my-opencode.json`.
- **Usage battery** in the top bar (OpenCode Go / Zen / OpenCode), refreshed
  from your own quota.
- **Permission and question toasts** for tool approvals and agent questions,
  including multi-select and free-text answers.
- Workspace picker with five recent workspaces and a native folder browser.

## How it works

The Electron **main process** (`electron/`) owns the local OpenCode server:

- it spawns `opencode serve` with the selected workspace as `cwd`,
- proxies HTTP and Server-Sent Events over a typed IPC bridge,
- persists workspace recents, reads/writes local OpenCode config, and resolves
  the usage battery's quota lookup.

The React **renderer** (`src/`) subscribes to session events and maps the live
session tree to the room (`src/lib/scene.ts`):

- the root session becomes the orchestrator human,
- busy descendant sessions fill the robot stands (first four always present),
- idle robots keep animating unattended,
- the canvas (`src/ui/OfficeCanvas.tsx`) draws the room plate, the robot sprites
  and the status labels, while React renders the surrounding UI.

## Requirements

- **Node.js ≥ 22**
- The **`opencode` CLI** on your `PATH` (or set `OFFICE_OPENCODE_BIN` to its path).
- macOS, Windows, or Linux.

## Install

### macOS (Apple Silicon)

```bash
brew tap kresohr/tap
brew trust kresohr/tap
brew install --cask opencode-office-os
```

`brew trust` is required by Homebrew 7+ for third-party taps.

The macOS build is ad-hoc signed but **not notarized**. On first launch macOS may
say the app is damaged or cannot be verified; open **System Settings → Privacy &
Security**, find the OpenCode Office OS notice, and click **Open Anyway** once.

### Windows (x64)

Download the `.exe` installer from the
[latest release](https://github.com/kresohr/opencode-office-agents/releases/latest).
The installer is unsigned, so Windows SmartScreen may show
“Windows protected your PC” — choose **More info → Run anyway**.

### Linux (x64)

Download the `.AppImage` or `.deb` package from the
[latest release](https://github.com/kresohr/opencode-office-agents/releases/latest).
The packages are unsigned, which is normal for AppImage/deb builds.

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
| `OPENCODE_SERVER_USERNAME` / `OPENCODE_SERVER_PASSWORD` | Basic-auth credentials for the local server. If no password is set, the app generates a per-launch secret and injects it into the managed server. |
| `VITE_DEV_SERVER_URL` | Set by the dev tooling to load the renderer from Vite. |

## Build & package

```bash
npm run build:web   # renderer -> dist/ + main/preload -> dist-electron/
npm run build       # typecheck + vite build + electron-builder installers
npm run build:dir   # unpacked build (fast) -> release/
```

Packaging is configured by the `build` block in `package.json`; the app icon is
`build/icon.png`. The packaged app ships `dist/`, `dist-electron/`,
`package.json`, `LICENSE` and `NOTICE`.

## Test & verify

```bash
npm run typecheck     # tsc --noEmit
npm run test:unit     # Vitest (jsdom + node)
npm run test:e2e      # Playwright against real Electron + a mock OpenCode server
npm run smoke         # boot Electron, assert server spawn/health/reap
```

Asset tooling:

```bash
npm run sprites        # rebuild robot frames (assets-src/robots/ -> public/sprites/)
npm run assets:preview # regenerate small, model-safe previews in .preview/
npm run preprocess     # alias for the sprite rebuild
```

> **e2e caveat:** the Playwright suite launches real Electron windows, which steal
> OS focus. Run it intentionally (e.g. `npx playwright test tests/e2e/specs/<spec>`)
> rather than on every change; prefer `typecheck` + `test:unit` for routine checks.

## Project layout

```
electron/              main process + preload bridge (server lifecycle, SSE, config, usage)
src/shared/types.ts    IPC + OpenCode API contract (types only)
src/lib/               pure helpers (scene mapping, hit testing, formatting)
src/data/room.ts       room plate, orchestrator spots, robot stands
src/data/robots.ts     robot frame order + hold timings (reads robots.json)
src/data/robots.json   generated frame metadata (size + foot anchor)
src/ui/                canvas renderer, terminal, tabs, history, config, toasts
src/state/store.ts     Zustand store (sessions, events, actions)
public/assets/         optimized runtime art (office-room.webp) + fonts
public/sprites/robots/ generated robot animation frames (8 PNGs)
public/sprites/icons/  small UI icons drawn in bubbles/toasts
scripts/               sprite/asset preprocessing + smoke tooling
tests/                 unit (Vitest) + e2e (Playwright Electron)
.agents/skills/        checked-in agent skills (e.g. electron-best-practices)
assets-src/            large source art + robot source frames (git-ignored)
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
- **Pixel art** (the room plate, robot animation frames, and UI icons) is
  **AI-generated with Google Gemini** — see [`NOTICE`](NOTICE). It is included so
  the app can run; it is **not** covered by the MIT license, and the authors make
  no exclusive copyright claim over it (it is used under Google's Gemini terms).
  Large source `.jpeg` art is not committed — only optimized runtime assets ship;
  regenerate via `assets-src/`.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Please report security issues per
[SECURITY.md](SECURITY.md).
