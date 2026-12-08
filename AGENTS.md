# OpenCode Office OS — agent guide

Retro single-room pixel-art robot office for OpenCode agents. Electron + React 19 + TypeScript + Vite.

## Build / verify

```bash
npm run typecheck        # tsc --noEmit
npm run typecheck:tests  # tsc -p tsconfig.test.json --noEmit
npm run build:web     # vite build (renderer + main/preload bundles)
npm run test:unit     # vitest run (jsdom + node environments)
npm run test:e2e      # vite build + Playwright Electron suite (mock OpenCode server)
npm run test          # unit + e2e
npm run smoke         # launch Electron, assert server spawn/health/reaping
npm run build:dir     # electron-builder dir package (slow, optional)
npm run start         # vite build + electron .
```

Dependencies are already installed. Do **not** run `npm install` unless a new dependency is truly required (ask first).

## Testing rules

- **Always run e2e headless; never in Playwright UI mode.** Never use `playwright test --ui`
  or `npm run test:e2e:ui`. The harness sets `OFFICE_E2E_HEADLESS=1`, so the Electron window
  stays hidden instead of stealing macOS focus or sliding the user between Spaces.
- Do **not** run the full `npm run test:e2e` suite as part of routine work — it is slow.
- Only run e2e when the user explicitly asks. When asked, run **only the spec(s) related to the
  change** (e.g. `npx playwright test tests/e2e/specs/foo.spec.ts`), never the whole suite.
- Prefer `npm run typecheck` and `npm run test:unit` for routine verification — both are fast and
  never open a window.

## Hard rule: never read multi-MB images into a prompt

Large `read` calls on images are base64-inflated (~+33%) and have repeatedly blown the
50 MB gateway limit (`decoded body exceeds 50331648 bytes`), killing the session.

**Never `read` these directly:** `*.jpeg`, `*.webp` in the project root, `assets-src/`, or
`public/assets/` (each is 2–5 MB). Large source art lives in the git-ignored `assets-src/`.

Instead use the pre-generated, model-safe previews (≤ 200 KB each):

| Reference | Safe file |
| --- | --- |
| UI mockup | `.preview/preview.jpg` |
| Room plate | `.preview/room.jpg` |
| Robot sprite sheet | `.preview/robot.jpg` / `.preview/sprites.jpg` |

Regenerate them or downscale any new image with:

```bash
npm run assets:preview   # scripts/optimize-assets.mjs -> .preview/*.jpg
npm run sprites          # scripts/preprocess-sprites.mjs -> .preview/sprites.jpg
```

If a request still fails with the body-size error: do not retry the same payload.
Compact/split the work, re-run `npm run assets:preview`, and only reference
`.preview/*` files. Large source art (`.jpeg`) lives in `assets-src/` (git-ignored);
`public/assets/` holds only optimized runtime `.webp` (~0.3–0.5 MB each).

## Layout

```
electron/              main process + preload bridge (project registry, SSE, config, usage, file IO)
electron/lib/protocol.ts  OpenCode v1/v2 request/response/event adapter
src/shared/types.ts    IPC + OpenCode API contract (types only)
src/lib/office.ts      renderer helpers over window.office
src/data/room.ts       room plate (2752x1536), orchestrator spots, 6 robot stands
src/data/robots.ts     robot frame order + idle/working hold timings
src/data/robots.json   generated frame metadata (size + foot anchor)
src/lib/hit-test.ts    full-sprite click hit testing (robot -> session)
src/ui/WorkspaceMenu.tsx  recent-workspaces dropdown (5 recents + Browse)
public/assets/         office-room.webp (single room plate) + fonts/
public/sprites/robots/ 8 chroma-keyed robot frames (robot-001.png … robot-008.png)
public/sprites/icons/  small UI icons used by bubbles and toasts
assets-src/            large source art + robots/ source frames (git-ignored; regeneration inputs only)
scripts/               sprite/asset preprocessing + smoke tooling
```

## Agent rendering

- The scene is one room plate (`public/assets/office-room.webp`, 2752x1536). There are
  no desks, chairs or sofas to calibrate.
- The root session is drawn as one of the two **baked-in humans** on the sofas
  (`ORCHESTRATOR_SPOTS` in `src/data/room.ts`); the renderer picks male/female
  deterministically from the root session id and anchors a bubble above the head.
- Busy descendant sessions occupy the stationary **robot stands** (`ROBOT_SLOTS`).
  The first four (`BASE_ROBOT_SLOTS`) are always visible; the last two appear only
  while extra subagents are working.
- Robot frames live in `public/sprites/robots/` with metadata in `robots.json`
  (all frames share a 640x801 canvas, feet bottom-centre). Idle cycles the first
  four frames; working cycles all eight; hold times are in `src/data/robots.ts`.
- Clicking a robot opens its session terminal. Hidden `[data-testid="agent-state"]`
  markers expose `data-state` / `data-frame` for tests.

## OpenCode bridge facts

- **One managed `opencode serve` per open project.** Each open project has its own child process,
  free port and SSE stream; switching the active project does not stop another project's server,
  so in-flight tasks keep running in the background. The main process owns the project registry.
- Auth: Basic auth from `OPENCODE_SERVER_USERNAME` / `OPENCODE_SERVER_PASSWORD`; if no password is supplied the main process generates a per-launch secret and injects it into every managed server.
- Two OpenCode generations are supported and auto-detected: v1 (`/global/health`, `/session`,
  `/event`) and v2.4.6+ (`/api/info`, `/api/session`, `/api/event`, Basic auth).
  `electron/lib/protocol.ts` maps v2 requests/responses/events to the v1 renderer contract.
- SSE stream: `GET /event` (v1) or `GET /api/event` (v2) per project. The main process normalizes
  v2 events to v1 names/shapes and forwards each envelope tagged with `workspace`, so the renderer
  can route events from background projects.
- v2 questions are forms (`form.created/replied/cancelled`) normalized to `question.*`; v2
  permissions reply with `{decision}`.
- `GET /config/providers` → models grouped by provider (`opencode-go`, `opencode`, others). For v2
  the adapter combines `/api/provider` and `/api/model`.
- Bridge calls accept an optional trailing `workspace` (requests, config/file IO). When omitted they
  target the active project. Project lifecycle IPC: `open-project`, `activate-project`,
  `close-project` (`set-workspace` remains an alias for `open-project`).
- Open projects and the active project are persisted by the main process in `state.json`
  (`recents`, `projects`, `workspace`; max 5 open). `OFFICE_STATE_DIR` overrides the state directory
  (used by the E2E harness).
- Servers are spawned detached and kept alive across app restarts; their URL/port/PID and the local
  password are persisted in `state.json` (`runtimes`, `serverPassword`, mode `0600`) so startup can
  reconnect. `OFFICE_KEEP_SERVERS=0` restores stop-on-quit behavior (used by e2e/smoke).

## Open source / licensing

- Code: MIT (`LICENSE`). Fonts: SIL OFL 1.1 (`public/assets/fonts/LICENSE.md`). Pixel art
  (room plate, robot frames, UI icons) is AI-generated with Google Gemini and is not
  MIT-licensed — see `NOTICE`.
- Renderer hardening: `contextIsolation`, `sandbox: true`, IPC sender checks, a CSP
  enforced by the main process plus a build-time meta tag, and a React error boundary.
  Usage lookup reads local OpenCode creds only to query the user's own quota (see README "Privacy").
- Do not commit `assets-src/`, `.preview/`, `dist*/`, `release/`, `test-results/`, or `*.tmp.mjs`.
  Do commit `.agents/` and `skills-lock.json`.
