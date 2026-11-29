export interface SpriteRect {
  id: number;
  /** Top-left of the drawn sprite in canvas CSS pixels. */
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Pick the agent under a click.
 *
 * The previous test only used a small radius around the desk anchor (the
 * agent's feet), so clicks on the head/torso — the obvious visual target —
 * missed. We now hit-test the whole drawn sprite rectangle and pick the
 * frontmost (lowest on screen) when sprites overlap, with a small padded
 * fallback near the center for slightly-off clicks.
 */
export function pickDeskAt(
  px: number,
  py: number,
  rects: readonly SpriteRect[],
  pad = 8,
): number | null {
  let best: SpriteRect | null = null;
  for (const r of rects) {
    const inside =
      px >= r.x - pad &&
      px <= r.x + r.w + pad &&
      py >= r.y - pad &&
      py <= r.y + r.h + pad;
    if (!inside) continue;
    if (!best || r.y + r.h > best.y + best.h) best = r;
  }
  if (best) return best.id;

  // Near-miss fallback: closest sprite center within ~44px.
  let nearest: { id: number; d: number } | null = null;
  for (const r of rects) {
    const d = Math.hypot(px - (r.x + r.w / 2), py - (r.y + r.h / 2));
    if (d <= 44 && (!nearest || d < nearest.d)) nearest = { id: r.id, d };
  }
  return nearest?.id ?? null;
}
