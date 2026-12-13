"use client";
import { apiFetch } from "@/lib/backend";
import type { Track } from "@/lib/types";
import { getDownloadQuality, type DownloadQuality } from "@/lib/download-quality";

export interface AudioSource { videoId: string; url: string; mime: string }
export function isAudioMime(mime: string): boolean {
  return /^(audio\/|video\/(mp4|webm)(;|$)|application\/ogg)/i.test(mime);
}
export function validateAudioUrl(raw: string): string {
  const url = new URL(raw);
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("El proveedor no devolvió un archivo HTTPS válido.");
  return url.toString();
}

/** Descargas independientes de la reproducción: no cambian la canción ni la cola. */
export async function resolveDownloadSource(
  track: Track,
  signal?: AbortSignal,
  quality: DownloadQuality = getDownloadQuality(),
): Promise<AudioSource> {
  let videoId = track.videoId;
  if (!videoId) {
    const params = new URLSearchParams({ t: track.title, a: track.artists[0]?.name ?? "", al: track.album?.name ?? "", d: String(track.durationMs) });
    const response = await apiFetch(`/api/yt/resolve?${params}`, { signal });
    if (!response.ok) throw new Error("No encontramos un audio equivalente para esta canción.");
    videoId = ((await response.json()) as { videoId?: string }).videoId;
  }
  if (!videoId || !/^[\w-]{11}$/.test(videoId)) throw new Error("No encontramos un audio descargable.");
  const id = videoId;
  const resolve = async (route: string): Promise<AudioSource> => {
    const params = new URLSearchParams({ videoId: id, fresh: "1", quality });
    const response = await apiFetch(`/api/yt/${route}?${params}`, { signal });
    if (!response.ok) throw new Error("El proveedor no permite descargar este audio ahora. Inténtalo más tarde.");
    const data = await response.json() as { url?: string; mime?: string };
    if (!data.url || !data.mime || !isAudioMime(data.mime)) throw new Error("El proveedor no devolvió un archivo de audio.");
    return { videoId: id, url: validateAudioUrl(data.url), mime: data.mime.split(";")[0] };
  };
  try { return await resolve("audio"); } catch (error) {
    if (signal?.aborted) throw error;
    return resolve("stream");
  }
}
