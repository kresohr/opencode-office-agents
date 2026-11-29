/** Pure recent-workspace list maintenance (most recent first, deduped). */
export function pushRecent(list: readonly string[], directory: string, max = 5): string[] {
  if (!directory) return [...list].slice(0, max);
  const rest = list.filter((w) => w && w !== directory);
  return [directory, ...rest].slice(0, max);
}
