export type BatteryLevel = 0 | 1 | 2 | 3;

/**
 * Four visual states for the subscription battery:
 * empty (0), low (<20%), medium (<60%), full (>60%).
 */
export function batteryBars(remainingPercent: number | null | undefined): BatteryLevel {
  if (remainingPercent == null || Number.isNaN(remainingPercent)) return 0;
  if (remainingPercent > 60) return 3;
  if (remainingPercent >= 20) return 2;
  if (remainingPercent > 0) return 1;
  return 0;
}
