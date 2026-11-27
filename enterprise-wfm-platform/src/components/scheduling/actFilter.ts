/** Filter shifts by the activities they contain. "With" keeps shifts that have some or all of the chosen activities; "Without" keeps those that lack them. Pure, so it is tested alone. */
export type ActMode = 'WITH_ANY' | 'WITH_ALL' | 'WITHOUT_ANY' | 'WITHOUT_ALL';
export const ACT_MODES: { id: ActMode; label: string }[] = [
  { id: 'WITH_ANY', label: 'With any of these' },
  { id: 'WITH_ALL', label: 'With all of these' },
  { id: 'WITHOUT_ANY', label: 'Without any of these' },
  { id: 'WITHOUT_ALL', label: 'Without at least one of these' },
];
export const ACT_CHOICES: { id: string; label: string }[] = [{ id: 'MEAL', label: 'Meal' }, { id: 'BREAK', label: 'Break' }];

/** `has` = the activity types the shift contains. With nothing chosen, every shift passes. */
export function passesActivities(has: ReadonlySet<string>, chosen: readonly string[], mode: ActMode): boolean {
  if (!chosen.length) return true;
  switch (mode) {
    case 'WITH_ANY': return chosen.some((c) => has.has(c));
    case 'WITH_ALL': return chosen.every((c) => has.has(c));
    case 'WITHOUT_ANY': return !chosen.some((c) => has.has(c));
    case 'WITHOUT_ALL': return !chosen.every((c) => has.has(c));
  }
}
