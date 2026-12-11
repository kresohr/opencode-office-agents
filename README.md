# OpenCode Office OS

![OpenCode Office OS robot office](docs/hero.png)

A retro pixel-art **single-room robot office** for [OpenCode](https://opencode.ai)
agents. The active project's root session appears as one of the two humans baked
into the room (the orchestrator), while busy subagents take over stationary robot
stands on the checker floor. Busy robots animate, show a name/activity label, and
open their session terminal when clicked; idle robots keep animating unattended.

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
- **Multiple open projects.** Keep up to five projects open at once; each gets
  its own OpenCode server and keeps running in the background. The Room sidebar
  lists open projects, and switching only changes which one the office displays.
- **Files rail and in-app editor** with a workspace browser, a CodeMirror editor
  with save/dirty handling, and `@path` insertion into the composer.
- Project switcher with five recent workspaces and a native folder browser.

## How it works

The Electron **main process** (`electron/`) owns the project registry:

- each open project gets its own `opencode serve` process, port and SSE stream,
  spawned with that project's directory as `cwd`,
- switching the active project does not stop another project's server, so its
  in-flight tasks keep running,
- proxies HTTP and Server-Sent Events over a typed IPC bridge, tagging every
  event with its project,
- persists open projects, the active project and workspace recents, reads/writes
  local OpenCode config, and resolves the usage battery's quota lookup.

The React **renderer** (`src/`) keeps per-project sessions, tabs and selections,
and subscribes to project-tagged events:

- the active project's root session becomes the orchestrator human,
- busy descendant sessions fill the robot stands (first four always present),
- idle robots keep animating unattended,
- the canvas (`src/ui/OfficeCanvas.tsx`) draws the room plate, the robot sprites
  and the status labels, while React renders the surrounding UI.

## Prerequisites

Office OS is a **client** for OpenCode — it does **not** bundle the CLI. A fresh machine needs the CLI, at least one authenticated provider, and a project folder.

### 1. Install the OpenCode CLI

Office OS auto-detects **OpenCode 1.x** (tested with 1.18.27–1.19.x) and **OpenCode 2.4.6+** (v2 API).

**macOS / Linux**

```bash
npm i -g opencode-ai@1.19.6     # v1 CLI (or install OpenCode 2.x below)
# or, if your Homebrew formula still serves v1:
brew install opencode
```

**Windows**

```powershell
npm i -g opencode-ai@1.19.6
# ensure %APPDATA%\npm is on PATH, then reopen the terminal
```

**OpenCode 2.x** (`2.4.6+`) is a different package and API (`@opencode/cli`, `/api/*`). v1.0.2 auto-detects and supports it; the older 1.0.1 release was v1-only.

```bash
npm i -g @opencode/cli@latest          # OpenCode 2.x
# or: curl -fsSL https://opencode.ai/v2/install | bash
# or: brew install anomalyco/tap/opencode-v2
```

| Office OS | OpenCode CLI |
| --- | --- |
| 1.0.1 | 1.x |
| 1.0.2+ | 1.x and 2.4.6+ (auto-detected) |

Verify the CLI the app will use:

```bash
opencode --version
```

If `opencode` is not on `PATH` (common on Windows), set `OFFICE_OPENCODE_BIN` to the full executable path.

On macOS, apps launched from Finder/Dock historically could not see tools
installed through Homebrew or nvm because they inherit launchd's minimal `PATH`.
Starting with 1.0.4, Office OS adopts your login-shell `PATH` at startup, so
`npm` and `opencode` resolve the same way they do in a terminal.

### 2. Authenticate a provider

```bash
opencode auth login
```

Pick a provider and model. Alternatively set provider env vars (e.g. `ANTHROPIC_API_KEY`) for the process that launches Office OS. The server can start without provider auth, but prompts need one.

### 3. Open a project

Choose a folder from the top bar. The app spawns a local `opencode serve` in that folder (one per open project).

### 4. Other requirements

- **Node.js ≥ 22** only when running from source or installing the CLI via npm. The packaged app does not need Node.
- **Git** recommended (OpenCode uses snapshots/workspaces).
- macOS, Windows, or Linux.
- Network access for provider authentication and model updates.

### 5. Troubleshooting

- `opencode --version` must match a supported major (`1.x`, or `2.4.6+` on Office OS 1.0.2).
- Run the server manually: `opencode serve --hostname 127.0.0.1 --port 4096 --print-logs`.
- If you see “server did not become ready”, check the app's server log for the CLI error and verify the CLI path.
- The older 1.0.1 release supports v1 only; v1.0.2 supports v1 and v2.4.6+. If v2 is detected but the UI cannot load, check the server log and your CLI version.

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

On launch the app starts the active project's `opencode serve` and streams its
events. Other open projects keep running in the background.

### Environment variables

| Variable | Purpose |
| --- | --- |
| `OFFICE_WORKSPACE` | Active project directory to open on launch (defaults to the saved active project). |
| `OFFICE_OPENCODE_BIN` | Path to the `opencode` binary (default `opencode`). |
| `OFFICE_STATE_DIR` | Override where `state.json` (open projects, active project, recents) is stored. |
| `OFFICE_E2E_HEADLESS` | Keep the Electron window hidden during the Playwright e2e suite. |
| `OFFICE_KEEP_SERVERS` | Set to `0` to stop project servers when the app quits. By default each project's server is detached and reconnected on the next launch. |
| `OPENCODE_SERVER_USERNAME` / `OPENCODE_SERVER_PASSWORD` | Basic-auth credentials for the local servers. If no password is set, the app generates a per-launch secret and injects it into every managed server. |
| `VITE_DEV_SERVER_URL` | Set by the dev tooling to load the renderer from Vite. |

### Background servers

Each open project's `opencode serve` is detached, so it keeps running when the
Office OS window is closed or restarted. On launch the app probes the persisted
server and reconnects to its event stream; explicitly closing a project stops its
server. Set `OFFICE_KEEP_SERVERS=0` to stop servers with the app instead.

The local server password and per-project server URLs/PIDs are stored in
`state.json` (mode `0600`) so reconnects work and background tasks survive.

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

> **e2e:** the Playwright suite runs headless (`OFFICE_E2E_HEADLESS`), so the
> Electron window stays hidden. Run only the spec related to your change (e.g.
> `npx playwright test tests/e2e/specs/<spec>`) rather than the full suite;
> prefer `typecheck` + `test:unit` for routine checks.

## Project layout

```
electron/              main process + preload bridge (project registry, SSE, config, usage, file IO)
src/shared/types.ts    IPC + OpenCode API contract (types only)
src/lib/               pure helpers (scene mapping, hit testing, formatting)
src/data/room.ts       room plate, orchestrator spots, robot stands
src/data/robots.ts     robot frame order + hold timings (reads robots.json)
src/data/robots.json   generated frame metadata (size + foot anchor)
src/ui/                canvas renderer, terminal, tabs, history, files/editor, config, toasts
src/state/store.ts     Zustand store (per-project sessions, events, actions)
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
