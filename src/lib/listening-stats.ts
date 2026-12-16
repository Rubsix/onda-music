import type { ListeningEntry } from "@/lib/listening-history";
import type { Track } from "@/lib/types";

export interface TrackPlayCount {
  track: Track;
  plays: number;
  lastPlayedAt: number;
}

export interface ArtistPlayCount {
  id: string;
  name: string;
  plays: number;
  lastPlayedAt: number;
}

export interface ListeningStats {
  totalPlays: number;
  uniqueTracks: number;
  uniqueArtists: number;
  activeDays: number;
  topTracks: TrackPlayCount[];
  topArtists: ArtistPlayCount[];
  weekdayCounts: number[];
}

export interface SmartPlaylistIdea {
  id: "most-played" | "recent-listens" | "taste-mix";
  name: string;
  description: string;
  tracks: Track[];
}

function normalized(value: string): string {
  return value.trim().toLocaleLowerCase("es-CO").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function uniqueTracks(tracks: Track[]): Track[] {
  const seen = new Set<string>();
  return tracks.filter((track) => {
    if (!track?.key || seen.has(track.key)) return false;
    seen.add(track.key);
    return true;
  });
}

/** Derives private, local listening stats from the recorded play history. */
export function buildListeningStats(entries: ListeningEntry[]): ListeningStats {
  const trackCounts = new Map<string, TrackPlayCount>();
  const artistCounts = new Map<string, ArtistPlayCount>();
  const activeDays = new Set<string>();
  const weekdayCounts = Array<number>(7).fill(0);

  for (const entry of entries) {
    const track = entry.track;
    const playedAt = Number.isFinite(entry.playedAt) ? entry.playedAt : 0;
    const existingTrack = trackCounts.get(track.key);
    if (existingTrack) {
      existingTrack.plays += 1;
      existingTrack.lastPlayedAt = Math.max(existingTrack.lastPlayedAt, playedAt);
    } else {
      trackCounts.set(track.key, { track, plays: 1, lastPlayedAt: playedAt });
    }

    const seenArtists = new Set<string>();
    for (const artist of track.artists ?? []) {
      const artistKey = artist.id ? `id:${artist.id}` : `name:${normalized(artist.name)}`;
      if (!artist.name || seenArtists.has(artistKey)) continue;
      seenArtists.add(artistKey);
      const existingArtist = artistCounts.get(artistKey);
      if (existingArtist) {
        existingArtist.plays += 1;
        existingArtist.lastPlayedAt = Math.max(existingArtist.lastPlayedAt, playedAt);
      } else {
        artistCounts.set(artistKey, {
          id: artist.id ?? artistKey,
          name: artist.name,
          plays: 1,
          lastPlayedAt: playedAt,
        });
      }
    }

    const playedDate = new Date(playedAt);
    activeDays.add(playedDate.toDateString());
    weekdayCounts[playedDate.getDay()] += 1;
  }

  const byPopularity = <T extends { plays: number; lastPlayedAt: number }>(a: T, b: T) =>
    b.plays - a.plays || b.lastPlayedAt - a.lastPlayedAt;
  const topTracks = Array.from(trackCounts.values()).sort(byPopularity).slice(0, 50);
  const topArtists = Array.from(artistCounts.values()).sort(byPopularity).slice(0, 50);

  return {
    totalPlays: entries.length,
    uniqueTracks: trackCounts.size,
    uniqueArtists: artistCounts.size,
    activeDays: activeDays.size,
    topTracks,
    topArtists,
    weekdayCounts,
  };
}

/** Builds reproducible playlist ideas from ONDA's local history and taste profile. */
export function buildSmartPlaylistIdeas(
  history: ListeningEntry[],
  favoriteTracks: Track[],
): SmartPlaylistIdea[] {
  const playCounts = new Map<string, TrackPlayCount>();
  for (const entry of history) {
    const existing = playCounts.get(entry.track.key);
    if (existing) {
      existing.plays += 1;
      existing.lastPlayedAt = Math.max(existing.lastPlayedAt, entry.playedAt);
    } else {
      playCounts.set(entry.track.key, { track: entry.track, plays: 1, lastPlayedAt: entry.playedAt });
    }
  }

  const mostPlayed = Array.from(playCounts.values())
    .sort((a, b) => b.plays - a.plays || b.lastPlayedAt - a.lastPlayedAt)
    .map(({ track }) => track)
    .slice(0, 50);
  const recent = uniqueTracks(
    [...history]
      .sort((a, b) => b.playedAt - a.playedAt)
      .map((entry) => entry.track),
  ).slice(0, 50);
  const tasteMix = uniqueTracks([
    ...favoriteTracks,
    ...Array.from(playCounts.values())
      .sort((a, b) => b.plays - a.plays || b.lastPlayedAt - a.lastPlayedAt)
      .map(({ track }) => track),
  ]).slice(0, 50);

  const ideas: SmartPlaylistIdea[] = [
    {
      id: "most-played",
      name: "Más repetidas",
      description: "Una lista ordenada por las canciones que más vuelven a sonar en tu historial local.",
      tracks: mostPlayed,
    },
    {
      id: "recent-listens",
      name: "Últimas escuchas",
      description: "Tus escuchas recientes, sin duplicados y en orden de reproducción.",
      tracks: recent,
    },
    {
      id: "taste-mix",
      name: "Esencia ONDA",
      description: "Una mezcla personal con las canciones que tu perfil musical guarda como favoritas.",
      tracks: tasteMix,
    },
  ];
  return ideas.filter((idea) => idea.tracks.length > 0);
}

export interface ListeningActivityStats {
  totalPlays: number;
  activeDays: number;
  currentStreak: number;
  longestStreak: number;
}

/** Summarizes the long-term local calendar without depending on the current timezone. */
function localDateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function buildListeningActivityStats(
  days: { date: string; plays: number }[],
  today = localDateKey(new Date()),
): ListeningActivityStats {
  const counts = new Map(days.map(({ date, plays }) => [date, plays]));
  const orderedDates = [...counts.keys()].sort();
  let longestStreak = 0;
  let run = 0;
  let previousDay = Number.NaN;
  for (const date of orderedDates) {
    const [year, month, day] = date.split("-").map(Number);
    const serial = Date.UTC(year, month - 1, day);
    run = serial - previousDay === 86_400_000 ? run + 1 : 1;
    longestStreak = Math.max(longestStreak, run);
    previousDay = serial;
  }

  const todaySerial = Date.UTC(...today.split("-").map(Number).map((part, index) => index === 1 ? part - 1 : part) as [number, number, number]);
  const dateFromSerial = (serial: number) => {
    const date = new Date(serial);
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
  };
  let streakStart = todaySerial;
  if (!counts.has(dateFromSerial(streakStart))) streakStart -= 86_400_000;
  let currentStreak = 0;
  while (counts.has(dateFromSerial(streakStart))) {
    currentStreak++;
    streakStart -= 86_400_000;
  }

  return {
    totalPlays: days.reduce((sum, item) => sum + item.plays, 0),
    activeDays: counts.size,
    currentStreak,
    longestStreak,
  };
}

export interface ListeningMinutes {
  today: number;
  week: number;
  month: number;
}

/** Minutos estimados con la duración de cada canción (3,5 min si no se conoce). La semana empieza el lunes. */
export function buildListeningMinutes(
  entries: readonly { playedAt: number; track: { durationMs?: number } }[],
  now = new Date(),
): ListeningMinutes {
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const weekday = (now.getDay() + 6) % 7;
  const startOfWeek = new Date(now.getFullYear(), now.getMonth(), now.getDate() - weekday).getTime();
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const end = now.getTime();
  let today = 0, week = 0, month = 0;
  for (const entry of entries) {
    if (entry.playedAt > end) continue;
    const minutes = (entry.track.durationMs ?? 0) > 0 ? entry.track.durationMs! / 60_000 : 3.5;
    if (entry.playedAt >= startOfMonth) month += minutes;
    if (entry.playedAt >= startOfWeek) week += minutes;
    if (entry.playedAt >= startOfDay) today += minutes;
  }
  return { today: Math.round(today), week: Math.round(week), month: Math.round(month) };
}
