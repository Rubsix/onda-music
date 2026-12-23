"use client";

import { AlertTriangle, CheckCheck, ChevronDown, ChevronLeft, Download, FolderOutput, Heart, ListMusic, Play, RotateCcw, Search as SearchIcon, Trash2, WifiOff, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { primeOfflineCors, primeOfflineStream, usePlayer } from "@/hooks/player";
import { exportTrackOffline, humanBytes, removeTrackOffline, useOfflineIndex, type OfflineEntry } from "@/lib/offline";
import { cancelDownload, dismissDownload, getChargingOnly, getWifiOnly, queueDownloads, removeDownloadFromPlaylist, setChargingOnly, setWifiOnly, useDownloads } from "@/lib/downloads";
import { getDownloadBackgroundIgnored } from "@/lib/download-background";
import { getDownloadStorageStatus, type DownloadStorageStatus } from "@/lib/download-storage";
import { downloadPlaylistFor, isDownloadedAlbumCollection, type DownloadPlaylistRef } from "@/lib/download-collections";
import { WEEKLY_OFFLINE_PLAYLIST, getWeeklyOfflineSettings } from "@/lib/offline-weekly";
import { isAndroid, Onda } from "@/lib/native";
import { useLikes } from "@/hooks/useLikes";
import { artistLine, type Track } from "@/lib/types";
import { Cover, DetailHeader, PlaylistModeBar, TrackTable } from "@/components/ui";
import ConfirmDialog from "@/components/ConfirmDialog";

const LABELS = { queued: "En cola", resolving: "Buscando audio", downloading: "Descargando", completed: "Descargada", failed: "Falló la descarga", cancelled: "Cancelada" };
/* Playlist VIRTUAL «Mis Me gusta»: agrupa las descargas que están en Tus me
   gusta, sin importar desde dónde se descargaron. No borra ni etiqueta nada. */
const LIKED_GROUP_ID = "onda:liked-downloads";
const norm = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
type DownloadSection = "all" | "playlists" | "albums";
interface PlaylistGroup {
  playlist: DownloadPlaylistRef;
  entries: OfflineEntry[];
  pendingCount: number;
}

export default function OfflineView() {
  const player = usePlayer();
  const entries = useOfflineIndex();
  const jobs = useDownloads();
  const [wifiOnly, setWifi] = useState(getWifiOnly);
  const [chargingOnly, setCharging] = useState(getChargingOnly);
  const [section, setSection] = useState<DownloadSection>("all");
  const [failedOpen, setFailedOpen] = useState(true);
  const [showAllFailed, setShowAllFailed] = useState(false);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  /* Confirmación propia: window.confirm NO se muestra en el WebView de Android
     (se descarta en silencio) y aquí un toque errado borra archivos reales. */
  const [confirmDelete, setConfirmDelete] = useState<
    { kind: "all" } | { kind: "track"; key: string; title: string } | { kind: "many"; keys: string[] } | null
  >(null);
  /* Mantener pulsada una canción activa la selección para borrar varias a la vez. */
  const [selecting, setSelecting] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  /* Buscador: filtra las canciones ya descargadas por título o artista. */
  const [searchQuery, setSearchQuery] = useState("");
  /* Si el sistema no exime a ONDA del ahorro de batería, las descargas se
     pausan al apagar la pantalla: se ofrece arreglarlo desde la vista. */
  const [batteryIgnored, setBatteryIgnored] = useState(true);
  const [storageStatus, setStorageStatus] = useState<DownloadStorageStatus | null>(null);
  useEffect(() => {
    let cancelled = false;
    void getDownloadBackgroundIgnored().then((ignored) => { if (!cancelled) setBatteryIgnored(ignored); });
    return () => { cancelled = true; };
  }, []);

  const totalBytes = useMemo(() => entries.reduce((sum, entry) => sum + (entry.bytes || 0), 0), [entries]);
  const pending = jobs.filter((job) => job.status !== "completed");
  const failedJobs = jobs.filter((job) => job.status === "failed" || job.status === "cancelled");
  const active = pending.filter((job) => ["queued", "resolving", "downloading"].includes(job.status));
  const storageWatchKey = `${entries.length}:${totalBytes}:${jobs.map((job) => `${job.key}:${job.status}`).join("|")}`;
  useEffect(() => {
    let cancelled = false;
    const readStorage = () => {
      void getDownloadStorageStatus().then((status) => {
        if (!cancelled) setStorageStatus(status);
      }).catch(() => undefined);
    };
    readStorage();
    const timer = window.setInterval(readStorage, 60_000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [storageWatchKey]);
  const collectionGroups = useMemo(() => {
    const groups = new Map<string, PlaylistGroup>();
    const ensureGroup = (playlist: DownloadPlaylistRef) => {
      let group = groups.get(playlist.id);
      if (!group) {
        group = { playlist, entries: [], pendingCount: 0 };
        groups.set(playlist.id, group);
      } else if (playlist.name && playlist.name !== group.playlist.name) {
        group.playlist = playlist;
      }
      return group;
    };
    for (const entry of entries) {
      for (const playlist of entry.playlists ?? []) {
        const group = ensureGroup(playlist);
        if (!group.entries.some((item) => item.key === entry.key)) group.entries.push(entry);
      }
    }
    for (const job of jobs) {
      if (!["queued", "resolving", "downloading"].includes(job.status)) continue;
      for (const playlist of job.playlists ?? []) ensureGroup(playlist).pendingCount++;
    }
    for (const group of groups.values()) {
      group.entries.sort((a, b) => {
        const aPosition = downloadPlaylistFor(a.playlists, group.playlist.id)?.position ?? Number.MAX_SAFE_INTEGER;
        const bPosition = downloadPlaylistFor(b.playlists, group.playlist.id)?.position ?? Number.MAX_SAFE_INTEGER;
        return aPosition - bPosition || a.at - b.at;
      });
    }
    return [...groups.values()].sort((a, b) => a.playlist.name.localeCompare(b.playlist.name, "es"));
  }, [entries, jobs]);
  const entryTracks = useMemo(() => entries.map((entry) => entry.track), [entries]);
  const { likedOf } = useLikes(entryTracks);
  const likedGroup = useMemo<PlaylistGroup | null>(() => {
    const liked = entries.filter((entry) => likedOf(entry.track));
    if (liked.length === 0) return null;
    return {
      playlist: { id: LIKED_GROUP_ID, name: "Mis Me gusta", image: liked[0]?.track.image ?? null, position: 0 },
      entries: liked,
      pendingCount: 0,
    };
    // likedOf cambia de identidad con la versión del store de likes.
  }, [entries, likedOf]);
  const weeklyOfflineGroup = useMemo<PlaylistGroup>(() =>
    collectionGroups.find((group) => group.playlist.id === WEEKLY_OFFLINE_PLAYLIST.id) ?? {
      playlist: { ...WEEKLY_OFFLINE_PLAYLIST, position: 0 },
      entries: [],
      pendingCount: 0,
    }, [collectionGroups]);
  const playlistGroups = useMemo(() => {
    const groups = collectionGroups.filter((group) => !isDownloadedAlbumCollection(group.playlist.id));
    if (!groups.some((group) => group.playlist.id === WEEKLY_OFFLINE_PLAYLIST.id)) groups.unshift(weeklyOfflineGroup);
    return likedGroup ? [likedGroup, ...groups] : groups;
  }, [collectionGroups, likedGroup, weeklyOfflineGroup]);
  const albumGroups = useMemo(() => collectionGroups.filter((group) => isDownloadedAlbumCollection(group.playlist.id)), [collectionGroups]);
  const selectedGroup = selectedGroupId === LIKED_GROUP_ID
    ? likedGroup
    : selectedGroupId === WEEKLY_OFFLINE_PLAYLIST.id
      ? weeklyOfflineGroup
      : collectionGroups.find((group) => group.playlist.id === selectedGroupId) ?? null;
  const selectedIsAlbum = Boolean(selectedGroup && isDownloadedAlbumCollection(selectedGroup.playlist.id));
  /* El grupo «Mis Me gusta» es virtual: quitar una fila elimina el archivo
     (con confirmación), no hay membresía de playlist que editar. */
  const selectedIsVirtual = selectedGroupId === LIKED_GROUP_ID;
  const visibleGroups = section === "albums" ? albumGroups : playlistGroups;

  const pageEntries = useMemo(() => section === "all" ? entries : selectedGroup?.entries ?? [], [section, entries, selectedGroup]);
  const q = norm(searchQuery.trim());
  const visibleEntries = useMemo(
    () => (q ? pageEntries.filter((entry) => norm(entry.track.title).includes(q) || norm(artistLine(entry.track)).includes(q)) : pageEntries),
    [pageEntries, q],
  );
  const tracks = useMemo<Track[]>(() => visibleEntries.map((entry) => ({ ...entry.track, videoId: entry.videoId })), [visibleEntries]);
  const pageBytes = selectedGroup ? selectedGroup.entries.reduce((sum, entry) => sum + (entry.bytes || 0), 0) : totalBytes;

  const report = (operation: Promise<unknown>) => {
    void operation.catch((error: unknown) => player.flash(error instanceof Error ? error.message : "No se pudo completar la operación."));
  };
  const playEntries = (source: OfflineEntry[], index: number, contextId: string) => {
    const sourceTracks = source.map((entry) => ({ ...entry.track, videoId: entry.videoId }));
    if (!isAndroid()) for (const entry of source) {
      primeOfflineStream(entry.videoId, entry.url);
      primeOfflineCors(entry.url, entry.opaque);
    }
    player.play(sourceTracks, index, contextId);
  };
  const playIdx = (index: number) => playEntries(pageEntries, index, selectedGroup ? `offline-collection:${selectedGroup.playlist.id}` : "offline");
  // Con una búsqueda, la fila tocada se ubica en la lista completa: suena esa
  // canción y después siguen las demás descargas en su orden.
  const playVisible = (index: number) => {
    const entry = visibleEntries[index];
    if (entry) playIdx(Math.max(0, pageEntries.indexOf(entry)));
  };
  // Lo que se borra de Descargas tampoco sigue en la cola: se quita antes de
  // borrar el archivo, así la que sonaba pasa a la siguiente sin cortarse a medias.
  const removeAll = async () => {
    const keys = entries.map((entry) => entry.key);
    const fromQueue = await player.removeTracksFromQueue(keys);
    for (const key of keys) await removeTrackOffline(key);
    player.flash(fromQueue ? "Descargas eliminadas; también salieron de la cola." : "Descargas eliminadas.");
  };
  const removeSelected = async (keys: string[]) => {
    const fromQueue = await player.removeTracksFromQueue(keys);
    for (const key of keys) await removeTrackOffline(key);
    const done = keys.length === 1 ? "Descarga eliminada" : `${keys.length} descargas eliminadas`;
    player.flash(fromQueue ? `${done}; también salieron de la cola.` : `${done}.`);
  };
  const removeOne = async (key: string) => {
    const fromQueue = await player.removeTracksFromQueue([key]);
    await removeTrackOffline(key);
    if (fromQueue) player.flash("Descarga eliminada; también se quitó de la cola.");
  };
  const exitSelection = () => {
    setSelecting(false);
    setSelectedKeys(new Set());
  };
  const toggleSelection = (key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      if (next.size === 0) setSelecting(false);
      return next;
    });
  };
  const startSelection = (key: string) => {
    setSelecting(true);
    setSelectedKeys(new Set([key]));
  };
  /* Cambiar de sección o de playlist limpia cualquier selección en marcha. */
  useEffect(() => {
    exitSelection();
  }, [section, selectedGroupId]);
  const confirmDeletion = () => {
    const target = confirmDelete;
    setConfirmDelete(null);
    if (!target) return;
    if (target.kind === "all") report(removeAll());
    else if (target.kind === "many") report(removeSelected(target.keys).then(() => exitSelection()));
    else report(removeOne(target.key));
  };
  const removeFromPlaylist = (track: Track) => {
    if (!selectedGroup || selectedIsVirtual) return;
    const returnToList = selectedGroup.entries.length <= 1 && selectedGroup.pendingCount === 0;
    report(removeDownloadFromPlaylist(track.key, selectedGroup.playlist.id).then(() => {
      if (returnToList) setSelectedGroupId(null);
      player.flash(`Se quitó ${selectedIsAlbum ? "del álbum descargado" : "de la playlist descargada"}; el archivo sigue en Todas las canciones.`);
    }));
  };

  return (
    <div data-tour="offline-view">
      <DetailHeader
        color="#1db954"
        image={selectedGroup?.playlist.image ?? selectedGroup?.entries[0]?.track.image ?? entries[0]?.track.image ?? null}
        kind={selectedGroup ? selectedIsAlbum ? "Álbum descargado" : "Playlist descargada" : "En este dispositivo"}
        title={selectedGroup?.playlist.name ?? "Descargas"}
        meta={selectedGroup
          ? `${selectedGroup.entries.length} ${selectedGroup.entries.length === 1 ? "canción guardada" : "canciones guardadas"} · ${humanBytes(pageBytes)}${selectedGroup.pendingCount ? ` · ${selectedGroup.pendingCount} en cola` : ""}`
          : `${entries.length} ${entries.length === 1 ? "canción" : "canciones"} · ${humanBytes(totalBytes)}${active.length ? ` · ${active.length} en cola` : ""}`}
      />
      <div className="px-4 pb-5 md:px-6">
        <p className="mb-4 max-w-xl text-xs leading-relaxed text-sub">
          {isAndroid() ? "Los archivos y la cola de descargas se guardan en Android. Puedes escuchar con la pantalla apagada, sin internet y sin abrir la web." : "El audio se guarda en este navegador. Mantén la app abierta mientras descargas y no borres sus datos."}
          {" "}Se conserva el formato de la fuente; no se convierte a FLAC ni se descarga desde Spotify.
        </p>

        {storageStatus?.low && (
          <div role="status" aria-live="polite" className="mb-5 flex flex-wrap items-center gap-3 rounded-xl border border-amber-200/25 bg-amber-200/[0.06] p-3">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-200" />
            <p className="min-w-0 flex-1 text-xs leading-snug text-amber-100/90">
              Queda poco espacio para guardar música{storageStatus.availableBytes !== null ? `: ${humanBytes(storageStatus.availableBytes)} libres` : ""}. Borra algunas descargas o libera espacio en el dispositivo.
            </p>
            <button type="button" onClick={() => { setSection("all"); setSelectedGroupId(null); }} className="rounded-full bg-amber-200 px-4 py-2 text-xs font-extrabold text-black hover:bg-amber-100">
              Revisar descargas
            </button>
          </div>
        )}

        <div className="mb-5 flex flex-wrap items-center gap-2" role="tablist" aria-label="Biblioteca de descargas">
          <button type="button" role="tab" aria-selected={section === "all"} onClick={() => { setSection("all"); setSelectedGroupId(null); }}
            className={`rounded-full px-4 py-2 text-xs font-bold transition-colors ${section === "all" ? "bg-green text-black" : "border border-white/15 text-sub hover:text-white"}`}>
            Todas las canciones <span className="ml-1 opacity-75">{entries.length}</span>
          </button>
          <button type="button" role="tab" aria-selected={section === "playlists"} onClick={() => { setSection("playlists"); setSelectedGroupId(null); }}
            className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-bold transition-colors ${section === "playlists" ? "bg-green text-black" : "border border-white/15 text-sub hover:text-white"}`}>
            <ListMusic className="h-3.5 w-3.5" /> Playlists <span className="opacity-75">{playlistGroups.length}</span>
          </button>
          <button type="button" role="tab" aria-selected={section === "albums"} onClick={() => { setSection("albums"); setSelectedGroupId(null); }}
            className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-bold transition-colors ${section === "albums" ? "bg-green text-black" : "border border-white/15 text-sub hover:text-white"}`}>
            <Download className="h-3.5 w-3.5" /> Álbumes <span className="opacity-75">{albumGroups.length}</span>
          </button>
        </div>

        {isAndroid() && !batteryIgnored && (
          <div className="mb-5 flex flex-wrap items-center gap-3 rounded-xl border border-amber-200/25 bg-amber-200/[0.06] p-3">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-200" />
            <p className="min-w-0 flex-1 text-xs leading-snug text-amber-100/90">
              El ahorro de batería de Android pausa las descargas al apagar la pantalla o salir de la app. Exime a ONDA y descargarán en segundo plano sin pausas.
            </p>
            <button
              type="button"
              onClick={() => report(Onda.requestIgnoreBatteryOptimizations().then((result) => {
                setBatteryIgnored(result.ignored === true);
                if (result.ignored) player.flash("Perfecto: las descargas seguirán en segundo plano.");
              }))}
              className="inline-flex items-center gap-2 rounded-full bg-amber-200 px-4 py-2 text-xs font-extrabold text-black hover:bg-amber-100"
            >
              Permitir fondo
            </button>
          </div>
        )}

        <div className="mb-5 flex max-w-md items-center gap-2 rounded-full bg-elev px-4 focus-within:ring-2 focus-within:ring-white">
          <SearchIcon className="h-4 w-4 shrink-0 text-sub" />
          <input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Buscar en tus descargas…"
            aria-label="Buscar canciones descargadas"
            className="h-10 w-full bg-transparent text-sm outline-none placeholder:text-sub"
          />
          {searchQuery && (
            <button type="button" aria-label="Limpiar búsqueda" onClick={() => setSearchQuery("") } className="shrink-0 text-sub hover:text-white">✕</button>
          )}
        </div>
        {q && pageEntries.length > 0 && visibleEntries.length === 0 && (
          <p className="mb-5 text-sm text-sub">Sin resultados para «{searchQuery.trim()}» en tus descargas.</p>
        )}

        {section !== "all" && selectedGroup && (
          <button type="button" onClick={() => setSelectedGroupId(null)} className="mb-4 inline-flex items-center gap-1 rounded-full px-2 py-1.5 text-xs font-bold text-sub hover:bg-white/10 hover:text-white">
            <ChevronLeft className="h-4 w-4" /> {selectedIsAlbum ? "Todos los álbumes descargados" : "Todas las playlists descargadas"}
          </button>
        )}

        <div className="mb-5 flex flex-wrap items-center gap-3">
          {selecting ? (
            <>
              <span className="text-sm font-extrabold" role="status">
                {selectedKeys.size === 1 ? "1 seleccionada" : `${selectedKeys.size} seleccionadas`}
              </span>
              <button
                type="button"
                onClick={() => setSelectedKeys(new Set(visibleEntries.map((entry) => entry.key)))}
                className="inline-flex items-center gap-2 rounded-full border border-white/20 px-4 py-2.5 text-xs font-bold text-sub hover:text-white"
              >
                <CheckCheck className="h-4 w-4" /> Seleccionar todo
              </button>
              <button
                type="button"
                disabled={selectedKeys.size === 0}
                onClick={() => {
                  const keys = [...selectedKeys];
                  if (!keys.length) return;
                  if (selectedGroup && !selectedIsVirtual) {
                    report(Promise.all(keys.map((key) => removeDownloadFromPlaylist(key, selectedGroup.playlist.id))).then(() => {
                      exitSelection();
                      const collectionLabel = selectedIsAlbum ? "del álbum" : "de la playlist";
                      player.flash(keys.length === 1
                        ? `Se quitó ${collectionLabel}; el archivo sigue en Todas las canciones.`
                        : `Se quitaron ${keys.length} ${collectionLabel}; los archivos siguen en Todas las canciones.`);
                    }));
                  } else {
                    setConfirmDelete({ kind: "many", keys });
                  }
                }}
                className="inline-flex items-center gap-2 rounded-full bg-red-500/90 px-4 py-2.5 text-xs font-extrabold text-white hover:bg-red-500 disabled:opacity-50"
              >
                <Trash2 className="h-4 w-4" /> {selectedGroup && !selectedIsVirtual ? `Quitar ${selectedKeys.size || ""} ${selectedIsAlbum ? "del álbum" : "de la playlist"}` : `Eliminar (${selectedKeys.size})`}
              </button>
              <button type="button" onClick={exitSelection} className="inline-flex items-center gap-2 rounded-full border border-white/20 px-4 py-2.5 text-xs font-bold text-sub hover:text-white">
                <X className="h-4 w-4" /> Cancelar
              </button>
            </>
          ) : (
            <>
          {pageEntries.length > 0 && <button type="button" onClick={() => playIdx(0)} className="inline-flex h-11 items-center gap-2 rounded-full bg-green px-5 text-sm font-extrabold text-black">
            <Play className="h-4 w-4 fill-current" /> Reproducir {selectedGroup ? "playlist" : "todo"}
          </button>}
          {tracks.length > 0 && (
            /* Misma barra de modos que en Me Gustas/playlists: en Descargas no
               la había y salir del Modo Temática solo era posible dando el
               ciclo completo en «Sonando». Semilla canónica = lo visible. */
            <PlaylistModeBar tracks={tracks} contextId={selectedGroup ? `offline-collection:${selectedGroup.playlist.id}` : "offline"} />
          )}
          {entries.length > 0 && !selectedGroup && <button type="button" onClick={() => setConfirmDelete({ kind: "all" })} className="inline-flex items-center gap-2 rounded-full border border-white/20 px-4 py-2.5 text-xs font-bold text-sub hover:text-white">
            <Trash2 className="h-4 w-4" /> Borrar todas
          </button>}
          {active.length > 0 && <button type="button" onClick={() => report(Promise.all(active.map((job) => cancelDownload(job.key))))} className="inline-flex items-center gap-2 rounded-full border border-white/20 px-4 py-2.5 text-xs font-bold text-sub hover:text-white">
            <X className="h-4 w-4" /> Cancelar cola
          </button>}
          {failedJobs.length > 0 && <button
            type="button"
            aria-label={failedJobs.length === 1 ? "Reintentar la descarga fallida" : `Reintentar las ${failedJobs.length} descargas fallidas`}
            onClick={() => report(queueDownloads(failedJobs.map((job) => job.track)))}
            className="inline-flex items-center gap-2 rounded-full border border-amber-200/40 px-4 py-2.5 text-xs font-bold text-amber-200 hover:bg-amber-200/10">
            <RotateCcw className="h-4 w-4" /> {failedJobs.length === 1 ? "Reintentar descarga" : `Reintentar todas (${failedJobs.length})`}
          </button>}
          {isAndroid() && <label className="inline-flex items-center gap-2 text-xs font-semibold text-sub">
            <input type="checkbox" checked={wifiOnly} onChange={(event) => { setWifi(event.target.checked); setWifiOnly(event.target.checked); }} className="accent-green" />
            Nuevas descargas solo en redes sin coste medido
          </label>}
          {isAndroid() && <label className="inline-flex items-center gap-2 text-xs font-semibold text-sub">
            <input type="checkbox" checked={chargingOnly} onChange={(event) => { setCharging(event.target.checked); setChargingOnly(event.target.checked); }} className="accent-green" />
            Descargar solo mientras el teléfono carga
          </label>}
            </>
          )}
        </div>

        {active.length > 0 && <section aria-label="Cola de descargas" className="mb-6 space-y-2">
          <h2 className="mb-3 text-sm font-bold">Cola de descargas</h2>
          {active.map((job) => {
            const running = true;
            return <div key={job.key} className="rounded-xl border border-white/10 bg-card p-3">
              <div className="flex items-start gap-3">
                <Download className="mt-0.5 h-5 w-5 shrink-0 text-green" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold">{job.track.title}</p>
                  <p className="truncate text-xs text-sub">{artistLine(job.track)}</p>
                  <p className="mt-1 text-xs text-sub" role="status">{LABELS[job.status]}{job.status === "downloading" ? ` · ${job.progress > 0 ? `${job.progress}% · ` : ""}${humanBytes(job.bytes)}` : ""}</p>
                  {job.error && <p className="mt-1 text-xs text-amber-200">{job.error}</p>}
                </div>
                <button type="button" aria-label={`Cancelar ${job.track.title}`} onClick={() => report(cancelDownload(job.key))} className="grid h-10 w-10 place-items-center rounded-full text-sub hover:bg-white/10"><X className="h-4 w-4" /></button>
              </div>
              {running && <progress max={100} value={job.progress || undefined} aria-label={`Progreso de ${job.track.title}`} className="mt-3 h-1.5 w-full accent-green" />}
            </div>;
          })}
        </section>}

        {failedJobs.length > 0 && (
          <section aria-label="Descargas fallidas" className="mb-6 overflow-hidden rounded-2xl border border-amber-200/25 bg-amber-200/[0.04]">
            <div className="flex items-center gap-1.5 pr-2">
              <button
                type="button"
                aria-expanded={failedOpen}
                aria-controls="descargas-fallidas-lista"
                onClick={() => setFailedOpen((v) => !v)}
                className="flex min-w-0 flex-1 items-center gap-3 px-3.5 py-3 text-left"
              >
                <AlertTriangle className="h-5 w-5 shrink-0 text-amber-300" />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-extrabold text-amber-100">
                    {failedJobs.length === 1 ? "1 descarga fallida" : `${failedJobs.length} descargas fallidas`}
                  </span>
                  <span className="block truncate text-[11px] text-amber-200/70">
                    {failedJobs[0].track.title}{failedJobs.length > 1 ? ` y ${failedJobs.length - 1} más…` : ""}
                  </span>
                </span>
                <ChevronDown className={`h-4 w-4 shrink-0 text-amber-200 transition-transform ${failedOpen ? "rotate-180" : ""}`} />
              </button>
              <button
                type="button"
                aria-label={failedJobs.length === 1 ? "Reintentar la descarga fallida" : `Reintentar las ${failedJobs.length} descargas fallidas`}
                onClick={() => report(queueDownloads(failedJobs.map((job) => job.track)))}
                title="Reintentar todas"
                className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-amber-200 hover:bg-amber-200/15"
              >
                <RotateCcw className="h-4 w-4" />
              </button>
              <button
                type="button"
                aria-label={`Quitar ${failedJobs.length === 1 ? "la descarga fallida" : `las ${failedJobs.length} descargas fallidas`} de la lista`}
                onClick={() => report(Promise.all(failedJobs.map((job) => dismissDownload(job.key))))}
                title="Quitar todas"
                className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-sub hover:bg-white/10"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {failedOpen && (
              <div id="descargas-fallidas-lista" className="space-y-2 px-3 pb-3 pt-0.5">
                {(showAllFailed ? failedJobs : failedJobs.slice(0, 8)).map((job) => (
                  <div key={job.key} className="flex items-start gap-3 rounded-xl border border-amber-200/15 bg-black/25 p-3">
                    <Download className="mt-0.5 h-4 w-4 shrink-0 text-amber-200" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-bold">{job.track.title}</p>
                      <p className="truncate text-xs text-sub">{artistLine(job.track)}</p>
                      <p className="mt-0.5 text-[11px] leading-snug text-amber-200/85" role="status">
                        {LABELS[job.status]}{job.error ? ` · ${job.error}` : ""}
                      </p>
                    </div>
                    <button type="button" aria-label={`Reintentar ${job.track.title}`} onClick={() => report(queueDownloads([job.track]))} className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-amber-200 hover:bg-amber-200/15"><RotateCcw className="h-4 w-4" /></button>
                    <button type="button" aria-label={`Quitar ${job.track.title}`} onClick={() => report(dismissDownload(job.key))} className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-sub hover:bg-white/10"><X className="h-4 w-4" /></button>
                  </div>
                ))}
                {failedJobs.length > 8 && !showAllFailed && (
                  <button
                    type="button"
                    onClick={() => setShowAllFailed(true)}
                    className="w-full rounded-xl border border-dashed border-amber-200/25 py-2.5 text-xs font-bold text-amber-200 hover:bg-amber-200/10"
                  >
                    Ver las {failedJobs.length} fallidas
                  </button>
                )}
              </div>
            )}
          </section>
        )}

        {section !== "all" && !selectedGroup && visibleGroups.length > 0 && (
          <section aria-label={section === "albums" ? "Álbumes descargados" : "Playlists descargadas"} className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {visibleGroups.map((group) => (
              <button key={group.playlist.id} type="button" onClick={() => setSelectedGroupId(group.playlist.id)}
                className="flex min-w-0 items-center gap-3 rounded-xl border border-white/10 bg-card p-3 text-left transition-colors hover:bg-white/10">
                {group.playlist.id === LIKED_GROUP_ID ? (
                  <span className="grid h-14 w-14 shrink-0 place-items-center rounded-md bg-gradient-to-br from-indigo-500 to-green">
                    <Heart className="h-6 w-6 fill-white text-white" />
                  </span>
                ) : group.playlist.id === WEEKLY_OFFLINE_PLAYLIST.id ? (
                  <span className="grid h-14 w-14 shrink-0 place-items-center rounded-md bg-gradient-to-br from-emerald-500 to-cyan-700">
                    <WifiOff className="h-6 w-6 text-white" />
                  </span>
                ) : (
                  <Cover src={group.playlist.image} alt={group.playlist.name} className="h-14 w-14 shrink-0" rounded="rounded-md" />
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-bold">{group.playlist.name}</span>
                  <span className="mt-1 block text-xs text-sub">
                    {group.playlist.id === WEEKLY_OFFLINE_PLAYLIST.id
                      ? `${group.entries.length}/${getWeeklyOfflineSettings().count} canciones guardadas${group.pendingCount ? ` · ${group.pendingCount} en cola` : ""}`
                      : `${group.entries.length} ${group.entries.length === 1 ? "canción guardada" : "canciones guardadas"}${group.pendingCount ? ` · ${group.pendingCount} en cola` : ""}`}
                    {(() => {
                      // Espacio que ocupa esta playlist en el teléfono.
                      const bytes = group.entries.reduce((sum, entry) => sum + (entry.bytes || 0), 0);
                      return bytes > 0 ? ` · ${humanBytes(bytes)}` : "";
                    })()}
                  </span>
                </span>
                <Play className="h-4 w-4 shrink-0 fill-current text-green" />
              </button>
            ))}
          </section>
        )}

        {section !== "all" && !selectedGroup && visibleGroups.length === 0 && (
          <div className="mx-auto max-w-md py-10 text-center">
            {section === "albums" ? <Download className="mx-auto mb-4 h-10 w-10 text-sub" /> : <ListMusic className="mx-auto mb-4 h-10 w-10 text-sub" />}
            <h2 className="mb-2 text-lg font-extrabold">{section === "albums" ? "Aún no hay álbumes descargados" : "Aún no hay playlists descargadas"}</h2>
            <p className="text-sm text-sub">{section === "albums"
              ? "Abre un álbum y toca Descargar. Sus canciones se agruparán aquí sin duplicar archivos."
              : "Abre una playlist y toca Descargar. Sus canciones se agruparán aquí sin duplicar archivos."}</p>
          </div>
        )}

        {section === "all" && !entries.length && !pending.length && <div className="mx-auto max-w-md py-10 text-center">
          <WifiOff className="mx-auto mb-4 h-10 w-10 text-sub" />
          <h2 className="mb-2 text-lg font-extrabold">Tu música, incluso sin internet</h2>
          <p className="text-sm text-sub">Toca Descargar en una canción, playlist, álbum o Tus me gusta. El progreso aparecerá aquí.</p>
        </div>}

        {section !== "all" && selectedGroup && !selectedGroup.entries.length && <div className="mx-auto max-w-md py-8 text-center">
          {selectedGroup.playlist.id === WEEKLY_OFFLINE_PLAYLIST.id
            ? <WifiOff className="mx-auto mb-3 h-8 w-8 text-green" />
            : <Download className="mx-auto mb-3 h-8 w-8 text-green" />}
          <p className="text-sm font-bold">
            {selectedGroup.playlist.id === WEEKLY_OFFLINE_PLAYLIST.id
              ? "Tu selección semanal aparecerá aquí"
              : "Las canciones siguen descargándose"}
          </p>
          <p className="mt-1 text-xs text-sub">
            {selectedGroup.playlist.id === WEEKLY_OFFLINE_PLAYLIST.id
              ? `Al abrir ONDA con internet, se prepara una selección de ${getWeeklyOfflineSettings().count} canciones basada en tus gustos. Las descargas manuales se conservan.`
              : `Cuando haya archivos listos, aparecerán aquí en el orden ${selectedIsAlbum ? "del álbum" : "de la playlist"}.`}
          </p>
        </div>}

        {entries.length > 0 && <details className="mb-4 rounded-xl border border-white/10 p-3">
          <summary className="cursor-pointer text-xs font-bold text-sub">Guardar un archivo en una carpeta del dispositivo</summary>
          <p className="my-3 text-xs text-sub">Elige dónde guardarlo. Usa esta opción solo para contenido que tengas derecho a descargar.</p>
          {entries.map((entry) => <button key={entry.key} type="button" onClick={() => report(exportTrackOffline(entry.key))} className="flex w-full items-center gap-2 rounded-lg py-2 text-left text-sm hover:bg-white/5">
            <FolderOutput className="h-4 w-4 shrink-0 text-green" /><span className="truncate">{entry.track.title}</span>
          </button>)}
        </details>}
      </div>
      {tracks.length > 0 && !selecting && (
        <p className="px-4 text-[11px] text-sub/70">
          Mantén pulsada una canción para elegir varias a la vez{selectedGroup ? "" : ", o toca la papelera de su fila para eliminar una"}.
        </p>
      )}
      {tracks.length > 0 && <TrackTable
        tracks={tracks}
        onPlayRow={playVisible}
        removeLabel={selectedGroup && !selectedIsVirtual ? `Quitar ${selectedIsAlbum ? "del álbum" : "de la playlist"} (conservar archivo)` : "Eliminar archivo descargado"}
        onRemoveTrack={(track) => selectedGroup && !selectedIsVirtual ? removeFromPlaylist(track) : setConfirmDelete({ kind: "track", key: track.key, title: track.title })}
        exposeRemove
        selectMode={selecting}
        selectedKeys={selectedKeys}
        onToggleSelect={(track) => toggleSelection(track.key)}
        onLongPress={(track) => startSelection(track.key)}
      />}
      {confirmDelete && (
        <ConfirmDialog
          open
          title={confirmDelete.kind === "all"
            ? "¿Eliminar todas las descargas?"
            : confirmDelete.kind === "many"
              ? confirmDelete.keys.length === 1 ? "¿Eliminar la descarga elegida?" : `¿Eliminar las ${confirmDelete.keys.length} descargas elegidas?`
              : "¿Eliminar esta descarga?"}
          message={confirmDelete.kind === "all"
            ? `Se borrarán las ${entries.length} canciones descargadas de este dispositivo. No se borrarán de Spotify.`
            : confirmDelete.kind === "many"
              ? `Se borrarán las ${confirmDelete.keys.length} canciones elegidas de este dispositivo. No se borrarán de Spotify ni de tus playlists.`
              : `Se borrará «${confirmDelete.title}» de este dispositivo. No se borrará de Spotify.`}
          confirmLabel={confirmDelete.kind === "all" ? "Eliminar todas" : "Eliminar"}
          onConfirm={confirmDeletion}
          onCancel={() => setConfirmDelete(null)}
        />
      )}
    </div>
  );
}
