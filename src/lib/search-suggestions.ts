/** Devuelve consultas del historial que se parecen al texto escrito, priorizando prefijos. */
export function getSearchQuerySuggestions(history: string[], query: string, limit = 4): string[] {
  const normalizedQuery = normalize(query);
  if (normalizedQuery.length < 2 || !Number.isFinite(limit) || limit < 1) return [];

  return history
    .map((value, index) => {
      const normalizedValue = normalize(value);
      if (!normalizedValue || normalizedValue === normalizedQuery) return null;

      let score: number | null = null;
      if (normalizedValue.startsWith(normalizedQuery)) score = 0;
      else if (normalizedValue.split(" ").some((word) => word.startsWith(normalizedQuery))) score = 1;
      else if (normalizedValue.includes(normalizedQuery)) score = 2;
      else {
        const firstWord = normalizedValue.split(" ")[0];
        const distance = levenshtein(normalizedQuery, firstWord);
        const maxDistance = Math.max(1, Math.floor(normalizedQuery.length * 0.3));
        if (distance <= maxDistance) score = 3 + distance;
      }

      return score === null ? null : { value, score, index };
    })
    .filter((entry): entry is { value: string; score: number; index: number } => entry !== null)
    .sort((a, b) => a.score - b.score || a.index - b.index)
    .slice(0, Math.floor(limit))
    .map((entry) => entry.value);
}

function normalize(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase()
    .trim()
    .replace(/\s+/g, " ");
}

function levenshtein(a: string, b: string): number {
  const previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = previous[0];
    previous[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const above = previous[j];
      previous[j] = Math.min(
        previous[j] + 1,
        previous[j - 1] + 1,
        diagonal + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      diagonal = above;
    }
  }
  return previous[b.length];
}
