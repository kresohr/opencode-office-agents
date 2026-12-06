import fs from 'node:fs/promises';
import path from 'node:path';

const MAX_FILE_BYTES = 2 * 1024 * 1024;

const ERRORS = {
  notFound: 'File not found',
  outside: 'File is outside the workspace',
  tooLarge: 'File is too large',
  binary: 'Binary files cannot be edited',
  notFile: 'Path is not a file',
  invalidPath: 'Invalid file path',
} as const;

function fail(message: string): never {
  throw new Error(message);
}

/**
 * Normalize a workspace-relative path and reject anything that could escape
 * the workspace or represent an absolute/unsafe path.
 */
function normalizeRelativePath(relPath: string): string {
  if (typeof relPath !== 'string' || relPath.length === 0 || relPath.includes('\0')) {
    fail(ERRORS.invalidPath);
  }
  // Treat both separator styles uniformly so the same rules apply on POSIX
  // and Windows, and reject drive-qualified/UNC/absolute inputs explicitly.
  if (/^[a-zA-Z]:/.test(relPath)) fail(ERRORS.invalidPath);
  const normalized = path.posix.normalize(relPath.replace(/\\/g, '/'));
  if (path.posix.isAbsolute(normalized) || normalized === '..') {
    fail(ERRORS.invalidPath);
  }
  if (normalized.split('/').includes('..')) fail(ERRORS.invalidPath);
  if (normalized.startsWith('../')) fail(ERRORS.invalidPath);
  return normalized;
}

function isInside(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  if (relative === '') return true;
  return !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`);
}

async function realRoot(root: string): Promise<string> {
  if (typeof root !== 'string' || root.length === 0) fail(ERRORS.notFound);
  try {
    return await fs.realpath(root);
  } catch {
    return fail(ERRORS.notFound);
  }
}

async function resolveTarget(
  root: string,
  relPath: string,
): Promise<{ path: string; rootReal: string; targetReal: string }> {
  const safePath = normalizeRelativePath(relPath);
  const rootReal = await realRoot(root);
  const candidate = path.resolve(rootReal, safePath);
  let targetReal: string;
  try {
    targetReal = await fs.realpath(candidate);
  } catch {
    return fail(ERRORS.notFound);
  }
  if (!isInside(rootReal, targetReal)) fail(ERRORS.outside);
  return { path: safePath, rootReal, targetReal };
}

async function requireRegularFile(targetReal: string): Promise<{ size: number }> {
  let stat: Awaited<ReturnType<typeof fs.stat>>;
  try {
    stat = await fs.stat(targetReal);
  } catch {
    return fail(ERRORS.notFound);
  }
  if (!stat.isFile()) fail(ERRORS.notFile);
  return { size: stat.size };
}

export async function readWorkspaceFile(
  root: string,
  relPath: string,
): Promise<{ path: string; content: string; size: number }> {
  const target = await resolveTarget(root, relPath);
  const stat = await requireRegularFile(target.targetReal);
  if (stat.size > MAX_FILE_BYTES) fail(ERRORS.tooLarge);

  let buffer: Buffer;
  try {
    buffer = await fs.readFile(target.targetReal);
  } catch {
    return fail(ERRORS.notFound);
  }
  if (buffer.length > MAX_FILE_BYTES) fail(ERRORS.tooLarge);
  if (buffer.includes(0)) fail(ERRORS.binary);

  return {
    path: target.path,
    content: buffer.toString('utf8'),
    size: buffer.length,
  };
}

export async function writeWorkspaceFile(
  root: string,
  relPath: string,
  content: string,
): Promise<{ path: string; size: number }> {
  if (typeof content !== 'string') fail(ERRORS.invalidPath);
  const bytes = Buffer.from(content, 'utf8');
  if (bytes.length > MAX_FILE_BYTES) fail(ERRORS.tooLarge);

  const target = await resolveTarget(root, relPath);
  await requireRegularFile(target.targetReal);

  try {
    await fs.writeFile(target.targetReal, bytes);
  } catch {
    return fail(ERRORS.invalidPath);
  }

  return { path: target.path, size: bytes.length };
}
