# Security Policy

## Reporting a vulnerability

Please **do not** open a public issue for security problems. Instead, report them
privately to the maintainers (e.g. via a GitHub "Report a vulnerability" advisory,
or email the address listed in the repository profile). Include steps to reproduce
and the affected version. We aim to acknowledge within a few days.

## Scope & model

- The app spawns a local `opencode` server and talks to it only over `127.0.0.1`.
  Basic-auth credentials come from `OPENCODE_SERVER_USERNAME`/`OPENCODE_SERVER_PASSWORD`;
  when no password is supplied, the main process generates a per-launch secret and
  injects it into the managed server. Credentials are not exposed to the renderer.
- The renderer runs with `contextIsolation: true`, `nodeIntegration: false`, and
  `sandbox: true`. It can only reach the main process through the preload bridge's
  allow-listed IPC methods; IPC senders are checked, external navigation and new
  windows are denied, and only workspaces the user picked or previously used are
  accepted. A Content-Security-Policy is enforced for main-frame documents and
  injected into production builds.
- The usage battery reads your local OpenCode credentials
  (`~/.local/share/opencode/auth.json`, `opencode.db`) solely to query your own
  usage from `opencode.ai`. No telemetry is collected.

If you find a way to escape these boundaries, please report it privately.
