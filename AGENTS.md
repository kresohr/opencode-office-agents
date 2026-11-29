# OpenCode Office OS — agent guide

Retro 2D isometric office UI for OpenCode agents. Electron + React 19 + TypeScript + Vite.

## Build / verify

```bash
npm run typecheck     # tsc --noEmit (+ npm run typecheck:tests)
npm run build:web     # vite build (renderer only)
npm run test:unit     # vitest run (jsdom + node environments)
npm run test:e2e      # vite build + Playwright Electron suite (mock OpenCode server)
npm run test          # unit + e2e
npm run smoke         # launch Electron, assert server spawn/health/reaping
npm run build:dir     # electron-builder dir package (slow, optional)
npm run start         # vite build + electron .
```

Dependencies are already installed. Do **not** run `npm install` unless a new dependency is truly required (ask first).

## Testing rules

- Do **not** run the full `npm run test:e2e` suite as part of routine work. It is slow, and each
  Playwright test launches a real, visible Electron window whose `ready-to-show -> show()` steals
  macOS focus and slides the user between Spaces.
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
| UI mockup (`preview.jpeg`) | `.preview/preview.jpg` |
| Office scene (`office.jpeg`) | `.preview/office.jpg` |
| Character sheet (`characters.jpeg`) | `.preview/characters.jpg` |
| Sprite contact sheet | `.preview/sprites.jpg` |

Regenerate them or downscale any new image with:

```bash
npm run assets:preview   # scripts/optimize-assets.mjs -> .preview/*.jpg
```

If a request still fails with the body-size error: do not retry the same payload.
Compact/split the work, re-run `npm run assets:preview`, and only reference
`.preview/*` files. Large source art (`.jpeg`) lives in `assets-src/` (git-ignored);
`public/assets/` holds only optimized runtime `.webp` (~0.3–0.5 MB each).

## Layout

```
electron/            main process + preload bridge (server lifecycle, SSE, config IO)
src/shared/types.ts  IPC + OpenCode API contract (types only)
src/lib/office.ts    renderer helpers over window.office
src/data/desks.ts     calibrated 10 desk anchors (office-new-off-screens.webp space 2752x1536)
src/data/animation.ts per-character seated frame sets + intervals
src/data/chairs.json  calibrated chair + monitor boxes (seat alignment, monitor glow)
src/lib/hit-test.ts   full-sprite click hit testing (agent -> session)
src/lib/animation.ts  deterministic frame/crossfade/glow helpers
src/ui/WorkspaceMenu.tsx  recent-workspaces dropdown (5 recents + Browse)
public/assets/        office-new-off-screens.webp (runtime base), office-new-on-screens.webp (lit monitors), officefull.webp/officefull-dark.webp (fallbacks), office-new-chill.webp (legacy, unused), fonts/
public/sprites/       chroma-keyed sprite atlas + manifest.json + seat-*.png (sofa characters)
assets-src/           large source .jpeg art (git-ignored; regeneration inputs only)
scripts/              asset + calibration tooling (verify-scene.mjs = pixel checks)
```

## Agent rendering

- Working agents: seated sprite drawn with its chair on the floor in front of the desk,
  oriented to face its monitor (back may be to the camera). Monitor glass is lit by copying
  the ON plate, clipped to each desk's `chairs.json` glass box; desks flagged `"lit": false`
  (island monitors facing away) get no glow. Frame sets + native facings live in
  `src/data/animation.ts`; desk 1 uses a back-view "typing" pose.
- Idle agents: drawn from the `seating-characters` sprites (`public/sprites/seat-*.png`,
  `src/data/seating.json`) onto the five sofa spots — NOT the old chill-plate crops.
- The runtime plate is `office-new-off-screens.webp` (desk/monitor baked in, no chairs).
- Hidden `[data-testid="agent-state"]` markers expose `data-state` / `data-frame` / `data-facing`.

## OpenCode bridge facts

- `opencode serve --port <port>` is spawned by the main process with `cwd` = workspace.
- Auth: Basic auth from `OPENCODE_SERVER_USERNAME` / `OPENCODE_SERVER_PASSWORD` env (already set).
- SSE stream: `GET /event`; renderer receives forwarded `{ type, properties }` envelopes.
- `GET /config/providers` → models grouped by provider (`opencode-go`, `opencode`, others).
- Workspace recents are persisted by the main process in `state.json` (`recentWorkspaces`,
  max 5). `OFFICE_STATE_DIR` overrides the state directory (used by the E2E harness).

## Open source / licensing

- Code: MIT (`LICENSE`). Fonts: SIL OFL 1.1 (`public/assets/fonts/LICENSE.md`). Pixel art is
  bundled for runtime but its redistribution rights are the author's responsibility.
- Renderer hardening: `contextIsolation`, `sandbox: true`, a production CSP (injected by
  `vite.config.ts`), and a React error boundary. Usage lookup reads local OpenCode creds only
  to query the user's own quota (see README "Privacy").
- Do not commit `assets-src/`, `.preview/`, `dist*/`, `test-results/`, or `*.tmp.mjs`.
