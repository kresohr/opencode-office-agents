/**
 * Pure, deterministic animation helpers. Keeping these free of DOM/canvas code
 * makes them easy to unit-test and means the renderer is a thin consumer.
 */

export interface ParsedFrame {
  /** Sprite file name, e.g. `char-r3-00`. */
  name: string;
  flip: boolean;
  alt: boolean;
}

export function parseFrame(frame: string): ParsedFrame {
  const [name, ...flags] = frame.split('#');
  return {
    name,
    flip: flags.includes('flip'),
    alt: flags.includes('alt'),
  };
}

const positiveMod = (n: number, m: number) => ((n % m) + m) % m;

/**
 * Which frame slot is active at a point in time.
 * Deterministic: the same inputs always produce the same index.
 */
export function frameIndexAt(
  elapsedMs: number,
  count: number,
  intervalMs: number,
  phaseMs = 0,
): number {
  if (count <= 0) return 0;
  if (intervalMs <= 0) return 0;
  const slot = Math.floor((elapsedMs + phaseMs) / intervalMs);
  return positiveMod(slot, count);
}

/**
 * Crossfade progress in the current interval, in [0, 1].
 * `0` = the previous frame is fully opaque, `1` = the new frame is.
 */
export function crossfadeAt(elapsedMs: number, intervalMs: number, fadeMs: number): number {
  if (intervalMs <= 0 || fadeMs <= 0) return 1;
  const t = positiveMod(elapsedMs, intervalMs);
  return Math.min(1, t / fadeMs);
}

/**
 * Deterministic monitor-glow intensity (0.45–0.95). A slow breathing pulse
 * plus a quantized flicker so it reads as a CRT rather than a smooth blur.
 */
export function monitorGlowAt(elapsedMs: number, phaseMs = 0): number {
  const t = elapsedMs + phaseMs;
  const breathe = Math.sin(t / 1500) * 0.09 + Math.sin(t / 430 + 1.7) * 0.035;
  const bucket = Math.floor(t / 85);
  const noise = Math.sin(bucket * 12.9898) * 43758.5453;
  const flicker = (noise - Math.floor(noise)) * 0.07;
  return Math.max(0.45, Math.min(0.95, 0.7 + breathe + flicker));
}
