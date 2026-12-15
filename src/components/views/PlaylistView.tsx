"use client";

import { setAutoDownload, useAutoDownloads } from "@/lib/auto-download";
import { GENRE_CHIPS_MIN_TRACKS, useGenreChips } from "@/hooks/useGenreChips";
import { genreLabel } from "@/lib/artist-genres";
import { AlertCircle, AudioWaveform, Check, CloudUpload, Edit3, Link2, Loader2, Lock, MoreVertical, Plus, RefreshCw, Search, Sparkles, X } from "lucide-react";
import { enhanceCount, enhanceInterleave, setEnhanced, useEnhanced } from "@/lib/playlist-enhance";
import { fetchPlaylistRecommendations } from "@/lib/playlist-recommendations";
import PlaylistMixPanel, { usePlaylistMixEnabled } from "@/components/PlaylistMixPanel";
import PlaylistRecommendations from "@/components/PlaylistRecommendations";
import { isTasteExcluded, playableQueue, setTasteExcluded, useListeningControls } from "@/lib/listening-controls";
import { useEffect, useMemo, useRef, useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { usePlayer } from "@/hooks/player";
import { useDominantColor } from "@/hooks/useDominantColor";
import { getLocalPlaylistById, getLocalPlaylistInviteLink, useLocalPlaylists } from "@/hooks/useLocalPlaylists";
import { toast } from "@/lib/toast";
import { isAndroid } from "@/lib/native";
import { isYouTubeOnlyTrack } from "@/lib/youtube-search";
import { countPlaylistTrackSources, filterPlaylistTracksBySource, type PlaylistSourceFilter } from "@/lib/playlist-sources";
import { getTasteScopeId } from "@/lib/taste-profile";
import { registerListeningPlaylistContexts } from "@/lib/listening-playlists";
import { ApiError, setQueryParam, sp, spAllFastStreaming } from "@/lib/api";
import { invalidateSpFast, refreshSpFast, transformSpFast, useSpAllFast } from "@/lib/use-sp-fast";
import AddSongsScreen from "@/components/AddSongsScreen";
import { DownloadButton } from "@/components/DownloadButton";
import PlaylistSheet, { type PlaylistSheetAction } from "@/components/PlaylistSheet";
import SnakeGame from "@/components/SnakeGame";
import { fileToCoverDataUrl } from "@/lib/cover-image";
import { queueDownloads } from "@/lib/downloads";
import { humanDuration } from "@/lib/format";
import {
  pickImage,
  playlistCount,
  toTrack,
  type Paging,
  type SpPlaylist,
  type SpTrack,
  type Track,
  type View,
} from "@/lib/types";
import {
  Cover,
  ErrorState,
  HeaderSkeleton,
  PlayButton,
  PlaylistModeBar,
  SortSelect,
  TableSkeleton,
  TrackTable,
  sortTracks,
  trackSortOptions,
  type TrackSortBy,
} from "@/components/ui";

interface Entry {
  added_at?: string;
  item?: SpTrack | null;
  track?: SpTrack | null;
}

const stripHtml = (s: string) => s.replace(/<[^>]*>/g, "");

const isTrackEntry = (e: Entry) => {
  const t = e.item ?? e.track;
  return t && t.name && (t.type ?? "track") === "track";
};

/**
 * Loader PROGRESIVO: sonda la pagina 1 (y decide el endpoint: 404 -> /tracks,
 * 403 -> restricted), la emite al instante y luego deja que spAllFastStreaming
 * emita las siguientes centenas en cuanto cada ronda de paginas llega.
 */
async function loadSpotifyItemsStreaming(
  id: string,
  push: (entries: Entry[]) => void,
): Promise<{ restricted: boolean }> {
  let endpoint = `playlists/${id}/items?market=from_token&additional_types=track`;
  let first: Paging<Entry>;
  try {
    first = await sp<Paging<Entry>>(
      setQueryParam(setQueryParam(endpoint, "limit", "100"), "offset", "0"),
    );
  } catch (e) {
    const status = (e as ApiError).status;
    if (status === 404) {
      try {
        endpoint = `playlists/${id}/tracks?market=from_token`;
        first = await sp<Paging<Entry>>(
          setQueryParam(setQueryParam(endpoint, "limit", "100"), "offset", "0"),
        );
      } catch (e2) {
        if ((e2 as ApiError).status === 403 || (e2 as ApiError).status === 404) {
          push([]);
          return { restricted: true };
        }
        throw e2;
      }
    } else if (status === 403) {
      push([]);
      return { restricted: true };
    } else {
      throw e;
    }
  }
  const page1 = (first.items ?? []).filter(isTrackEntry);
  push(page1);
  // El resto de paginas (offset=100) llega en lotes y la lista crece.
  await spAllFastStreaming<Entry>(
    setQueryParam(endpoint, "offset", "100"),
    10_000,
    (partial) => push([...page1, ...partial.filter(isTrackEntry)]),
  );
  return { restricted: false };
}

/** Filtro de la vista (título/artista/álbum, sin acentos ni mayúsculas). */
function matchesPlaybackFilter(track: Track, query: string): boolean {
  return `${track.title} ${(track.artists ?? []).map((artist) => artist.name).join(" ")} ${track.album?.name ?? ""}`
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .includes(query);
}

export default function PlaylistView({
  id,
  navigate,
  setQuery,
}: {
  id: string;
  navigate: (v: View) => void;
  setQuery: (q: string) => void;
}) {
  const player = usePlayer();
  const isLocal = id.startsWith("local_pl_");
  const { updatePlaylist, deletePlaylist, addTrackToPlaylist, removeTrackFromPlaylist, setPlaylistTrackOrder, syncPlaylistToSpotify } = useLocalPlaylists();
  const [syncing, setSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [creatingInvite, setCreatingInvite] = useState(false);

  // Playlist local
  const localData = isLocal ? getLocalPlaylistById(id) : null;
  const isManagedDaily = Boolean(localData?.managed);
  const [editingTitle, setEditingTitle] = useState(false);
  const [savedPlaylistMetadata, setSavedPlaylistMetadata] = useState<{
    playlistId: string;
    title: string;
    description: string;
  } | null>(null);
  const playlistMetadata = savedPlaylistMetadata?.playlistId === id
    ? savedPlaylistMetadata
    : { playlistId: id, title: localData?.name ?? "", description: localData?.description ?? "" };
  const titleInput = playlistMetadata.title;
  const descInput = playlistMetadata.description;
  const updatePlaylistMetadata = (updates: Partial<Pick<typeof playlistMetadata, "title" | "description">>) => {
    setSavedPlaylistMetadata((previous) => {
      const base = previous?.playlistId === id
        ? previous
        : { playlistId: id, title: localData?.name ?? "", description: localData?.description ?? "" };
      return { ...base, ...updates, playlistId: id };
    });
  };
  const setTitleInput = (title: string) => updatePlaylistMetadata({ title });
  const setDescInput = (description: string) => updatePlaylistMetadata({ description });

  // Playlist remota de Spotify
  const { mutate: mutateGlobal } = useSWRConfig();
  const itemsKey = `playlist-items-${id}`;
  const { data: meta, error: metaErr } = useSWR<SpPlaylist>(
    !isLocal ? `playlists/${id}?market=from_token&fields=id,name,uri,description,images,owner(id,display_name),collaborative,tracks(total),items(total)` : null,
    (key: string) => sp<SpPlaylist>(key),
    { revalidateOnFocus: false },
  );
  // Lista de canciones: carga PROGRESIVA (la primera centena en ~1 request y
  // el resto en segundo plano). La cache vive a nivel de modulo: volver a la
  // playlist es instantaneo.
  const {
    items: rawEntries,
    done: itemsDone,
    error: itemsErr,
    result: loaded,
  } = useSpAllFast<Entry, { restricted: boolean } | null>(
    !isLocal ? itemsKey : null,
    (push) => loadSpotifyItemsStreaming(id, push),
  );
  const validEntries = useMemo(() => rawEntries.filter(isTrackEntry), [rawEntries]);
  const remoteTracks = useMemo(
    () => validEntries.map((e) => toTrack((e.item ?? e.track)!)),
    [validEntries],
  );
  const remoteAddedAts = useMemo(() => validEntries.map((e) => e.added_at), [validEntries]);

  const playlistTitle = isLocal ? localData?.name ?? "Mi Playlist" : meta?.name ?? "Playlist";
  const playlistDesc = isLocal ? localData?.description ?? "" : meta?.description ?? "";
  const playlistOwner = isManagedDaily ? "ONDA" : isLocal ? "Tú" : meta?.owner?.display_name ?? "Spotify";
  const image = isLocal ? localData?.image ?? null : pickImage(meta?.images, "lg");
  const color = useDominantColor(image);
  useEffect(() => {
    const title = isLocal ? localData?.name : meta?.name;
    if (title) registerListeningPlaylistContexts([{ id, name: title, image }]);
  }, [id, image, isLocal, localData?.name, meta?.name]);
  const [savedListControls, setSavedListControls] = useState<{
    playlistId: string;
    filter: string;
    sourceFilter: PlaylistSourceFilter;
    manualOrder: Track[] | null;
  }>(() => ({ playlistId: id, filter: "", sourceFilter: "all", manualOrder: null }));
  const listControls = savedListControls.playlistId === id
    ? savedListControls
    : { playlistId: id, filter: "", sourceFilter: "all" as const, manualOrder: null };
  const filter = listControls.filter;
  const sourceFilter = listControls.sourceFilter;
  const manualOrder = listControls.manualOrder;
  const updateListControls = (updates: Partial<Omit<typeof listControls, "playlistId">>) => {
    setSavedListControls((previous) => {
      const base = previous.playlistId === id
        ? previous
        : { playlistId: id, filter: "", sourceFilter: "all" as const, manualOrder: null };
      return { ...base, ...updates, playlistId: id };
    });
  };
  const setFilter = (value: string) => updateListControls({ filter: value });
  // Vista Mix (transiciones entre canciones, como el Mix de Spotify).
  const [mixViewId, setMixViewId] = useState<string | null>(null);
  const mixView = mixViewId === id;
  const mixEnabled = usePlaylistMixEnabled(id);
  // Ocultas y pospuestas siguen en la lista pero no entran a la cola (como en Spotify).
  const listeningControls = useListeningControls();
  const playFrom = (list: Track[], index: number) => {
    const playable = playableQueue(list, index, id, listeningControls);
    player.play(playable.tracks, playable.index, id);
  };
  const tasteExcluded = isTasteExcluded(id, listeningControls);
  const setSourceFilter = (value: PlaylistSourceFilter) => updateListControls({ sourceFilter: value });
  const setManualOrder = (value: Track[] | null) => updateListControls({ manualOrder: value });

  // Referencia estable: la usan varias memorizaciones (tabla, base de los modos).
  const tracks: Track[] = useMemo(
    () => (isLocal ? localData?.tracks ?? [] : remoteTracks),
    [isLocal, localData, remoteTracks],
  );
  const hasYouTubeOnlyTracks = tracks.some(isYouTubeOnlyTrack);
  const sourceCounts = useMemo(() => countPlaylistTrackSources(tracks), [tracks]);
  const isCtx = player.contextId === id;
  const query = filter.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  // Cuando hay un modo aleatorio/inteligente/temático activo en esta playlist,
  // mostramos la cola viva en la tabla sin crear ninguna playlist aparte.
  // Chips de género en playlists grandes (como Spotify): se reinician al cambiar de lista.
  const [genreFilterState, setGenreFilterState] = useState<{ id: string; genre: string | null }>({ id, genre: null });
  const genreFilter = genreFilterState.id === id ? genreFilterState.genre : null;
  const setGenreFilter = (genre: string | null) => setGenreFilterState({ id, genre });
  const genreChipsEnabled = tracks.length >= GENRE_CHIPS_MIN_TRACKS;
  const { chips: genreChips, genresByTrack } = useGenreChips(tracks, genreFilter, genreChipsEnabled);
  const displayedTracks: Track[] = useMemo(() => {
    const base =
      isCtx && player.shuffleMode !== "off" && player.queue.length > 0 ? player.queue : tracks;

    const bySource = filterPlaylistTracksBySource(base, sourceFilter);
    const byQuery = query ? bySource.filter((t) => matchesPlaybackFilter(t, query)) : bySource;
    if (!genreFilter) return byQuery;
    const byKey = new Map(tracks.map((t) => [t.key, genresByTrack.get(t) ?? []]));
    return byQuery.filter((t) => (byKey.get(t.key) ?? []).includes(genreFilter));
  }, [isCtx, player.shuffleMode, player.queue, tracks, query, sourceFilter, genreFilter, genresByTrack]);
  const shownCount = filter || sourceFilter !== "all" || genreFilter ? displayedTracks.length : tracks.length;

  // Orden visual por parámetros predefinidos. NO destructivo: no toca el
  // orden real de la playlist (en Spotify sigue siendo el original); solo
  // cambia lo que se ve y lo que se reproduce.
  const [sortBy, setSortBy] = useState<TrackSortBy>("original");
  // Reordenar con arrastre: solo con el orden real visible (sin filtro, sin
  // cola barajada y sin orden aplicado). En remoto, Spotify decide el permiso
  // al confirmar (403 = revertir).
  const showingQueue = isCtx && player.shuffleMode !== "off" && player.queue.length > 0;
  const canReorder = !isManagedDaily && !filter && !genreFilter && sourceFilter === "all" && !showingQueue && sortBy === "original";
  const addedAtByTrack = useMemo(() => {
    const m = new Map<Track, string | null | undefined>();
    if (!isLocal) tracks.forEach((t, idx) => m.set(t, remoteAddedAts[idx]));
    return m;
  }, [tracks, isLocal, remoteAddedAts]);
  const sortedTracks = useMemo(
    () => sortTracks(displayedTracks, sortBy, (t) => Date.parse(addedAtByTrack.get(t) ?? "") || 0),
    [displayedTracks, sortBy, addedAtByTrack],
  );

  /* Base de los modos: el orden REAL de la playlist con el mismo filtro y orden
     visual, pero NUNCA la cola viva. Pasar la cola transformada como base hacía
     que la mezcla anterior se guardara como «orden original» (apagar el modo no
     devolvía la lista a su sitio) y que sus insignias se arrastraran al
     siguiente modo. */
  const modeBarTracks: Track[] = useMemo(() => {
    if (!query && sourceFilter === "all" && sortBy === "original" && manualOrder) return manualOrder;
    const bySource = filterPlaylistTracksBySource(tracks, sourceFilter);
    const filtered = query ? bySource.filter((t) => matchesPlaybackFilter(t, query)) : bySource;
    return sortTracks(
      filtered,
      sortBy,
      (t) => Date.parse(addedAtByTrack.get(t) ?? "") || 0,
    );
  }, [tracks, query, sourceFilter, sortBy, manualOrder, addedAtByTrack]);
  const tableTracks = sortBy === "original" && canReorder ? (manualOrder ?? displayedTracks) : sortedTracks;

  // addedAts alineados con lo visible (las fechas viajan con su cancion al
  // arrastrar y al ordenar).
  const visibleAddedAts =
    isLocal || showingQueue
      ? undefined
      : manualOrder || sortBy !== "original"
        ? tableTracks.map((t) => addedAtByTrack.get(t))
        : remoteAddedAts;
  const sortOptions = trackSortOptions(!isLocal && !showingQueue);
  const total = displayedTracks.reduce((a, t) => a + t.durationMs, 0);
  const restricted = !isLocal && (loaded?.restricted === true || (itemsDone && remoteTracks.length === 0 && playlistCount(meta ?? ({} as SpPlaylist)) > 0));

  const handleSaveEdit = async () => {
    if (isLocal) {
      await updatePlaylist(id, { name: titleInput, description: descInput });
      setEditingTitle(false);
      return;
    }
    setSavingEdit(true);
    setEditError(null);
    try {
      await sp(`playlists/${id}`, {
        method: "PUT",
        body: JSON.stringify({ name: titleInput.trim(), description: descInput }),
      });
      await mutateGlobal(
        (key) => typeof key === "string" && key.startsWith(`playlists/${id}?`),
      );
      setEditingTitle(false);
    } catch (e) {
      const status = (e as ApiError).status;
      setEditError(
        status === 403
          ? "Spotify solo deja editar tus propias playlists (o esta sesión es de solo lectura)."
          : `No se pudo guardar: ${(e as Error).message || "inténtalo de nuevo."}`,
      );
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDelete = async () => {
    if (isLocal) {
      const name = localData?.name ?? "la playlist";
      if (confirm(`¿Eliminar la playlist «${name}»? Se moverá a la papelera (recuperable 30 días).`)) {
        await deletePlaylist(id);
        navigate({ type: "home" });
        toast(`Playlist «${name}» movida a la papelera`, {
          action: { label: "Abrir papelera", fn: () => navigate({ type: "trash" }) },
        });
      }
    }
  };

  const handleRemoveTrack = async (t: Track) => {
    if (!isLocal) return;
    await removeTrackFromPlaylist(id, t.key);
    toast(`«${t.title}» quitada de la playlist`, {
      action: { label: "Deshacer", fn: () => void addTrackToPlaylist(id, t) },
    });
  };

  const [removeError, setRemoveError] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  /* Quitar de una playlist de Spotify: parche optimista por clave (funciona
     incluso con la tabla barajada) + una sola llamada DELETE. Solo se
     revalida si falla, para revertir al estado real del servidor. */
  const handleRemoveSpotify = async (t: Track) => {
    if (isLocal || !t.uri) return;
    setRemoveError(null);
    const targetKey = t.key;
    // Parche optimista sobre la lista de entradas crudas (funciona incluso
    // con la tabla barajada); solo se revalida si falla.
    transformSpFast<Entry>(itemsKey, (entries) =>
      entries.filter((e) => !isTrackEntry(e) || toTrack((e.item ?? e.track)!).key !== targetKey),
    );
    try {
      await sp(`playlists/${id}/items`, {
        method: "DELETE",
        body: JSON.stringify({ items: [{ uri: t.uri }] }),
      });
      toast(`«${t.title}» quitada de Spotify`, {
        action: {
          label: "Deshacer",
          fn: () =>
            void sp(`playlists/${id}/items`, {
              method: "POST",
              body: JSON.stringify({ uris: [t.uri] }),
            }),
        },
      });
    } catch (e) {
      const status = (e as ApiError).status;
      // Revertir al estado real del servidor (recarga progresiva).
      invalidateSpFast(itemsKey);
      setRemoveError(
        status === 403
          ? "Spotify no permite quitar canciones de esta playlist (solo las tuyas o colaborativas)."
          : `No se pudo quitar de Spotify: ${(e as Error).message || "inténtalo de nuevo."}`,
      );
    }
  };

  /* Reordenar por arrastre: de (prev, next) sale el unico movimiento (from, to).
     Compara por identidad de objeto, asi los duplicados no confunden el calculo. */
  const findSingleMove = (prev: Track[], next: Track[]): { from: number; to: number } | null => {
    if (prev.length !== next.length) return null;
    let same = true;
    for (let i = 0; i < prev.length; i++) {
      if (prev[i] !== next[i]) {
        same = false;
        break;
      }
    }
    if (same) return null;
    for (let to = 0; to < next.length; to++) {
      const m = next[to];
      if (!m) return null;
      const from = prev.indexOf(m);
      if (from < 0) return null;
      let ok = true;
      for (let i = 0, j = 0; i < prev.length; i++) {
        if (prev[i] === m) continue;
        if (next[j] === m) j++;
        if (prev[i] !== next[j]) {
          ok = false;
          break;
        }
        j++;
      }
      if (ok) return { from, to };
    }
    return null;
  };

  const commitReorder = async () => {
    const next = manualOrder;
    if (!next) return;
    if (isLocal) {
      await setPlaylistTrackOrder(id, next);
      setManualOrder(null);
      return;
    }
    // Remoto: un solo PUT con el tramo movido; si Spotify lo rechaza (403),
    // se revierte al orden del servidor con el mismo aviso que al quitar.
    const move = findSingleMove(tracks, next);
    if (!move) {
      setManualOrder(null);
      return;
    }
    setRemoveError(null);
    try {
      await sp(`playlists/${id}/tracks`, {
        method: "PUT",
        body: JSON.stringify({
          range_start: move.from,
          range_length: 1,
          insert_before: move.from < move.to ? move.to + 1 : move.to,
        }),
      });
      // Aplica el mismo movimiento a las entradas crudas (1:1 con tracks
      // tras el filtro valid). Sin re-peticion ni parpadeo.
      transformSpFast<Entry>(itemsKey, (entries) => {
        const validIdx: number[] = [];
        entries.forEach((e, i) => {
          if (isTrackEntry(e)) validIdx.push(i);
        });
        const fromEntry = validIdx[move.from];
        const toEntry = validIdx[move.to];
        if (fromEntry === undefined || toEntry === undefined) return entries;
        const out = [...entries];
        const [moved] = out.splice(fromEntry, 1);
        out.splice(toEntry, 0, moved);
        return out;
      });
      setManualOrder(null);
    } catch (e) {
      // El estado del servidor nunca se toco: basta descartar el orden
      // provisional (que ES el orden del servidor). Sin re-peticion.
      const status = (e as ApiError).status;
      setManualOrder(null);
      setRemoveError(
        status === 403
          ? "Spotify no permite reordenar esta playlist (solo las tuyas o colaborativas)."
          : `No se pudo reordenar en Spotify: ${(e as Error).message || "inténtalo de nuevo."}`,
      );
    }
  };

  const handleSync = async () => {
    if (!isLocal) return;
    setSyncing(true);
    setSyncMessage(null);
    try {
      await syncPlaylistToSpotify(id);
      setSyncMessage("Playlist y canciones sincronizadas con Spotify.");
    } catch (e) {
      setSyncMessage((e as Error).message || "Spotify no aceptó la sincronización.");
    } finally {
      setSyncing(false);
    }
  };

  const handleCopyCollaborativeInvite = async () => {
    const spotifyId = isLocal ? localData?.spotifyId : id;
    if (!spotifyId) return;
    setCreatingInvite(true);
    try {
      let inviteUrl = isLocal ? getLocalPlaylistInviteLink(id) : null;
      if (!inviteUrl) {
        const response = await sp<{ inviteUrl?: string }>(`playlists/${spotifyId}/invite`, { method: "POST" });
        inviteUrl = response.inviteUrl ?? null;
      }
      if (!inviteUrl) throw new Error("Spotify no devolvió el enlace de invitación.");
      try {
        await navigator.clipboard.writeText(inviteUrl);
        toast("Invitación colaborativa copiada · válida por 7 días");
      } catch {
        toast(`No se pudo copiar. Enlace de invitación válido por 7 días: ${inviteUrl}`, { duration: 10_000 });
      }
    } catch (error) {
      toast(`No se pudo crear la invitación: ${(error as Error).message || "inténtalo de nuevo."}`);
    } finally {
      setCreatingInvite(false);
    }
  };

  // Menú «⋮» de la playlist (hoja estilo Spotify) y edición de nombre/datos.
  const [sheetOpen, setSheetOpen] = useState(false);
  const [snakeOpen, setSnakeOpen] = useState(false);
  // Pantalla «Agregar a esta playlist»: sugiere según las canciones de ESTA
  // playlist (radio de Spotify con semillas propias) y agrega aquí mismo.
  const [addSongsOpen, setAddSongsOpen] = useState(false);
  const trackKeys = useMemo(() => new Set(tracks.map((t) => t.key)), [tracks]);
  // Semillas de recomendación: de lo agregado más recientemente a lo más antiguo
  // (como Spotify, las sugerencias siguen hacia dónde está creciendo la lista).
  const addSeeds = useMemo(() => {
    if (isLocal) return [...tracks].reverse();
    const dated = tracks.map((t, i) => ({ t, i, at: Date.parse(addedAtByTrack.get(t) ?? "") || 0 }));
    dated.sort((x, y) => y.at - x.at || y.i - x.i);
    return dated.map((d) => d.t);
  }, [tracks, isLocal, addedAtByTrack]);
  const addTrackHere = async (t: Track) => {
    if (isLocal) {
      await addTrackToPlaylist(id, t);
      return;
    }
    if (!t.uri) throw new Error("Esta canción no existe en Spotify.");
    await sp(`playlists/${id}/items`, { method: "POST", body: JSON.stringify({ uris: [t.uri] }) });
    refreshSpFast(itemsKey);
  };
  /* ----------------------------- «Mejorar» ----------------------------- */
  const enhanced = useEnhanced(id);
  const [enhanceTracks, setEnhanceTracks] = useState<Track[]>([]);
  const [enhanceLoading, setEnhanceLoading] = useState(false);
  const enhanceDismissed = useRef(new Set<string>());
  const autoDownloadOn = useAutoDownloads().includes(id);
  const canEnhance = !isManagedDaily && (isLocal || Boolean(meta)) && tracks.length > 0 && (isLocal || itemsDone);
  const enhanceActive = enhanced && canEnhance && !mixView && !filter && !genreFilter && sourceFilter === "all" && !showingQueue && sortBy === "original";
  useEffect(() => {
    if (!enhanced || !canEnhance) { setEnhanceTracks([]); return; }
    let cancelled = false;
    const want = enhanceCount(tracks.length);
    setEnhanceLoading(true);
    void (async () => {
      const found: Track[] = [];
      const seen = new Set<string>(enhanceDismissed.current);
      for (let round = 0; round < 3 && found.length < want; round++) {
        const batch = await fetchPlaylistRecommendations(addSeeds, round, seen, want - found.length).catch(() => []);
        for (const reco of batch) {
          if (seen.has(reco.track.key)) continue;
          seen.add(reco.track.key);
          found.push(reco.track);
        }
        if (batch.length === 0) break;
      }
      if (!cancelled) { setEnhanceTracks(found.slice(0, want)); setEnhanceLoading(false); }
    })();
    return () => { cancelled = true; };
    // Solo al encender o cuando cambia la playlist (no en cada render).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enhanced, canEnhance, id, tracks.length]);
  const toggleEnhance = () => {
    setEnhanced(id, !enhanced);
    toast(enhanced ? "Playlist sin mejorar: vuelven a sonar solo tus canciones." : "Mejorando: añadimos sugerencias entre tus canciones. Toca + para quedarte con las que te gusten.");
  };
  const addEnhanced = async (t: Track) => {
    try {
      await addTrackHere({ ...t, isRecommended: undefined, recommendBadge: undefined, recommendationReason: undefined });
      setEnhanceTracks((list) => list.filter((x) => x.key !== t.key));
      toast(`«${t.title}» añadida a la playlist`);
    } catch (error) {
      toast(error instanceof Error ? error.message : "No se pudo añadir la canción.");
    }
  };
  const enhancedTable = useMemo(() => enhanceInterleave(tableTracks, enhanceTracks), [tableTracks, enhanceTracks]);
  const dismissEnhanced = (t: Track) => {
    enhanceDismissed.current.add(t.key);
    setEnhanceTracks((list) => list.filter((x) => x.key !== t.key));
  };

  const removeTrackHere = async (t: Track) => {
    if (isLocal) {
      await removeTrackFromPlaylist(id, t.key);
      return;
    }
    await handleRemoveSpotify(t);
  };
  const playlistKind = isManagedDaily
    ? localData?.managed === "daily-discoveries" ? "Playlist diaria · solo en ONDA" : "Playlist semanal · solo en ONDA"
    : localData?.autoRefresh?.intervalDays
      ? localData.autoRefresh.source === "spotify-top-tracks"
        ? "Top personal · renovación desde ONDA"
        : "Selección de DJ Livi · renovación desde ONDA"
      : isLocal
        ? localData?.collaborative
          ? "Playlist colaborativa · Spotify"
          : "Playlist creada por ti"
        : meta?.collaborative
          ? "Playlist colaborativa"
          : "Playlist";
  const canEditPlaylist = (isLocal && !isManagedDaily) || (!isLocal && Boolean(meta));
  const openEdit = () => {
    if (isLocal) {
      if (localData) {
        setTitleInput(localData.name);
        setDescInput(localData.description);
      }
    } else if (meta) {
      setTitleInput(meta.name);
      setDescInput(stripHtml(meta.description ?? ""));
    }
    setEditError(null);
    setEditingTitle(true);
  };
  const sheetActions: PlaylistSheetAction[] = [];
  if (tracks.length > 0 && (isLocal || meta)) {
    sheetActions.push({
      id: "download",
      label: "Descargar",
      run: () => {
        void queueDownloads(tracks, { id, name: playlistTitle, image })
          .then((added) =>
            player.flash(
              added
                ? `${added} ${added === 1 ? "descarga añadida" : "descargas añadidas"}. Mira el progreso en Descargas.`
                : `“${playlistTitle}” ya está organizada en Descargas.`,
            ),
          )
          .catch((error: unknown) =>
            player.flash(error instanceof Error ? error.message : "No se pudo iniciar la descarga."),
          );
      },
    });
  }
  if (!isManagedDaily) {
    sheetActions.push({
      id: "add",
      label: "Agregar a esta playlist",
      run: () => setAddSongsOpen(true),
    });
  }
  if (canEditPlaylist) sheetActions.push({ id: "edit", label: "Nombre y datos", run: openEdit });
  sheetActions.push({
    id: "taste",
    label: tasteExcluded ? "Incluir en tu perfil de gustos" : "Excluir de tu perfil de gustos",
    run: () => {
      setTasteExcluded(id, !tasteExcluded);
      toast(tasteExcluded
        ? "Esta playlist vuelve a contar para tus recomendaciones y tu Wrapped."
        : "Lo que escuches desde esta playlist ya no contará para tus recomendaciones, estadísticas ni Wrapped.");
    },
  });
  if (tracks.length >= 3) {
    sheetActions.push({ id: "snake", label: "Jugar a la culebrita", run: () => setSnakeOpen(true) });
  }
  if ((isLocal && localData?.collaborative && localData.spotifyId) || (!isLocal && meta?.collaborative)) {
    sheetActions.push({
      id: "invite",
      label: "Invitar colaboradores",
      run: () => void handleCopyCollaborativeInvite(),
    });
  }
  if (isLocal && !isManagedDaily && !localData?.spotifyId && !hasYouTubeOnlyTracks) {
    sheetActions.push({ id: "sync", label: "Sincronizar con Spotify", run: () => void handleSync() });
  }
  if (!isLocal) {
    sheetActions.push({ id: "refresh", label: "Actualizar desde Spotify", run: () => refreshSpFast(itemsKey) });
  }
  if (isLocal && !isManagedDaily) {
    sheetActions.push({ id: "delete", label: "Eliminar playlist", run: () => void handleDelete() });
  }

  if (!isLocal && metaErr && itemsErr) {
    return <ErrorState title="No pudimos abrir esta playlist" text="Puede que se haya eliminado o que Spotify haya limitado el acceso." />;
  }

  if (
    isLocal &&
    (!localData || (isManagedDaily && localData.ownerUserId !== getTasteScopeId()))
  ) {
    return <ErrorState title="Playlist no encontrada" text="La playlist local fue eliminada o pertenece a otra cuenta." />;
  }

  return (
    <div>
      {!isLocal && !meta ? (
        <div className="px-4 pb-6 pt-14 md:px-6"><HeaderSkeleton /></div>
      ) : (
        <div
          /* Teléfono: diseño de la app de Spotify (búsqueda arriba, portada centrada).
             PC (md+): diseño de Spotify web — portada a la izquierda y título enorme,
             play primero y la búsqueda/orden debajo. Mismo DOM, reordenado con `order`. */
          className="flex flex-col px-4 pb-1 pt-4 md:px-6 md:pt-10"
          style={{ background: `linear-gradient(180deg, ${color ?? "#535353"} 0%, rgba(18,18,18,0) 140%)` }}
        >
          {/* Fila superior: búsqueda en la playlist (ancha y legible) + menú «⋮» */}
          <div className="order-1 flex items-center gap-2 md:order-4 md:mt-5">
            {tracks.length > 0 && (
              <label
                className="group flex h-12 min-w-0 flex-1 cursor-text items-center gap-3 rounded-xl border border-white/20 bg-black/45 px-4 shadow-[0_6px_20px_rgba(0,0,0,0.25)] backdrop-blur-md transition-colors focus-within:border-white/70 focus-within:bg-black/60 md:max-w-xl"
              >
                <Search className="h-5 w-5 shrink-0 text-white/75 group-focus-within:text-white" aria-hidden />
                <input
                  type="search"
                  enterKeyHint="search"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Escape" && filter) { e.preventDefault(); setFilter(""); } }}
                  placeholder="Buscar en esta playlist"
                  aria-label="Buscar en esta playlist"
                  className="h-full w-full min-w-0 bg-transparent text-base font-medium text-white caret-green placeholder:font-normal placeholder:text-white/60 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
                />
                {filter && (
                  <button
                    type="button"
                    onClick={() => setFilter("")}
                    aria-label="Limpiar búsqueda"
                    className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white/15 text-white hover:bg-white/25"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </label>
            )}
            <button
              type="button"
              aria-label="Opciones de la playlist"
              title="Opciones de la playlist"
              onClick={() => setSheetOpen(true)}
              className="ml-auto grid h-12 w-12 shrink-0 place-items-center rounded-full text-white transition-colors hover:bg-white/10"
            >
              <MoreVertical className="h-6 w-6" />
            </button>
          </div>
          {tracks.length > 0 && (
            <div className="order-2 mt-2.5 flex items-center justify-between gap-3 md:order-5">
              <p className="min-w-0 truncate text-xs font-medium text-white/75" aria-live="polite">
                {filter || sourceFilter !== "all" || genreFilter
                  ? `${displayedTracks.length} de ${tracks.length} ${tracks.length === 1 ? "canción" : "canciones"}`
                  : ""}
              </p>
              <SortSelect
                value={sortBy}
                onChange={(v) => setSortBy(v as TrackSortBy)}
                options={sortOptions}
                ariaLabel="Ordenar playlist por"
              />
            </div>
          )}

          {genreChipsEnabled && genreChips.length > 1 && (
            <div className="no-scrollbar order-3 -mx-4 mt-3 flex gap-2 overflow-x-auto px-4 md:order-6 md:-mx-6 md:px-6" aria-label="Filtrar por género">
              {genreChips.map((genre) => {
                const active = genreFilter === genre;
                return (
                  <button
                    key={genre}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setGenreFilter(active ? null : genre)}
                    className={`shrink-0 whitespace-nowrap rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors ${active ? "bg-white text-black" : "bg-black/30 text-white hover:bg-white/20"}`}
                  >
                    {genreLabel(genre)}
                  </button>
                );
              })}
            </div>
          )}

          {/* Portada: centrada en el teléfono, a la izquierda del título en PC (como Spotify). */}
          <div className="order-4 md:order-1 md:flex md:items-end md:gap-6">
          <div className="md:shrink-0">
          <Cover
            src={image}
            alt={playlistTitle}
            className="mx-auto mt-6 h-44 w-44 shadow-[0_20px_60px_rgba(0,0,0,0.6)] md:mx-0 md:mt-0 md:h-56 md:w-56 xl:h-60 xl:w-60"
            rounded="rounded-[4px]"
          />
          {editingTitle && isLocal && !isManagedDaily && (
            <div className="mt-3 flex justify-center gap-2">
              <label className="cursor-pointer rounded-full border border-white/30 px-4 py-1.5 text-xs font-bold hover:border-white">
                Cambiar portada
                <input
                  type="file"
                  accept="image/*"
                  className="sr-only"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (!file) return;
                    void fileToCoverDataUrl(file)
                      .then((cover) => updatePlaylist(id, { image: cover }))
                      .then(() => toast(localData?.spotifyId ? "Portada cambiada en ONDA (Spotify conserva la suya)." : "Portada cambiada."))
                      .catch((error: unknown) => toast(error instanceof Error ? error.message : "No se pudo cambiar la portada."));
                  }}
                />
              </label>
              {image?.startsWith("data:image/") && (
                <button
                  type="button"
                  onClick={() => void updatePlaylist(id, { image: localData?.tracks.find((t) => t.image)?.image ?? null }).then(() => toast("Portada personalizada quitada."))}
                  className="rounded-full px-3 py-1.5 text-xs font-semibold text-sub hover:text-white"
                >
                  Quitar
                </button>
              )}
            </div>
          )}

          </div>
          <div className="min-w-0 md:flex-1 md:pb-1">
          <p className="mt-6 text-xs font-medium text-white/70 md:mt-0 md:text-sm md:text-white">{playlistKind}</p>
          <div className="mt-1">
            {editingTitle ? (
              <div className="flex flex-col gap-2">
                <input
                  autoFocus
                  value={titleInput}
                  onChange={(e) => setTitleInput(e.target.value)}
                  placeholder="Nombre de la playlist"
                  className="rounded-lg border border-white/30 bg-black/60 px-3 py-1.5 text-2xl font-black text-white outline-none focus:border-green md:text-4xl"
                />
                <input
                  value={descInput}
                  onChange={(e) => setDescInput(e.target.value)}
                  placeholder="Descripción opcional…"
                  className="rounded-lg border border-white/20 bg-black/50 px-3 py-1 text-xs text-white outline-none focus:border-green"
                />
                <div className="flex gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => void handleSaveEdit()}
                    disabled={savingEdit}
                    className="inline-flex items-center gap-1 rounded-full bg-green px-4 py-1 text-xs font-bold text-black hover:bg-green-hi disabled:opacity-60"
                  >
                    {savingEdit ? (
                      "Guardando…"
                    ) : (
                      <>
                        <Check className="h-3.5 w-3.5" /> Guardar
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingTitle(false)}
                    className="rounded-full border border-white/20 px-3 py-1 text-xs font-semibold text-sub hover:text-white"
                  >
                    Cancelar
                  </button>
                </div>
                {editError && <p className="text-xs font-medium text-red-300">{editError}</p>}
              </div>
            ) : (
              <h1 className="break-words text-[28px] font-extrabold leading-tight tracking-tight md:text-[clamp(2.5rem,5.5vw,5.75rem)] md:font-black md:leading-[1.05]">
                {playlistTitle}
              </h1>
            )}
          </div>
          <div className="mt-1.5 text-sm text-sub">
              {playlistDesc && !editingTitle && (
                <p className="mb-2 line-clamp-2 max-w-2xl whitespace-pre-wrap text-sub">{playlistDesc}</p>
              )}
              <b className="text-white">{playlistOwner}</b>
              {` · ${shownCount} ${shownCount === 1 ? "canción" : "canciones"}`}
              {total > 0 && `, ${humanDuration(total)}`}
              {isLocal && hasYouTubeOnlyTracks && (
                <span className="mt-2 block text-xs text-amber-200">
                  Incluye canciones de YouTube; esta playlist se guarda solo en ONDA y no se sincroniza con Spotify.
                </span>
              )}
              {isLocal && !localData?.spotifyId && !isManagedDaily && !hasYouTubeOnlyTracks && (
                <span className="mt-2 block text-xs text-amber-200">Playlist local — aún no está sincronizada con Spotify.</span>
              )}
              {isManagedDaily && (
                <span className="mt-2 block text-xs text-sub">Se renueva a diario al abrir ONDA. No modifica Spotify.</span>
              )}
              {localData?.autoRefresh?.intervalDays != null && (
                <span className="mt-2 block text-xs text-sub">
                  DJ Livi la actualiza cada {localData.autoRefresh.intervalDays} {localData.autoRefresh.intervalDays === 1 ? "día" : "días"} al abrir ONDA en este navegador.
                </span>
              )}
              {localData?.autoRefresh?.lastError && (
                <span className="mt-1 block text-xs text-amber-200">No se pudo actualizar automáticamente: {localData.autoRefresh.lastError}</span>
              )}
              {localData?.spotifySyncError && (
                <span className="mt-1 block text-xs text-amber-200">{localData.spotifySyncError}</span>
              )}
              {syncMessage && <span className="mt-1 block text-xs text-green-hi">{syncMessage}</span>}
          </div>
          </div>
          </div>

          {tracks.length > 0 && (
            <>
              {/* Acciones: teléfono — descarga a la izquierda y play a la derecha; PC — play primero, como Spotify web. */}
              <div className="order-5 mt-3 flex items-center justify-between gap-3 md:order-2 md:mt-6 md:flex-row-reverse md:justify-end md:gap-5">
                <div className="flex items-center gap-1.5">
                  {(isLocal || meta) && (
                    <DownloadButton tracks={tracks} playlist={{ id, name: playlistTitle, image }} compact />
                  )}
                  {isLocal && isAndroid() && (
                    <button
                      type="button"
                      aria-pressed={autoDownloadOn}
                      onClick={() => {
                        setAutoDownload(id, !autoDownloadOn);
                        toast(autoDownloadOn ? "Descarga automática desactivada" : "Se mantendrá descargada con Wi-Fi, también cuando se renueve");
                      }}
                      title="Descarga automática con Wi-Fi"
                      className={`rounded-full px-3 py-1.5 text-xs font-bold transition-colors ${autoDownloadOn ? "bg-green/20 text-green" : "text-white/70 hover:bg-white/10 hover:text-white"}`}
                    >
                      {autoDownloadOn ? "Auto ✓" : "Auto"}
                    </button>
                  )}
                  {canEnhance && (
                    <button
                      type="button"
                      onClick={toggleEnhance}
                      aria-pressed={enhanced}
                      title={enhanced ? "Quitar las sugerencias" : "Intercalar canciones sugeridas"}
                      className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-bold transition-colors ${
                        enhanced ? "border-emerald-300/60 bg-emerald-400/15 text-emerald-200" : "border-white/25 text-white/80 hover:border-white hover:text-white"
                      }`}
                    >
                      {enhanced && enhanceLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                      {enhanced ? "Mejorada" : "Mejorar"}
                    </button>
                  )}
                  {!isLocal && (
                    <button
                      type="button"
                      onClick={() => refreshSpFast(itemsKey)}
                      title="Actualizar desde Spotify"
                      aria-label="Actualizar desde Spotify"
                      className="shrink-0 rounded-full p-2 text-sub transition hover:bg-white/10 hover:text-white active:scale-90"
                    >
                      <RefreshCw className={`h-5 w-5${itemsDone ? "" : " animate-spin"}`} />
                    </button>
                  )}
                </div>
                <PlayButton
                  className="h-14 w-14 shrink-0"
                  playing={isCtx && !player.paused}
                  onClick={() => (isCtx ? player.toggle() : playFrom(sortedTracks, 0))}
                />
              </div>

              {/* Píldoras deslizables: Agregar / Nombre y datos / colaboración */}
              <div className="no-scrollbar order-6 -mx-4 mt-3 flex items-center gap-2 overflow-x-auto px-4 md:order-3 md:-mx-6 md:px-6">
                <button
                  type="button"
                  onClick={() => setMixViewId(mixView ? null : id)}
                  aria-pressed={mixView}
                  title="Transiciones entre canciones, al estilo DJ"
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-bold transition-colors ${
                    mixView ? "bg-white text-black" : mixEnabled ? "bg-gradient-to-r from-[#5b8def] to-[#b06ee8] text-white" : "bg-white/10 text-white hover:bg-white/20"
                  }`}
                >
                  <AudioWaveform className="h-4 w-4" /> {mixView ? "Listo" : "Mix"}
                </button>
                {!isManagedDaily && (
                  <button
                    type="button"
                    onClick={() => setAddSongsOpen(true)}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-white/10 px-3.5 py-1.5 text-sm font-medium text-white transition-colors hover:bg-white/20"
                  >
                    <Plus className="h-4 w-4" /> Agregar
                  </button>
                )}
                {canEditPlaylist && !editingTitle && (
                  <button
                    type="button"
                    onClick={openEdit}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-white/10 px-3.5 py-1.5 text-sm font-medium text-white transition-colors hover:bg-white/20"
                  >
                    <Edit3 className="h-4 w-4" /> Nombre y datos
                  </button>
                )}
                {((isLocal && localData?.collaborative && localData.spotifyId) || (!isLocal && meta?.collaborative)) && (
                  <button
                    type="button"
                    disabled={creatingInvite}
                    onClick={() => void handleCopyCollaborativeInvite()}
                    title="Crear un enlace de invitación válido por 7 días"
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-amber-200/30 bg-amber-200/10 px-3.5 py-1.5 text-sm font-bold text-amber-100 transition-colors hover:bg-amber-200/15 disabled:cursor-wait disabled:opacity-60"
                  >
                    {creatingInvite ? <Loader2 className="h-4 w-4 animate-spin" /> : <Link2 className="h-4 w-4" />}
                    {creatingInvite ? "Preparando…" : "Invitar colaboradores"}
                  </button>
                )}
                {isLocal && !isManagedDaily && !localData?.spotifyId && !hasYouTubeOnlyTracks && (
                  <button
                    type="button"
                    disabled={syncing}
                    onClick={() => void handleSync()}
                    title="Crear esta playlist y copiar sus canciones a Spotify"
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-green px-3.5 py-1.5 text-sm font-bold text-black transition-colors hover:bg-green-hi disabled:opacity-60"
                  >
                    <CloudUpload className={`h-4 w-4 ${syncing ? "animate-pulse" : ""}`} />
                    {syncing ? "Sincronizando…" : "Sincronizar con Spotify"}
                  </button>
                )}
                {isLocal && (
                  <label className="flex h-9 shrink-0 items-center gap-2 rounded-full bg-white/10 px-3 text-xs font-semibold text-sub">
                    <span className="sr-only">Filtrar canciones por fuente</span>
                    <select
                      value={sourceFilter}
                      onChange={(event) => {
                        setSourceFilter(event.target.value as PlaylistSourceFilter);
                        setManualOrder(null);
                      }}
                      aria-label="Filtrar canciones por fuente"
                      className="max-w-44 bg-transparent text-white outline-none"
                    >
                      <option value="all" className="bg-panel">Todas las fuentes · {tracks.length}</option>
                      <option value="spotify" className="bg-panel">Spotify · {sourceCounts.spotify}</option>
                      <option value="youtube" className="bg-panel">YouTube · {sourceCounts.youtube}</option>
                    </select>
                  </label>
                )}
              </div>

              <div className="order-7 mt-2 pb-3">
                <PlaylistModeBar tracks={modeBarTracks} contextId={id} loading={!isLocal && !itemsDone} />
              </div>
            </>
          )}
        </div>
      )}

      {addSongsOpen && (
        <AddSongsScreen
          title="Agregar a esta playlist"
          seeds={addSeeds}
          excludeKeys={trackKeys}
          custom={{
            isAdded: (t) => trackKeys.has(t.key),
            add: addTrackHere,
            remove: removeTrackHere,
          }}
          onClose={() => setAddSongsOpen(false)}
        />
      )}

      {snakeOpen && (
        <SnakeGame
          playlistId={id}
          playlistName={playlistTitle}
          tracks={tracks}
          onClose={() => setSnakeOpen(false)}
          onStartMusic={() => {
            // La música de la playlist acompaña la partida (si ya suena, no se toca).
            if (player.contextId !== id) playFrom(tracks, Math.floor(Math.random() * tracks.length));
            else if (player.paused) void player.toggle();
          }}
          onEat={(track) => {
            // Suena la que te acabas de comer; si termina, sigue la playlist desde ahí.
            const at = tracks.findIndex((t) => t.key === track.key);
            if (at >= 0) playFrom(tracks, at);
          }}
          onPlayEaten={(eaten) => player.play(eaten, 0, `snake:${id}`)}
        />
      )}

      {sheetOpen && (
        <PlaylistSheet
          name={playlistTitle}
          owner={playlistOwner}
          image={image}
          spotifyId={isLocal ? localData?.spotifyId ?? null : id}
          kind={playlistKind}
          actions={sheetActions}
          onClose={() => setSheetOpen(false)}
        />
      )}

      {!isLocal && itemsErr ? (
        <ErrorState title="No pudimos cargar las canciones" text="Vuelve a intentarlo en unos segundos." />
      ) : !isLocal && !itemsDone && remoteTracks.length === 0 ? (
        <TableSkeleton />
      ) : restricted ? (
        <div className="mx-4 mt-4 flex flex-col items-center gap-3 rounded-xl bg-card px-6 py-10 text-center md:mx-6">
          <Lock className="h-8 w-8 text-sub" />
          <p className="text-lg font-bold">Spotify no permite leer esta playlist</p>
          <p className="max-w-md text-sm text-sub">
            Desde 2026 Spotify solo deja a las apps personales ver las canciones de playlists creadas por ti o
            colaborativas. Las playlists de Spotify u otros usuarios solo muestran su portada.
          </p>
          {meta && (
            <button
              type="button"
              onClick={() => {
                setQuery(meta.name);
                navigate({ type: "search" });
              }}
              className="mt-2 flex items-center gap-2 rounded-full bg-white px-5 py-2.5 text-sm font-bold text-black hover:scale-105"
            >
              <Search className="h-4 w-4" />
              Buscar «{meta.name}»
            </button>
          )}
        </div>
      ) : tracks.length === 0 ? (
        <div className="mx-4 my-8 rounded-xl border border-dashed border-white/10 p-8 text-center md:mx-6">
          <p className="font-bold text-white">Esta playlist aún no tiene canciones</p>
          <p className="mt-1 text-xs text-sub">
            Ve al buscador o a cualquier álbum y pulsa el icono <span className="font-bold text-white">+</span> en
            las canciones que quieras añadir.
          </p>
        </div>
      ) : displayedTracks.length === 0 ? (
        <div className="mx-4 my-8 rounded-xl border border-dashed border-white/10 p-8 text-center md:mx-6">
          <p className="font-bold text-white">
            {query
              ? `Sin resultados para «${filter}»`
              : `No hay canciones de ${sourceFilter === "youtube" ? "YouTube" : "Spotify"} en esta playlist.`}
          </p>
          <p className="mt-1 text-xs text-sub">
            {query ? "Prueba con otro título, artista o álbum." : "Cambia el filtro de fuente para ver las demás canciones."}
          </p>
        </div>
      ) : (
        <>
          {removeError && (
            <div className="mx-4 mb-3 flex items-start gap-2 rounded-xl border border-red-400/30 bg-red-500/10 px-4 py-3 text-sm text-red-200 md:mx-6">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <p>{removeError}</p>
            </div>
          )}
          {mixView && !filter && sourceFilter === "all" ? (
            <PlaylistMixPanel playlistId={id} tracks={tableTracks} onPlayRow={(i) => playFrom(tableTracks, i)} />
          ) : (
          <TrackTable
            playlistId={id}
            tracks={enhanceActive ? enhancedTable : tableTracks}
            onAddRecommended={enhanceActive ? (t) => void addEnhanced(t) : undefined}
          addedAts={enhanceActive ? undefined : visibleAddedAts}
          showDate={!isLocal && !(isCtx && player.shuffleMode !== "off")}
          onPlayRow={(i) => {
            if (!filter && sourceFilter === "all" && isCtx && player.shuffleMode !== "off" && player.queue.length > 0) {
              player.playAt(i);
            } else {
              playFrom(enhanceActive ? enhancedTable : tableTracks, i);
            }
          }}
          onOpenAlbum={(a) => navigate({ type: "album", id: a })}
          onOpenArtist={(a) => navigate({ type: "artist", id: a })}
          onRemoveTrack={isManagedDaily ? undefined : (t) => {
            if (enhanceActive && t.isRecommended) { dismissEnhanced(t); return; }
            void (isLocal ? handleRemoveTrack(t) : handleRemoveSpotify(t));
          }}
          onReorder={canReorder && !enhanceActive ? setManualOrder : undefined}
          onReorderEnd={canReorder && !enhanceActive ? () => void commitReorder() : undefined}
          />
          )}
          {!mixView && !filter && sourceFilter === "all" && !isManagedDaily && canEditPlaylist && tracks.length > 0 && (
            <PlaylistRecommendations recentFirst={addSeeds} ready={isLocal || itemsDone} onAdd={addTrackHere} />
          )}
        </>
      )}
    </div>
  );
}
