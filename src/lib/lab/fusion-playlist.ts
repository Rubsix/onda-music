"use client";

import { getListeningHistory } from "@/lib/listening-history";
import { buildGroupFusion, TASTE_TRACKS, topArtists, type FusionPerson, type TasteSample } from "@/lib/lab/fusion";
import { moodTracks } from "@/lib/lab/mood-tracks";
import { resolveModeSource } from "@/lib/mode-sources";
import { chatTrackFrom, fetchFusion, publishTasteSample, trackFromChat } from "@/lib/social-client";
import type { ChatTrack } from "@/lib/social-types";
import type { Track } from "@/lib/types";

/** Playlist fusión como tipo de playlist (Laboratorio): se crea con uno o varios amigos y se renueva sola. */
export const TASTE_SHARE_KEY = "onda.lab.fusion.share";
export interface FusionFriend { id: string; name: string }

export function isTasteSharing(): boolean {
  try { return localStorage.getItem(TASTE_SHARE_KEY) === "1"; } catch { return false; }
}

/** Lo que más escuchas y tus me gusta recientes (hasta 50), como muestra para tus amigos. */
export async function localTasteSample(): Promise<{ tracks: ChatTrack[]; artists: string[] }> {
  const plays = new Map<string, { track: Track; plays: number }>();
  for (const entry of getListeningHistory()) {
    if (!entry.track?.key) continue;
    const current = plays.get(entry.track.key) ?? { track: entry.track, plays: 0 };
    current.plays++;
    plays.set(entry.track.key, current);
  }
  const top = [...plays.values()].sort((a, b) => b.plays - a.plays).slice(0, 30).map((item) => item.track);
  const liked = await resolveModeSource("liked").catch(() => [] as Track[]);
  const all: ChatTrack[] = [];
  for (const track of [...top, ...(liked ?? []).slice(0, 40)]) {
    const shared = chatTrackFrom(track);
    if (shared && !all.some((item) => item.key === shared.key)) all.push(shared);
    if (all.length >= TASTE_TRACKS) break;
  }
  return { tracks: all, artists: topArtists(all) };
}

/** Comparte (o renueva) tu muestra de gustos. Devuelve la muestra enviada. */
export async function shareMyTaste(): Promise<TasteSample> {
  const sample = await localTasteSample();
  const updatedAt = await publishTasteSample(sample.tracks, sample.artists);
  try { localStorage.setItem(TASTE_SHARE_KEY, "1"); localStorage.setItem(`${TASTE_SHARE_KEY}.at`, String(Date.now())); } catch { /* noop */ }
  return { ...sample, updatedAt };
}

export function fusionTitle(friends: readonly FusionFriend[]): string {
  const names = ["tú", ...friends.map((friend) => friend.name)];
  return `Fusión: ${names.slice(0, -1).join(", ")} y ${names.at(-1)}`;
}

export interface FusionPlaylistResult {
  tracks: Track[];
  /** A quién le gusta cada canción (por clave). */
  by: Record<string, string[]>;
  affinity: number;
  shared: number;
  sharedArtists: string[];
  /** Amigos que aún no comparten sus gustos (quedan fuera). */
  missing: string[];
}

/**
 * Arma la fusión con los gustos actuales de todos. Si compartes tus gustos, los renueva
 * antes (así tus amigos también ven lo último). Falla si ningún amigo comparte los suyos.
 */
export async function generateFusionTracks(friends: readonly FusionFriend[], limit = 60): Promise<FusionPlaylistResult> {
  let mine: TasteSample | null = isTasteSharing() ? await shareMyTaste().catch(() => null) : null;
  const people: FusionPerson[] = [];
  const missing: string[] = [];
  for (const friend of friends) {
    const result = await fetchFusion(friend.id);
    mine ??= result.mine;
    if (result.theirs?.tracks.length) people.push({ id: friend.id, name: friend.name, sample: result.theirs });
    else missing.push(friend.name);
  }
  if (!people.length) {
    throw new Error(missing.length === 1
      ? `${missing[0]} aún no comparte sus gustos. Pídele que active «Compartir mis gustos» al crear una fusión.`
      : "Ninguno de esos amigos comparte sus gustos todavía.");
  }
  mine ??= { ...(await localTasteSample()), updatedAt: Date.now() };
  const result = buildGroupFusion([{ id: "me", name: "Tú", sample: mine }, ...people], limit);
  // Unas cuantas nuevas de los artistas que escuchan varios.
  if (result.sharedArtists.length && result.tracks.length < limit) {
    const extra = await moodTracks(result.sharedArtists.slice(0, 4).map((name) => `artist:"${name}"`), 12).catch(() => [] as Track[]);
    for (const track of extra) {
      const shared = chatTrackFrom(track);
      if (!shared || result.tracks.some((item) => item.key === shared.key || item.title.toLowerCase() === shared.title.toLowerCase())) continue;
      result.tracks.push({ ...shared, by: [] });
      if (result.tracks.length >= limit) break;
    }
  }
  const by: Record<string, string[]> = {};
  const tracks = result.tracks.map((item) => {
    const track = trackFromChat(item);
    by[track.key] = item.by;
    return track;
  });
  return { tracks, by, affinity: result.affinity, shared: result.shared, sharedArtists: result.sharedArtists, missing };
}
