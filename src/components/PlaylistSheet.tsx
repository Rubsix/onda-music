"use client";

/**
 * Menú de la playlist estilo Spotify: hoja inferior que se abre con el «⋮» de
 * la cabecera. Reúne las acciones que ONDA ya tiene para playlists: compartir,
 * descargar, agregar canciones, editar nombre y datos, invitar colaboradores,
 * sincronizar/actualizar con Spotify y eliminar.
 */

import { createPortal } from "react-dom";
import { useEffect } from "react";
import {
  CirclePlus,
  CloudUpload,
  Download,
  Gamepad2,
  Link2,
  Pencil,
  RefreshCw,
  Share2,
  Trash2,
  UserX,
} from "lucide-react";
import { useAndroidBack } from "@/hooks/useAndroidBack";
import { isAndroid, Onda } from "@/lib/native";
import { toast } from "@/lib/toast";
import { Cover } from "@/components/ui";

export interface PlaylistSheetAction {
  id: "download" | "add" | "edit" | "invite" | "sync" | "refresh" | "taste" | "snake" | "delete";
  label: string;
  run: () => void;
}

export function sharePlaylist(name: string, spotifyId: string | null) {
  const url = spotifyId ? `https://open.spotify.com/playlist/${spotifyId}` : "";
  const text = `Playlist «${name}»`;
  if (isAndroid()) {
    void Onda.share({ title: name, text, url }).catch(() => undefined);
    return;
  }
  if (typeof navigator.share === "function") {
    void navigator.share({ title: name, text, url: url || window.location.href }).catch(() => undefined);
    return;
  }
  void navigator.clipboard
    ?.writeText(url ? `${text} · ${url}` : text)
    .then(() => toast("Enlace copiado para compartir"))
    .catch(() => toast("No se pudo compartir la playlist"));
}

const ICONS: Record<PlaylistSheetAction["id"], typeof Download> = {
  download: Download,
  add: CirclePlus,
  edit: Pencil,
  invite: Link2,
  sync: CloudUpload,
  refresh: RefreshCw,
  taste: UserX,
  snake: Gamepad2,
  delete: Trash2,
};

export default function PlaylistSheet({
  name,
  owner,
  image,
  spotifyId,
  kind,
  actions,
  onClose,
}: {
  name: string;
  owner: string;
  image: string | null;
  /** Id en Spotify para el enlace de compartir (null = solo local, sin enlace). */
  spotifyId: string | null;
  kind: string;
  actions: PlaylistSheetAction[];
  onClose: () => void;
}) {
  useAndroidBack(true, () => {
    onClose();
    return true;
  }, 90);

  // Bloquear el scroll del fondo mientras la hoja está abierta.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const row =
    "flex w-full items-center gap-4 px-5 py-3.5 text-left text-[15px] font-medium text-white transition-colors hover:bg-white/[0.06] active:bg-white/10";
  const icon = "h-5 w-5 shrink-0 text-white/70";

  const close = (after?: () => void) => {
    onClose();
    after?.();
  };

  return createPortal(
    <div className="fixed inset-0 z-[110]" role="dialog" aria-label={`Opciones de la playlist ${name}`}>
      <button
        type="button"
        aria-label="Cerrar menú"
        onClick={onClose}
        className="absolute inset-0 h-full w-full cursor-default bg-black/60 backdrop-blur-[2px] animate-[fade-in_.2s_ease-out]"
      />
      <div className="absolute inset-x-0 bottom-0 mx-auto flex max-h-[82dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl border-t border-white/10 bg-[#1f1f1f] shadow-[0_-24px_80px_rgba(0,0,0,0.8)] animate-[sheet-up_.26s_cubic-bezier(0.22,0.68,0.36,1)]">
        <div className="flex justify-center pb-1 pt-2.5">
          <span className="h-1 w-10 rounded-full bg-white/25" />
        </div>

        {/* Cabecera con la playlist */}
        <div className="flex items-center gap-3 border-b border-white/10 px-5 pb-3.5 pt-1.5">
          <Cover src={image} alt={name} className="h-12 w-12 shrink-0" rounded="rounded-md" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[15px] font-bold text-white">{name}</p>
            <p className="truncate text-[13px] text-sub">
              de {owner} · {kind}
            </p>
          </div>
        </div>

        {/* Opciones */}
        <div className="overflow-y-auto overscroll-contain pb-[max(env(safe-area-inset-bottom),1rem)] pt-1.5">
          <button type="button" className={row} onClick={() => close(() => sharePlaylist(name, spotifyId))}>
            <Share2 className={icon} /> Compartir
          </button>
          {actions.map((action) => {
            const Icon = ICONS[action.id];
            return (
              <button
                key={action.id}
                type="button"
                className={`${row}${action.id === "delete" ? " text-red-300" : ""}`}
                onClick={() => close(action.run)}
              >
                <Icon className={icon} /> {action.label}
              </button>
            );
          })}
        </div>
      </div>
    </div>,
    document.body,
  );
}
