/**
 * Server-Sent-Events framing helpers, extracted from `electron/main.ts`.
 *
 * The OpenCode `/event` stream sends one JSON object per `data:` frame,
 * separated by blank lines. These helpers intentionally mirror the previous
 * inline parsing: collect `data:` lines, ignore everything else, join with
 * newlines, trim, then JSON.parse — only forwarding objects with a string
 * `type` property.
 */

export interface SseFrames {
  /** Complete frames (without their terminating blank line). */
  frames: string[];
  /** Incomplete tail that must be prepended to the next chunk. */
  rest: string;
}

/**
 * Split a raw SSE buffer into complete frames, preserving any partial tail.
 * Handles CRLF (and LF) blank-line delimiters. A lone trailing `\r` is kept in
 * `rest` so a delimiter split across two chunks is still recognised on the
 * following call.
 */
export function extractSseFrames(buffer: string): SseFrames {
  const normalized = buffer.replace(/\r\n/g, '\n');
  const frames: string[] = [];
  let start = 0;
  let boundary = normalized.indexOf('\n\n');
  while (boundary !== -1) {
    frames.push(normalized.slice(start, boundary));
    start = boundary + 2;
    boundary = normalized.indexOf('\n\n', start);
  }
  return { frames, rest: normalized.slice(start) };
}

/**
 * Parse a single SSE frame. Returns the decoded JSON object only when it is an
 * object with a string `type`; otherwise returns `null`. Malformed JSON,
 * comments (`:`), and `event:`/`id:` lines are ignored.
 */
export function parseSseFrame(frame: string): unknown | null {
  const dataLines: string[] = [];
  for (const rawLine of frame.split('\n')) {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).replace(/^ /, ''));
    }
  }
  if (dataLines.length === 0) return null;
  const raw = dataLines.join('\n').trim();
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && typeof (parsed as { type?: unknown }).type === 'string') {
      return parsed;
    }
  } catch {
    /* ignore malformed frames */
  }
  return null;
}
