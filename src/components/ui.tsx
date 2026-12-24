"use client";

import { coverUrl, type CoverSize } from "@/lib/cover-url";
import { useVisiblePrefetch } from "@/lib/visible-prefetch";
import { isBlocked, useListeningControls } from "@/lib/listening-controls";
import {
  ArrowUpDown,
  Check,
  CheckCircle2,
  ChevronDown,
  Circle,
  Clock3,
  Dices,
  Disc3,
  Gift,
  GripVertical,
  Heart,
  Layers,
  Link2,
  ListPlus,
  Loader2,
  MinusCircle,
  Moon,
  MoreVertical,
  Music2,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Shuffle,
  Sparkles,
  Trash2,
  CirclePlus,
} from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import useSWR from "swr";
import { sp, spAllFast } from "@/lib/api";
import { useClientSession } from "@/lib/session-client";
import { pickImage, artistLine, type ShuffleMode, type SpPlaylist, type Track } from "@/lib/types";
import { primeVideoIds, usePlayer } from "@/hooks/player";
import { canLike, useLikes } from "@/hooks/useLikes";
import { getLocalPlaylistById, useLocalPlaylists } from "@/hooks/useLocalPlaylists";
import { isYouTubeOnlyTrack } from "@/lib/youtube-search";
import { useWebDesktop } from "@/lib/surface";
import { msToTime } from "@/lib/format";
import { toast } from "@/lib/toast";
import { openDedicate } from "@/components/DedicateModal";
import TrackSheet from "@/components/TrackSheet";
import { Reorder, useDragControls } from "framer-motion";
import { registerModeSource } from "@/lib/mode-sources";
import { OnlyOn } from "@/lib/channel";

/* ---------------------------------- EQ ---------------------------------- */
export function EqBars({ active, className = "" }: { active: boolean; className?: string }) {
  const bars = ["animate-eq1", "animate-eq2", "animate-eq3", "animate-eq4"];
  return (
    <span className={`flex h-3.5 items-end gap-[2.5px] ${className}`} aria-hidden>
      {bars.map((a, i) => (
        <span
          key={i}
          className={`h-full w-[2.5px] origin-bottom rounded-full bg-green ${active ? a : "scale-y-[0.22]"}`}
        />
      ))}
    </span>
  );
}

/* ------------------------------ Play button ------------------------------ */
export function PlayButton({
  onClick,
  playing = false,
  loading = false,
  className = "",
  label = "Reproducir",
}: {
  onClick: () => void;
  playing?: boolean;
  loading?: boolean;
  className?: string;
  label?: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={loading}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className={`grid place-items-center rounded-full bg-green text-black shadow-[0_8px_18px_rgba(0,0,0,0.4)] transition-all hover:scale-105 hover:bg-green-hi active:scale-90 ${className}`}
    >
      {loading ? (
        <Loader2 className="h-[42%] w-[42%] animate-spin" />
      ) : playing ? (
        <Pause className="h-[42%] w-[42%] fill-current" />
      ) : (
        <Play className="h-[42%] w-[42%] translate-x-[6%] fill-current" />
      )}
    </button>
  );
}

/* ------------------------------ Heart button ----------------------------- */
export function HeartBtn({
  liked,
  onToggle,
  size = 16,
  visible = false,
  className = "",
}: {
  liked: boolean;
  onToggle: () => void;
  size?: number;
  visible?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-label={liked ? "Quitar de Tus me gusta" : "Guardar en Tus me gusta"}
      title={liked ? "Quitar de Tus me gusta" : "Guardar en Tus me gusta"}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      className={`shrink-0 transition-all ${
        liked
          ? "text-green hover:scale-110"
          : `text-sub hover:text-white ${visible ? "" : "opacity-0 group-hover:opacity-100"}`
      } ${className}`}
    >
      <Heart style={{ width: size, height: size }} className={liked ? "fill-current" : ""} />
    </button>
  );
}

/* --------------------------- Add to Playlist Button ----------------------- */
/** Rect del ancla en coordenadas de viewport (para posicionar el panel). */
type AnchorRect = { top: number; bottom: number; left: number; right: number };

/**
 * Panel de "Añadir a playlist" como overlay INDEPENDIENTE: se porta a
 * document.body con position:fixed desde coordenadas de viewport, de modo que
 * ni el menu contextual ni un ancestro con transform/overflow (framer-motion)
 * lo recorten o desplacen. Se abre hacia el lado con mas espacio, se cierra
 * con clic fuera o Escape, y no propaga sus eventos para que el menu que lo
 * abrio se quede abierto (se pueden añadir varias playlists seguidas).
 */
export function AddToPlaylistPanel({
  track,
  anchor,
  onClose,
}: {
  track: Track;
  anchor: AnchorRect;
  onClose: () => void;
}) {
  const { playlists, createPlaylist, addTrackToPlaylist } = useLocalPlaylists();
  const youtubeOnlyTrack = isYouTubeOnlyTrack(track);
  const editablePlaylists = playlists.filter(
    (playlist) =>
      !playlist.managed &&
      (!youtubeOnlyTrack || (!playlist.spotifyId && !playlist.id.startsWith("spotify:playlist:"))),
  );
  const session = useClientSession();
  const sessionKey = session?.userId ?? session?.mode ?? "srv";
  // Nonce de reintentos: con revalidateIfStale:false un mutate() NO refresca
  // una cache fallida; un key nuevo obliga a SWR a re-pedir de verdad.
  const [fetchNonce, setFetchNonce] = useState(0);
  const { data: spotifyPlaylists = [], isLoading: remoteLoading, error: remoteError } = useSWR<SpPlaylist[]>(
    youtubeOnlyTrack ? null : `playlist-picker:${sessionKey}:${fetchNonce}`,
    () => spAllFast<SpPlaylist>("me/playlists?limit=100", 500),
    // revalidateIfStale:false evita volver a pedir la biblioteca cada vez que se
    // abre el panel; solo se refresca al crear una playlist nueva (via nonce).
    { revalidateOnFocus: false, revalidateIfStale: false, shouldRetryOnError: false, dedupingInterval: 60_000 },
  );
  const [creating, setCreating] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [addedMap, setAddedMap] = useState<Record<string, boolean>>({});
  const [menuError, setMenuError] = useState<string | null>(null);
  const [menuSuccess, setMenuSuccess] = useState<string | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  // Arriba o abajo: el lado con mas espacio; left limitado al viewport.
  const pos = useMemo(() => {
    const W = 288; // w-72
    const PAD = 8;
    const spaceAbove = anchor.top - PAD;
    const spaceBelow = window.innerHeight - anchor.bottom - PAD;
    const left = Math.max(PAD, Math.min(anchor.right - W, window.innerWidth - W - PAD));
    return spaceBelow > spaceAbove
      ? { left, top: anchor.bottom + PAD }
      : { left, bottom: window.innerHeight - anchor.top + PAD };
  }, [anchor]);

  const handleAddLocal = async (playlistId: string, playlistName: string) => {
    setMenuError(null);
    try {
      await addTrackToPlaylist(playlistId, track);
      setAddedMap((m) => ({ ...m, [playlistId]: true }));
      const pl = playlists.find((p) => p.id === playlistId);
      setMenuSuccess(
        youtubeOnlyTrack
          ? `Añadida a «${playlistName}» solo en ONDA`
          : pl?.spotifyId
            ? `Añadida a «${playlistName}» en ONDA y Spotify`
            : `Añadida a «${playlistName}» en este navegador`,
      );
    } catch (e) {
      setMenuError((e as Error).message || "No se pudo añadir a esta playlist.");
    }
  };

  const handleAddSpotify = async (pl: SpPlaylist) => {
    setMenuError(null);
    setMenuSuccess(null);
    if (youtubeOnlyTrack) {
      setMenuError("Las canciones de YouTube solo se pueden añadir a playlists locales de ONDA.");
      return;
    }
    if (session && session.mode !== "sp_dc" && session.mode !== "oauth") {
      setMenuError("Esta conexión de perfil es de solo lectura. Conecta la sesión completa de Spotify para modificar playlists remotas.");
      return;
    }
    if (!track.uri) {
      setMenuError("La pista no tiene una URI de Spotify que se pueda añadir.");
      return;
    }
    try {
      await sp(`playlists/${pl.id}/items`, {
        method: "POST",
        body: JSON.stringify({ uris: [track.uri] }),
      });
      setAddedMap((m) => ({ ...m, [`spotify:${pl.id}`]: true }));
      setMenuSuccess(`Añadida a «${pl.name}» en Spotify`);
    } catch (e) {
      setMenuError(`Spotify rechazó el cambio: ${(e as Error).message}`);
    }
  };

  const handleCreateAndAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    setMenuError(null);
    try {
      const id = await createPlaylist(
        newTitle.trim(),
        "",
        null,
        youtubeOnlyTrack ? { localOnly: true } : undefined,
      );
      await addTrackToPlaylist(id, track);
      const created = getLocalPlaylistById(id);
      setNewTitle("");
      setCreating(false);
      setAddedMap((m) => ({ ...m, [id]: true }));
      if (!youtubeOnlyTrack) setFetchNonce((n) => n + 1);
      setMenuSuccess(
        youtubeOnlyTrack
          ? "Playlist creada en ONDA y canción guardada solo localmente"
          : created?.spotifyId
            ? "Playlist creada y canción añadida en Spotify"
            : "Playlist creada en ONDA. Esta sesión de Spotify es de solo lectura.",
      );
    } catch (e) {
      setMenuError((e as Error).message || "No se pudo crear/sincronizar la playlist.");
    }
  };

  const linkedSpotifyIds = new Set(playlists.map((p) => p.spotifyId).filter(Boolean));
  const availableSpotifyPlaylists = youtubeOnlyTrack
    ? []
    : spotifyPlaylists.filter((p) => !linkedSpotifyIds.has(p.id));

  return createPortal(
    <div
      ref={boxRef}
      className="fixed z-[120] max-h-[calc(100dvh-16px)] w-72 overflow-y-auto rounded-xl border border-line bg-[#1f1f1f] p-2 text-left shadow-2xl"
      style={pos}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
    >
          <p className="truncate px-2.5 py-1 text-xs font-bold uppercase tracking-wider text-green">
            Añadir «{track.title}» a
          </p>
          {youtubeOnlyTrack && (
            <p className="mx-1.5 my-1 rounded-lg bg-white/5 px-2.5 py-2 text-[11px] leading-relaxed text-sub">
              Esta canción se guarda solo en ONDA; no se enviará ni sincronizará con Spotify.
            </p>
          )}
          {menuError && <p className="mx-1.5 my-1 rounded-lg border border-amber-300/20 bg-amber-300/10 px-2.5 py-2 text-[11px] leading-relaxed text-amber-100">{menuError}</p>}
          {menuSuccess && <p className="mx-1.5 my-1 rounded-lg bg-green/10 px-2.5 py-2 text-[11px] leading-relaxed text-green-hi">{menuSuccess}</p>}

          <div className="mt-1 max-h-56 space-y-0.5 overflow-y-auto">
            {editablePlaylists.length > 0 && (
              <>
                <p className="px-2.5 pb-1 pt-2 text-[11px] font-bold uppercase tracking-wider text-sub">
                  {youtubeOnlyTrack ? "Playlists locales de ONDA" : "Playlists de ONDA"}
                </p>
                {editablePlaylists.map((pl) => {
                  const has = pl.tracks.some((t) => t.key === track.key) || addedMap[pl.id];
                  return (
                    <button key={pl.id} type="button" onClick={() => void handleAddLocal(pl.id, pl.name)} className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-xs text-white hover:bg-white/10">
                      <Cover src={pl.image} alt={pl.name} className="h-9 w-9 shrink-0" rounded="rounded-md" />
                      <span className="min-w-0 flex-1 truncate text-left">{pl.name}</span>
                      {has && <Check className="h-3.5 w-3.5 shrink-0 text-green" />}
                    </button>
                  );
                })}
              </>
            )}
            {availableSpotifyPlaylists.length > 0 && (
              <>
                <p className="px-2.5 pb-1 pt-2 text-[11px] font-bold uppercase tracking-wider text-sub">Playlists de Spotify</p>
                {availableSpotifyPlaylists.map((pl) => (
                  <button key={pl.id} type="button" onClick={() => void handleAddSpotify(pl)} className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-xs text-white hover:bg-white/10">
                    <Cover src={pickImage(pl.images, "sm")} alt={pl.name} className="h-9 w-9 shrink-0" rounded="rounded-md" />
                    <span className="min-w-0 flex-1 truncate text-left">{pl.name}</span>
                    {addedMap[`spotify:${pl.id}`] && <Check className="h-3.5 w-3.5 shrink-0 text-green" />}
                  </button>
                ))}
              </>
            )}
            {remoteLoading && <p className="px-2.5 py-2 text-xs text-sub">Cargando playlists de Spotify…</p>}
            {remoteError && (
              <div className="mx-1.5 my-1 rounded-lg border border-amber-300/20 bg-amber-300/10 px-2.5 py-2">
                <p className="text-[11px] leading-relaxed text-amber-100">
                  No se pudieron cargar las playlists remotas de Spotify: {(remoteError as Error).message}
                </p>
                <button
                  type="button"
                  onClick={() => setFetchNonce((n) => n + 1)}
                  className="mt-1 text-[11px] font-bold text-amber-200 underline hover:text-white"
                >
                  Reintentar
                </button>
              </div>
            )}
            {!remoteLoading && !remoteError && editablePlaylists.length === 0 && spotifyPlaylists.length === 0 && (
              <p className="px-2.5 py-2 text-xs text-sub">
                {youtubeOnlyTrack
                  ? "No tienes playlists locales de ONDA todavía. Crea una abajo; esta canción no se añadirá a Spotify."
                  : "No hay playlists de Spotify para esta sesión. Crea una con el botón de abajo."}
              </p>
            )}
          </div>

          <div className="mt-2 border-t border-white/10 pt-2">
            {creating ? (
              <form onSubmit={(e) => void handleCreateAndAdd(e)} className="space-y-1.5">
                <input autoFocus value={newTitle} onChange={(e) => setNewTitle(e.target.value)} placeholder="Nombre de la nueva playlist…" aria-label="Nombre de la nueva playlist" className="h-8 w-full rounded-md border border-white/20 bg-black/60 px-2 text-xs text-white outline-none focus:border-green" />
                <div className="flex gap-1.5">
                  <button type="submit" className="flex-1 rounded-md bg-green py-1.5 text-xs font-bold text-black hover:bg-green-hi">
                    {youtubeOnlyTrack ? "Crear local y añadir" : "Crear y añadir"}
                  </button>
                  <button type="button" onClick={() => setCreating(false)} className="rounded-md border border-white/20 px-2 py-1 text-xs text-sub hover:text-white">Cancelar</button>
                </div>
              </form>
            ) : (
              <button type="button" onClick={() => setCreating(true)} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-semibold text-green hover:bg-white/10">
                <Plus className="h-3.5 w-3.5" />
                {youtubeOnlyTrack ? "Nueva playlist de ONDA y añadir" : "Nueva playlist y añadir"}
              </button>
            )}
          </div>
    </div>,
    document.body,
  );
}

/* ----------------------- Host del panel (capa estable) ----------------------
   El panel de "Añadir a playlist" NO puede ser hijo del menu contextual: el
   portal mueve el DOM a body pero NO el ciclo de vida de React, asi que si el
   menu se desmonta (scroll del viewport o de la lista, clic fuera, re-render
   de la vista) el panel moria con el. Un estado externo + un host unico en la
   raiz de la app lo mantienen vivo e independiente del menu que lo abrio. */
type PickerState = { track: Track; anchor: AnchorRect } | null;
let pickerState: PickerState = null;
const pickerListeners = new Set<() => void>();
function emitPicker() {
  pickerListeners.forEach((l) => l());
}
export function openPicker(track: Track, anchor: AnchorRect) {
  pickerState = { track, anchor };
  emitPicker();
}
export function closePicker() {
  pickerState = null;
  emitPicker();
}
function subscribePicker(l: () => void) {
  pickerListeners.add(l);
  return () => pickerListeners.delete(l);
}
function usePickerState(): PickerState {
  return useSyncExternalStore(subscribePicker, () => pickerState, () => null);
}
export function PickerHost() {
  const state = usePickerState();
  if (!state) return null;
  return <AddToPlaylistPanel track={state.track} anchor={state.anchor} onClose={closePicker} />;
}

export function AddToPlaylistBtn({
  track,
  visible = false,
  size = "sm",
}: {
  track: Track;
  visible?: boolean;
  size?: "sm" | "md";
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [anchor, setAnchor] = useState<AnchorRect | null>(null);
  const toggle = () => {
    if (anchor) {
      setAnchor(null);
      return;
    }
    const r = boxRef.current?.getBoundingClientRect();
    if (r) setAnchor({ top: r.top, bottom: r.bottom, left: r.left, right: r.right });
  };
  return (
    <div ref={boxRef} className="relative inline-flex items-center" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        title="Añadir a playlist"
        aria-label="Añadir a playlist"
        onClick={toggle}
        className={`transition-all hover:text-white ${size === "md" ? "grid h-8 w-8 place-items-center rounded-full border border-white/25 text-sub hover:border-white hover:scale-105" : "text-sub"} ${visible ? "opacity-100" : "opacity-0 group-hover:opacity-100"}`}
      >
        {size === "md" ? <Plus className="h-4 w-4" /> : <ListPlus className="h-4 w-4" />}
      </button>
      {anchor && <AddToPlaylistPanel track={track} anchor={anchor} onClose={() => setAnchor(null)} />}
    </div>
  );
}

/* --------------------------------- Cover --------------------------------- */
export function Cover({
  src,
  alt,
  className = "",
  rounded = "rounded-md",
  size = 300,
}: {
  src: string | null | undefined;
  alt: string;
  className?: string;
  rounded?: string;
  /** Resolución mínima pedida: 300 en listas y tarjetas, 640 en portadas grandes. */
  size?: CoverSize;
}) {
  const [loaded, setLoaded] = useState(false);
  src = coverUrl(src, size);
  if (!src) {
    return (
      <div className={`grid place-items-center bg-cardh text-sub ${rounded} ${className}`}>
        <Music2 className="h-1/3 w-1/3" />
      </div>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      key={src}
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      onLoad={() => setLoaded(true)}
      className={`object-cover transition-opacity duration-500 ${loaded ? "opacity-100" : "opacity-0"} ${rounded} ${className}`}
    />
  );
}

/* ------------------------------ Layout helpers ---------------------------- */
export function SectionHead({ title, action }: { title: string; action?: ReactNode }) {
  return (
    <div className="mb-4 flex items-end justify-between px-1">
      <h2 className="text-xl font-bold tracking-tight md:text-2xl">{title}</h2>
      {action}
    </div>
  );
}

/** Selector compacto de orden (playlists y "escuchado recientemente").
    El <select> nativo mantiene el menú del sistema (bien en móvil y en
    escritorio) y solo estiliza la superficie cerrada. */
export function SortSelect({
  value,
  onChange,
  options,
  ariaLabel = "Ordenar por",
}: {
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  ariaLabel?: string;
}) {
  return (
    <label
      className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-3 py-2 text-xs font-semibold text-sub"
      title={ariaLabel}
    >
      <ArrowUpDown className="h-3.5 w-3.5" />
      <span className="hidden md:inline">Ordenar:</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={ariaLabel}
        className="cursor-pointer bg-transparent font-semibold text-white outline-none [&>option]:bg-[#232323] [&>option]:text-white"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Criterios de orden visual para tablas de canciones (playlists, me
    gusta). NO modifican el orden real del catálogo. */
export type TrackSortBy =
  | "original"
  | "title-asc"
  | "title-desc"
  | "artist-asc"
  | "artist-desc"
  | "duration-asc"
  | "duration-desc"
  | "album-asc"
  | "album-desc"
  | "date-desc"
  | "date-asc";

export function trackSortOptions(withDates: boolean): { value: TrackSortBy; label: string }[] {
  const base: { value: TrackSortBy; label: string }[] = [
    { value: "original", label: "Original" },
    { value: "title-asc", label: "Título A-Z" },
    { value: "title-desc", label: "Título Z-A" },
    { value: "artist-asc", label: "Artista A-Z" },
    { value: "artist-desc", label: "Artista Z-A" },
    { value: "album-asc", label: "Álbum A-Z" },
    { value: "album-desc", label: "Álbum Z-A" },
    { value: "duration-asc", label: "Duración ↑" },
    { value: "duration-desc", label: "Duración ↓" },
  ];
  if (!withDates) return base;
  return [
    ...base,
    { value: "date-desc", label: "Añadidas recientemente" },
    { value: "date-asc", label: "Añadidas antes" },
  ];
}

/** Ordena (copia) la lista según el criterio. `dateOf` da la fecha de
    añadido en ms (si no existe, 0). */
export function sortTracks(
  list: Track[],
  sortBy: TrackSortBy,
  dateOf?: (t: Track) => number,
): Track[] {
  if (sortBy === "original") return list;
  const l = [...list];
  const d = (t: Track) => (dateOf ? dateOf(t) : 0);
  const cmpTitle = (a: Track, b: Track) => a.title.localeCompare(b.title, "es", { sensitivity: "base" });
  const cmpArtist = (a: Track, b: Track) =>
    artistLine(a).localeCompare(artistLine(b), "es", { sensitivity: "base" });
  // Álbum y, dentro de cada álbum, título (las canciones sin álbum van al final).
  const cmpAlbum = (a: Track, b: Track) => {
    const x = a.album?.name ?? "";
    const y = b.album?.name ?? "";
    if (!x !== !y) return x ? -1 : 1;
    return x.localeCompare(y, "es", { sensitivity: "base" }) || cmpTitle(a, b);
  };
  switch (sortBy) {
    case "title-asc":
      l.sort(cmpTitle);
      break;
    case "title-desc":
      l.sort((a, b) => cmpTitle(b, a));
      break;
    case "artist-asc":
      l.sort(cmpArtist);
      break;
    case "artist-desc":
      l.sort((a, b) => cmpArtist(b, a));
      break;
    case "album-asc":
      l.sort(cmpAlbum);
      break;
    case "album-desc":
      l.sort((a, b) => cmpAlbum(b, a));
      break;
    case "duration-asc":
      l.sort((a, b) => (a.durationMs || 0) - (b.durationMs || 0));
      break;
    case "duration-desc":
      l.sort((a, b) => (b.durationMs || 0) - (a.durationMs || 0));
      break;
    case "date-desc":
      l.sort((a, b) => d(b) - d(a));
      break;
    case "date-asc":
      l.sort((a, b) => d(a) - d(b));
      break;
  }
  return l;
}

const CARD_MIN_WIDTH = 160;
const CARD_GAP = 8;

export function CardGrid({ children }: { children: ReactNode }) {
  const webDesktop = useWebDesktop();
  if (!webDesktop) {
    return <div className="stagger grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-2">{children}</div>;
  }
  return <WebShelfGrid>{children}</WebShelfGrid>;
}

/** Web de escritorio: un estante de una sola fila con «Mostrar todo», como Spotify web. */
function WebShelfGrid({ children }: { children: ReactNode }) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const ref = useRef<HTMLDivElement | null>(null);
  const [columns, setColumns] = useState(0);
  const [headHasAction, setHeadHasAction] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const count = Array.isArray(children) ? children.flat().filter(Boolean).length : children ? 1 : 0;

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const measure = () => setColumns(Math.max(1, Math.floor((node.clientWidth + CARD_GAP) / (CARD_MIN_WIDTH + CARD_GAP))));
    measure();
    // Si el título de la sección ya tiene un botón a la derecha, el «Mostrar todo» va debajo.
    setHeadHasAction((wrapperRef.current?.previousElementSibling?.children.length ?? 0) > 1);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const overflowing = columns > 0 && count > columns;
  const toggle = overflowing ? (
    <button
      type="button"
      onClick={() => setExpanded((value) => !value)}
      className={`text-sm font-bold text-sub transition-colors hover:text-white hover:underline ${headHasAction ? "mt-2 block w-full px-1 text-right" : "absolute -top-11 right-1"}`}
    >
      {expanded ? "Mostrar menos" : "Mostrar todo"}
    </button>
  ) : null;
  return (
    <div ref={wrapperRef} className="relative">
      {!headHasAction && toggle}
      <div
        ref={ref}
        data-web-shelf={expanded ? "expanded" : "row"}
        className="stagger grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-2"
        style={expanded ? undefined : { gridTemplateRows: "auto", gridAutoRows: 0, rowGap: 0, overflow: "hidden" }}
      >
        {children}
      </div>
      {headHasAction && toggle}
    </div>
  );
}

export function Chip({
  active = false,
  onClick,
  children,
}: {
  active?: boolean;
  onClick?: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`whitespace-nowrap rounded-full px-3.5 py-1.5 text-sm font-medium transition-all active:scale-95 ${
        active ? "bg-white text-black" : "bg-white/10 text-white hover:bg-white/20"
      }`}
    >
      {children}
    </button>
  );
}


/* ------------------------- Menú contextual (clic derecho) ------------------------- */
export function TrackMenu({
  track,
  x,
  y,
  onClose,
  onPlay,
  onOpenAlbum,
  onOpenArtist,
  onRemove,
}: {
  track: Track;
  x: number;
  y: number;
  onClose: () => void;
  onPlay?: () => void;
  onOpenAlbum?: (id: string) => void;
  onOpenArtist?: (id: string) => void;
  onRemove?: () => void;
}) {
  const player = usePlayer();
  const { likedOf, toggle } = useLikes([track]);
  const firstArtist = track.artists.find((a) => a.id);
  const item =
    "flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-white hover:bg-white/10";

  // Portaleado a body: los ancestros de la vista (motion.div con transform de
  // framer-motion) cambian el contenente del position:fixed y desplazan el
  // menu respecto al cursor; desde body las coordenadas son del viewport.
  return createPortal(
    <div
      className="fixed z-[100] w-64 rounded-xl border border-white/10 bg-[#282828] p-1.5 text-left shadow-[0_18px_50px_rgba(0,0,0,0.65)]"
      style={{ left: x, top: y }}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <p className="truncate px-3 py-2 text-[11px] font-bold uppercase tracking-wider text-green">
        {track.title}
      </p>
      <button
        type="button"
        onClick={() => {
          if (onPlay) onPlay();
          else player.play([track], 0);
          onClose();
        }}
        className={item}
      >
        <Play className="h-4 w-4 fill-current" /> Reproducir ahora
      </button>
      <button
        type="button"
        onClick={() => {
          player.addToQueue(track);
          onClose();
        }}
        className={item}
      >
        <ListPlus className="h-4 w-4" /> Reproducir a continuación
      </button>
      <div className="my-1 h-px bg-white/10" />
      {track.spotifyId && (
        <button
          type="button"
          onClick={async () => {
            const url = `https://open.spotify.com/track/${track.spotifyId}`;
            try {
              await navigator.clipboard.writeText(url);
              toast("Enlace de Spotify copiado");
            } catch {
              toast("No se pudo copiar el enlace");
            }
            onClose();
          }}
          className={item}
        >
          <Link2 className="h-4 w-4" /> Copiar enlace
        </button>
      )}
      <button
        type="button"
        onClick={(e) => {
          // El panel vive en <PickerHost> (raiz de la app), no dentro del
          // menu: un scroll, un clic fuera o un re-render del menu ya no lo
          // pueden cerrar. El menu se queda abierto para multi-add.
          const r = e.currentTarget.getBoundingClientRect();
          openPicker(track, { top: r.top, bottom: r.bottom, left: r.left, right: r.right });
        }}
        className={item}
      >
        <ListPlus className="h-4 w-4" /> Añadir a playlist
      </button>
      {(track.spotifyId || track.videoId) && (
        <button
          type="button"
          onClick={() => {
            openDedicate(track);
            onClose();
          }}
          className={item}
          title="Crear una dedicatoria con YouTube, un audio subido o un enlace directo"
        >
          <Gift className="h-4 w-4" /> Dedicar esta canción
        </button>
      )}
      {track.album?.id && onOpenAlbum && (
        <button
          type="button"
          onClick={() => {
            onOpenAlbum(track.album!.id!);
            onClose();
          }}
          className={item}
        >
          <Music2 className="h-4 w-4" /> Ver álbum
        </button>
      )}
      {firstArtist?.id && onOpenArtist && (
        <button
          type="button"
          onClick={() => {
            onOpenArtist(firstArtist.id!);
            onClose();
          }}
          className={item}
        >
          <Disc3 className="h-4 w-4" /> Ver artista
        </button>
      )}
      {canLike(track) && (
        <button
          type="button"
          onClick={() => {
            void toggle(track);
            onClose();
          }}
          className={item}
        >
          <Heart className={`h-4 w-4 ${likedOf(track) ? "fill-green text-green" : ""}`} />
          {likedOf(track) ? "Quitar de Tus me gusta" : "Guardar en Tus me gusta"}
        </button>
      )}
      {onRemove && (
        <>
          <div className="my-1 h-px bg-white/10" />
          <button
            type="button"
            onClick={() => {
              onRemove();
              onClose();
            }}
            className={`${item} text-red-400 hover:text-red-300`}
          >
            <Trash2 className="h-4 w-4" /> Quitar de esta playlist
          </button>
        </>
      )}
    </div>,
    document.body,
  );
}

/* ------------------------------- Entity card ------------------------------ */
export function EntityCard({
  image,
  title,
  subtitle,
  round = false,
  onOpen,
  onPlay,
  playing = false,
  loading = false,
  badge,
  track,
  onOpenAlbum,
  onOpenArtist,
}: {
  image: string | null;
  title: string;
  subtitle: string;
  round?: boolean;
  onOpen?: () => void;
  onPlay?: () => void;
  playing?: boolean;
  loading?: boolean;
  badge?: ReactNode;
  /** Si la tarjeta representa una canción, habilita el menú de clic derecho. */
  track?: Track;
  onOpenAlbum?: (id: string) => void;
  onOpenArtist?: (id: string) => void;
}) {
  const player = usePlayer();
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    document.addEventListener("click", close);
    window.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("click", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [menu]);

  return (
    <div
      role={onOpen ? "button" : undefined}
      tabIndex={onOpen ? 0 : undefined}
      onClick={onOpen}
      onPointerEnter={() => {
        if (track) player.prefetch(track);
      }}
      onKeyDown={onOpen ? (e) => e.key === "Enter" && onOpen() : undefined}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!track) return;
        setMenu({
          x: Math.min(e.clientX, window.innerWidth - 280),
          y: Math.min(e.clientY, window.innerHeight - 320),
        });
      }}
      className={`onda-entity-card group relative rounded-lg bg-card p-3.5 transition-all duration-300 hover:-translate-y-1 hover:bg-cardh hover:shadow-[0_14px_34px_rgba(0,0,0,0.5)] active:scale-[0.99] ${
        onOpen ? "cursor-pointer" : ""
      }`}
    >
      {track && menu && (
        <TrackMenu
          track={track}
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          onPlay={onPlay ?? onOpen}
          onOpenAlbum={onOpenAlbum}
          onOpenArtist={onOpenArtist}
        />
      )}
      <div className="relative mb-3.5">
        <Cover
          src={image}
          alt={title}
          className="aspect-square w-full shadow-[0_8px_28px_rgba(0,0,0,0.55)] transition-transform duration-500 group-hover:scale-[1.04]"
          rounded={round ? "rounded-full" : "rounded-md"}
        />
        {badge}
        {onPlay && (
          <div
            className={`absolute bottom-2 right-2 transition-all duration-300 ${
              playing || loading
                ? "opacity-100"
                : "translate-y-2 scale-90 opacity-0 group-hover:translate-y-0 group-hover:scale-100 group-hover:opacity-100 group-focus-visible:translate-y-0 group-focus-visible:scale-100 group-focus-visible:opacity-100 [@media(hover:none)]:group-active:translate-y-0 [@media(hover:none)]:group-active:scale-100 [@media(hover:none)]:group-active:opacity-100"
            }`}
          >
            <PlayButton
              onClick={onPlay}
              playing={playing}
              loading={loading}
              className="h-12 w-12"
              label={`Reproducir ${title}`}
            />
          </div>
        )}
      </div>
      <h3 className="truncate text-[15px] font-bold">{title}</h3>
      <p className="mt-1 line-clamp-2 min-h-[2.5em] text-sm text-sub">{subtitle}</p>
    </div>
  );
}

/* ------------------------------- Quick tile ------------------------------- */
export function QuickTile({
  image,
  title,
  liked = false,
  active = false,
  playing = false,
  onClick,
  onPlay,
}: {
  image: string | null;
  title: string;
  liked?: boolean;
  active?: boolean;
  playing?: boolean;
  onClick: () => void;
  onPlay?: () => void;
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => e.key === "Enter" && onClick()}
      className="group relative flex h-14 min-w-0 cursor-pointer items-center gap-3 overflow-hidden rounded-md bg-white/[0.07] transition-all duration-300 hover:-translate-y-0.5 hover:bg-white/20 hover:shadow-lg hover:shadow-black/20 active:scale-[0.98] md:h-16"
    >
      {liked ? (
        <span className="grid h-14 w-14 shrink-0 place-items-center bg-gradient-to-br from-liked-1 to-liked-2 md:h-16 md:w-16">
          <Heart className="h-6 w-6 fill-white text-white" />
        </span>
      ) : (
        <Cover src={image} alt={title} className="quick-tile-cover h-14 w-14 shrink-0 group-hover:scale-110 md:h-16 md:w-16" rounded="rounded-none" />
      )}
      {/* El botón de play solo aparece al pasar el cursor: reservarle 56px fijos
          (pr-14) dejaba el título en 3-4 letras en pantallas de 2 columnas. */}
      <span
        className={`min-w-0 flex-1 truncate text-sm font-bold md:text-[15px] ${active ? "pr-10 text-green" : "pr-3 text-white md:pr-12"}`}
      >
        {title}
      </span>
      {active ? (
        <EqBars active={playing} className="absolute right-4 top-1/2 -translate-y-1/2" />
      ) : (
        onPlay && (
          <PlayButton
            onClick={onPlay}
            className="absolute right-2.5 top-1/2 h-10 w-10 -translate-y-1/2 opacity-0 shadow-xl transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 [@media(hover:none)]:group-active:opacity-100"
            label={`Reproducir ${title}`}
          />
        )
      )}
    </div>
  );
}

/* ------------------------------ Artist links ------------------------------ */
export function ArtistLinks({
  track,
  onOpenArtist,
  className = "",
}: {
  track: Track;
  onOpenArtist?: (id: string) => void;
  className?: string;
}) {
  return (
    <span className={`block truncate ${className}`}>
      {track.artists.map((a, i) => (
        <Fragment key={`${a.name}-${i}`}>
          {i > 0 && ", "}
          {a.id && onOpenArtist ? (
            <span
              role="link"
              tabIndex={0}
              onClick={(e) => {
                e.stopPropagation();
                onOpenArtist(a.id!);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.stopPropagation();
                  onOpenArtist(a.id!);
                }
              }}
              className="hover:text-white hover:underline"
            >
              {a.name}
            </span>
          ) : (
            a.name
          )}
        </Fragment>
      ))}
    </span>
  );
}

/* ------------------------------- Track table ------------------------------ */
function gridCols(showAlbum: boolean, showDate: boolean) {
  if (showAlbum && showDate)
    return "grid-cols-[20px_minmax(0,1fr)_auto] md:grid-cols-[20px_minmax(0,4fr)_minmax(0,3fr)_auto] lg:grid-cols-[20px_minmax(0,4fr)_minmax(0,3fr)_minmax(0,2fr)_auto]";
  if (showAlbum)
    return "grid-cols-[20px_minmax(0,1fr)_auto] md:grid-cols-[20px_minmax(0,4fr)_minmax(0,3fr)_auto]";
  return "grid-cols-[20px_minmax(0,1fr)_auto]";
}

type TrackTableLikes = ReturnType<typeof useLikes>;
type QueueSwipe = {
  pointerId: number;
  startX: number;
  startY: number;
  dx: number;
  axis: "pending" | "horizontal" | "vertical";
};
const QUEUE_SWIPE_ACTION_WIDTH = 112;
const QUEUE_SWIPE_THRESHOLD = 76;

/* Fila seleccionada con el mouse en PC (como Spotify de escritorio: un clic
   selecciona, doble clic reproduce). Una sola a la vez en toda la app. */
let pcSelectedRow: string | null = null;
const pcSelectionListeners = new Set<() => void>();
function setPcSelectedRow(id: string | null): void {
  if (pcSelectedRow === id) return;
  pcSelectedRow = id;
  pcSelectionListeners.forEach((listener) => listener());
}
function subscribePcSelection(listener: () => void): () => void {
  pcSelectionListeners.add(listener);
  return () => pcSelectionListeners.delete(listener);
}
/** Mouse en pantalla de PC: el clic simple selecciona en vez de reproducir. */
export function isDesktopMouseClick(pointerType: string | null): boolean {
  return pointerType === "mouse" && typeof window !== "undefined" &&
    Boolean(window.matchMedia?.("(min-width: 768px) and (pointer: fine)").matches);
}

/* Fila de TrackTable: identica con y sin arrastre; el asa solo existe si `drag`. */
function TrackTableRow({
  t,
  index,
  cols,
  showAlbum,
  showDate,
  showCover,
  addedAt,
  prevThemeTag,
  onPlayRow,
  onOpenAlbum,
  onOpenArtist,
  removeLabel,
  onRemoveTrack,
  onMenu,
  onSheet,
  likes,
  drag,
  exposeRemove = false,
  selectMode = false,
  selected = false,
  onToggleSelect,
  onLongPress,
  muted = false,
  onAddRecommended,
  editMode = false,
}: {
  /** «Editar»: ⊖ para quitar a la izquierda y ≡ para arrastrar a la derecha; tocar no reproduce. */
  editMode?: boolean;
  /** Oculta en esta playlist o pospuesta: se ve atenuada y se salta al reproducir. */
  muted?: boolean;
  onAddRecommended?: (track: Track) => void;
  t: Track;
  index: number;
  cols: string;
  showAlbum: boolean;
  showDate: boolean;
  showCover: boolean;
  addedAt?: string | null;
  prevThemeTag?: string;
  onPlayRow: (index: number) => void;
  onOpenAlbum?: (id: string) => void;
  onOpenArtist?: (id: string) => void;
  removeLabel?: string;
  onRemoveTrack?: (track: Track, index: number) => void;
  onMenu: (e: ReactMouseEvent, track: Track, index: number) => void;
  /** Abre el menú de la canción (hoja estilo Spotify) desde el botón «⋮». */
  onSheet?: (track: Track) => void;
  likes: TrackTableLikes;
  drag: { onEnd: () => void } | null;
  exposeRemove?: boolean;
  selectMode?: boolean;
  selected?: boolean;
  onToggleSelect?: (track: Track, index: number) => void;
  onLongPress?: (track: Track, index: number) => void;
}) {
  const player = usePlayer();
  const dragControls = useDragControls();
  const suppressClick = useRef(false);
  const pressTimer = useRef<number | null>(null);
  const pressPos = useRef<{ x: number; y: number } | null>(null);
  const queueSwipe = useRef<QueueSwipe | null>(null);
  const swipeReturnTimer = useRef<number | null>(null);
  const suppressClickTimer = useRef<number | null>(null);
  const [swipeOffset, setSwipeOffset] = useState(0);
  const [swipeTracking, setSwipeTracking] = useState(false);
  const active = player.current?.key === t.key;
  const rowId = `${t.key}:${index}`;
  const pcSelected = useSyncExternalStore(subscribePcSelection, () => pcSelectedRow === rowId, () => false);
  const lastPointer = useRef<string | null>(null);
  const visibleRef = useVisiblePrefetch(t, index);
  const showThemeDivider = Boolean(t.themeTag && t.themeTag !== prevThemeTag);
  const cancelPress = () => {
    if (pressTimer.current !== null) {
      clearTimeout(pressTimer.current);
      pressTimer.current = null;
    }
    pressPos.current = null;
  };
  const guardedPlay = (e?: ReactMouseEvent) => {
    // Soltar tras arrastrar (o tras una pulsación larga) no reproduce la fila.
    if (suppressClick.current) {
      suppressClick.current = false;
      return;
    }
    if (editMode) return;
    if (selectMode) {
      onToggleSelect?.(t, index);
      return;
    }
    // PC con mouse: un clic selecciona la fila; el ▶ de la fila o el doble clic reproducen.
    if (e && isDesktopMouseClick(lastPointer.current) && !(e.target as HTMLElement).closest("[data-row-play]")) {
      setPcSelectedRow(rowId);
      return;
    }
    setPcSelectedRow(null);
    onPlayRow(index);
  };
  const startPress = (e: ReactPointerEvent) => {
    // Mantener pulsado es un gesto de dedo; en PC con mouse se usa el clic derecho.
    if (!onLongPress || editMode || e.pointerType === "mouse") return;
    cancelPress();
    pressPos.current = { x: e.clientX, y: e.clientY };
    pressTimer.current = window.setTimeout(() => {
      pressTimer.current = null;
      suppressClick.current = true;
      try { navigator.vibrate?.(12); } catch { /* vibración opcional */ }
      onLongPress(t, index);
    }, 450);
  };
  const movePress = (e: ReactPointerEvent) => {
    const start = pressPos.current;
    if (!start) return;
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 12) cancelPress();
  };
  const suppressUpcomingClick = () => {
    suppressClick.current = true;
    if (suppressClickTimer.current !== null) window.clearTimeout(suppressClickTimer.current);
    suppressClickTimer.current = window.setTimeout(() => {
      suppressClick.current = false;
      suppressClickTimer.current = null;
    }, 250);
  };
  const startQueueSwipe = (e: ReactPointerEvent) => {
    if (selectMode || editMode || (e.pointerType !== "touch" && e.pointerType !== "pen") || e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest("button, a, input, [data-track-drag-handle]")) return;
    if (swipeReturnTimer.current !== null) {
      window.clearTimeout(swipeReturnTimer.current);
      swipeReturnTimer.current = null;
    }
    queueSwipe.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      dx: 0,
      axis: "pending",
    };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* captura opcional */ }
  };
  const moveQueueSwipe = (e: ReactPointerEvent) => {
    const swipe = queueSwipe.current;
    if (!swipe || swipe.pointerId !== e.pointerId || swipe.axis === "vertical") return;
    const dx = e.clientX - swipe.startX;
    const dy = e.clientY - swipe.startY;
    if (swipe.axis === "pending") {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      if (Math.abs(dx) <= Math.abs(dy) * 1.2) {
        if (Math.abs(dy) > 12) swipe.axis = "vertical";
        return;
      }
      swipe.axis = "horizontal";
      cancelPress();
      suppressUpcomingClick();
      setSwipeTracking(true);
    }
    swipe.dx = dx;
    e.preventDefault();
    setSwipeOffset(Math.max(0, Math.min(QUEUE_SWIPE_ACTION_WIDTH, dx)));
  };
  const finishQueueSwipe = (e: ReactPointerEvent) => {
    const swipe = queueSwipe.current;
    if (!swipe || swipe.pointerId !== e.pointerId) return;
    queueSwipe.current = null;
    if (swipe.axis !== "horizontal") return;
    setSwipeTracking(false);
    if (swipe.dx >= QUEUE_SWIPE_THRESHOLD) {
      player.addToQueue(t);
      toast("Se agregó a la fila de reproducción");
      try { navigator.vibrate?.(12); } catch { /* vibración opcional */ }
      setSwipeOffset(QUEUE_SWIPE_ACTION_WIDTH);
      if (swipeReturnTimer.current !== null) window.clearTimeout(swipeReturnTimer.current);
      swipeReturnTimer.current = window.setTimeout(() => {
        setSwipeOffset(0);
        swipeReturnTimer.current = null;
      }, 280);
    } else {
      setSwipeOffset(0);
    }
  };
  const cancelQueueSwipe = () => {
    queueSwipe.current = null;
    setSwipeTracking(false);
    setSwipeOffset(0);
    if (suppressClickTimer.current !== null) {
      window.clearTimeout(suppressClickTimer.current);
      suppressClickTimer.current = null;
      suppressClick.current = false;
    }
  };
  useEffect(() => () => {
    if (pressTimer.current !== null) window.clearTimeout(pressTimer.current);
    if (swipeReturnTimer.current !== null) window.clearTimeout(swipeReturnTimer.current);
    if (suppressClickTimer.current !== null) window.clearTimeout(suppressClickTimer.current);
  }, []);
  const divider = showThemeDivider && (
              <div className="mb-1.5 mt-4 flex items-center gap-2.5 px-4 py-1.5">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-500/10 px-3 py-1 text-xs font-extrabold tracking-wide text-emerald-300 shadow-[0_0_16px_rgba(29,185,84,0.2)]">
                  <Layers className="h-3.5 w-3.5" />
                  {t.themeTag}
                </span>
                <div className="h-px flex-1 bg-gradient-to-r from-emerald-500/30 to-transparent" />
              </div>
            );
  const rowDiv = (
            <div
              ref={visibleRef}
              role="button"
              tabIndex={0}
              onClick={guardedPlay}
              onDoubleClick={(e) => {
                if (selectMode || !isDesktopMouseClick(lastPointer.current) || (e.target as HTMLElement).closest("button, a, [data-row-play]")) return;
                setPcSelectedRow(null);
                onPlayRow(index);
              }}
              onPointerDown={(e) => { lastPointer.current = e.pointerType; startPress(e); startQueueSwipe(e); }}
              onPointerMove={(e) => { movePress(e); moveQueueSwipe(e); }}
              onPointerUp={(e) => { finishQueueSwipe(e); cancelPress(); }}
              onPointerLeave={() => {
                cancelPress();
                if (queueSwipe.current?.axis !== "horizontal") cancelQueueSwipe();
              }}
              onPointerCancel={() => { cancelPress(); cancelQueueSwipe(); }}
              onPointerEnter={() => player.prefetch(t)}
              data-selected={selectMode && selected ? "true" : undefined}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  lastPointer.current = null;
                  guardedPlay();
                }
              }}
              onContextMenu={(e) => { setPcSelectedRow(rowId); onMenu(e, t, index); }}
              draggable={!drag && !onLongPress}
              onDragStart={(e) => {
                if (drag) return;
                if (queueSwipe.current?.axis === "horizontal") {
                  e.preventDefault();
                  return;
                }
                e.dataTransfer.effectAllowed = "copy";
                e.dataTransfer.setData("application/x-onda-track", JSON.stringify(t));
              }}
              className={`group grid ${cols} h-14 ${editMode ? "cursor-default" : "cursor-pointer"} items-center gap-4 rounded-md transition-colors ${drag && !editMode ? "pl-9 pr-4" : "px-4"} hover:bg-white/10 ${muted ? "opacity-40 " : ""}${
                selectMode && selected
                  ? "bg-emerald-500/10 ring-1 ring-inset ring-emerald-400/45"
                  : pcSelected
                    ? "bg-white/[0.18] hover:bg-white/[0.18]"
                    : active
                    ? "bg-white/[0.08]"
                    : t.isRecommended
                      ? "bg-gradient-to-r from-emerald-500/[0.06] via-cyan-500/[0.04] to-transparent"
                      : ""
              }`}
              style={{
                transform: swipeOffset ? `translateX(${swipeOffset}px)` : undefined,
                transition: swipeTracking ? "none" : "transform 180ms ease-out",
                touchAction: "pan-y",
                // Playlists de miles de canciones: el navegador omite el diseño y el
                // pintado de las filas fuera de pantalla (no al reordenar: framer
                // necesita medirlas).
                ...(drag ? null : { contentVisibility: "auto" as const, containIntrinsicSize: "auto 56px" }),
              }}
            >
              {drag && !editMode && (
                <span
                  data-track-drag-handle="true"
                  onPointerDown={(e) => dragControls.start(e)}
                  onClick={(e) => e.stopPropagation()}
                  className="absolute left-1 top-1/2 -translate-y-1/2 cursor-grab touch-none rounded p-1.5 text-sub/60 transition-colors hover:text-white active:cursor-grabbing md:opacity-0 md:group-hover:opacity-100"
                  aria-hidden
                >
                  <GripVertical className="h-4 w-4" />
                </span>
              )}
              <span
                data-row-play
                className="grid place-items-center text-sm text-sub"
                {...(selectMode
                  ? { role: "checkbox", "aria-checked": selected, "aria-label": selected ? "Desmarcar esta canción" : "Seleccionar esta canción" }
                  : {})}
              >
                {editMode ? (
                  onRemoveTrack ? (
                    <button
                      type="button"
                      aria-label={`Quitar ${t.title}`}
                      title={removeLabel ?? "Quitar de esta playlist"}
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemoveTrack(t, index);
                      }}
                      className="grid h-8 w-8 place-items-center rounded-full text-sub transition-colors hover:text-red-400"
                    >
                      <MinusCircle className="h-5 w-5" />
                    </button>
                  ) : (
                    <span className="tabular-nums">{index + 1}</span>
                  )
                ) : selectMode ? (
                  selected ? (
                    <CheckCircle2 className="h-5 w-5 text-green" />
                  ) : (
                    <Circle className="h-5 w-5 text-sub/70" />
                  )
                ) : active ? (
                  <EqBars active={!player.paused} />
                ) : t.isRecommended ? (
                  <>
                    <Sparkles className="h-4 w-4 text-emerald-300 drop-shadow-[0_0_8px_rgba(52,211,153,0.9)] group-hover:hidden" />
                    <Play className="hidden h-3.5 w-3.5 fill-white text-white group-hover:block" />
                  </>
                ) : (
                  <>
                    <span className="tabular-nums group-hover:hidden">{index + 1}</span>
                    <Play className="hidden h-3.5 w-3.5 fill-white text-white group-hover:block" />
                  </>
                )}
              </span>

              <span className="flex min-w-0 items-center gap-3">
                {showCover && <Cover src={t.image} alt={t.title} className="h-10 w-10 shrink-0" rounded="rounded-[4px]" />}
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span
                      className={`truncate text-[15px] ${
                        t.isRecommended
                          ? "track-glow"
                          : active
                            ? "font-semibold text-green"
                            : "font-medium text-white"
                      }`}
                    >
                      {t.title}
                    </span>
                    {isYouTubeOnlyTrack(t) && (
                      <span
                        title="Canción de YouTube: guardada y gestionada solo en ONDA"
                        className="inline-flex shrink-0 items-center rounded-full border border-red-300/25 bg-red-500/10 px-1.5 py-0.5 text-[11px] font-extrabold uppercase tracking-wide text-red-200"
                      >
                        YouTube · ONDA
                      </span>
                    )}
                    {t.isRecommended && (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-300/40 bg-emerald-400/15 px-2 py-0.5 text-[11px] font-extrabold uppercase tracking-wider text-emerald-200 shadow-[0_0_12px_rgba(52,211,153,0.35)]">
                        <Sparkles className="h-2.5 w-2.5" />
                        {t.recommendBadge || "Recomendada"}
                      </span>
                    )}
                  </span>
                  <span className="flex items-center gap-1.5 text-sm text-sub">
                    {t.explicit && (
                      <span className="grid h-4 shrink-0 place-items-center rounded-[3px] bg-white/55 px-1 text-[11px] font-bold text-black">
                        E
                      </span>
                    )}
                    <ArtistLinks track={t} onOpenArtist={onOpenArtist} />
                  </span>
                </span>
              </span>

            {showAlbum && (
              <span className="hidden min-w-0 truncate text-sm text-sub md:block">
                {t.album?.id && onOpenAlbum ? (
                  <span
                    role="link"
                    tabIndex={0}
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenAlbum(t.album!.id!);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.stopPropagation();
                        onOpenAlbum(t.album!.id!);
                      }
                    }}
                    className="hover:text-white hover:underline"
                  >
                    {t.album.name}
                  </span>
                ) : (
                  (t.album?.name ?? "")
                )}
              </span>
            )}

            {showAlbum && showDate && (
              <span className="hidden truncate text-sm text-sub lg:block">
                {addedAt
                  ? new Date(addedAt).toLocaleDateString("es", { day: "numeric", month: "short", year: "numeric" })
                  : ""}
              </span>
            )}

            <span className="flex items-center justify-end gap-2 sm:gap-3.5">
              {editMode ? (
                drag ? (
                  <span
                    data-track-drag-handle="true"
                    onPointerDown={(e) => dragControls.start(e)}
                    onClick={(e) => e.stopPropagation()}
                    title="Arrastra para ordenar"
                    className="grid h-10 w-10 cursor-grab touch-none place-items-center rounded-md text-sub transition-colors hover:text-white active:cursor-grabbing"
                    aria-hidden
                  >
                    <GripVertical className="h-5 w-5" />
                  </span>
                ) : null
              ) : (
              <>
              {!selectMode && t.isRecommended && onAddRecommended ? (
                <button
                  type="button"
                  aria-label={`Añadir ${t.title} a esta playlist`}
                  title="Añadir a esta playlist"
                  onClick={(e) => {
                    e.stopPropagation();
                    onAddRecommended(t);
                  }}
                  className="rounded-full text-emerald-300 transition-transform hover:scale-110 hover:text-emerald-200"
                >
                  <CirclePlus className="h-5 w-5" />
                </button>
              ) : !selectMode && <AddToPlaylistBtn track={t} />}
              {!selectMode && onRemoveTrack && (
                <button
                  type="button"
                  aria-label={removeLabel ?? "Quitar de esta playlist"}
                  title={removeLabel ?? "Quitar de esta playlist"}
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemoveTrack(t, index);
                  }}
                  className={exposeRemove
                    ? "rounded-full p-1 text-sub/80 transition-colors hover:text-red-400"
                    : "text-sub opacity-0 transition-opacity hover:text-red-400 group-hover:opacity-100"}
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
              {selectMode ? (
                <span className="w-4" aria-hidden />
              ) : canLike(t) ? (
                <HeartBtn
                  liked={likes.likedOf(t)}
                  onToggle={() => {
                    const wasLiked = likes.likedOf(t);
                    void likes.toggle(t);
                    if (wasLiked) {
                      toast(`«${t.title}» quitada de Tus me gusta`, {
                        action: { label: "Deshacer", fn: () => void likes.toggle(t) },
                      });
                    }
                  }}
                />
              ) : (
                <span className="w-4" />
              )}
              <span className="hidden w-10 text-right text-sm tabular-nums text-sub sm:block">
                {t.durationMs > 0 ? msToTime(t.durationMs) : "--:--"}
              </span>
              {!selectMode && onSheet && (
                <button
                  type="button"
                  aria-label={`Opciones de ${t.title}`}
                  title="Opciones de la canción"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSheet(t);
                  }}
                  className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-sub transition-colors hover:bg-white/10 hover:text-white"
                >
                  <MoreVertical className="h-4.5 w-4.5" />
                </button>
              )}
              </>
              )}
            </span>
            </div>
  );
  const swipeSurface = (
    <div className="relative overflow-hidden rounded-md" data-queue-swipe-surface="true">
      {!selectMode && !editMode && (
        <div
          data-queue-swipe-action="left"
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 left-0 overflow-hidden bg-green text-black"
          style={{
            width: swipeOffset,
            transition: swipeTracking ? "none" : "width 180ms ease-out",
          }}
        >
          <div className="flex h-full w-28 flex-col items-center justify-center gap-0.5">
            <ListPlus className="h-5 w-5" />
            <span className="text-[11px] font-extrabold uppercase tracking-wide">A la fila</span>
          </div>
        </div>
      )}
      {rowDiv}
    </div>
  );
  if (!drag) {
    return (
      <>
        {divider}
        {swipeSurface}
      </>
    );
  }
  return (
    <Reorder.Item
      as="div"
      value={t}
      dragListener={false}
      dragControls={dragControls}
      onDragStart={() => {
        suppressClick.current = true;
        try {
          navigator.vibrate?.(8);
        } catch {
          /* noop */
        }
      }}
      onDragEnd={() => drag.onEnd()}
      whileDrag={{ scale: 1.02, zIndex: 10, boxShadow: "0 10px 30px rgba(0,0,0,0.5)" }}
      className="relative"
    >
      {divider}
      {swipeSurface}
    </Reorder.Item>
  );
}

export function TrackTable({
  tracks,
  addedAts,
  showAlbum = true,
  showDate = false,
  showCover = true,
  showHeader = true,
  onPlayRow,
  onOpenAlbum,
  onOpenArtist,
  removeLabel,
  onRemoveTrack,
  onReorder,
  onReorderEnd,
  exposeRemove = false,
  selectMode = false,
  selectedKeys,
  onToggleSelect,
  onLongPress,
  playlistId,
  onAddRecommended,
  editMode = false,
}: {
  /** «Editar» la playlist: ⊖ quita y ≡ arrastra (necesita onReorder para ordenar). */
  editMode?: boolean;
  /** Playlist mostrada: activa «Ocultar» y atenúa las canciones ocultas o pospuestas. */
  playlistId?: string | null;
  /** «Mejorar»: botón «+» en las sugeridas para añadirlas de verdad a la playlist. */
  onAddRecommended?: (track: Track) => void;
  tracks: Track[];
  addedAts?: (string | null | undefined)[];
  showAlbum?: boolean;
  showDate?: boolean;
  showCover?: boolean;
  showHeader?: boolean;
  onPlayRow: (index: number) => void;
  onOpenAlbum?: (id: string) => void;
  onOpenArtist?: (id: string) => void;
  removeLabel?: string;
  onRemoveTrack?: (track: Track, index: number) => void;
  onReorder?: (tracks: Track[]) => void;
  onReorderEnd?: () => void;
  /** Acción de la fila siempre visible (pensado para pantallas táctiles). */
  exposeRemove?: boolean;
  /** Modo selección: tocar marca/desmarca; mantener pulsado lo inicia. */
  selectMode?: boolean;
  selectedKeys?: ReadonlySet<string>;
  onToggleSelect?: (track: Track, index: number) => void;
  onLongPress?: (track: Track, index: number) => void;
}) {
  const player = usePlayer();
  const cols = gridCols(showAlbum, showDate);
  const [menu, setMenu] = useState<{ x: number; y: number; track: Track; index: number } | null>(null);
  // Menú de la canción (hoja estilo Spotify) abierto con el «⋮» de la fila.
  const [sheet, setSheet] = useState<{ track: Track; index: number } | null>(null);
  const listeningControls = useListeningControls();

  /* Ventana de render: en listas de miles de canciones solo se montan las
     primeras filas y se amplían al acercarse al final (sentinela). Sin esto,
     miles de nodos + portadas congelan la pestaña. */
  const [visible, setVisible] = useState(40);
  const listSig = useRef<{ init: boolean; first: string; counts: Map<string, number> }>({
    init: false,
    first: "",
    counts: new Map(),
  });
  useEffect(() => {
    const first = tracks[0]?.key ?? "";
    const counts = new Map<string, number>();
    for (const t of tracks) counts.set(t.key, (counts.get(t.key) ?? 0) + 1);
    if (listSig.current.init && listSig.current.first !== first) {
      // Arrastrar cambia la primera fila sin cambiar la lista: la ventana solo
      // se colapsa cuando el contenido realmente es otro (mismo multiset = reorder).
      const prev = listSig.current.counts;
      let same = counts.size === prev.size && counts.size > 0;
      if (same) {
        for (const [k, n] of counts) {
          if (prev.get(k) !== n) {
            same = false;
            break;
          }
        }
      }
      if (!same) setVisible(40);
    }
    listSig.current = { init: true, first, counts };
  }, [tracks]);
  const visibleTracks = useMemo(() => tracks.slice(0, visible), [tracks, visible]);
  useEffect(() => {
    primeVideoIds(visibleTracks, 12);
  }, [visibleTracks]);
  const likes = useLikes(visibleTracks);
  const reorderOn = typeof onReorder === "function";
  const dragIds = useRef(new WeakMap<Track, string>());
  const dragSeq = useRef(0);
  const dragIdFor = (t: Track) => {
    let v = dragIds.current.get(t);
    if (!v) {
      dragSeq.current += 1;
      v = `dr${dragSeq.current}`;
      dragIds.current.set(t, v);
    }
    return v;
  };
  const handleVisibleReorder = (next: Track[]) => {
    // Solo las filas visibles participan; la cola sin renderizar conserva su orden.
    onReorder?.([...next, ...tracks.slice(next.length)]);
  };
  const rows = visibleTracks.map((t, i) => (
    <TrackTableRow
      key={reorderOn ? dragIdFor(t) : `${t.key}-${i}`}
      t={t}
      index={i}
      cols={cols}
      showAlbum={showAlbum}
      showDate={showDate}
      showCover={showCover}
      addedAt={addedAts?.[i]}
      prevThemeTag={i > 0 ? tracks[i - 1]?.themeTag : undefined}
      onPlayRow={onPlayRow}
      onOpenAlbum={onOpenAlbum}
      onOpenArtist={onOpenArtist}
      removeLabel={removeLabel}
      onRemoveTrack={onRemoveTrack}
      exposeRemove={exposeRemove}
      selectMode={selectMode}
      selected={selectedKeys?.has(t.key) ?? false}
      onToggleSelect={onToggleSelect}
      onLongPress={onLongPress}
      onMenu={(e, track, idx) => {
        e.preventDefault();
        setMenu({
          x: Math.min(e.clientX, window.innerWidth - 300),
          y: Math.min(e.clientY, window.innerHeight - 260),
          track,
          index: idx,
        });
      }}
      onSheet={(track) => setSheet({ track, index: i })}
      muted={isBlocked(listeningControls, playlistId, t)}
      likes={likes}
      drag={reorderOn ? { onEnd: () => onReorderEnd?.() } : null}
      onAddRecommended={onAddRecommended}
      editMode={editMode}
    />
  ));
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (visible >= tracks.length) return;
    const el = sentinelRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      // Sin IntersectionObserver: mostrar todo para no ocultar canciones.
      if (el) setVisible(tracks.length);
      return;
    }
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible((v) => Math.min(v + 150, tracks.length));
        }
      },
      { rootMargin: "900px" },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [tracks.length, visible]);

  // Precarga audio de las primeras pistas mientras el usuario ve la lista.
  // Así la llamada loadVideoById puede ocurrir síncronamente dentro del clic,
  // necesario para que Edge conserve la activación de audio.
  const prefetchTrack = player.prefetch;
  // Por las CLAVES, no por la lista: la vista crea un arreglo nuevo en cada avance de la
  // canción que suena y esto se repetía cada segundo con las mismas pistas.
  const leadingKeys = tracks.slice(0, 5).map((track) => track.key).join("\n");
  const leadingTracks = useRef(tracks);
  leadingTracks.current = tracks;
  useEffect(() => {
    leadingTracks.current.slice(0, 5).forEach((track) => prefetchTrack(track));
  }, [leadingKeys, prefetchTrack]);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    document.addEventListener("click", close);
    return () => document.removeEventListener("click", close);
  }, [menu]);

  return (
    <div className="px-2 md:px-4">
      {showHeader && (
        <div className={`mb-2 grid ${cols} items-center gap-4 border-b border-white/10 px-4 pb-2 text-xs font-medium uppercase tracking-wider text-sub`}>
          <span className="text-sm normal-case">#</span>
          <span>Título</span>
          {showAlbum && <span className="hidden md:block">Álbum</span>}
          {showAlbum && showDate && <span className="hidden lg:block">Añadida</span>}
          <Clock3 className="mr-1 h-4 w-4 justify-self-end" />
        </div>
      )}

      {reorderOn ? (
        <Reorder.Group as="div" axis="y" values={visibleTracks} onReorder={handleVisibleReorder}>
          {rows}
        </Reorder.Group>
      ) : (
        rows
      )}

      {visible < tracks.length && (
        <div ref={sentinelRef} className="flex items-center justify-center gap-3 px-4 py-6">
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-sub/30 border-t-green" />
          <p className="text-sm text-sub">
            Mostrando {visible} de {tracks.length}…
          </p>
        </div>
      )}

      {menu && (
        <TrackMenu
          track={menu.track}
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          onPlay={() => onPlayRow(menu.index)}
          onOpenAlbum={onOpenAlbum}
          onOpenArtist={onOpenArtist}
          onRemove={onRemoveTrack ? () => onRemoveTrack(menu.track, menu.index) : undefined}
        />
      )}

      {sheet && (
        <TrackSheet
          track={sheet.track}
          onClose={() => setSheet(null)}
          onOpenAlbum={onOpenAlbum}
          onOpenArtist={onOpenArtist}
          playlistId={playlistId}
        />
      )}
    </div>
  );
}

/* -------------------------------- Estados --------------------------------- */
export function ErrorState({ title, text }: { title: string; text?: string }) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-20 text-center">
      <p className="text-lg font-bold">{title}</p>
      {text && <p className="max-w-md text-sm text-sub">{text}</p>}
    </div>
  );
}

export function CardsSkeleton({ count = 6 }: { count?: number }) {
  return (
    <div className="stagger grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-2">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="rounded-lg bg-card p-3.5">
          <div className="skeleton mb-3.5 aspect-square rounded-md" />
          <div className="skeleton mb-2 h-4 w-3/4 rounded" />
          <div className="skeleton h-3 w-1/2 rounded" />
        </div>
      ))}
    </div>
  );
}

export function TableSkeleton({ count = 8 }: { count?: number }) {
  return (
    <div className="space-y-1 px-6">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="flex h-14 items-center gap-4">
          <div className="skeleton h-3 w-4 rounded" />
          <div className="skeleton h-10 w-10 rounded-[4px]" />
          <div className="flex-1 space-y-2">
            <div className="skeleton h-3.5 w-1/3 rounded" />
            <div className="skeleton h-3 w-1/4 rounded" />
          </div>
          <div className="skeleton h-3 w-8 rounded" />
        </div>
      ))}
    </div>
  );
}

export function HeaderSkeleton() {
  return (
    <div className="flex flex-col items-start gap-6 md:flex-row md:items-end">
      <div className="skeleton h-44 w-44 rounded-md md:h-56 md:w-56" />
      <div className="flex-1 space-y-4">
        <div className="skeleton h-3 w-20 rounded" />
        <div className="skeleton h-12 w-2/3 rounded" />
        <div className="skeleton h-4 w-1/3 rounded" />
      </div>
    </div>
  );
}

/** Cabecera tipo Spotify con degradado. */
export function DetailHeader({
  color,
  image,
  kind,
  title,
  meta,
  round = false,
  liked = false,
}: {
  color: string | null;
  image: string | null;
  kind: string;
  title: ReactNode;
  meta: ReactNode;
  round?: boolean;
  liked?: boolean;
}) {
  return (
    <div
      className="px-4 pb-6 pt-14 md:px-6 md:pt-16"
      style={{ background: `linear-gradient(180deg, ${color ?? "#535353"} 0%, rgba(18,18,18,0) 140%)` }}
    >
      <div className="flex flex-col items-start gap-5 md:flex-row md:items-end">
        {liked ? (
          <span className="grid h-44 w-44 shrink-0 place-items-center rounded-[4px] bg-gradient-to-br from-liked-1 to-liked-2 shadow-[0_20px_60px_rgba(0,0,0,0.6)] md:h-56 md:w-56">
            <Heart className="h-20 w-20 fill-white text-white" />
          </span>
        ) : (
          <Cover
            src={image}
            alt={typeof title === "string" ? title : kind}
            className="h-44 w-44 shrink-0 shadow-[0_20px_60px_rgba(0,0,0,0.6)] md:h-56 md:w-56"
            rounded={round ? "rounded-full" : "rounded-[4px]"}
            size={640}
          />
        )}
        <div className="min-w-0">
          <p className="mb-2 text-sm font-medium">{kind}</p>
          <h1 className="mb-4 break-words text-4xl font-extrabold tracking-tight md:text-6xl lg:text-7xl">{title}</h1>
          <div className="text-sm text-sub">{meta}</div>
        </div>
      </div>
    </div>
  );
}

/**
 * Barra de modos de reproducción en vivo (Aleatorio Variado, Aleatorio Inteligente 2+1 con brillo,
 * Modo Temática y Full Random). Opera directamente sobre la cola activa sin crear playlists aparte.
 */
export function PlaylistModeBar({
  besidePlay = false,
  ...props
}: {
  tracks: Track[];
  contextId: string;
  /** True while the source list is still being paginated. */
  loading?: boolean;
  /** La vista tiene el aleatorio junto al play: en ONDA Test los modos viven ahí y esta fila desaparece. */
  besidePlay?: boolean;
}) {
  /* Por ahora solo en ONDA Test. Para llevarlo a la app oficial o a la web,
     añade "android" o "web" a la lista. */
  return (
    <OnlyOn channels={["android-test", "android"]} fallback={<PlaylistModeChips {...props} />}>
      {besidePlay ? <ModeSourceOnly {...props} /> : <PlaylistModeMenu {...props} />}
    </OnlyOn>
  );
}

/** Sin interfaz: solo conserva la lista canónica para los controles globales del reproductor. */
function ModeSourceOnly({ tracks, contextId, loading = false }: { tracks: Track[]; contextId: string; loading?: boolean }) {
  useEffect(() => {
    registerModeSource(contextId, tracks, !loading);
  }, [contextId, tracks, loading]);
  return null;
}

/** Versión clásica: los cuatro modos como botones separados (app oficial y web). */
export function PlaylistModeChips({
  tracks,
  contextId,
  loading = false,
}: {
  tracks: Track[];
  contextId: string;
  /** True while the source list is still being paginated. */
  loading?: boolean;
}) {
  const player = usePlayer();
  const isThisContext = player.contextId === contextId;
  const activeMode: ShuffleMode = isThisContext ? player.shuffleMode : "off";

  /* Conserva la lista canónica para los controles globales del reproductor. */
  useEffect(() => {
    registerModeSource(contextId, tracks, !loading);
  }, [contextId, tracks, loading]);

  /* `tracks` debe ser la lista CANÓNICA de la vista (su orden real con orden
     y filtro aplicados), garantizado por cada vista. Se pasa siempre —activar,
     cambiar o restaurar—: así cada restauración reinstala el orden real de la
     lista y regraba limpia la base guardada por el reproductor, curando
     también estados contaminados por versiones anteriores. */
  const triggerMode = (mode: ShuffleMode) => {
    if (loading) return;
    if (isThisContext && activeMode === mode) {
      void player.setShuffleMode("off", tracks, contextId, false);
      return;
    }
    void player.setShuffleMode(mode, tracks, contextId, true);
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      {loading && (
        <span role="status" className="w-full text-xs text-sub">
          Cargando todas las canciones antes de aplicar el modo…
        </span>
      )}
      <button
        type="button"
        disabled={loading}
        onClick={() => triggerMode("shuffle")}
        title={loading ? "Espera a que termine de cargar la lista completa" : "Baraja al azar sin repetir canciones; espacia artistas y álbumes cuando hay alternativas"}
        className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-bold transition-all ${
          activeMode === "shuffle"
            ? "border-green bg-green text-black shadow-[0_0_18px_rgba(29,185,84,0.45)]"
            : "border-white/20 bg-white/[0.04] text-white hover:border-white/50 hover:bg-white/10"
        } disabled:cursor-wait disabled:opacity-50`}
      >
        <Shuffle className="h-3.5 w-3.5" />
        Aleatorio Variado
      </button>

      <button
        type="button"
        disabled={loading || player.shuffleBusy}
        onClick={() => triggerMode("smart")}
        title="Cada 2 canciones de la playlist añade 1 canción recomendada (marcada con brillo)"
        className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-bold transition-all ${
          activeMode === "smart"
            ? "border-emerald-300 bg-gradient-to-r from-emerald-400 via-cyan-300 to-fuchsia-300 text-black shadow-[0_0_22px_rgba(56,189,248,0.55)]"
            : "border-emerald-400/35 bg-emerald-500/10 text-emerald-200 hover:border-emerald-300 hover:bg-emerald-500/20"
        } disabled:cursor-wait disabled:opacity-50`}
      >
        {player.shuffleBusy && activeMode === "smart" ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <Sparkles className="h-3.5 w-3.5" />
        )}
        Inteligente (2+1)
      </button>

      <button
        type="button"
        disabled={loading}
        onClick={() => triggerMode("thematic")}
        title="Organiza las canciones de esta playlist en bloques temáticos dentro de la cola"
        className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-bold transition-all ${
          activeMode === "thematic"
            ? "border-cyan-300 bg-cyan-400 text-black shadow-[0_0_18px_rgba(56,189,248,0.45)]"
            : "border-white/20 bg-white/[0.04] text-white hover:border-white/50 hover:bg-white/10"
        } disabled:cursor-wait disabled:opacity-50`}
      >
        <Layers className="h-3.5 w-3.5" />
        Modo Temática
      </button>

      <button
        type="button"
        disabled={player.shuffleBusy}
        onClick={() => void player.setShuffleMode("fullrandom", undefined, "fullrandom", true)}
        title="Agarra cualquier canción al azar de todo Spotify para recomendar"
        className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-bold transition-all ${
          player.shuffleMode === "fullrandom"
            ? "border-fuchsia-300 bg-fuchsia-400 text-black shadow-[0_0_18px_rgba(232,121,249,0.5)]"
            : "border-white/20 bg-white/[0.04] text-white hover:border-white/50 hover:bg-white/10"
        }`}
      >
        {player.shuffleBusy && player.shuffleMode === "fullrandom" ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <Dices className="h-3.5 w-3.5" />
        )}
        Full Random
      </button>

      {isThisContext && activeMode !== "off" && (
        <button
          type="button"
          disabled={loading}
          onClick={() => void player.setShuffleMode("off", tracks, contextId, false)}
          title="Volver al orden original de la playlist"
          className="inline-flex items-center gap-1 rounded-full border border-white/15 px-3 py-1.5 text-xs font-semibold text-sub hover:border-white/40 hover:text-white disabled:cursor-wait disabled:opacity-50"
        >
          <RotateCcw className="h-3 w-3" />
          Orden original
        </button>
      )}
    </div>
  );
}

export interface PlaylistModeOption {
  mode: ShuffleMode;
  label: string;
  desc: string;
  Icon: typeof Shuffle;
  accent: string;
  disabled: boolean;
  on: boolean;
  run: () => void;
}

/**
 * Modos de reproducción de una lista: los usan el menú de modos y el botón de
 * aleatorio junto al play (ONDA Test). `after` se llama al elegir uno (cerrar).
 *
 * `tracks` debe ser la lista CANÓNICA de la vista (su orden real con orden y
 * filtro aplicados), garantizado por cada vista. Se pasa siempre —activar,
 * cambiar o restaurar—: así cada restauración reinstala el orden real de la
 * lista y regraba limpia la base guardada por el reproductor, curando también
 * estados contaminados por versiones anteriores.
 */
export function usePlaylistModes(tracks: Track[], contextId: string, loading: boolean, after?: () => void) {
  const player = usePlayer();
  const isThisContext = player.contextId === contextId;
  const activeMode: ShuffleMode = isThisContext ? player.shuffleMode : "off";
  const fullRandomOn = player.shuffleMode === "fullrandom";

  const triggerMode = (mode: ShuffleMode) => {
    if (loading) return;
    after?.();
    if (isThisContext && activeMode === mode) {
      void player.setShuffleMode("off", tracks, contextId, false);
      return;
    }
    void player.setShuffleMode(mode, tracks, contextId, true);
  };
  const restore = () => {
    if (loading) return;
    after?.();
    void player.setShuffleMode("off", tracks, contextId, false);
  };

  const options: PlaylistModeOption[] = [
    {
      mode: "shuffle",
      label: "Aleatorio Variado",
      desc: "Baraja sin repetir y separa artistas y álbumes cercanos",
      Icon: Shuffle,
      accent: "text-green",
      disabled: loading,
      on: activeMode === "shuffle",
      run: () => triggerMode("shuffle"),
    },
    {
      mode: "smart",
      label: "Inteligente (2+1)",
      desc: "Cada 2 canciones añade 1 recomendada con brillo",
      Icon: Sparkles,
      accent: "text-emerald-300",
      disabled: loading || player.shuffleBusy,
      on: activeMode === "smart",
      run: () => triggerMode("smart"),
    },
    {
      mode: "thematic",
      label: "Modo Temática",
      desc: "Ordena la lista en bloques temáticos",
      Icon: Layers,
      accent: "text-cyan-300",
      disabled: loading,
      on: activeMode === "thematic",
      run: () => triggerMode("thematic"),
    },
    {
      mode: "fullrandom",
      label: "Full Random",
      desc: "Cualquier canción al azar de todo Spotify",
      Icon: Dices,
      accent: "text-fuchsia-300",
      disabled: player.shuffleBusy,
      on: fullRandomOn,
      run: () => {
        after?.();
        void player.setShuffleMode("fullrandom", undefined, "fullrandom", true);
      },
    },
  ];
  const current = options.find((option) => option.on) ?? null;
  const busy = player.shuffleBusy && (activeMode === "smart" || fullRandomOn);
  return { options, current, busy, isThisContext, activeMode, restore };
}

/** Los cuatro modos en un solo botón con menú (ONDA Test, pantallas sin aleatorio junto al play). */
export function PlaylistModeMenu({
  tracks,
  contextId,
  loading = false,
}: {
  tracks: Track[];
  contextId: string;
  /** True while the source list is still being paginated. */
  loading?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const { options, current, busy, isThisContext, activeMode, restore } = usePlaylistModes(tracks, contextId, loading, () => setOpen(false));

  /* Conserva la lista canónica para los controles globales del reproductor. */
  useEffect(() => {
    registerModeSource(contextId, tracks, !loading);
  }, [contextId, tracks, loading]);

  /* Cierra el menú al tocar fuera o con Escape. */
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const CurrentIcon = current?.Icon ?? Shuffle;

  return (
    <div ref={boxRef} className="flex flex-wrap items-center gap-2">
      {loading && (
        <span role="status" className="w-full text-xs text-sub">
          Cargando todas las canciones antes de aplicar el modo…
        </span>
      )}
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        title="Elegir cómo se reproduce esta lista"
        className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-bold transition-all ${
          current
            ? "border-green/60 bg-green/15 text-white shadow-[0_0_14px_rgba(29,185,84,0.3)]"
            : "border-white/20 bg-white/[0.04] text-white hover:border-white/50 hover:bg-white/10"
        }`}
      >
        {busy ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <CurrentIcon className={`h-3.5 w-3.5 ${current?.accent ?? ""}`} />
        )}
        {current ? current.label : "Modo de reproducción"}
        <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Modos de reproducción"
          className="w-full max-w-sm overflow-hidden rounded-2xl border border-white/10 bg-[#282828] p-1.5 text-white shadow-2xl"
        >
          {options.map(({ mode, label, desc, Icon, accent, disabled, on, run }) => (
            <button
              key={mode}
              type="button"
              role="menuitemradio"
              aria-checked={on}
              disabled={disabled}
              onClick={run}
              className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-white/10 disabled:cursor-wait disabled:opacity-50 ${
                on ? "bg-white/[0.06]" : ""
              }`}
            >
              <Icon className={`h-5 w-5 shrink-0 ${accent}`} />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-bold text-white">{label}</span>
                <span className="block text-xs text-white/70">{desc}</span>
              </span>
              {on && <Check className="h-4 w-4 shrink-0 text-green" />}
            </button>
          ))}
          {isThisContext && activeMode !== "off" && (
            <button
              type="button"
              role="menuitem"
              disabled={loading}
              onClick={restore}
              className="mt-1 flex w-full items-center gap-3 border-t border-white/10 px-3 py-2.5 text-left text-sm font-semibold text-white/80 hover:bg-white/10 hover:text-white disabled:cursor-wait disabled:opacity-50"
            >
              <RotateCcw className="h-4 w-4 shrink-0" />
              Orden original
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/* ------------------------------ Sleep timer ------------------------------ */
const SLEEP_OPTS = [15, 30, 45, 60];

export function SleepButton({
  size = "pill",
  align = "right",
}: {
  size?: "pill" | "icon";
  align?: "left" | "right";
}) {
  const p = usePlayer();
  const [open, setOpen] = useState(false);
  const [customMinutes, setCustomMinutes] = useState(90);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  void p.positionMs; // el ticker repinta la cuenta atrás
  const endOfTrack = p.sleepAt != null && p.sleepAt < 0;
  const left = p.sleepAt && p.sleepAt > 0 ? p.sleepAt - Date.now() : null;
  const label =
    endOfTrack
      ? "fin del tema"
      : left == null
        ? null
        : left <= 0
          ? "ya"
          : left < 90_000
            ? `${Math.ceil(left / 1000)}s`
            : `${Math.round(left / 60000)}m`;

  return (
    <div ref={boxRef} className="relative inline-flex shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Temporizador de apagado"
        title={label ? `Apagar en ${label} (toca para cambiar)` : "Temporizador de apagado"}
        className={
          size === "pill"
            ? `flex items-center gap-1.5 rounded-full border px-3.5 py-2.5 text-xs font-bold transition-colors ${
                label ? "border-green/60 bg-green/15 text-green" : "border-line text-white hover:border-white"
              }`
            : `grid h-8 w-8 place-items-center rounded-full transition-colors ${
                label ? "bg-white/10 text-green" : "text-sub hover:text-white"
              }`
        }
      >
        <Moon className="h-4 w-4" />
        {size === "pill" && <span>{label ?? "Sleep"}</span>}
      </button>
      {open && (
        <div
          className={`absolute bottom-full z-[95] mb-2 w-52 max-h-[min(75dvh,28rem)] overflow-y-auto rounded-xl border border-white/15 bg-[#1b1b1b] p-1.5 shadow-[0_24px_60px_rgba(0,0,0,0.85)] ${
            align === "right" ? "right-0" : "left-0"
          }`}
        >
          <p className="px-2.5 py-1.5 text-[11px] font-extrabold uppercase tracking-wider text-sub">
            Apagar en…
          </p>
          {SLEEP_OPTS.map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => {
                p.setSleepTimer(m);
                setOpen(false);
              }}
              className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs font-bold text-white hover:bg-white/10"
            >
              {m} min
              {label && p.sleepAt && Math.abs(p.sleepAt - Date.now() - m * 60000) < 45_000 && (
                <Check className="h-3.5 w-3.5 text-green" />
              )}
            </button>
          ))}
          <div className="my-1.5 border-t border-white/10 pt-2">
            <label className="mb-1 block px-2 text-[11px] font-bold text-sub" htmlFor="onda-sleep-custom">
              Tiempo personalizado (1–720 min)
            </label>
            <div className="flex gap-1.5 px-1">
              <input
                id="onda-sleep-custom"
                type="number"
                inputMode="numeric"
                min={1}
                max={720}
                step={1}
                value={customMinutes}
                onChange={(event) => setCustomMinutes(Number(event.target.value))}
                className="w-20 rounded-lg border border-white/15 bg-black/30 px-2 py-2 text-xs text-white outline-none focus:border-green"
                aria-label="Minutos personalizados para el temporizador"
              />
              <button
                type="button"
                disabled={!Number.isInteger(customMinutes) || customMinutes < 1 || customMinutes > 720}
                onClick={() => {
                  p.setSleepTimer(customMinutes);
                  setOpen(false);
                }}
                className="flex-1 rounded-lg bg-green px-2 py-2 text-xs font-extrabold text-black disabled:cursor-not-allowed disabled:opacity-40"
              >
                Iniciar
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              p.setSleepTimer(-1);
              setOpen(false);
            }}
            className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs font-bold text-white hover:bg-white/10"
          >
            Fin de la canción
            {endOfTrack && <Check className="h-3.5 w-3.5 text-green" />}
          </button>
          {label && (
            <button
              type="button"
              onClick={() => {
                p.setSleepTimer(null);
                setOpen(false);
              }}
              className="w-full rounded-lg px-2.5 py-2 text-left text-xs font-bold text-red-300 hover:bg-white/10"
            >
              Cancelar ({label})
            </button>
          )}
        </div>
      )}
    </div>
  );
}
