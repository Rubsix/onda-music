/**
 * Return bounded crossfade gains for the outgoing and incoming decks.
 * L1 normalization keeps their combined amplitude at or below unity, avoiding
 * clipping when both players overlap (including constant-power curves).
 */
export function crossfadeGains(kind: number, progress: number): { outgoing: number; incoming: number } {
  const x = Math.max(0, Math.min(1, progress));
  let incoming: number;
  let outgoing: number;
  if (kind === 2) {
    incoming = x * x * (3 - 2 * x);
    outgoing = 1 - incoming;
  } else if (kind === 3) {
    incoming = Math.sin((x * Math.PI) / 2);
    outgoing = Math.cos((x * Math.PI) / 2);
  } else {
    incoming = x;
    outgoing = 1 - x;
  }
  const sum = incoming + outgoing;
  const normalization = Math.max(1, sum);
  return { outgoing: outgoing / normalization, incoming: incoming / normalization };
}
