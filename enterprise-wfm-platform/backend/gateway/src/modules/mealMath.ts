/** How much unpaid meal comes off a day's clocked time when nobody clocked out for it. No database, so it can be tested on its own. */
export interface MealDay {
  /** Minutes clocked in that day (closed punches). */
  workedMin: number;
  /** Minutes between one punch ending and the next starting: a break the person did clock. */
  gapMin: number;
  /** The unpaid meal of that day's shift; null when there is no shift. */
  shiftMealMin: number | null;
}
export interface MealRule { mealAuto: boolean; mealAfterHours: number; mealMinutes: number }

export function mealDeduction(d: MealDay, rule: MealRule): number {
  if (!rule.mealAuto || d.workedMin <= rule.mealAfterHours * 60) return 0;
  const due = d.shiftMealMin ?? rule.mealMinutes;
  return Math.max(0, Math.min(d.workedMin, due - d.gapMin));
}

/** Minutes between consecutive punches. Takes [in, out] pairs in any one unit of minutes. */
export function clockedGaps(punches: [number, number][]): number {
  const s = [...punches].sort((a, b) => a[0] - b[0]);
  let gap = 0, end = -Infinity;
  for (const [a, b] of s) { if (end !== -Infinity && a > end) gap += a - end; end = Math.max(end, b); }
  return Math.round(gap);
}
