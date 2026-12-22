"use client";

/**
 * Hoja «Nombre y datos» de una playlist (como en Spotify): Cancelar / Guardar
 * arriba, portada con lápiz para cambiarla (solo en las de ONDA), nombre,
 * descripción y, al final, «Eliminar playlist».
 */

import { Loader2, Pencil, Trash2 } from "lucide-react";
import { createPortal } from "react-dom";
import { useAndroidBack } from "@/hooks/useAndroidBack";
import { Cover } from "@/components/ui";

export default function PlaylistDetailsSheet({
  name,
  description,
  onNameChange,
  onDescriptionChange,
  image,
  onPickCover,
  onRemoveCover,
  saving,
  error,
  note,
  onSave,
  onCancel,
  onDelete,
}: {
  name: string;
  description: string;
  onNameChange: (value: string) => void;
  onDescriptionChange: (value: string) => void;
  image: string | null;
  /** Solo las playlists de ONDA pueden cambiar la portada aquí. */
  onPickCover?: (file: File) => void;
  /** Quitar la portada propia (vuelve la de la primera canción). */
  onRemoveCover?: () => void;
  saving: boolean;
  error: string | null;
  note?: string;
  onSave: () => void;
  onCancel: () => void;
  onDelete?: () => void;
}) {
  useAndroidBack(true, () => { onCancel(); return true; }, 96);
  const canSave = name.trim().length > 0 && !saving;
  return createPortal(
    <div className="fixed inset-0 z-[116]" role="dialog" aria-modal="true" aria-label="Nombre y datos">
      <button type="button" aria-label="Cerrar" onClick={onCancel} className="absolute inset-0 h-full w-full bg-black/60" />
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (canSave) onSave();
        }}
        className="absolute inset-x-0 bottom-0 mx-auto flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl border-t border-white/10 bg-[#1f1f1f] animate-[sheet-up_.26s_cubic-bezier(0.22,0.68,0.36,1)]"
      >
        <div className="flex items-center gap-2 border-b border-white/10 px-3 py-3">
          <button type="button" onClick={onCancel} className="rounded-full px-3 py-2 text-sm font-semibold text-white/80 hover:text-white">
            Cancelar
          </button>
          <p className="min-w-0 flex-1 truncate text-center text-base font-extrabold">Nombre y datos</p>
          <button
            type="submit"
            disabled={!canSave}
            className="inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-sm font-extrabold text-green hover:text-green-hi disabled:opacity-40"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            Guardar
          </button>
        </div>
        <div className="overflow-y-auto px-5 pb-[max(env(safe-area-inset-bottom),1.25rem)] pt-5">
          <div className="mb-5 flex flex-col items-center gap-2">
            <div className="relative">
              <Cover src={image} alt={name || "Portada"} className="h-36 w-36 shadow-[0_12px_40px_rgba(0,0,0,0.55)]" rounded="rounded-md" size={640} />
              {onPickCover && (
                <label
                  className="absolute -bottom-2 -right-2 grid h-10 w-10 cursor-pointer place-items-center rounded-full bg-white text-black shadow-lg transition-transform hover:scale-105"
                  title="Cambiar portada"
                >
                  <Pencil className="h-4.5 w-4.5" />
                  <span className="sr-only">Cambiar portada</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.target.value = "";
                      if (file) onPickCover(file);
                    }}
                  />
                </label>
              )}
            </div>
            {onRemoveCover && (
              <button type="button" onClick={onRemoveCover} className="mt-1 rounded-full px-3 py-1 text-xs font-semibold text-sub hover:text-white">
                Quitar portada propia
              </button>
            )}
          </div>

          <label className="mb-4 block">
            <span className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-sub">Nombre</span>
            <input
              autoFocus
              value={name}
              onChange={(event) => onNameChange(event.target.value)}
              placeholder="Nombre de la playlist"
              maxLength={100}
              className="h-12 w-full rounded-lg border border-white/15 bg-black/30 px-3 text-lg font-bold text-white outline-none focus:border-green"
            />
          </label>
          <label className="mb-4 block">
            <span className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-sub">Descripción</span>
            <textarea
              value={description}
              onChange={(event) => onDescriptionChange(event.target.value)}
              placeholder="Agrega una descripción opcional"
              maxLength={300}
              rows={3}
              className="w-full resize-none rounded-lg border border-white/15 bg-black/30 px-3 py-2.5 text-sm text-white outline-none focus:border-green"
            />
          </label>
          {note && <p className="mb-4 text-xs leading-relaxed text-sub">{note}</p>}
          {error && <p className="mb-4 rounded-lg border border-red-400/30 bg-red-500/10 px-3 py-2 text-xs font-medium text-red-200">{error}</p>}

          {onDelete && (
            <button
              type="button"
              onClick={onDelete}
              className="mt-2 flex w-full items-center gap-3 rounded-xl px-1 py-3 text-left text-[15px] font-semibold text-red-300 transition-colors hover:text-red-200"
            >
              <Trash2 className="h-5 w-5" />
              Eliminar playlist
            </button>
          )}
        </div>
      </form>
    </div>,
    document.body,
  );
}
