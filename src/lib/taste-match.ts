export interface SharedTasteTrack {
  title: string;
  artist: string;
}

export interface TasteMatchProfile {
  artists: string[];
  tracks: SharedTasteTrack[];
}

export interface TasteMatchResult {
  score: number;
  sharedArtists: string[];
  sharedTracks: SharedTasteTrack[];
}

const CODE_PREFIX = "ONDA-MATCH1:";

function cleanName(value: unknown): string {
  return typeof value === "string" ? value.trim().slice(0, 120) : "";
}

function normalize(value: string): string {
  return value.toLocaleLowerCase("es-CO")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function toBase64Url(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(value: string): string {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - base64.length % 4) % 4);
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export function encodeTasteMatchCode(profile: TasteMatchProfile): string {
  const safe: TasteMatchProfile = {
    artists: Array.from(new Set(profile.artists.map(cleanName).filter(Boolean))).slice(0, 20),
    tracks: profile.tracks
      .map((track) => ({ title: cleanName(track.title), artist: cleanName(track.artist) }))
      .filter((track) => track.title && track.artist)
      .slice(0, 20),
  };
  return `${CODE_PREFIX}${toBase64Url(JSON.stringify(safe))}`;
}

export function decodeTasteMatchCode(code: string): TasteMatchProfile {
  const trimmed = code.trim();
  if (!trimmed.startsWith(CODE_PREFIX) || trimmed.length > 12_000) {
    throw new Error("Ese código de ONDA no parece válido.");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(fromBase64Url(trimmed.slice(CODE_PREFIX.length)));
  } catch {
    throw new Error("No pudimos leer el código. Pide que te lo vuelvan a compartir.");
  }
  if (!parsed || typeof parsed !== "object") throw new Error("El código no contiene un perfil musical válido.");
  const record = parsed as { artists?: unknown; tracks?: unknown };
  if (!Array.isArray(record.artists) || !Array.isArray(record.tracks)) {
    throw new Error("El código no contiene un perfil musical válido.");
  }
  return {
    artists: record.artists.map(cleanName).filter(Boolean).slice(0, 20),
    tracks: record.tracks
      .filter((item): item is { title?: unknown; artist?: unknown } => Boolean(item) && typeof item === "object")
      .map((item) => ({ title: cleanName(item.title), artist: cleanName(item.artist) }))
      .filter((track) => track.title && track.artist)
      .slice(0, 20),
  };
}

export function compareTasteProfiles(first: TasteMatchProfile, second: TasteMatchProfile): TasteMatchResult {
  const firstArtists = new Map<string, string>();
  for (const artist of first.artists) {
    const key = normalize(artist);
    if (key) firstArtists.set(key, artist);
  }
  const secondArtistKeys = new Set(second.artists.map(normalize).filter((key): key is string => key.length > 0));
  const sharedArtists = Array.from(firstArtists.entries())
    .filter(([key]) => secondArtistKeys.has(key))
    .map(([, artist]) => artist);
  const allArtistKeys = new Set([...firstArtists.keys(), ...secondArtistKeys]);
  const artistSimilarity = allArtistKeys.size ? sharedArtists.length / allArtistKeys.size : 0;

  const trackKey = (track: SharedTasteTrack) => `${normalize(track.title)}|${normalize(track.artist)}`;
  const firstTracks = new Map<string, SharedTasteTrack>();
  for (const track of first.tracks) {
    const key = trackKey(track);
    if (key !== "|") firstTracks.set(key, track);
  }
  const secondTracks = new Set(second.tracks.map(trackKey).filter((key) => key !== "|"));
  const sharedTracks = Array.from(firstTracks.entries())
    .filter(([key]) => secondTracks.has(key))
    .map(([, track]) => track);
  const allTrackKeys = new Set([...firstTracks.keys(), ...secondTracks]);
  const trackSimilarity = allTrackKeys.size ? sharedTracks.length / allTrackKeys.size : 0;
  const availableWeight = (allArtistKeys.size ? 0.65 : 0) + (allTrackKeys.size ? 0.35 : 0);
  const weightedScore = availableWeight
    ? ((allArtistKeys.size ? artistSimilarity * 0.65 : 0) + (allTrackKeys.size ? trackSimilarity * 0.35 : 0)) / availableWeight
    : 0;

  return {
    score: Math.round(weightedScore * 100),
    sharedArtists,
    sharedTracks,
  };
}
