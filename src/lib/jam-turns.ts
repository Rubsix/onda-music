/**
 * Turnos del Jam: cada persona que pidió canciones suena una vez por ronda, en
 * el orden de la lista (más votadas primero). Cuando todos tuvieron su turno,
 * empieza una ronda nueva.
 */
export interface TurnCandidate { id: string; byName: string }

export function nextTurnRequest<T extends TurnCandidate>(
  requests: readonly T[],
  servedThisRound: ReadonlySet<string>,
): { request: T; newRound: boolean } | null {
  if (requests.length === 0) return null;
  const waiting = requests.find((request) => !servedThisRound.has(request.byName));
  if (waiting) return { request: waiting, newRound: false };
  return { request: requests[0], newRound: true };
}

/** true si la canción del turno anterior todavía no ha empezado a sonar. */
export function turnStillPending(pendingKey: string | null, upcomingKeys: readonly string[]): boolean {
  return pendingKey !== null && upcomingKeys.includes(pendingKey);
}
