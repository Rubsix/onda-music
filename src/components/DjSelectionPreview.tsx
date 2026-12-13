"use client";

import { ListMusic, Play, Plus, RotateCw, Undo2, X } from "lucide-react";
import { Cover } from "@/components/ui";
import { dominantArtist, DJ_REFINEMENTS, type DjRefinementId } from "@/lib/dj-session";
import type { Track } from "@/lib/types";

export interface DjPreviewSelection {
  tracks: Track[];
  title: string;
  contextId: string;
  prompt?: string;
  themeId?: string;
}

/** Vista previa de una selección de DJ Livi: reproducir, encolar, ajustar o descartar. */
export function DjSelectionPreview({
  selection,
  busy = false,
  undoAvailable,
  onRemove,
  onReplace,
  onEnqueue,
  onRegenerate,
  onDiscard,
  onUndo,
  onRefine,
}: {
  selection: DjPreviewSelection;
  busy?: boolean;
  undoAvailable: boolean;
  onRemove: (index: number) => void;
  onReplace: () => void;
  onEnqueue: () => void;
  onRegenerate: () => void;
  onDiscard: () => void;
  onUndo: () => void;
  /** Ajustar la selección («más tranquilo», «más de X»…) sin reescribir la petición. */
  onRefine?: (refinement: DjRefinementId, artist?: string) => void;
}) {
  const topArtist = dominantArtist(selection.tracks);
  return (
    <section className="mt-4 rounded-2xl border border-cyan-300/25 bg-cyan-400/[0.06] p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-cyan-200">
            <ListMusic className="h-4 w-4" /> Vista previa · {selection.tracks.length} canciones
          </p>
          <h3 className="mt-1 text-sm font-extrabold text-white">{selection.title}</h3>
          <p className="mt-1 text-[11px] text-sub">Tu cola actual no cambia hasta que elijas una acción.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy || selection.tracks.length === 0}
            title="Reproducir y sustituir cola"
            onClick={onReplace}
            className="inline-flex items-center gap-1.5 rounded-full bg-green px-3 py-2 text-xs font-extrabold text-black hover:bg-green-hi disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5 fill-current" /> Reproducir y sustituir cola
          </button>
          <button
            type="button"
            disabled={busy || selection.tracks.length === 0}
            title="Agregar a la cola"
            onClick={onEnqueue}
            className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/25 px-3 py-2 text-xs font-bold text-white hover:bg-white/10 disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" /> Agregar a la cola
          </button>
          <button
            type="button"
            disabled={busy}
            title="Regenerar selección"
            onClick={onRegenerate}
            className="inline-flex items-center gap-1.5 rounded-full border border-cyan-300/20 bg-cyan-400/10 px-3 py-2 text-xs font-bold text-cyan-100 hover:bg-cyan-400/20 disabled:opacity-50"
          >
            <RotateCw className="h-3.5 w-3.5" /> Regenerar selección
          </button>
          <button
            type="button"
            disabled={busy}
            title="Descartar"
            onClick={onDiscard}
            className="inline-flex items-center gap-1.5 rounded-full border border-white/10 px-3 py-2 text-xs font-bold text-sub hover:text-white disabled:opacity-50"
          >
            <X className="h-3.5 w-3.5" /> Descartar
          </button>
          {undoAvailable && (
            <button
              type="button"
              title="Deshacer cambio de cola"
              onClick={onUndo}
              className="inline-flex items-center gap-1.5 rounded-full border border-amber-200/20 bg-amber-200/10 px-3 py-2 text-xs font-bold text-amber-100 hover:bg-amber-200/20"
            >
              <Undo2 className="h-3.5 w-3.5" /> Deshacer cambio de cola
            </button>
          )}
        </div>
      </div>
      {onRefine && (
        <div className="mt-3 flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none]" aria-label="Ajustar la selección">
          <span className="shrink-0 self-center pr-1 text-[11px] font-bold uppercase tracking-wider text-cyan-200/80">Ajustar</span>
          {DJ_REFINEMENTS.map((item) => (
            <button
              key={item.id}
              type="button"
              disabled={busy}
              onClick={() => onRefine(item.id)}
              className="shrink-0 rounded-full border border-cyan-300/20 bg-black/20 px-3 py-1.5 text-[11px] font-bold text-cyan-50 hover:bg-cyan-400/15 disabled:opacity-50"
            >
              {item.label}
            </button>
          ))}
          {topArtist && (
            <button
              type="button"
              disabled={busy}
              onClick={() => onRefine("artist", topArtist)}
              className="shrink-0 rounded-full border border-cyan-300/20 bg-black/20 px-3 py-1.5 text-[11px] font-bold text-cyan-50 hover:bg-cyan-400/15 disabled:opacity-50"
            >
              Más de {topArtist}
            </button>
          )}
        </div>
      )}
      {selection.tracks.length === 0 ? (
        <p className="mt-3 rounded-xl bg-black/15 px-3 py-4 text-center text-xs text-sub">
          Quitaste todas las canciones. Puedes regenerar la selección o descartarla.
        </p>
      ) : (
        <ul className="mt-3 max-h-72 space-y-1 overflow-y-auto pr-1">
          {selection.tracks.map((track, index) => (
            <li key={`${track.key}-${index}`} className="flex items-center gap-2 rounded-xl bg-black/20 p-2">
              <Cover src={track.image} alt="" className="h-9 w-9 shrink-0" rounded="rounded-md" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-bold text-white">{track.title}</span>
                <span className="block truncate text-[11px] text-sub">
                  {track.artists.map((artist) => artist.name).join(", ")}
                </span>
              </span>
              <button
                type="button"
                disabled={busy}
                aria-label={`Quitar ${track.title} de la vista previa`}
                title="Quitar de la selección"
                onClick={() => onRemove(index)}
                className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-sub hover:bg-red-500/15 hover:text-red-300 disabled:opacity-50"
              >
                <X className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
