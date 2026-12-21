"use client";

import { suggestedCapsule, timeCapsules, type TimeCapsule } from "@/lib/time-capsule";
import { Bookmark, CalendarDays, Clock3, Cloud, Download, History, Loader2, Play, RefreshCw, Sparkles, Trash2, Upload } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { usePlayer } from "@/hooks/player";
import { useLocalPlaylists } from "@/hooks/useLocalPlaylists";
import {
  clearListeningHistory,
  exportListeningHistoryBackup,
  importListeningHistoryBackup,
  LISTENING_HISTORY_LIMIT,
  previewListeningHistoryBackup,
  removeListeningEntry,
  useListeningHistory,
  type ListeningHistoryBackupPreview,
} from "@/lib/listening-history";
import { artistLine, type Track } from "@/lib/types";
import { Cover } from "@/components/ui";
import ConfirmDialog from "@/components/ConfirmDialog";
import { useDismiss } from "@/hooks/useDismiss";
import { toast } from "@/lib/toast";
import { tracksRequireLocalOnlyPlaylist } from "@/lib/playlist-sources";
import { useListeningArchive } from "@/lib/listening-archive";
import { buildAnnualWrappedStats, isAnnualWrappedAvailable, type AnnualWrappedStats } from "@/lib/annual-wrapped";
import { buildWrappedStats, latestWrappedMonth, monthLabelOf, type WrappedStats } from "@/lib/wrapped";
import WrappedStory from "@/components/WrappedStory";
import { useClientSession } from "@/lib/session-client";
import { deleteSavedMoment, useSavedMoments, type SavedMoment } from "@/lib/saved-moments";
import { msToTime } from "@/lib/format";
import { saveTextFile } from "@/lib/share-image";
import {
  checkMusicCloudSyncAvailability,
  deleteMusicCloudCopy,
  enableMusicCloudSync,
  setMusicCloudSyncEnabled,
  syncMusicCloudNow,
  useMusicCloudSyncEnabled,
  useMusicCloudSyncStatus,
  type MusicCloudSyncAvailability,
} from "@/lib/music-cloud-sync";

function dateLabel(timestamp: number): string {
  const date = new Date(timestamp);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return "Hoy";
  if (date.toDateString() === yesterday.toDateString()) return "Ayer";
  return new Intl.DateTimeFormat("es-CO", { weekday: "long", day: "numeric", month: "long" }).format(date);
}

function useAnnualWrappedDateGate(): { available: boolean; year: number | null } {
  const [dateInfo, setDateInfo] = useState<{ available: boolean; year: number | null }>({ available: false, year: null });
  useEffect(() => {
    let timer = 0;
    const refreshAtLocalMidnight = () => {
      const now = new Date();
      setDateInfo({ available: isAnnualWrappedAvailable(now), year: now.getFullYear() });
      const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      timer = window.setTimeout(refreshAtLocalMidnight, Math.max(1, nextMidnight.getTime() - now.getTime() + 50));
    };
    refreshAtLocalMidnight();
    return () => window.clearTimeout(timer);
  }, []);
  return dateInfo;
}

function SavedMomentsSection({ onPlay }: { onPlay: (moment: SavedMoment) => void }) {
  const moments = useSavedMoments();

  return (
    <section className="mb-5 rounded-3xl border border-cyan-200/15 bg-gradient-to-br from-cyan-200/[0.07] via-white/[0.025] to-transparent p-4 sm:p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-[0.17em] text-cyan-100"><Bookmark className="h-4 w-4" /> Momentos guardados</p>
          <h2 className="mt-1 text-lg font-extrabold">Vuelve a una parte exacta de una canción</h2>
        </div>
        <span className="rounded-full border border-white/10 bg-black/20 px-3 py-1 text-[11px] font-bold text-white/55">{moments.length} guardados</span>
      </div>
      {moments.length > 0 ? (
        <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
          {moments.map((moment) => (
            <article key={moment.id} className="group flex min-w-0 items-center gap-3 rounded-2xl border border-white/[0.06] bg-black/20 p-2.5 transition-colors hover:bg-white/[0.06]">
              <button type="button" onClick={() => onPlay(moment)} aria-label={`Reproducir ${moment.track.title} desde ${msToTime(moment.positionMs)}`} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                <Cover src={moment.track.image} alt="" className="h-12 w-12 shrink-0" rounded="rounded-lg" />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2"><span className="truncate text-xs font-extrabold">{moment.track.title}</span><span className="shrink-0 rounded-full bg-cyan-100/10 px-2 py-0.5 text-[11px] font-bold tabular-nums text-cyan-100">{msToTime(moment.positionMs)}</span></span>
                  <span className="block truncate text-[11px] text-sub">{artistLine(moment.track)}</span>
                  <span className="mt-1 block line-clamp-2 text-[11px] leading-relaxed text-white/65">“{moment.note}”</span>
                </span>
              </button>
              <div className="flex shrink-0 flex-col items-end gap-1">
                <time className="text-[11px] text-white/35">{dateLabel(moment.createdAt)}</time>
                <button type="button" onClick={() => { deleteSavedMoment(moment.id); toast("Momento eliminado"); }} aria-label={`Eliminar momento de ${moment.track.title}`} title="Eliminar momento" className="grid h-7 w-7 place-items-center rounded-full text-white/35 transition-colors hover:bg-red-300/10 hover:text-red-200"><Trash2 className="h-3.5 w-3.5" /></button>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <p className="rounded-2xl border border-dashed border-white/10 px-4 py-5 text-center text-xs leading-relaxed text-sub">Abre el panel de la canción que suena y toca el marcador para guardar el minuto y una nota. Tus momentos son privados y se quedan en este dispositivo.</p>
      )}
    </section>
  );
}

function TimeCapsuleSection({ months, onPlay, onSave }: {
  months: ReturnType<typeof useListeningArchive>["months"] | undefined;
  onPlay: (capsule: TimeCapsule) => void;
  onSave: (capsule: TimeCapsule) => void;
}) {
  const capsules = useMemo(() => timeCapsules(months, new Date()), [months]);
  const [picked, setPicked] = useState<string | null>(null);
  const capsule = capsules.find((item) => item.month === picked) ?? suggestedCapsule(capsules, new Date());
  if (!capsule) return null;
  return (
    <section className="mb-5 rounded-3xl border border-amber-200/20 bg-gradient-to-br from-amber-300/[0.10] via-white/[0.025] to-transparent p-4 sm:p-5">
      <p className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-[0.17em] text-amber-100"><Clock3 className="h-4 w-4" /> Cápsula del tiempo</p>
      <h2 className="mt-1 text-lg font-extrabold">{capsule.label}</h2>
      <p className="mt-1 text-xs text-sub">Las {capsule.tracks.length} canciones que más sonaron ese mes ({capsule.plays} reproducciones).</p>
      {capsules.length > 1 && (
        <label className="mt-3 flex items-center gap-2 text-xs text-sub">
          Viajar a
          <select
            value={capsule.month}
            onChange={(event) => setPicked(event.target.value)}
            className="rounded-full border border-white/15 bg-black/30 px-3 py-1.5 text-sm font-bold text-white outline-none [&>option]:bg-[#232323]"
          >
            {capsules.map((item) => <option key={item.month} value={item.month}>{item.label}</option>)}
          </select>
        </label>
      )}
      <div className="mt-3 flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none]">
        {capsule.tracks.slice(0, 10).map((track) => (
          <Cover key={track.key} src={track.image} alt={track.title} className="h-14 w-14 shrink-0" rounded="rounded-lg" />
        ))}
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" onClick={() => onPlay(capsule)} className="inline-flex items-center gap-2 rounded-full bg-green px-4 py-2 text-sm font-extrabold text-black hover:bg-green-hi"><Play className="h-4 w-4 fill-current" /> Reproducir</button>
        <button type="button" onClick={() => onSave(capsule)} className="rounded-full border border-white/20 px-4 py-2 text-sm font-bold hover:border-white/40">Guardar como playlist</button>
      </div>
    </section>
  );
}

export default function ListeningHistoryView() {
  const player = usePlayer();
  const { createPlaylist, addTracksToPlaylist } = useLocalPlaylists();
  const history = useListeningHistory();
  /* Wrapped mensual: disponible aquí todo el mes (además de abrirse solo
     cada día 1). Usa el mes anterior o, si aún no tiene datos, el mes más
     reciente con escuchas. */
  const archive = useListeningArchive(history);
  const wrappedMonth = useMemo(() => latestWrappedMonth(archive), [archive]);
  const annualDate = useAnnualWrappedDateGate();
  const annualYear = annualDate.year;
  const annualStats = useMemo(
    () => annualYear === null ? null : buildAnnualWrappedStats(archive, annualYear),
    [archive, annualYear],
  );
  const annualCanPlay = annualDate.available && annualStats !== null;
  const [wrapped, setWrapped] = useState<WrappedStats | AnnualWrappedStats | null>(null);
  const pendingMomentSeek = useRef<{ trackKey: string; positionMs: number } | null>(null);
  const session = useClientSession();
  const cloudSyncEnabled = useMusicCloudSyncEnabled();
  const cloudSyncStatus = useMusicCloudSyncStatus();
  const [cloudAvailability, setCloudAvailability] = useState<MusicCloudSyncAvailability | null>(null);
  const [cloudAvailabilityScope, setCloudAvailabilityScope] = useState<string | null>(null);
  const cloudScope = session?.userId
    ? `user:${session.userId}`
    : session?.userName
      ? `${session.mode}:${session.userName.trim().toLowerCase()}`
      : session?.mode ?? "anonymous";
  const checkingCloud = cloudAvailabilityScope !== cloudScope;
  const [cloudActionBusy, setCloudActionBusy] = useState(false);
  // window.confirm no se muestra en el WebView de Android: confirmación React propia.
  const [confirmAction, setConfirmAction] = useState<{ title: string; message: string; run: () => void } | null>(null);
  const backupInput = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const [backupPreview, setBackupPreview] = useState<{ json: string; preview: ListeningHistoryBackupPreview } | null>(null);
  useDismiss(backupPreview !== null, () => setBackupPreview(null), 100);
  const [historyPlaylistSaving, setHistoryPlaylistSaving] = useState(false);
  const [historyPlaylistSaved, setHistoryPlaylistSaved] = useState(false);
  useEffect(() => {
    let active = true;
    void checkMusicCloudSyncAvailability()
      .then((availability) => {
        if (active) {
          setCloudAvailability(availability);
          setCloudAvailabilityScope(cloudScope);
        }
      })
      .catch(() => {
        if (active) {
          setCloudAvailability({ available: false, authenticated: false });
          setCloudAvailabilityScope(cloudScope);
        }
      });
    return () => { active = false; };
  }, [cloudScope]);

  /* Cada canción aparece UNA sola vez: su escucha más reciente. Las
     repeticiones siguen contándose en «Más escuchadas» y en el resumen. */
  const recentUnique = useMemo(() => {
    const seen = new Set<string>();
    return history.filter((entry) => {
      if (seen.has(entry.track.key)) return false;
      seen.add(entry.track.key);
      return true;
    });
  }, [history]);
  const byDay = useMemo(() => {
    const groups = new Map<string, typeof recentUnique>();
    for (const entry of recentUnique) {
      const key = new Date(entry.playedAt).toDateString();
      groups.set(key, [...(groups.get(key) ?? []), entry]);
    }
    return Array.from(groups.entries());
  }, [recentUnique]);
  const mostPlayed = useMemo(() => {
    const counts = new Map<string, { track: Track; count: number; lastPlayedAt: number }>();
    for (const entry of history) {
      const existing = counts.get(entry.track.key);
      if (existing) {
        existing.count += 1;
        existing.lastPlayedAt = Math.max(existing.lastPlayedAt, entry.playedAt);
      } else {
        counts.set(entry.track.key, { track: entry.track, count: 1, lastPlayedAt: entry.playedAt });
      }
    }
    return Array.from(counts.values()).sort((a, b) => b.count - a.count || b.lastPlayedAt - a.lastPlayedAt).slice(0, 6);
  }, [history]);
  const tracks = useMemo(() => recentUnique.map((entry) => entry.track), [recentUnique]);

  const saveMostPlayedPlaylist = async () => {
    const selectedTracks = mostPlayed.map(({ track }) => track);
    if (selectedTracks.length === 0 || historyPlaylistSaving || historyPlaylistSaved) return;
    setHistoryPlaylistSaving(true);
    try {
      const playlistId = await createPlaylist(
        "ONDA · Más escuchadas del historial",
        "Una selección de tus canciones más reproducidas en ONDA, basada en tu historial de escucha.",
        selectedTracks.find((track) => track.image)?.image ?? null,
        { localOnly: tracksRequireLocalOnlyPlaylist(selectedTracks) },
      );
      setHistoryPlaylistSaved(true);
      await addTracksToPlaylist(playlistId, selectedTracks);
      toast(`Guardamos ${selectedTracks.length} canciones de tu historial en «Mis playlists».`);
    } catch (error) {
      toast((error as Error).message || "No se pudo guardar la selección del historial.");
    } finally {
      setHistoryPlaylistSaving(false);
    }
  };

  const enableCloudSync = async () => {
    setCloudActionBusy(true);
    try {
      await enableMusicCloudSync();
      toast("Sincronización en la nube activada");
    } catch (error) {
      toast((error as Error).message || "No se pudo activar la sincronización.");
    } finally {
      setCloudActionBusy(false);
    }
  };

  const deleteCloudCopy = () => setConfirmAction({
    title: "¿Borrar la copia de la nube?",
    message: "Se eliminará la copia sincronizada de tu historial y ajustes. Los datos locales de este dispositivo se conservarán.",
    run: async () => {
    setCloudActionBusy(true);
    try {
      await deleteMusicCloudCopy();
      toast("Copia de la nube borrada; tus datos locales siguen aquí");
    } catch (error) {
      toast((error as Error).message || "No se pudo borrar la copia de la nube.");
    } finally {
      setCloudActionBusy(false);
    }
    },
  });

  const disableCloudSync = () => {
    setMusicCloudSyncEnabled(false);
    toast("Sincronización desactivada; la copia remota se conserva");
  };

  const exportBackup = async () => {
    try {
      // En Android se abre el menú de compartir (guardar en Archivos, Drive…): el WebView no descarga blobs.
      const result = await saveTextFile(exportListeningHistoryBackup(), {
        fileName: `onda-historial-${new Date().toISOString().slice(0, 10)}.json`,
        mimeType: "application/json;charset=utf-8",
        title: "Respaldo del historial de ONDA",
      });
      if (result === "downloaded") toast("Respaldo del historial descargado");
      else if (result === "shared") toast("Respaldo listo: guárdalo donde prefieras");
    } catch (error) {
      toast((error as Error).message || "No se pudo exportar el respaldo.");
    }
  };

  const importBackup = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    setImporting(true);
    try {
      if (file.size > 25 * 1024 * 1024) throw new Error("El respaldo supera el máximo de 25 MB.");
      const json = await file.text();
      const preview = previewListeningHistoryBackup(json);
      setBackupPreview({ json, preview });
    } catch (error) {
      toast((error as Error).message || "No se pudo leer el respaldo.");
    } finally {
      setImporting(false);
      input.value = "";
    }
  };

  const confirmBackupImport = () => {
    if (!backupPreview) return;
    try {
      const preview = backupPreview.preview;
      const result = importListeningHistoryBackup(backupPreview.json);
      setBackupPreview(null);
      toast(result.added > 0
        ? `Se añadieron ${result.added} ${result.added === 1 ? "escucha" : "escuchas"}. Historial: ${result.total}.${preview.archiveDaysUpdated ? ` Se actualizó el resumen de ${preview.archiveDaysUpdated} ${preview.archiveDaysUpdated === 1 ? "día" : "días"}.` : ""}`
        : preview.archiveDaysUpdated > 0
          ? `Se actualizó el resumen histórico de ${preview.archiveDaysUpdated} ${preview.archiveDaysUpdated === 1 ? "día" : "días"}; las escuchas recientes no cambiaron.`
          : "El respaldo no añade escuchas nuevas; el historial sigue igual.");
    } catch (error) {
      toast((error as Error).message || "No se pudo importar el respaldo.");
    }
  };

  useEffect(() => {
    const pending = pendingMomentSeek.current;
    if (!pending || player.current?.key !== pending.trackKey || player.buffering || player.paused) return;
    player.seek(pending.positionMs);
    pendingMomentSeek.current = null;
  }, [player]);

  const playSavedMoment = (moment: SavedMoment) => {
    if (player.current?.key === moment.track.key && !player.buffering) {
      player.seek(moment.positionMs);
      if (player.paused) player.toggle();
      return;
    }
    pendingMomentSeek.current = { trackKey: moment.track.key, positionMs: moment.positionMs };
    if (player.current?.key !== moment.track.key) {
      player.play([moment.track], 0, `saved-moment:${moment.id}`);
    }
  };

  return (
    <div data-tour="history-view" className="px-4 pt-8 md:px-6">
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="mb-2 flex items-center gap-2 text-xs font-extrabold uppercase tracking-[0.2em] text-green-hi"><History className="h-4 w-4" /> Tu archivo musical</p>
          <h1 className="text-3xl font-black tracking-tight sm:text-5xl">Historial de canciones</h1>
          <p className="mt-2 max-w-2xl text-sm text-sub">Tus escuchas en ONDA, ordenadas por día y guardadas en este navegador para esta cuenta.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {wrappedMonth && (
            <button
              type="button"
              onClick={() => {
                const stats = buildWrappedStats(archive, wrappedMonth);
                if (stats) setWrapped(stats);
                else toast("Aún no hay escuchas suficientes para tu Wrapped.");
              }}
              className="inline-flex items-center gap-2 rounded-full bg-gradient-to-r from-violet-500 to-green px-4 py-2 text-xs font-extrabold text-white shadow-[0_8px_30px_rgba(139,92,246,0.35)] transition-transform hover:scale-[1.03] active:scale-95"
            >
              <Sparkles className="h-3.5 w-3.5" /> Tu Wrapped de {monthLabelOf(wrappedMonth).split(" de ")[0]}
            </button>
          )}
          <button
            type="button"
            disabled={!annualCanPlay}
            aria-label={annualCanPlay ? `Reproducir el Wrapped anual ${annualYear}` : "Wrapped anual: disponible solo el 31 de diciembre"}
            title={annualCanPlay
              ? `Tu resumen anual se construye con todo el archivo de escuchas de ${annualYear}.`
              : annualDate.available
                ? `Aún no hay escuchas archivadas de ${annualYear ?? "este año"}.`
                : "Se desbloquea solo el 31 de diciembre y reúne tu archivo de escuchas del año."}
            onClick={() => {
              if (!isAnnualWrappedAvailable(new Date())) {
                toast("El Wrapped anual solo se puede reproducir el 31 de diciembre.");
                return;
              }
              const stats = buildAnnualWrappedStats(archive, new Date().getFullYear());
              if (!stats) {
                toast("Aún no hay escuchas archivadas para el Wrapped anual de este año.");
                return;
              }
              setWrapped(stats);
            }}
            className={`wrapped-annual-entry inline-flex items-center gap-2.5 rounded-2xl border px-3 py-2 text-left transition-all ${
              annualCanPlay
                ? "wrapped-annual-entry--ready border-white/70 bg-gradient-to-r from-cyan-100 via-white to-lime-100 text-[#111114] shadow-[0_8px_32px_rgba(133,106,255,.2)] hover:scale-[1.02]"
                : "cursor-not-allowed border-white/10 bg-gradient-to-r from-white/[0.05] via-white/[0.02] to-violet-200/[0.04] text-white/45"
            }`}
          >
            <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${annualCanPlay ? "bg-black/10" : "bg-amber-100/[0.08]"}`}>
              <Sparkles className={`h-4 w-4 ${annualCanPlay ? "text-violet-900" : "text-white/65"}`} />
            </span>
            <span className="min-w-0">
              <span className={`block text-[10px] font-black uppercase tracking-[0.2em] ${annualCanPlay ? "text-violet-950/70" : "text-white/45"}`}>LA GRAN HISTORIA · {annualYear ?? "AÑO"}</span>
              <span className="block text-xs font-black">Wrapped anual</span>
            </span>
            <span className={`ml-1 shrink-0 rounded-full px-2 py-1 text-[10px] font-black uppercase tracking-wide ${annualCanPlay ? "bg-black/10" : "bg-white/[0.07] text-white/55"}`}>
              {annualCanPlay ? "Revivir" : annualDate.available ? "Sin datos" : "31 dic"}
            </span>
          </button>
          <button
            type="button"
            onClick={() => void exportBackup()}
            disabled={history.length === 0}
            title={history.length === 0 ? "Todavía no hay escuchas para respaldar" : "Descargar un archivo JSON con tu historial"}
            className="inline-flex items-center gap-2 rounded-full border border-white/15 px-4 py-2 text-xs font-bold text-white/80 transition-colors hover:border-green/40 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" /> Exportar respaldo
          </button>
          <button
            type="button"
            onClick={() => backupInput.current?.click()}
            disabled={importing}
            className="inline-flex items-center gap-2 rounded-full border border-white/15 px-4 py-2 text-xs font-bold text-white/80 transition-colors hover:border-green/40 hover:text-white disabled:cursor-wait disabled:opacity-50"
          >
            <Upload className="h-3.5 w-3.5" /> {importing ? "Importando…" : "Combinar respaldo"}
          </button>
          <input
            ref={backupInput}
            type="file"
            accept=".json,application/json"
            onChange={(event) => void importBackup(event)}
            className="hidden"
            aria-label="Seleccionar respaldo JSON del historial"
          />
          {history.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => setConfirmAction({
                  title: "¿Borrar todo tu historial?",
                  message: cloudSyncEnabled
                    ? "Al sincronizar, la eliminación también se propagará a tus otros dispositivos."
                    : "Se borrará todo tu historial de canciones de este dispositivo.",
                  run: () => {
                    clearListeningHistory();
                    toast("Historial borrado");
                  },
                })}
                className="inline-flex items-center gap-2 rounded-full border border-white/15 px-4 py-2 text-xs font-bold text-sub transition-colors hover:border-red-300/40 hover:text-red-200"
              >
                <Trash2 className="h-3.5 w-3.5" /> Borrar historial
              </button>
              <button
                type="button"
                onClick={() => player.play(tracks, 0, "listening-history")}
                className="inline-flex items-center gap-2 rounded-full bg-green px-4 py-2 text-xs font-extrabold text-black transition-colors hover:bg-green-hi"
              >
                <Play className="h-3.5 w-3.5 fill-current" /> Reproducir historial
              </button>
            </>
          )}
        </div>
      </div>

      <TimeCapsuleSection
        months={archive.months}
        onPlay={(capsule) => player.play(capsule.tracks, 0, `time-capsule:${capsule.month}`)}
        onSave={async (capsule) => {
          try {
            const id = await createPlaylist(`Cápsula · ${capsule.label.split(" · ")[1] ?? capsule.month}`, `Lo que más escuchabas en ${capsule.label.toLowerCase()}. Creada por ONDA.`, null, { localOnly: tracksRequireLocalOnlyPlaylist(capsule.tracks) });
            await addTracksToPlaylist(id, capsule.tracks);
            toast("Cápsula guardada en tu biblioteca");
          } catch (error) {
            toast(`No se pudo guardar: ${(error as Error).message}`);
          }
        }}
      />
      <SavedMomentsSection onPlay={playSavedMoment} />

      <section className="mb-5 rounded-2xl border border-white/10 bg-gradient-to-br from-cyan-500/[0.07] to-transparent p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-cyan-400/10 text-cyan-200"><Cloud className="h-5 w-5" /></span>
            <div className="min-w-0">
              <h2 className="text-sm font-extrabold">Sincronización entre dispositivos</h2>
              <p className="mt-1 max-w-2xl text-xs leading-relaxed text-sub">
                Con tu autorización, ONDA sincroniza hasta {LISTENING_HISTORY_LIMIT.toLocaleString("es-CO")} escuchas recientes, preferencias de novedades, estados leídos, colas guardadas, canciones ocultas y pospuestas, fijados y carpetas de tu biblioteca, tus playlists de ONDA con sus portadas y la configuración de mezcla usando tu cuenta de Spotify. El perfil de gusto calculado sigue en este dispositivo.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {checkingCloud ? (
              <span className="inline-flex items-center gap-2 px-2 text-xs text-sub"><Loader2 className="h-4 w-4 animate-spin" />Comprobando…</span>
            ) : !cloudAvailability?.available ? (
              <span className="rounded-full bg-white/[0.06] px-3 py-1.5 text-[11px] font-semibold text-sub">Requiere una base de datos configurada</span>
            ) : !cloudAvailability.authenticated ? (
              <span className="rounded-full bg-white/[0.06] px-3 py-1.5 text-[11px] font-semibold text-sub">Conecta una cuenta completa de Spotify</span>
            ) : cloudSyncEnabled ? (
              <>
                <span role="status" className={`text-[11px] font-semibold ${cloudSyncStatus.state === "error" ? "text-red-200" : "text-green-hi"}`}>
                  {cloudSyncStatus.state === "syncing" ? "Sincronizando…" : cloudSyncStatus.message || "Sincronización activa"}
                </span>
                <button type="button" disabled={cloudActionBusy || cloudSyncStatus.state === "syncing"} onClick={() => void syncMusicCloudNow().catch((error) => toast((error as Error).message))} className="inline-flex items-center gap-1.5 rounded-full border border-white/15 px-3 py-1.5 text-[11px] font-bold hover:border-green/40 disabled:opacity-40"><RefreshCw className={`h-3.5 w-3.5 ${cloudSyncStatus.state === "syncing" ? "animate-spin" : ""}`} />Sincronizar ahora</button>
                <button type="button" disabled={cloudActionBusy} onClick={disableCloudSync} className="rounded-full border border-white/15 px-3 py-1.5 text-[11px] font-bold text-white/70 hover:text-white disabled:opacity-40">Desactivar</button>
                <button type="button" disabled={cloudActionBusy} onClick={() => void deleteCloudCopy()} className="rounded-full border border-red-300/20 px-3 py-1.5 text-[11px] font-bold text-red-200 hover:bg-red-300/10 disabled:opacity-40">Borrar copia remota</button>
              </>
            ) : (
              <button type="button" disabled={cloudActionBusy} onClick={() => void enableCloudSync()} className="inline-flex items-center gap-2 rounded-full bg-cyan-200 px-4 py-2 text-[11px] font-extrabold text-black transition-colors hover:bg-white disabled:cursor-wait disabled:opacity-50">
                {cloudActionBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Cloud className="h-3.5 w-3.5" />}
                Activar sincronización
              </button>
            )}
          </div>
        </div>
        {cloudAvailability?.available && cloudAvailability.authenticated && cloudSyncEnabled && (
          <p className="mt-3 border-t border-white/[0.07] pt-3 text-[11px] leading-relaxed text-white/45">Los cambios se suben automáticamente cuando hay conexión. Desactivar detiene nuevas sincronizaciones; para eliminar la copia guardada usa «Borrar copia remota».</p>
        )}
      </section>

      {backupPreview && (
        <div className="fixed inset-0 z-[100] grid place-items-center bg-black/70 p-4" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setBackupPreview(null);
        }}>
          <section role="dialog" aria-modal="true" aria-labelledby="backup-preview-title" className="w-full max-w-md rounded-2xl border border-white/10 bg-panel p-5 shadow-2xl">
            <h2 id="backup-preview-title" className="text-lg font-extrabold">Revisar respaldo</h2>
            <p className="mt-1 text-sm text-sub">Se combinará con este historial; no reemplaza tus escuchas actuales.</p>
            <dl className="mt-5 grid grid-cols-2 gap-2">
              {[
                ["En el archivo", backupPreview.preview.incoming],
                ["Nuevas que caben", backupPreview.preview.added],
                ["Ya existentes", backupPreview.preview.duplicates],
                [`Fuera del límite de ${LISTENING_HISTORY_LIMIT.toLocaleString("es-CO")}`, backupPreview.preview.droppedByLimit],
              ].map(([label, count]) => (
                <div key={label} className="rounded-xl border border-white/[0.07] bg-black/20 p-3">
                  <dt className="text-[11px] font-semibold text-sub">{label}</dt>
                  <dd className="mt-1 text-xl font-black tabular-nums">{count}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-3 text-xs text-sub">Después de importar: {backupPreview.preview.total} escuchas recientes.</p>
            {backupPreview.preview.archiveDaysUpdated > 0 && (
              <p className="mt-2 text-xs text-cyan-100/75">También se actualizará el resumen musical de {backupPreview.preview.archiveDaysUpdated} días históricos.</p>
            )}
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setBackupPreview(null)} className="rounded-full border border-white/15 px-4 py-2 text-xs font-bold text-white/75 hover:text-white">Cancelar</button>
              <button type="button" disabled={backupPreview.preview.added === 0 && backupPreview.preview.archiveDaysUpdated === 0} onClick={confirmBackupImport} className="rounded-full bg-green px-4 py-2 text-xs font-extrabold text-black hover:bg-green-hi disabled:cursor-not-allowed disabled:opacity-40">
                {backupPreview.preview.added > 0 ? `Combinar ${backupPreview.preview.added}` : backupPreview.preview.archiveDaysUpdated > 0 ? "Combinar resumen" : "Sin cambios"}
              </button>
            </div>
          </section>
        </div>
      )}

      {history.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-white/15 bg-white/[0.025] px-6 py-16 text-center">
          <span className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-full bg-white/5 text-green-hi"><Clock3 className="h-6 w-6" /></span>
          <h2 className="text-lg font-bold">Tu próxima escucha empieza aquí</h2>
          <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-sub">Desde ahora, las canciones que reproduzcas en ONDA irán quedando en este archivo privado.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-8 xl:grid-cols-[minmax(0,1.6fr)_minmax(280px,0.8fr)]">
          <div className="space-y-7">
            {byDay.map(([day, entries]) => (
              <section key={day}>
                <h2 className="mb-3 px-1 text-sm font-extrabold capitalize text-white/75">{dateLabel(entries[0].playedAt)}</h2>
                <div className="overflow-hidden rounded-2xl border border-white/10 bg-card/70">
                  {entries.map((entry, index) => (
                    <div key={entry.id} className={`group flex items-center gap-3 px-3 py-2.5 transition-colors hover:bg-white/[0.06] sm:px-4 ${index > 0 ? "border-t border-white/[0.06]" : ""}`}>
                      <button
                        type="button"
                        onClick={() => player.play(tracks, recentUnique.findIndex((item) => item.id === entry.id), "listening-history")}
                        aria-label={`Reproducir ${entry.track.title}`}
                        className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-lg bg-white/5"
                      >
                        <Cover src={entry.track.image} alt="" className="h-10 w-10" rounded="rounded-lg" />
                      </button>
                      <button
                        type="button"
                        onClick={() => player.play(tracks, recentUnique.findIndex((item) => item.id === entry.id), "listening-history")}
                        className="min-w-0 flex-1 text-left"
                      >
                        <span className="block truncate text-sm font-bold">{entry.track.title}</span>
                        <span className="block truncate text-xs text-sub">{artistLine(entry.track)}</span>
                      </button>
                      <time className="hidden shrink-0 text-xs tabular-nums text-white/45 sm:block">
                        {new Intl.DateTimeFormat("es-CO", { hour: "2-digit", minute: "2-digit" }).format(entry.playedAt)}
                      </time>
                      <button
                        type="button"
                        aria-label={`Quitar ${entry.track.title} del historial`}
                        title="Quitar del historial"
                        onClick={() => removeListeningEntry(entry.id)}
                        className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-white/30 opacity-100 transition-colors hover:bg-red-300/10 hover:text-red-200 sm:opacity-0 sm:group-hover:opacity-100"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>
          <aside className="h-fit rounded-2xl border border-white/10 bg-gradient-to-br from-green/10 via-cyan-500/[0.04] to-transparent p-5">
            <p className="text-xs font-extrabold uppercase tracking-[0.18em] text-green-hi">Arqueología de tu música</p>
            <h2 className="mt-2 text-xl font-extrabold">Lo que más vuelve</h2>
            <p className="mt-1 text-xs text-sub">Canciones que reaparecen con frecuencia en tu historial.</p>
            <button
              type="button"
              onClick={() => void saveMostPlayedPlaylist()}
              disabled={mostPlayed.length === 0 || historyPlaylistSaving || historyPlaylistSaved}
              className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-full border border-green/25 bg-green/10 px-4 py-2.5 text-xs font-extrabold text-green-hi transition-colors hover:bg-green/20 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {historyPlaylistSaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Bookmark className="h-3.5 w-3.5" />}
              {historyPlaylistSaved ? "Guardada en Mis playlists" : historyPlaylistSaving ? "Guardando selección…" : "Guardar selección en playlist"}
            </button>
            <div className="mt-4 space-y-2">
              {mostPlayed.map(({ track, count }) => (
                <button
                  key={track.key}
                  type="button"
                  onClick={() => player.play([track], 0, "listening-history-favorite")}
                  className="flex w-full items-center gap-3 rounded-xl p-2 text-left transition-colors hover:bg-white/[0.06]"
                >
                  <Cover src={track.image} alt="" className="h-10 w-10 shrink-0" rounded="rounded-lg" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-bold">{track.title}</span>
                    <span className="block truncate text-[11px] text-sub">{artistLine(track)}</span>
                  </span>
                  <span className="rounded-full bg-white/10 px-2 py-1 text-[11px] font-bold text-white/60">{count}×</span>
                </button>
              ))}
              {mostPlayed.length === 0 && <p className="py-4 text-sm text-sub">Cuando escuches música, aparecerán recuerdos aquí.</p>}
            </div>
            <p className="mt-4 border-t border-white/10 pt-3 text-[11px] leading-relaxed text-white/40">Tu historial se guarda solo en este dispositivo. Borrarlo no afecta el historial de Spotify.</p>
          </aside>
        </div>
      )}
      {wrapped && <WrappedStory stats={wrapped} onClose={() => setWrapped(null)} />}
      {confirmAction && (
        <ConfirmDialog
          open
          title={confirmAction.title}
          message={confirmAction.message}
          confirmLabel="Borrar"
          onConfirm={() => {
            const run = confirmAction.run;
            setConfirmAction(null);
            void run();
          }}
          onCancel={() => setConfirmAction(null)}
        />
      )}
    </div>
  );
}
