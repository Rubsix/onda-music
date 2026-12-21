"use client";

/**
 * «Agregar a playlist» para varias canciones a la vez (modo Seleccionar de
 * playlists y Tus me gusta). Hoja inferior con las playlists de ONDA, las de
 * Spotify de la cuenta y «Nueva playlist». Las canciones de YouTube solo
 * pueden ir a playlists que viven solo en ONDA.
 */

import { Check, Loader2, Plus, X } from "lucide-react";
import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import useSWR from "swr";
import { useAndroidBack } from "@/hooks/useAndroidBack";
import { useLocalPlaylists } from "@/hooks/useLocalPlaylists";
import { sp, spAllFast } from "@/lib/api";
import { useClientSession } from "@/lib/session-client";
import { toast } from "@/lib/toast";
import { pickImage, type SpPlaylist, type Track } from "@/lib/types";
import { isYouTubeOnlyTrack } from "@/lib/youtube-search";
import { Cover } from "@/components/ui";

const plural = (n: number) => (n === 1 ? "1 canción" : `${n} canciones`);

export default function AddTracksSheet({
  tracks,
  onClose,
  onDone,
  excludePlaylistId,
}: {
  tracks: Track[];
  onClose: () => void;
  /** Se llama tras agregar (por ejemplo, para salir del modo selección). */
  onDone?: () => void;
  /** La playlist que se está viendo no aparece como destino. */
  excludePlaylistId?: string;
}) {
  useAndroidBack(true, () => { onClose(); return true; }, 97);
  const { playlists, createPlaylist, addTracksToPlaylist } = useLocalPlaylists();
  const session = useClientSession();
  const sessionKey = session?.userId ?? session?.mode ?? "srv";
  const youtubeOnly = useMemo(() => tracks.filter(isYouTubeOnlyTrack), [tracks]);
  const spotifyTracks = useMemo(() => tracks.filter((t) => t.uri?.startsWith("spotify:track:")), [tracks]);
  const onlyYouTube = youtubeOnly.length === tracks.length;
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newTitle, setNewTitle] = useState("");

  const local = playlists.filter((pl) => !pl.managed && pl.id !== excludePlaylistId);
  const linkedIds = new Set(playlists.map((pl) => pl.spotifyId).filter(Boolean));
  const { data: remote = [], isLoading: remoteLoading } = useSWR<SpPlaylist[]>(
    onlyYouTube ? null : `playlist-picker:${sessionKey}:0`,
    () => spAllFast<SpPlaylist>("me/playlists?limit=100", 500),
    { revalidateOnFocus: false, revalidateIfStale: false, shouldRetryOnError: false, dedupingInterval: 60_000 },
  );
  const remoteTargets = remote.filter((pl) => !linkedIds.has(pl.id) && pl.id !== excludePlaylistId);

  const finish = (message: string) => {
    toast(message);
    onDone?.();
    onClose();
  };

  const addToLocal = async (id: string, name: string, linked: boolean) => {
    const list = linked ? tracks.filter((t) => !isYouTubeOnlyTrack(t)) : tracks;
    if (list.length === 0) {
      setError("Las canciones de YouTube solo se pueden agregar a playlists que viven solo en ONDA.");
      return;
    }
    setBusy(id);
    setError(null);
    try {
      await addTracksToPlaylist(id, list);
      const skipped = tracks.length - list.length;
      finish(skipped
        ? `${plural(list.length)} en «${name}». ${skipped === 1 ? "La de YouTube no se pudo" : `Las ${skipped} de YouTube no se pudieron`} agregar a una playlist de Spotify.`
        : `${plural(list.length)} en «${name}»`);
    } catch (e) {
      setError((e as Error).message || "No se pudo agregar a esta playlist.");
    } finally {
      setBusy(null);
    }
  };

  const addToRemote = async (pl: SpPlaylist) => {
    if (session && session.mode !== "sp_dc" && session.mode !== "oauth") {
      setError("Esta conexión de perfil es de solo lectura. Conecta la sesión completa de Spotify para modificar playlists remotas.");
      return;
    }
    const uris = [...new Set(spotifyTracks.map((t) => t.uri as string))];
    if (uris.length === 0) {
      setError("Ninguna de estas canciones existe en Spotify.");
      return;
    }
    setBusy(pl.id);
    setError(null);
    try {
      for (let i = 0; i < uris.length; i += 100) {
        await sp(`playlists/${pl.id}/items`, { method: "POST", body: JSON.stringify({ uris: uris.slice(i, i + 100) }) });
      }
      const skipped = tracks.length - spotifyTracks.length;
      finish(skipped
        ? `${plural(uris.length)} en «${pl.name}». ${skipped === 1 ? "Una no existe" : `${skipped} no existen`} en Spotify.`
        : `${plural(uris.length)} en «${pl.name}»`);
    } catch (e) {
      setError(`Spotify rechazó el cambio: ${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  };

  const createAndAdd = async (event: React.FormEvent) => {
    event.preventDefault();
    const name = newTitle.trim();
    if (!name) return;
    setBusy("new");
    setError(null);
    try {
      const id = await createPlaylist(name, "", null, youtubeOnly.length ? { localOnly: true } : undefined);
      await addTracksToPlaylist(id, tracks);
      finish(`Playlist «${name}» creada con ${plural(tracks.length)}`);
    } catch (e) {
      setError((e as Error).message || "No se pudo crear la playlist.");
    } finally {
      setBusy(null);
    }
  };

  const row = (key: string, image: string | null, name: string, onClick: () => void) => (
    <li key={key}>
      <button
        type="button"
        disabled={busy !== null}
        onClick={onClick}
        className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors hover:bg-white/10 disabled:opacity-60"
      >
        <Cover src={image} alt={name} className="h-12 w-12 shrink-0" rounded="rounded-md" />
        <span className="min-w-0 flex-1 truncate text-[15px] font-semibold">{name}</span>
        {busy === key ? <Loader2 className="h-4 w-4 shrink-0 animate-spin text-sub" /> : null}
      </button>
    </li>
  );

  return createPortal(
    <div className="fixed inset-0 z-[117]" role="dialog" aria-modal="true" aria-label="Agregar a playlist">
      <button type="button" aria-label="Cerrar" onClick={onClose} className="absolute inset-0 h-full w-full bg-black/60" />
      <div className="absolute inset-x-0 bottom-0 mx-auto flex max-h-[85dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl border-t border-white/10 bg-[#1f1f1f] animate-[sheet-up_.26s_cubic-bezier(0.22,0.68,0.36,1)]">
        <div className="flex items-center gap-3 border-b border-white/10 px-5 py-4">
          <div className="min-w-0 flex-1">
            <p className="text-lg font-extrabold">Agregar a playlist</p>
            <p className="truncate text-sm text-sub">
              {tracks.length === 1 ? "1 canción seleccionada" : `${tracks.length} canciones seleccionadas`}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Cerrar" className="grid h-10 w-10 place-items-center rounded-full hover:bg-white/10">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="overflow-y-auto px-2 pb-[max(env(safe-area-inset-bottom),1rem)] pt-2">
          {error && (
            <p className="mx-3 mb-2 rounded-lg border border-amber-300/20 bg-amber-300/10 px-3 py-2 text-xs leading-relaxed text-amber-100">{error}</p>
          )}
          {youtubeOnly.length > 0 && !onlyYouTube && (
            <p className="mx-3 mb-2 rounded-lg bg-white/5 px-3 py-2 text-xs leading-relaxed text-sub">
              {youtubeOnly.length === 1 ? "Una es de YouTube" : `${youtubeOnly.length} son de YouTube`}: solo pueden ir a playlists que viven solo en ONDA.
            </p>
          )}
          {creating ? (
            <form onSubmit={(e) => void createAndAdd(e)} className="mx-3 mb-2 flex gap-2">
              <input
                autoFocus
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Nombre de la nueva playlist"
                aria-label="Nombre de la nueva playlist"
                className="h-11 min-w-0 flex-1 rounded-lg border border-white/20 bg-black/40 px-3 text-sm text-white outline-none focus:border-green"
              />
              <button type="submit" aria-label="Crear" disabled={!newTitle.trim() || busy !== null} className="rounded-full bg-green px-4 text-sm font-bold text-black disabled:opacity-50">
                {busy === "new" ? <Loader2 className="h-4 w-4 animate-spin" /> : "Crear"}
              </button>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => setCreating(true)}
              className="mx-1 mb-1 flex w-[calc(100%-0.5rem)] items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors hover:bg-white/10"
            >
              <span className="grid h-12 w-12 shrink-0 place-items-center rounded-md bg-white/10">
                <Plus className="h-6 w-6" />
              </span>
              <span className="text-[15px] font-bold">Nueva playlist</span>
            </button>
          )}
          {local.length > 0 && (
            <>
              <p className="px-4 pb-1 pt-3 text-xs font-bold uppercase tracking-wider text-sub">Playlists de ONDA</p>
              <ul>
                {local.map((pl) =>
                  row(pl.id, pl.image, pl.name, () => void addToLocal(pl.id, pl.name, Boolean(pl.spotifyId || pl.id.startsWith("spotify:playlist:")))),
                )}
              </ul>
            </>
          )}
          {!onlyYouTube && remoteTargets.length > 0 && (
            <>
              <p className="px-4 pb-1 pt-3 text-xs font-bold uppercase tracking-wider text-sub">Playlists de Spotify</p>
              <ul>{remoteTargets.map((pl) => row(pl.id, pickImage(pl.images, "sm"), pl.name, () => void addToRemote(pl)))}</ul>
            </>
          )}
          {!onlyYouTube && remoteLoading && (
            <p className="flex items-center gap-2 px-4 py-3 text-xs text-sub"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Cargando tus playlists de Spotify…</p>
          )}
          {local.length === 0 && remoteTargets.length === 0 && !remoteLoading && (
            <p className="flex items-center gap-2 px-4 py-3 text-xs text-sub"><Check className="h-3.5 w-3.5" /> Crea una playlist nueva con el botón de arriba.</p>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
