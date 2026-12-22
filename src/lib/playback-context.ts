import type { Track } from "@/lib/types";
import { isTasteExcluded } from "@/lib/listening-controls";
import { isPrivateSession } from "@/lib/private-session";

export type QueueEndPolicy = "youtube-radio" | "spotify-continuation" | "finite-list" | "autoplay";

/** Decide qué debe ocurrir cuando se agota la cola de cada contexto. */
/**
 * Colas que se escuchan enteras, en orden y una sola vez (turnos de la Ruleta de géneros):
 * repetir no las vuelve a empezar ni repite la canción. El motor Android hace lo mismo.
 */
export function isFixedOrderContext(contextId: string | null | undefined): boolean {
  return Boolean(contextId?.startsWith("lab:genre"));
}

export function getQueueEndPolicy(contextId: string | null): QueueEndPolicy {
  if (contextId?.startsWith("wrapped:")) return "finite-list";
  // Laboratorio: los juegos y «Lista a la medida» (dura justo lo pedido) no siguen con radio.
  if (contextId?.startsWith("lab:guess") || contextId?.startsWith("lab:fit") || contextId?.startsWith("lab:genre")) return "finite-list";
  if (contextId?.startsWith("youtube-search:")) return "youtube-radio";
  if (contextId?.startsWith("videoradio:")) return "youtube-radio";
  if (contextId?.startsWith("search:")) return "spotify-continuation";
  if (contextId?.startsWith("artist:")) return "finite-list";
  return "autoplay";
}

/**
 * ¿La cola actual reproduce videos de YouTube (sección Videos) y no canciones?
 * En esos contextos la radio debe encolar videos similares al que suena,
 * no la radio musical de YouTube Music.
 */
/**
 * Reproducción «a ciegas»: la canción no se muestra en ningún lado (duelo a ciegas del inicio y
 * «Adivina la canción» del Laboratorio).
 */
export function isBlindPlaybackContext(contextId: string | null | undefined): boolean {
  return Boolean(contextId && (contextId.startsWith("home-blind-duel:") || contextId.startsWith("lab:guess")));
}

/** Qué se muestra en lugar del título y del artista mientras suena a ciegas. */
export function blindPlaybackLabels(contextId: string | null | undefined): { title: string; subtitle: string; error: string } {
  if (contextId?.startsWith("lab:guess")) return { title: "Canción misteriosa", subtitle: "Adivina la canción", error: "No se pudo poner el fragmento" };
  return { title: `Pista ${contextId?.split(":").at(-1) ?? "?"}`, subtitle: "Comparación a ciegas", error: "No se pudo iniciar la pista" };
}

/** Contextos efímeros (duelo a ciegas, banda sonora del Wrapped) cuya
 *  reproducción NO debe registrarse en historial ni perfil de gustos. */
export function isUntrackedPlaybackContext(contextId: string | null | undefined): boolean {
  // Sesión privada: nada cuenta, sea cual sea el contexto.
  if (isPrivateSession()) return true;
  return Boolean(contextId && (isBlindPlaybackContext(contextId) || contextId.startsWith("wrapped:") || contextId === "mix-preview"
    // Vistas previas de Explorar (deslizar no es escuchar; «Escuchar completa» sí cuenta).
    || contextId === "explore"
    // Playlists excluidas del perfil de gustos (como en Spotify): no cuentan para nada.
    || isTasteExcluded(contextId)));
}

export function isVideoRadioContext(contextId: string | null): boolean {
  if (!contextId) return false;
  if (contextId.startsWith("videoradio:")) return true;
  return contextId.startsWith("youtube-search:") && contextId.endsWith(":videos");
}

export interface PlaybackCursorInput {
  contextId: string | null;
  queueIndex: number;
  current: Pick<Track, "key"> | null;
}

export interface PlaybackCursor {
  contextId: string | null;
  queueIndex: number;
  trackKey: string | null;
}

/** Captures the active track/context so delayed recommendations cannot hijack a new selection. */
export function capturePlaybackCursor(state: PlaybackCursorInput): PlaybackCursor {
  return {
    contextId: state.contextId,
    queueIndex: state.queueIndex,
    trackKey: state.current?.key ?? null,
  };
}

export function isPlaybackCursorCurrent(state: PlaybackCursorInput, expected: PlaybackCursor): boolean {
  return (
    state.contextId === expected.contextId &&
    state.queueIndex === expected.queueIndex &&
    (state.current?.key ?? null) === expected.trackKey
  );
}

export interface RadioContinuation {
  queue: Track[];
  queueIndex: number;
  contextId: string;
}

/**
 * Sustituye lo que quedaba después de la canción actual por las pistas de radio.
 * Conserva el historial anterior y devuelve null si no hay nada reproducible.
 */
export function buildRadioContinuation(
  queue: Track[],
  queueIndex: number,
  radioTracks: Track[],
  seedKey: string,
  contextPrefix: "radio" | "videoradio" = "radio",
): RadioContinuation | null {
  const head = queue.slice(0, Math.min(queue.length, Math.max(0, queueIndex + 1)));
  if (head.length === 0) return null;

  const seen = new Set(head.map((track) => track.videoId ? `video:${track.videoId}` : track.key));
  const additions = radioTracks.filter((track) => {
    const key = track.videoId ? `video:${track.videoId}` : track.key;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (additions.length === 0) return null;

  return {
    queue: [...head, ...additions],
    queueIndex: head.length,
    contextId: `${contextPrefix}:${seedKey}`,
  };
}
