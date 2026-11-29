# Contributing

Thanks for your interest! This is a small Electron + React + TypeScript app.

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
- Scene calibration lives in `src/data/*` (desks, chairs, sofas, animation). If you
  touch the art plates, re-run the relevant script in `scripts/` and verify with a
  screenshot before/after.
- Keep the hidden test hooks (`data-testid`) intact so e2e stays stable.
- Prefer small, focused commits with clear messages.

## Reporting bugs / requesting features

Use GitHub issues. For security, follow [SECURITY.md](SECURITY.md) instead of a
public issue.
