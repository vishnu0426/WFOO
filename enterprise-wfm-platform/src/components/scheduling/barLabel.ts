/**
 * Where the "06:00–14:30" text goes on a shift bar. Meals and breaks are drawn over the bar, so the text is put in the first stretch of plain work that is wide enough to hold it,
 * and left off (the hover card still says it) when no stretch is.
 */
export const LABEL_WIDTH = 85;          // eleven characters of the bar's bold text (12px on the timeline's larger text), with a little air

/** Pixels from the left edge of the bar to put the text, or null when it does not fit anywhere. */
export function barLabelAt(startSlot: number, lengthSlots: number, activities: { startSlot: number; slots: number }[], pxPerSlot: number, width = LABEL_WIDTH): number | null {
  const end = startSlot + lengthSlots;
  const taken = activities.map((a) => [Math.max(a.startSlot, startSlot), Math.min(a.startSlot + a.slots, end)] as const).filter(([a, z]) => z > a).sort((x, y) => x[0] - y[0]);
  let from = startSlot;
  for (const [a, z] of [...taken, [end, end] as const]) {
    if ((a - from) * pxPerSlot >= width) return (from - startSlot) * pxPerSlot;
    from = Math.max(from, z);
  }
  return null;
}
