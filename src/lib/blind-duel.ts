import { announceMusicDataChanged } from "@/lib/music-data-events";
import { songIdentity } from "@/lib/radio-sources";
import type { Track } from "@/lib/types";

export const BLIND_DUEL_CLIP_MS = 12_000;

function hashFraction(seed: string): number {
  let hash = 2_166_136_261;
  for (let index = 0; index < seed.length; index++) {
    hash = Math.imul(hash ^ seed.charCodeAt(index), 16_777_619);
  }
  return (hash >>> 0) / 4_294_967_296;
}

/**
 * Ventana del fragmento: cae en el «cuerpo» de la canción (entre el 15 % y el
 * 75 %), donde suelen estar estrofas y estribillo, no en la intro ni en el
 * silencio del final. Es estable por pista, ronda y lado.
 */
export function getBlindDuelClipWindow(
  trackKey: string,
  round: number,
  label: "A" | "B",
  durationMs: number,
): { startMs: number; endMs: number } {
  const duration = durationMs > 0 ? durationMs : 180_000;
  const clipLength = Math.min(BLIND_DUEL_CLIP_MS, duration);
  const maxStart = Math.max(0, duration - clipLength);
  const from = Math.min(maxStart, Math.floor(duration * 0.15));
  const to = Math.max(from, Math.min(maxStart, Math.floor(duration * 0.75) - clipLength));
  const startMs = from + Math.floor(hashFraction(`${trackKey}:${round}:${label}`) * (to - from + 1));
  return { startMs: Math.min(startMs, maxStart), endMs: Math.min(startMs, maxStart) + clipLength };
}

const mainArtist = (track: Track) => (track.artists[0]?.name ?? "").trim().toLowerCase();

/** Candidatas sin repetir canción (ni otra versión de la misma). */
export function duelPool(tracks: readonly Track[]): Track[] {
  const seen = new Set<string>();
  const out: Track[] = [];
  for (const track of tracks) {
    if (!track?.key || !track.title) continue;
    const id = songIdentity(track);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(track);
  }
  return out;
}

/**
 * Elige dos rivales que no se hayan enfrentado aún en esta sesión y, si se
 * puede, de artistas distintos (si no, el duelo se adivina por la voz).
 */
export function pickDuelPair(
  pool: readonly Track[],
  used: ReadonlySet<string>,
  random: () => number = Math.random,
): [Track, Track] | null {
  const fresh = pool.filter((track) => !used.has(track.key));
  const source = fresh.length >= 2 ? fresh : [...pool];
  if (source.length < 2) return null;
  const first = source[Math.floor(random() * source.length)];
  const rivals = source.filter((track) => track.key !== first.key);
  const otherArtist = rivals.filter((track) => mainArtist(track) !== mainArtist(first));
  const options = otherArtist.length > 0 ? otherArtist : rivals;
  const second = options[Math.floor(random() * options.length)];
  return random() < 0.5 ? [first, second] : [second, first];
}

/* ---------- Torneo de 8 (cuartos, semifinal y final) ---------- */

export const TOURNAMENT_SIZE = 8;

export interface DuelTournament {
  /** Rondas jugadas o en juego: cada una es una lista de pistas emparejadas de 2 en 2. */
  rounds: Track[][];
  /** Ganadoras de la ronda actual, en orden de cruce. */
  winners: Track[];
}

export function tournamentStageName(size: number): string {
  if (size <= 2) return "Final";
  if (size <= 4) return "Semifinal";
  return "Cuartos de final";
}

/** Arma el cuadro con 8 canciones de artistas lo más variados posible. */
export function createTournament(pool: readonly Track[], random: () => number = Math.random): DuelTournament | null {
  const shuffled = [...duelPool(pool)];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  const picked: Track[] = [];
  const artists = new Set<string>();
  for (const track of shuffled) {
    if (picked.length >= TOURNAMENT_SIZE) break;
    if (artists.has(mainArtist(track))) continue;
    artists.add(mainArtist(track));
    picked.push(track);
  }
  for (const track of shuffled) {
    if (picked.length >= TOURNAMENT_SIZE) break;
    if (!picked.includes(track)) picked.push(track);
  }
  if (picked.length < TOURNAMENT_SIZE) return null;
  // Evita dos del mismo artista en el mismo cruce de cuartos.
  for (let i = 0; i < picked.length; i += 2) {
    if (mainArtist(picked[i]) !== mainArtist(picked[i + 1])) continue;
    const swap = picked.findIndex((track, k) => k > i + 1 && mainArtist(track) !== mainArtist(picked[i]));
    if (swap > 0) [picked[i + 1], picked[swap]] = [picked[swap], picked[i + 1]];
  }
  return { rounds: [picked], winners: [] };
}

export function currentMatch(tournament: DuelTournament): { a: Track; b: Track; index: number; total: number; stage: string } | null {
  const round = tournament.rounds[tournament.rounds.length - 1];
  if (round.length < 2) return null;
  const index = tournament.winners.length;
  const total = round.length / 2;
  if (index >= total) return null;
  return { a: round[index * 2], b: round[index * 2 + 1], index, total, stage: tournamentStageName(round.length) };
}

/** Registra el voto del cruce actual y pasa de ronda cuando corresponde. */
export function voteInTournament(tournament: DuelTournament, winner: "A" | "B"): DuelTournament {
  const match = currentMatch(tournament);
  if (!match) return tournament;
  const winners = [...tournament.winners, winner === "A" ? match.a : match.b];
  if (winners.length < match.total) return { ...tournament, winners };
  return { rounds: [...tournament.rounds, winners], winners: [] };
}

export function tournamentChampion(tournament: DuelTournament): Track | null {
  const last = tournament.rounds[tournament.rounds.length - 1];
  return tournament.rounds.length > 1 && last.length === 1 ? last[0] : null;
}

/* ---------- Historial de votos ---------- */

const STATS_KEY = "onda.blind-duel.stats.v1";

export interface DuelStats {
  duels: number;
  tournaments: number;
  /** Victorias por canción (clave → {pista, victorias}). */
  wins: Record<string, { track: Track; wins: number }>;
}

export function readDuelStats(): DuelStats {
  try {
    const raw = JSON.parse(localStorage.getItem(STATS_KEY) ?? "null") as DuelStats | null;
    if (raw && typeof raw.duels === "number" && raw.wins && typeof raw.wins === "object") {
      return { duels: raw.duels, tournaments: raw.tournaments ?? 0, wins: raw.wins };
    }
  } catch { /* datos corruptos: empezar de cero */ }
  return { duels: 0, tournaments: 0, wins: {} };
}

export function recordDuelVote(winner: Track, options: { tournamentWon?: boolean } = {}): DuelStats {
  const stats = readDuelStats();
  const prev = stats.wins[winner.key];
  const { isRecommended: _r, recommendBadge: _b, ...clean } = winner;
  void _r; void _b;
  stats.wins[winner.key] = { track: clean, wins: (prev?.wins ?? 0) + 1 };
  stats.duels += 1;
  if (options.tournamentWon) stats.tournaments += 1;
  // Solo se guardan las 50 con más victorias.
  const top = Object.entries(stats.wins).sort((x, y) => y[1].wins - x[1].wins).slice(0, 50);
  stats.wins = Object.fromEntries(top);
  try { localStorage.setItem(STATS_KEY, JSON.stringify(stats)); } catch { /* sin espacio */ }
  announceMusicDataChanged();
  return stats;
}

/** Sustituye las estadísticas (al aplicar la copia de la nube). */
export function replaceDuelStats(stats: DuelStats): void {
  try { localStorage.setItem(STATS_KEY, JSON.stringify(stats)); } catch { /* sin espacio */ }
}

export function duelLeaders(stats: DuelStats, n = 3): { track: Track; wins: number }[] {
  return Object.values(stats.wins).sort((x, y) => y.wins - x.wins).slice(0, n);
}
