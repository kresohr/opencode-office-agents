/**
 * Pure basic-auth helpers for the Electron main process.
 *
 * These mirror the inline logic that previously lived in `electron/main.ts`
 * exactly, including the default username fallback and the "no password means
 * no Authorization header" behaviour. Nothing here ever logs credentials.
 */

/**
 * Build a `Basic <base64>` header for the given credentials.
 * Returns `undefined` when no (truthy) password is supplied, matching the
 * original `authHeader` constant. An empty username falls back to `opencode`.
 */
export function buildBasicAuthHeader(
  username: string,
  password: string | undefined,
): string | undefined {
  if (!password) return undefined;
  const user = username || 'opencode';
  return `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;
}

/**
 * Merge the Authorization header into an optional extra-header set.
 * The auth header always wins over a provided `Authorization` entry, matching
 * the original `authHeaders` helper.
 */
export function withAuth(
  header: string | undefined,
  extra?: Record<string, string>,
): Record<string, string> {
  return header ? { ...extra, Authorization: header } : { ...extra };
}
