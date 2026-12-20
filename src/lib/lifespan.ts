/** Author year labels, shared by the server, the public pages and the admin form preview. */

/** Negative stored years are BCE. */
export const yearLabel = (year: number): string => year < 0 ? `${-year} BCE` : String(year);

/** Only what is recorded: a missing year is never guessed or filled in. */
export function lifespanFromYears(birth: number | null, death: number | null): string | undefined {
  if (birth !== null && death !== null) return birth < 0 && death < 0 ? `${-birth}–${yearLabel(death)}` : `${yearLabel(birth)}–${yearLabel(death)}`;
  if (birth !== null) return `Born ${yearLabel(birth)}`;
  return death !== null ? `Died ${yearLabel(death)}` : undefined;
}

/** A year as typed into the form; anything the server would reject counts as not entered. */
export function yearFromInput(value: string): number | null {
  const year = Number(value.trim());
  return Number.isInteger(year) && year !== 0 && year >= -10_000 && year <= 9999 ? year : null;
}
