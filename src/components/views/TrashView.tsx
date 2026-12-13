"use client";

import { AlertTriangle, ExternalLink, RotateCcw, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTrash } from "@/hooks/useLocalPlaylists";
import { toast } from "@/lib/toast";
import type { View } from "@/lib/types";
import { Cover } from "@/components/ui";

/** Papelera de playlists: lo eliminado se conserva 30 días y se puede
    restaurar tal cual (incluido el vínculo con Spotify, si lo tenía). */
export default function TrashView({ navigate }: { navigate: (v: View) => void }) {
  const { trash, restoreFromTrash, emptyTrash } = useTrash();
  const [busyId, setBusyId] = useState<string | null>(null);

  const handleRestore = async (id: string, name: string) => {
    setBusyId(id);
    try {
      const ok = await restoreFromTrash(id);
      if (ok) {
        toast(`Playlist «${name}» restaurada`);
      } else {
        toast("No se pudo restaurar (ya no estaba en la papelera).");
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleEmpty = async () => {
    if (trash.length === 0) return;
    if (!confirm(`¿Vaciar la papelera? Se borrarán ${trash.length} playlists para siempre.`)) return;
    emptyTrash();
    toast("Papelera vaciada");
  };

  return (
    <div className="px-4 pt-2 md:px-6">
      <div className="mb-6 flex items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-3 text-3xl font-black tracking-tight">
            <span className="grid h-11 w-11 place-items-center rounded-full bg-white/10">
              <Trash2 className="h-6 w-6" />
            </span>
            Papelera
          </h1>
          <p className="mt-1 text-sm text-sub">
            Aquí se conservan 30 días las playlists que elimines. Después se borran para siempre.
          </p>
        </div>
        {trash.length > 0 && (
          <button
            type="button"
            onClick={() => void handleEmpty()}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-red-400/40 bg-red-500/10 px-3.5 py-2 text-xs font-bold text-red-200 transition-colors hover:bg-red-500/20"
          >
            <AlertTriangle className="h-3.5 w-3.5" />
            Vaciar papelera
          </button>
        )}
      </div>

      {trash.length === 0 ? (
        <div className="flex flex-col items-center gap-3 py-24 text-center">
          <span className="grid h-16 w-16 place-items-center rounded-full bg-white/5">
            <Trash2 className="h-7 w-7 text-dim" />
          </span>
          <p className="text-lg font-bold">La papelera está vacía</p>
          <p className="max-w-sm text-sm text-sub">
            Cuando elimines una playlist aparecerá aquí y podrás recuperarla hasta 30 días después.
          </p>
          <button
            type="button"
            onClick={() => navigate({ type: "home" })}
            className="mt-2 rounded-full bg-white px-5 py-2.5 text-sm font-extrabold text-black transition-transform hover:scale-105 active:scale-95"
          >
            Ir a Inicio
          </button>
        </div>
      ) : (
        <div className="space-y-2">
          {trash.map((t) => {
            const borraEl = new Date(Date.parse(t.deletedAt) + 30 * 24 * 3600 * 1000).toLocaleDateString(
              "es-CO",
              { day: "numeric", month: "long" },
            );
            const busy = busyId === t.id;
            return (
              <div
                key={t.id}
                className="flex items-center gap-3 rounded-xl border border-white/10 bg-card p-3 md:gap-4"
              >
                <Cover src={t.image} alt={t.name} className="h-14 w-14 shrink-0 md:h-16 md:w-16" rounded="rounded-lg" />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-bold text-white">{t.name}</p>
                  <p className="mt-0.5 truncate text-xs text-sub">
                    {t.trackCount === 0
                      ? "Sin canciones"
                      : `${t.trackCount} canción${t.trackCount > 1 ? "es" : ""}`}
                    {t.local.spotifyId ? " · vinculada a Spotify" : " · solo local"}
                  </p>
                  <p className="mt-0.5 text-[11px] font-semibold text-amber-200/80">
                    Se borra el {borraEl}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleRestore(t.id, t.name)}
                    title="Restaurar playlist"
                    className="inline-flex items-center gap-1.5 rounded-full bg-green px-3.5 py-2 text-xs font-extrabold text-black transition-transform hover:scale-105 active:scale-95 disabled:opacity-50"
                  >
                    <RotateCcw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />
                    {busy ? "Restaurando…" : "Restaurar"}
                  </button>
                  {t.local.spotifyId && (
                    <button
                      type="button"
                      onClick={() => navigate({ type: "playlist", id: t.local.spotifyId ?? t.id })}
                      title="Abrir la playlist original en Spotify (si sigue existiendo)"
                      className="inline-flex items-center gap-1.5 rounded-full border border-white/20 px-3.5 py-2 text-xs font-bold text-white transition-colors hover:border-white"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Ver en Spotify
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
