/*
 * Narrows items to the focused track: those sitting on it, else those spanning it, else all of them.
 * Delete and extend share this so a cursor on an empty track acts on every eligible item.
 */
export function onTrack(items, owns, spans) {
  const own = items.filter(owns);
  if (own.length) return own;
  const spanning = items.filter(spans);
  return spanning.length ? spanning : items;
}
