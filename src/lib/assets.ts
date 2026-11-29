/**
 * Resolve a public/ asset path that works both under Vite dev (base "/")
 * and in the packaged Electron app (base "./", loaded via file://).
 *
 * Runtime asset URLs must never be hard-coded with a leading "/" — under
 * file:// that resolves to the filesystem root (file:///assets/...).
 */
const BASE = import.meta.env.BASE_URL || '/';

export function asset(path: string, base: string = BASE): string {
  const normalized = base.endsWith('/') ? base : `${base}/`;
  return `${normalized}${path.replace(/^\/+/, '')}`;
}
