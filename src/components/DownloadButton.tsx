"use client";

import { Check, Download, Loader2 } from "lucide-react";
import { useState } from "react";
import { queueDownloads, useDownloads } from "@/lib/downloads";
import { useOfflineIndex } from "@/lib/offline";
import { usePlayer } from "@/hooks/player";
import type { DownloadPlaylist } from "@/lib/download-collections";
import type { Track } from "@/lib/types";

/** Canciones, álbumes, playlists y me gusta: una misma cola independiente del audio. */
export function DownloadButton({ tracks, compact = false, playlist, disabled = false }: { tracks: Track[]; compact?: boolean; playlist?: DownloadPlaylist; disabled?: boolean }) {
  const player = usePlayer();
  const saved = useOfflineIndex();
  const jobs = useDownloads();
  const [adding, setAdding] = useState(false);
  const keys = new Set(tracks.map((track) => track.key));
  const complete = tracks.length > 0 && [...keys].every((key) => {
    const entry = saved.find((candidate) => candidate.key === key);
    return Boolean(entry && (!playlist || entry.playlists?.some((item) => item.id === playlist.id)));
  });
  const count = jobs.filter((job) => keys.has(job.key) && ["queued", "resolving", "downloading"].includes(job.status)).length;
  const busy = adding || count > 0;
  return (
    <button
      type="button"
      disabled={adding || disabled || !tracks.length || complete}
      aria-label={complete ? "Ya descargadas" : disabled ? "Preparando la lista completa" : "Descargar para escuchar sin conexión"}
      title={complete ? "Ya están descargadas en este dispositivo" : disabled ? "Espera a que termine la carga de la lista." : "Descargar sin cambiar la reproducción"}
      onClick={(event) => {
        event.stopPropagation();
        setAdding(true);
        void queueDownloads(tracks, playlist).then((added) => {
          player.flash(added
            ? `${added} ${added === 1 ? "descarga añadida" : "descargas añadidas"}. Mira el progreso en Descargas.`
            : playlist ? `“${playlist.name}” ya está organizada en Descargas.` : "Ya descargadas o en la cola de descargas.");
        }).catch((error: unknown) => player.flash(error instanceof Error ? error.message : "No se pudo iniciar la descarga."))
          .finally(() => setAdding(false));
      }}
      className={`${compact ? "grid h-9 w-9 place-items-center rounded-full" : "inline-flex items-center gap-2 rounded-full border border-white/20 px-3.5 py-2 text-xs font-bold"} ${complete ? "text-green" : "text-white hover:bg-white/10"} disabled:cursor-default`}
    >
      {complete ? <Check className="h-4 w-4" /> : busy || disabled ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
      {!compact && (complete ? "Descargadas" : disabled ? "Preparando…" : count ? `Descargando (${count})` : "Descargar")}
    </button>
  );
}
