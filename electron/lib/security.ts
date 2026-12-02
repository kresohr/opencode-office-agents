/**
 * Pure, testable security helpers for the Electron main process.
 *
 * Nothing in this module imports Electron or touches the filesystem, so it can
 * be unit-tested without pulling native code into the test process. The
 * adapters that turn live Electron objects into these plain inputs live in
 * `electron/main.ts`.
 */
import type { UsageProvider } from '../../src/shared/types';

/* ------------------------------ navigation ------------------------------ */

/** Vite dev server URLs we are willing to load (loopback only). */
const DEV_SERVER_URL_RE = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//;

export function isTrustedDevServerUrl(value: unknown): boolean {
  return typeof value === 'string' && DEV_SERVER_URL_RE.test(value);
}

export interface NavigationAllowlist {
  /** Exact `file://` URL of the packaged renderer document. */
  fileUrl?: string | null;
  /** Exact origin of the Vite dev server (e.g. `http://localhost:5173`). */
  devOrigin?: string | null;
}

/**
 * True only when `targetUrl` is the app's own renderer document or lives on
 * the exact Vite dev origin. Everything else (external sites, custom
 * protocols, different ports) is rejected.
 */
export function isAllowedNavigation(
  targetUrl: unknown,
  allow: NavigationAllowlist,
): boolean {
  if (typeof targetUrl !== 'string' || targetUrl.length === 0) return false;

  let target: URL;
  try {
    target = new URL(targetUrl);
  } catch {
    return false;
  }

  if (target.protocol === 'file:') {
    if (!allow.fileUrl) return false;
    try {
      const own = new URL(allow.fileUrl);
      return (
        target.protocol === own.protocol &&
        target.host === own.host &&
        target.pathname === own.pathname
      );
    } catch {
      return false;
    }
  }

  if (allow.devOrigin && (target.protocol === 'http:' || target.protocol === 'https:')) {
    try {
      return target.origin === new URL(allow.devOrigin).origin;
    } catch {
      return false;
    }
  }

  return false;
}

/* ----------------------------- trusted sender --------------------------- */

export interface TrustedSenderCheck {
  senderId?: number | null;
  expectedSenderId?: number | null;
  mainFrameId?: number | null;
  expectedMainFrameId?: number | null;
}

/**
 * True only when the IPC message came from the app window's own webContents
 * *and* its main frame (not a subframe, iframe or devtools surface).
 */
export function isTrustedSender(check: TrustedSenderCheck): boolean {
  return (
    typeof check.senderId === 'number' &&
    typeof check.expectedSenderId === 'number' &&
    check.senderId === check.expectedSenderId &&
    typeof check.mainFrameId === 'number' &&
    typeof check.expectedMainFrameId === 'number' &&
    check.mainFrameId === check.expectedMainFrameId
  );
}

/* --------------------------- usage providers ---------------------------- */

export const USAGE_PROVIDERS: readonly UsageProvider[] = [
  'opencode',
  'opencode-go',
  'opencode-zen',
];

export function isUsageProvider(value: unknown): value is UsageProvider {
  return (
    typeof value === 'string' && (USAGE_PROVIDERS as readonly string[]).includes(value)
  );
}

/* ------------------------------ sanitizing ------------------------------ */

const DEFAULT_DETAIL_MAX = 200;
const CONTROL_CHARS = /[\u0000-\u001F\u007F]/g;

/**
 * Normalize a server-supplied detail string before it crosses into the
 * renderer: collapse whitespace, strip control characters and truncate.
 */
export function sanitizeDetail(value: unknown, maxLength = DEFAULT_DETAIL_MAX): string {
  const raw = typeof value === 'string' ? value : value == null ? '' : String(value);
  const cleaned = raw.replace(CONTROL_CHARS, ' ').replace(/\s+/g, ' ').trim();
  const limit =
    typeof maxLength === 'number' && Number.isFinite(maxLength) && maxLength > 0
      ? Math.floor(maxLength)
      : DEFAULT_DETAIL_MAX;
  return cleaned.length > limit ? cleaned.slice(0, limit) : cleaned;
}

/* --------------------------------- CSP ---------------------------------- */

const PRODUCTION_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; " +
  "media-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'; " +
  "frame-ancestors 'none';";

const DEVELOPMENT_CSP =
  "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; " +
  "connect-src 'self' http://localhost:* ws://localhost:* http://127.0.0.1:* ws://127.0.0.1:*; " +
  "img-src 'self' data: blob:; font-src 'self' data:; media-src 'self'; " +
  "object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none';";

/** Production policy is strict; the dev policy only adds Vite HMR sources. */
export function buildContentSecurityPolicy(dev: boolean): string {
  return dev ? DEVELOPMENT_CSP : PRODUCTION_CSP;
}
