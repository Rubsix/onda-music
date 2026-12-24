/** «Máquina del tiempo»: los éxitos de un año o de una década (búsqueda con filtro de año). */

const THIS_YEAR = new Date().getFullYear();

export const DECADES = [
  { id: "1950-1959", label: "50s" },
  { id: "1960-1969", label: "60s" },
  { id: "1970-1979", label: "70s" },
  { id: "1980-1989", label: "80s" },
  { id: "1990-1999", label: "90s" },
  { id: "2000-2009", label: "2000s" },
  { id: "2010-2019", label: "2010s" },
  { id: `2020-${Math.max(2020, THIS_YEAR)}`, label: "2020s" },
] as const;

export const FIRST_YEAR = 1950;

/** «1998» o «1990-1999» (lo que entiende el filtro year: de la búsqueda). */
export function isYearRange(value: string): boolean {
  const match = /^(\d{4})(?:-(\d{4}))?$/.exec(value);
  if (!match) return false;
  const from = Number(match[1]);
  const to = match[2] ? Number(match[2]) : from;
  return from >= FIRST_YEAR && to >= from && to <= new Date().getFullYear();
}

export function timeMachineQueries(range: string): string[] {
  if (!isYearRange(range)) return [];
  return [`year:${range}`, `year:${range} genre:pop`, `year:${range} genre:latin`, `year:${range} genre:rock`, `year:${range} genre:reggaeton`];
}

export function rangeLabel(range: string): string {
  const decade = DECADES.find((item) => item.id === range);
  return decade ? `los ${decade.label}` : range;
}
