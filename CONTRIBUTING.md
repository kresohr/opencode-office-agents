# Contributing

Thanks for your interest! This is a small Electron + React + TypeScript app that
draws a single-room pixel-art robot office for OpenCode agents.

## Setup

```bash
npm install        # Node.js >= 22
npm run dev        # Vite + Electron with hot reload
```

## Before you open a PR

Run the fast checks:

```bash
npm run typecheck
npm run test:unit
npm run build:web
```

Only run the end-to-end suite if your change affects the Electron runtime or the
rendered scene **and** you intend to:

```bash
npx playwright test tests/e2e/specs/<the-related-spec>.ts
```

The e2e suite launches real Electron windows that steal OS focus and slide
Spaces on macOS — avoid running the whole suite locally on every change.

## Guidelines

- TypeScript `strict` is on; keep it clean.
- Pure logic belongs in `src/lib/*` and is unit-tested — keep it DOM/canvas-free.
- Scene layout lives in `src/data/room.ts` (room plate, orchestrator spots, robot
  stands) and robot animation data lives in
  `src/data/robots.ts` / `src/data/robots.json`. If you change the room plate or
  robot frames, run the asset scripts and re-check the layout.
- Robot source frames live in `assets-src/robots/` (git-ignored). Rebuild the
  optimized runtime frames plus metadata with:

  ```bash
  npm run sprites          # assets-src/robots/ -> public/sprites/ + src/data/robots.json
  npm run assets:preview   # small review previews in .preview/
  ```

- Keep the hidden test hooks (`data-testid`) intact so e2e stays stable.
- `.agents/skills/` and `skills-lock.json` are committed on purpose; don't
  gitignore them.
- Prefer small, focused commits with clear messages.

## Reporting bugs / requesting features

Use GitHub issues. For security, follow [SECURITY.md](SECURITY.md) instead of a
public issue.
