# Security Policy

## Reporting a vulnerability

Please **do not** open a public issue for security problems. Instead, report them
privately to the maintainers (e.g. via a GitHub "Report a vulnerability" advisory,
or email the address listed in the repository profile). Include steps to reproduce
and the affected version. We aim to acknowledge within a few days.

## Scope & model

- The app spawns the local `opencode` server and talks to it only over
  `127.0.0.1`. Server basic-auth credentials are read from environment variables
  and never logged.
- The renderer runs with `contextIsolation: true`, `nodeIntegration: false`, and
  `sandbox: true`; it can only reach the main process through the preload bridge's
  allow-listed IPC methods. A Content-Security-Policy is injected in production
  builds.
- The usage battery reads your local OpenCode credentials
  (`~/.local/share/opencode/auth.json`, `opencode.db`) solely to query your own
  usage from `opencode.ai`. No telemetry is collected.

If you find a way to escape these boundaries, please report it privately.
