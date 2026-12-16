"use client";

import TasteTwinPanel from "@/components/TasteTwinPanel";
import { BarChart3, CalendarDays, Clock3, Flame, ListMusic, Loader2, Play, Share2, Sparkles } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { usePlayer } from "@/hooks/player";
import { seedTasteDiscoveriesFromHistory, useTasteProfile, type ArtistAffinity, type TasteArtistDiscovery } from "@/lib/taste-profile";
import { useListeningHistory, useStatsListeningHistory } from "@/lib/listening-history";
import { LISTENING_LOG_LIMIT } from "@/lib/listening-log";
import { buildListeningActivityStats, buildListeningMinutes, buildListeningStats, buildSmartPlaylistIdeas, type SmartPlaylistIdea } from "@/lib/listening-stats";
import { buildTasteRadar, type TasteRadarPeriod, type TasteRadarSummary } from "@/lib/taste-radar";
import { sharePngImage } from "@/lib/share-image";
import { useListeningArchive, type ListeningArchiveSnapshot } from "@/lib/listening-archive";
import { getLocalPlaylistById, useLocalPlaylists } from "@/hooks/useLocalPlaylists";
import { tracksRequireLocalOnlyPlaylist } from "@/lib/playlist-sources";
import { toast } from "@/lib/toast";
import { artistLine, type View } from "@/lib/types";
import { msToTime } from "@/lib/format";
import { Cover, SectionHead } from "@/components/ui";
import MonthlyWrappedPanel from "@/components/views/MonthlyWrappedPanel";
import type { ListeningEntry } from "@/lib/listening-history";

const SOURCE_LABEL: Record<ArtistAffinity["source"], string> = {
  spotify: "Spotify",
  both: "Spotify + Onda",
  onda: "Onda",
};

function createTasteRadarShareImage(radar: TasteRadarSummary): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 1350;
  const context = canvas.getContext("2d");
  if (!context) return Promise.reject(new Error("No se pudo crear la tarjeta del radar."));

  const background = context.createLinearGradient(0, 0, 1080, 1350);
  background.addColorStop(0, "#06212a");
  background.addColorStop(0.52, "#101827");
  background.addColorStop(1, "#102d20");
  context.fillStyle = background;
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "rgba(34, 211, 238, 0.16)";
  context.beginPath();
  context.arc(1000, 120, 270, 0, Math.PI * 2);
  context.fill();
  context.fillStyle = "rgba(34, 197, 94, 0.12)";
  context.beginPath();
  context.arc(40, 1210, 280, 0, Math.PI * 2);
  context.fill();

  context.textAlign = "left";
  context.fillStyle = "#a5f3fc";
  context.font = "800 28px system-ui, sans-serif";
  context.fillText("ONDA  ·  RADAR DE GUSTOS", 76, 92);
  context.fillStyle = "#ffffff";
  context.font = "900 58px system-ui, sans-serif";
  context.fillText(radar.period === "week" ? "Tu semana en música" : "Tu mes en música", 76, 176, 930);
  context.fillStyle = "rgba(255,255,255,0.68)";
  context.font = "650 27px system-ui, sans-serif";
  context.fillText(radar.label, 78, 222, 900);

  context.fillStyle = "#ffffff";
  context.font = "900 126px system-ui, sans-serif";
  context.fillText(radar.totalPlays.toLocaleString("es-CO"), 72, 374, 930);
  context.fillStyle = "#86efac";
  context.font = "800 29px system-ui, sans-serif";
  context.fillText("REPRODUCCIONES", 84, 420);

  const metrics = [
    [radar.uniqueTracks.toLocaleString("es-CO"), "canciones únicas"],
    [radar.uniqueArtists.toLocaleString("es-CO"), "artistas"],
    [radar.activeDays.toLocaleString("es-CO"), "días activos"],
  ];
  metrics.forEach(([value, label], index) => {
    const x = 76 + (index % 2) * 476;
    const y = 455 + Math.floor(index / 2) * 116;
    context.fillStyle = "rgba(255,255,255,0.08)";
    context.fillRect(x, y, 430, 96);
    context.fillStyle = "#ffffff";
    context.font = "850 43px system-ui, sans-serif";
    context.fillText(value, x + 24, y + 48, 380);
    context.fillStyle = "rgba(255,255,255,0.62)";
    context.font = "600 22px system-ui, sans-serif";
    context.fillText(label, x + 26, y + 78, 370);
  });

  const maxArtistPlays = Math.max(1, ...radar.topArtists.map((artist) => artist.plays));
  context.fillStyle = "#67e8f9";
  context.font = "800 24px system-ui, sans-serif";
  context.fillText("ARTISTAS EN ROTACIÓN", 78, 680);
  radar.topArtists.slice(0, 5).forEach((artist, index) => {
    const y = 730 + index * 54;
    context.fillStyle = "#ffffff";
    context.font = "700 24px system-ui, sans-serif";
    context.fillText(`${String(index + 1).padStart(2, "0")}  ${artist.name}`, 80, y, 730);
    context.textAlign = "right";
    context.fillStyle = "rgba(255,255,255,0.7)";
    context.font = "700 22px system-ui, sans-serif";
    context.fillText(`${artist.plays}×`, 992, y);
    context.textAlign = "left";
    context.fillStyle = "rgba(255,255,255,0.12)";
    context.fillRect(80, y + 12, 910, 5);
    context.fillStyle = "#34d399";
    context.fillRect(80, y + 12, Math.max(18, (artist.plays / maxArtistPlays) * 910), 5);
  });

  const firstTrack = radar.topTracks[0];
  if (firstTrack) {
    context.fillStyle = "#86efac";
    context.font = "800 23px system-ui, sans-serif";
    context.fillText("CANCIÓN QUE MÁS VOLVIÓ", 78, 1035);
    context.fillStyle = "#ffffff";
    context.font = "850 36px system-ui, sans-serif";
    context.fillText(firstTrack.track.title, 80, 1090, 900);
    context.fillStyle = "rgba(255,255,255,0.68)";
    context.font = "600 25px system-ui, sans-serif";
    context.fillText(artistLine(firstTrack.track), 82, 1132, 900);
    context.fillStyle = "#a5f3fc";
    context.font = "750 22px system-ui, sans-serif";
    context.fillText(`${firstTrack.plays} reproducciones`, 82, 1173, 800);
  }

  const discoveryCount = radar.newArtists.length;
  context.fillStyle = "rgba(255,255,255,0.76)";
  context.font = "650 22px system-ui, sans-serif";
  context.fillText(
    `${discoveryCount} ${discoveryCount === 1 ? "artista nuevo descubierto" : "artistas nuevos descubiertos"}`,
    80,
    1245,
    900,
  );
  context.fillStyle = "rgba(255,255,255,0.42)";
  context.font = "600 20px system-ui, sans-serif";
  context.fillText("Hecho con ONDA  ·  Tus escuchas, tu historia", 80, 1304, 900);

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("No se pudo exportar la tarjeta del radar.")), "image/png");
  });
}

function TasteRadarPanel({
  entries,
  discoveries,
  archive,
}: {
  entries: ListeningEntry[];
  discoveries: TasteArtistDiscovery[];
  archive: ListeningArchiveSnapshot;
}) {
  const [period, setPeriod] = useState<TasteRadarPeriod>("week");
  const [sharing, setSharing] = useState(false);
  const radar = useMemo(() => buildTasteRadar(entries, discoveries, period, new Date(), archive), [entries, discoveries, period, archive]);
  const maxArtistPlays = Math.max(1, ...radar.topArtists.map((artist) => artist.plays));
  const dateLabel = (timestamp: number) => new Intl.DateTimeFormat("es-CO", { day: "numeric", month: "short" }).format(timestamp);

  const shareRadar = async () => {
    setSharing(true);
    try {
      const blob = await createTasteRadarShareImage(radar);
      const result = await sharePngImage(blob, {
        fileName: `onda-radar-${radar.period}-${radar.endAt}.png`,
        title: `ONDA · ${radar.period === "week" ? "Mi semana musical" : "Mi mes musical"}`,
        text: `${radar.totalPlays.toLocaleString("es-CO")} reproducciones · ${radar.uniqueArtists} artistas · ${radar.label}`,
      });
      if (result === "shared") toast("Tarjeta del radar compartida.");
      else if (result === "downloaded") toast("Tarjeta del radar descargada como PNG.");
    } catch (error) {
      toast((error as Error).message || "No se pudo compartir la tarjeta del radar.");
    } finally {
      setSharing(false);
    }
  };

  return (
    <section className="mb-8 overflow-hidden rounded-3xl border border-white/10 bg-gradient-to-br from-cyan-300/[0.08] via-green/[0.035] to-transparent p-5 sm:p-6">
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-[0.17em] text-cyan-200"><Sparkles className="h-4 w-4" /> Radar de gustos</p>
          <h2 className="mt-1 text-xl font-extrabold">Tu música se mueve así</h2>
          <p className="mt-1 text-xs capitalize text-sub">{radar.label} · reproducciones del archivo; artistas y canciones de hasta {LISTENING_LOG_LIMIT.toLocaleString("es-CO")} escuchas recientes</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Periodo del radar" className="flex rounded-full border border-white/10 bg-black/20 p-1">
            {([ ["week", "Semana"], ["month", "Mes"] ] as const).map(([value, label]) => (
              <button key={value} type="button" onClick={() => setPeriod(value)} aria-pressed={period === value} className={`rounded-full px-3.5 py-1.5 text-[11px] font-bold transition-colors ${period === value ? "bg-white text-black" : "text-white/55 hover:text-white"}`}>{label}</button>
            ))}
          </div>
          <button
            type="button"
            aria-label="Compartir tarjeta del radar"
            title="Compartir el resumen como imagen"
            disabled={sharing || radar.totalPlays === 0}
            onClick={() => void shareRadar()}
            className="inline-flex items-center gap-2 rounded-full border border-cyan-200/25 bg-cyan-300/10 px-3.5 py-2 text-[11px] font-extrabold text-cyan-100 transition-colors hover:bg-cyan-300/20 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {sharing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Share2 className="h-4 w-4" />}
            {sharing ? "Preparando…" : "Compartir tarjeta"}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          ["Reproducciones", radar.totalPlays],
          ["Canciones únicas", radar.uniqueTracks],
          ["Artistas", radar.uniqueArtists],
          ["Días activos", radar.activeDays],
        ].map(([label, count]) => (
          <div key={label} className="rounded-2xl border border-white/[0.07] bg-black/20 p-3">
            <p className="text-[11px] font-semibold text-sub">{label}</p>
            <p className="mt-1 text-2xl font-black tabular-nums">{Number(count).toLocaleString("es-CO")}</p>
          </div>
        ))}
      </div>

      {radar.totalPlays === 0 ? (
        <p className="mt-4 rounded-2xl border border-dashed border-white/10 px-4 py-6 text-center text-xs text-sub">
          Todavía no hay escuchas registradas en ONDA para este periodo. Al reproducir música, aquí aparecerán tus artistas en rotación y los nuevos descubrimientos.
        </p>
      ) : (
        <>
          <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="rounded-2xl border border-white/[0.07] bg-black/15 p-4">
              <h3 className="mb-3 text-xs font-extrabold uppercase tracking-wide text-white/75">Artistas en rotación</h3>
              {radar.topArtists.length > 0 ? (
                <div className="space-y-3">
                  {radar.topArtists.slice(0, 10).map((artist, index) => (
                    <div key={artist.id} className="grid grid-cols-[22px_minmax(0,1fr)_32px] items-center gap-2">
                      <span className="text-[11px] font-black text-green-hi">{String(index + 1).padStart(2, "0")}</span>
                      <div className="min-w-0">
                        <div className="mb-1 flex items-center justify-between gap-2">
                          <span className="truncate text-xs font-bold">{artist.name}</span>
                          <span className="shrink-0 text-[11px] tabular-nums text-sub">{artist.plays}×</span>
                        </div>
                        <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.08]">
                          <div className="h-full rounded-full bg-gradient-to-r from-cyan-300/70 to-green-hi transition-[width]" style={{ width: `${Math.max(8, Math.round((artist.plays / maxArtistPlays) * 100))}%` }} />
                        </div>
                      </div>
                      <span className="text-right text-[11px] text-white/35">{dateLabel(artist.lastPlayedAt)}</span>
                    </div>
                  ))}
                </div>
              ) : <p className="text-xs text-sub">Aún no hay suficientes artistas distintos.</p>}
            </div>

            <div className="rounded-2xl border border-white/[0.07] bg-black/15 p-4">
              <h3 className="mb-3 text-xs font-extrabold uppercase tracking-wide text-white/75">Canciones que vuelven</h3>
              {radar.topTracks.length > 0 ? (
                <div className="space-y-2">
                  {radar.topTracks.slice(0, 10).map(({ track, plays }) => (
                    <div key={track.key} className="flex min-w-0 items-center gap-2.5">
                      <Cover src={track.image} alt="" className="h-9 w-9 shrink-0 rounded-md" />
                      <div className="min-w-0 flex-1"><p className="truncate text-xs font-bold">{track.title}</p><p className="truncate text-[11px] text-sub">{artistLine(track)}</p></div>
                      <span className="shrink-0 rounded-full bg-white/[0.08] px-2 py-1 text-[11px] font-bold text-white/65">{plays}×</span>
                    </div>
                  ))}
                </div>
              ) : <p className="text-xs text-sub">Sin repeticiones por ahora.</p>}
            </div>
          </div>

          <div className="mt-4 rounded-2xl border border-green-hi/15 bg-green-hi/[0.045] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wide text-green-hi"><Sparkles className="h-3.5 w-3.5" /> Artistas nuevos en tu historial</h3>
              <span className="rounded-full bg-white/[0.07] px-2.5 py-1 text-[11px] font-bold text-white/65">{radar.newArtists.length} {radar.newArtists.length === 1 ? "descubrimiento" : "descubrimientos"}</span>
            </div>
            {radar.newArtists.length > 0 ? (
              <div className="mt-3 flex flex-wrap gap-2">
                {radar.newArtists.slice(0, 8).map((artist) => (
                  <span key={`${artist.id ?? artist.name}-${artist.firstListenedAt}`} className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-black/20 px-3 py-2 text-xs font-semibold">
                    <span className="grid h-6 w-6 place-items-center rounded-full bg-cyan-200/10 text-[11px] font-black text-cyan-100">{artist.name.slice(0, 1).toLocaleUpperCase("es-CO")}</span>
                    <span>{artist.name}</span>
                    <span className="text-[11px] font-medium text-white/40">{dateLabel(artist.firstListenedAt)}</span>
                  </span>
                ))}
              </div>
            ) : <p className="mt-2 text-xs text-sub">No hay artistas con su primera escucha registrada en este periodo. ¡Sigue explorando!</p>}
          </div>
        </>
      )}
      <p className="mt-4 border-t border-white/[0.07] pt-3 text-[11px] leading-relaxed text-white/40">Este radar usa las escuchas registradas por ONDA en este navegador y marca la primera escucha que quedó registrada para cada artista. No modifica tus playlists de Spotify.</p>
    </section>
  );
}

/**
 * Tu perfil musical: el retrato de gusto que Onda construye localmente con
 * lo que escuchas, completas, saltas, das like y le pides a DJ Livi.
 * Se siembra con la cuenta de Spotify del usuario al entrar.
 */
/** Minutos de hoy, esta semana y este mes; se actualiza solo cada minuto. */
function LiveListeningMinutes({ entries }: { entries: ListeningEntry[] }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  const minutes = useMemo(() => buildListeningMinutes(entries, now), [entries, now]);
  const format = (value: number) => value >= 120 ? `${(value / 60).toLocaleString("es-CO", { maximumFractionDigits: 1 })} h` : `${value} min`;
  const items = [
    { label: "Hoy", value: minutes.today },
    { label: "Esta semana", value: minutes.week },
    { label: "Este mes", value: minutes.month },
  ];
  return (
    <div className="mb-5 grid grid-cols-3 gap-2" aria-label="Tiempo escuchado">
      {items.map((item) => (
        <div key={item.label} className="rounded-2xl border border-white/[0.07] bg-black/20 px-3 py-3 text-center">
          <p className="text-[11px] font-bold uppercase tracking-wide text-sub">{item.label}</p>
          <p className="mt-1 text-xl font-extrabold tabular-nums text-white sm:text-2xl">{format(item.value)}</p>
        </div>
      ))}
    </div>
  );
}

function ListeningStatsPanel({ entries }: { entries: ListeningEntry[] }) {
  const stats = useMemo(() => buildListeningStats(entries), [entries]);
  const maxWeekday = Math.max(1, ...stats.weekdayCounts);
  const weekdayNames = ["D", "L", "M", "X", "J", "V", "S"];

  return (
    <section className="mb-8 rounded-3xl border border-white/10 bg-gradient-to-br from-white/[0.045] to-white/[0.015] p-5 sm:p-6">
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-[0.17em] text-green-hi"><BarChart3 className="h-4 w-4" /> Tu archivo de escucha</p>
          <h2 className="mt-1 text-xl font-extrabold">Estadísticas personales</h2>
          <p className="mt-1 text-xs text-sub">Cálculos privados a partir de las reproducciones registradas en este navegador.</p>
        </div>
        <span className="rounded-full border border-white/10 bg-black/20 px-3 py-1 text-[11px] font-bold text-sub">Hasta {LISTENING_LOG_LIMIT.toLocaleString("es-CO")} escuchas recientes</span>
      </div>

      <LiveListeningMinutes entries={entries} />

      {entries.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-white/10 px-4 py-6 text-center text-xs text-sub">
          Cuando escuches música en ONDA, aquí verás tus canciones, artistas y días con más actividad.
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[
              ["Reproducciones", stats.totalPlays],
              ["Canciones únicas", stats.uniqueTracks],
              ["Artistas distintos", stats.uniqueArtists],
              ["Días activos", stats.activeDays],
            ].map(([label, count]) => (
              <div key={label} className="rounded-2xl border border-white/[0.07] bg-black/20 p-3">
                <p className="text-[11px] font-semibold text-sub">{label}</p>
                <p className="mt-1 text-2xl font-black tabular-nums">{Number(count).toLocaleString("es-CO")}</p>
              </div>
            ))}
          </div>
          <div className="mt-5 grid grid-cols-1 gap-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <div>
              <h3 className="mb-2 flex items-center gap-2 text-xs font-bold text-white/80"><Clock3 className="h-3.5 w-3.5 text-green-hi" /> Días con más actividad</h3>
              <div className="flex h-24 items-end gap-2 rounded-2xl border border-white/[0.06] bg-black/15 px-3 py-2">
                {stats.weekdayCounts.map((count, index) => (
                  <div key={weekdayNames[index]} className="flex h-full flex-1 flex-col items-center justify-end gap-1" title={`${count} ${count === 1 ? "reproducción" : "reproducciones"}`}>
                    <span className="w-full max-w-8 rounded-t-md bg-gradient-to-t from-green/45 to-green-hi/90 transition-[height]" style={{ height: `${Math.max(5, (count / maxWeekday) * 100)}%` }} />
                    <span className="text-[11px] text-sub">{weekdayNames[index]}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {stats.topTracks[0] && (
                <div className="min-w-0 rounded-2xl border border-white/[0.06] bg-black/15 p-3">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-sub">Canción más repetida</p>
                  <div className="mt-2 flex min-w-0 items-center gap-2">
                    <Cover src={stats.topTracks[0].track.image} alt="" className="h-10 w-10 shrink-0 rounded-md" />
                    <div className="min-w-0"><p className="truncate text-xs font-bold">{stats.topTracks[0].track.title}</p><p className="text-[11px] text-green-hi">{stats.topTracks[0].plays} escuchas</p></div>
                  </div>
                </div>
              )}
              {stats.topArtists[0] && (
                <div className="min-w-0 rounded-2xl border border-white/[0.06] bg-black/15 p-3">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-sub">Artista más escuchado</p>
                  <p className="mt-3 truncate text-sm font-extrabold">{stats.topArtists[0].name}</p>
                  <p className="mt-1 text-[11px] text-green-hi">{stats.topArtists[0].plays} reproducciones registradas</p>
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </section>
  );
}

function ListeningCalendarPanel({ archive }: { archive: ListeningArchiveSnapshot }) {
  const player = usePlayer();
  const [selectedMonth, setSelectedMonth] = useState<string | null>(null);
  const monthKey = selectedMonth && archive.months.some((month) => month.month === selectedMonth)
    ? selectedMonth
    : archive.months[0]?.month ?? "";
  const selected = archive.months.find((month) => month.month === monthKey);
  const activity = useMemo(() => buildListeningActivityStats(archive.days), [archive.days]);
  const dailyCounts = useMemo(() => new Map(archive.days.map(({ date, plays }) => [date, plays])), [archive.days]);
  const monthDays = archive.days.filter((day) => day.date.startsWith(`${monthKey}-`));
  const monthActiveDays = monthDays.length;
  const maxDailyPlays = Math.max(1, ...archive.days.map((day) => day.plays));
  const heatmapDays = useMemo(() => {
    const last = archive.days.at(-1)?.date;
    if (!last) return [];
    const [year, month, day] = last.split("-").map(Number);
    const end = new Date(year, month - 1, day);
    const start = new Date(end);
    start.setDate(start.getDate() - 364);
    start.setDate(start.getDate() - start.getDay());
    const days: { date: string; plays: number }[] = [];
    for (const cursor = new Date(start); cursor <= end; cursor.setDate(cursor.getDate() + 1)) {
      const key = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, "0")}-${String(cursor.getDate()).padStart(2, "0")}`;
      days.push({ date: key, plays: dailyCounts.get(key) ?? 0 });
    }
    return days;
  }, [archive.days, dailyCounts]);

  if (archive.days.length === 0) return null;

  const monthLabel = (value: string) => {
    const [year, month] = value.split("-").map(Number);
    return new Intl.DateTimeFormat("es-CO", { month: "long", year: "numeric" }).format(new Date(year, month - 1, 1));
  };
  const intensityClass = (plays: number) => {
    if (plays === 0) return "bg-white/[0.06]";
    const ratio = plays / maxDailyPlays;
    if (ratio < 0.25) return "bg-green/25";
    if (ratio < 0.5) return "bg-green/45";
    if (ratio < 0.75) return "bg-green/70";
    return "bg-green-hi";
  };

  return (
    <section className="mb-8 rounded-3xl border border-white/10 bg-gradient-to-br from-green/[0.07] via-white/[0.025] to-transparent p-5 sm:p-6">
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-[0.17em] text-green-hi"><CalendarDays className="h-4 w-4" /> Tu calendario musical</p>
          <h2 className="mt-1 text-xl font-extrabold">Tu música, día a día</h2>
          <p className="mt-1 text-xs text-sub">Resumen local de hasta cinco años; las estadísticas detalladas usan hasta {LISTENING_LOG_LIMIT.toLocaleString("es-CO")} escuchas.</p>
        </div>
        <div className="flex gap-2">
          <span className="rounded-full border border-white/10 bg-black/20 px-3 py-1 text-[11px] font-bold text-sub">{activity.totalPlays.toLocaleString("es-CO")} reproducciones</span>
          <span className="rounded-full border border-white/10 bg-black/20 px-3 py-1 text-[11px] font-bold text-sub">{activity.activeDays} días activos</span>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(240px,0.8fr)]">
        <div className="min-w-0 rounded-2xl border border-white/[0.07] bg-black/15 p-4">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-white/80"><Flame className="h-4 w-4 text-orange-300" />Racha actual {activity.currentStreak} {activity.currentStreak === 1 ? "día" : "días"}</div>
            <span className="text-[11px] text-sub">Récord: {activity.longestStreak} días</span>
          </div>
          <div className="no-scrollbar overflow-x-auto pb-2">
            <div className="grid w-max grid-flow-col grid-rows-7 gap-1" aria-label="Actividad de escucha diaria">
              {heatmapDays.map(({ date, plays }) => (
                <span key={date} title={`${date}: ${plays} ${plays === 1 ? "reproducción" : "reproducciones"}`} aria-label={`${date}: ${plays} reproducciones`} className={`h-2.5 w-2.5 rounded-[3px] ${intensityClass(plays)}`} />
              ))}
            </div>
          </div>
          <div className="mt-2 flex items-center justify-between text-[11px] text-sub"><span>Hace un año</span><span>Más actividad</span><span>Última escucha registrada</span></div>
        </div>

        <div className="rounded-2xl border border-white/[0.07] bg-black/15 p-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-bold text-white/80">Resumen mensual</p>
              <p className="mt-1 text-[11px] text-sub">{selected ? `${selected.plays} escuchas · ${monthActiveDays} días activos` : "Todavía sin datos mensuales"}</p>
            </div>
            {archive.months.length > 1 && (
              <select value={monthKey} onChange={(event) => setSelectedMonth(event.target.value)} aria-label="Elegir mes del resumen" className="max-w-36 rounded-lg border border-white/10 bg-panel px-2 py-1.5 text-[11px] text-white outline-none">
                {archive.months.map((month) => <option key={month.month} value={month.month} className="bg-panel">{monthLabel(month.month)}</option>)}
              </select>
            )}
          </div>
          {selected?.tracks.length ? (
            <div className="mt-3 space-y-1">
              {selected.tracks.slice(0, 10).map(({ track, plays }) => (
                <button key={track.key} type="button" onClick={() => player.play([track], 0, "listening-archive")} className="flex w-full items-center gap-2 rounded-lg p-1.5 text-left hover:bg-white/[0.06]">
                  <Cover src={track.image} alt="" className="h-8 w-8 shrink-0 rounded-md" />
                  <span className="min-w-0 flex-1"><span className="block truncate text-[11px] font-bold">{track.title}</span><span className="block truncate text-[11px] text-sub">{artistLine(track)}</span></span>
                  <span className="text-[11px] font-bold text-green-hi">{plays}×</span>
                </button>
              ))}
            </div>
          ) : <p className="mt-3 text-xs text-sub">No hay escuchas registradas para este mes.</p>}
        </div>
      </div>
    </section>
  );
}

function SmartPlaylistsSection({
  ideas,
  creatingId,
  error,
  onCreate,
}: {
  ideas: SmartPlaylistIdea[];
  creatingId: string | null;
  error: string;
  onCreate: (idea: SmartPlaylistIdea) => void;
}) {
  if (ideas.length === 0) return null;
  return (
    <section className="mb-8">
      <SectionHead title="Playlists inteligentes" action={<Sparkles className="h-5 w-5 text-green-hi" />} />
      <p className="-mt-2 mb-4 px-1 text-xs text-sub">ONDA arma listas para guardar usando tu historial y perfil musical.</p>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        {ideas.map((idea) => (
          <article key={idea.id} className="flex min-w-0 flex-col rounded-2xl border border-white/[0.08] bg-card/70 p-4 text-white">
            <div className="flex items-start justify-between gap-3">
              <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-green/15 text-green-hi"><ListMusic className="h-5 w-5" /></div>
              <span className="rounded-full bg-white/[0.06] px-2.5 py-1 text-[11px] font-bold text-sub">{idea.tracks.length} canciones</span>
            </div>
            <h3 className="mt-4 text-base font-extrabold text-white">{idea.name}</h3>
            <p className="mt-1 min-h-10 text-xs leading-relaxed text-sub">{idea.description}</p>
            <p className="mt-3 truncate text-[11px] text-white/50">
              {idea.tracks.slice(0, 3).map((track) => track.title).join(" · ")}
            </p>
            <button
              type="button"
              disabled={Boolean(creatingId) || idea.tracks.length === 0}
              onClick={() => onCreate(idea)}
              className="mt-4 inline-flex items-center justify-center gap-2 rounded-full bg-green px-4 py-2.5 text-xs font-extrabold text-black transition-colors hover:bg-green-hi disabled:cursor-wait disabled:opacity-60"
            >
              {creatingId === idea.id ? <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-black/25 border-t-black" /> : <Sparkles className="h-3.5 w-3.5" />}
              {creatingId === idea.id ? "Creando playlist…" : "Crear playlist"}
            </button>
          </article>
        ))}
      </div>
      {error && <p role="alert" className="mt-3 rounded-xl border border-red-300/15 bg-red-300/[0.04] px-4 py-3 text-xs text-red-100/80">{error}</p>}
    </section>
  );
}

export default function TasteView({
  navigate,
  setQuery,
}: {
  navigate: (v: View) => void;
  setQuery: (q: string) => void;
}) {
  const { topArtists, favoriteTracks, moods, discoveries } = useTasteProfile();
  const history = useListeningHistory();
  const { entries: statsHistory } = useStatsListeningHistory();
  const archive = useListeningArchive(history);
  useEffect(() => seedTasteDiscoveriesFromHistory(history), [history]);
  const { createPlaylist, addTracksToPlaylist } = useLocalPlaylists();
  const p = usePlayer();
  const [creatingPlaylistId, setCreatingPlaylistId] = useState<string | null>(null);
  const [smartPlaylistError, setSmartPlaylistError] = useState("");
  const smartPlaylistIdeas = useMemo(() => buildSmartPlaylistIdeas(statsHistory, favoriteTracks), [statsHistory, favoriteTracks]);
  const maxScore = topArtists[0]?.score ?? 1;

  const createSmartPlaylist = async (idea: SmartPlaylistIdea) => {
    setCreatingPlaylistId(idea.id);
    setSmartPlaylistError("");
    try {
      const localOnly = tracksRequireLocalOnlyPlaylist(idea.tracks);
      const description = localOnly
        ? `${idea.description} Incluye canciones disponibles solo en ONDA.`
        : idea.description;
      let createdId: string;
      let spotifyCreateWarning = "";
      try {
        createdId = await createPlaylist(
          idea.name,
          description,
          null,
          localOnly ? { localOnly: true } : undefined,
        );
      } catch (reason) {
        if (localOnly) throw reason;
        spotifyCreateWarning = (reason as Error).message || "Spotify no aceptó la creación.";
        createdId = await createPlaylist(
          idea.name,
          `${description} Guardada localmente porque Spotify no aceptó la creación.`,
          null,
          { localOnly: true },
        );
      }

      let spotifySyncWarning = "";
      try {
        await addTracksToPlaylist(createdId, idea.tracks);
      } catch (reason) {
        const savedAfterFailure = getLocalPlaylistById(createdId);
        const allTracksSavedLocally = idea.tracks.every((track) =>
          savedAfterFailure?.tracks.some((savedTrack) => savedTrack.key === track.key),
        );
        if (!allTracksSavedLocally) throw reason;
        spotifySyncWarning = (reason as Error).message || "Spotify no terminó de sincronizar la lista.";
      }

      const saved = getLocalPlaylistById(createdId);
      const destination = saved?.spotifyId && !spotifySyncWarning ? "en Spotify y ONDA" : "en ONDA";
      const warning = spotifyCreateWarning
        ? ` Spotify no permitió crear la copia remota; la lista quedó guardada en ONDA. (${spotifyCreateWarning})`
        : spotifySyncWarning
          ? ` La lista quedó en ONDA, pero Spotify no terminó de sincronizarla. (${spotifySyncWarning})`
          : "";
      toast(`Playlist «${idea.name}» creada ${destination} con ${idea.tracks.length} canciones.${warning}`);
      navigate({ type: "playlist", id: createdId });
    } catch (reason) {
      setSmartPlaylistError((reason as Error).message || "No se pudo crear la playlist inteligente.");
    } finally {
      setCreatingPlaylistId(null);
    }
  };

  const openArtist = (a: ArtistAffinity) => {
    if (a.id) {
      navigate({ type: "artist", id: a.id });
    } else {
      setQuery(a.name);
      navigate({ type: "search" });
    }
  };

  const empty = topArtists.length === 0 && favoriteTracks.length === 0 && moods.length === 0;

  return (
    <div className="px-4 pt-2 md:px-6">
      <div className="mb-5">
        <h1 className="flex items-center gap-2 text-2xl font-black tracking-tight md:text-3xl">
          <BarChart3 className="h-7 w-7 text-green" />
          Tu perfil musical
        </h1>
        <p className="mt-1 max-w-2xl text-sm text-sub">
          Se construye con lo que escuchas, completas, saltas y guardas como favorita. Tu perfil de gusto sigue siendo local; el historial y los ajustes pueden sincronizarse si activas esa opción.
        </p>
      </div>

      <TasteTwinPanel entries={statsHistory} />
      <TasteRadarPanel entries={statsHistory} discoveries={discoveries} archive={archive} />
      <ListeningStatsPanel entries={statsHistory} />
      <MonthlyWrappedPanel archive={archive} />
      <ListeningCalendarPanel archive={archive} />
      <SmartPlaylistsSection
        ideas={smartPlaylistIdeas}
        creatingId={creatingPlaylistId}
        error={smartPlaylistError}
        onCreate={(idea) => void createSmartPlaylist(idea)}
      />

      {empty ? (
        <div className="grid place-items-center rounded-2xl border border-white/10 bg-card px-6 py-16 text-center">
          <BarChart3 className="mb-3 h-10 w-10 text-sub/50" />
          <p className="max-w-sm text-sm text-sub">
            Aún no hay suficientes señales para construir tu perfil de gusto. Escucha música,
            guarda algunas favoritas y pídele recomendaciones a DJ Livi; se irá formando solo.
          </p>
        </div>
      ) : (
        <div className="space-y-8">
          {/* Artistas */}
          {topArtists.length > 0 && (
            <section>
              <SectionHead
                title="Tus artistas"
                action={
                  <span className="text-xs font-semibold text-sub">
                    {topArtists.length} en total
                  </span>
                }
              />
              <div className="grid grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-3">
                {topArtists.map((a, i) => (
                  <button
                    key={a.name}
                    type="button"
                    onClick={() => openArtist(a)}
                    title={a.id ? `Ver ${a.name}` : `Buscar ${a.name}`}
                    className="group rounded-2xl border border-transparent bg-card p-3 text-left transition-colors hover:border-line hover:bg-card/70"
                  >
                    <div className="relative mb-3 flex justify-center">
                      <div className="h-24 w-24 overflow-hidden rounded-full bg-white/10">
                        <Cover src={a.image} alt={a.name} className="h-24 w-24" rounded="rounded-none" />
                      </div>
                      {i === 0 && (
                        <span className="absolute left-1/2 top-0 -translate-x-1/2 rounded-full bg-green px-2 py-0.5 text-[11px] font-black uppercase tracking-wide text-black">
                          #1
                        </span>
                      )}
                    </div>
                    <p className="truncate text-center text-sm font-bold">{a.name}</p>
                    <div className="mt-2 h-1 overflow-hidden rounded-full bg-white/10">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-green/70 to-emerald-300"
                        style={{ width: `${Math.max(8, Math.round((a.score / maxScore) * 100))}%` }}
                      />
                    </div>
                    <p className="mt-1.5 text-center text-[11px] font-semibold uppercase tracking-wide text-sub/70">
                      {SOURCE_LABEL[a.source]}
                    </p>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Favoritas */}
          {favoriteTracks.length > 0 && (
            <section>
              <SectionHead
                title="Favoritas recientes"
                action={
                  <span className="text-xs font-semibold text-sub">
                    {favoriteTracks.length} {favoriteTracks.length === 1 ? "canción" : "canciones"}
                  </span>
                }
              />
              <div className="space-y-0.5">
                {favoriteTracks.map((t, i) => (
                  <div
                    key={`${t.key}-${i}`}
                    className="group flex items-center gap-3 rounded-lg p-1.5 transition-colors hover:bg-white/5"
                  >
                    <span className="grid h-10 w-10 shrink-0 place-items-center">
                      <Cover src={t.image} alt={t.title} className="h-10 w-10" rounded="rounded-[4px]" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">{t.title}</span>
                      <span className="block truncate text-xs text-sub">{artistLine(t)}</span>
                    </span>
                    <span className="text-xs tabular-nums text-sub/70">
                      {t.durationMs ? msToTime(t.durationMs) : ""}
                    </span>
                    <button
                      type="button"
                      onClick={() => p.play(favoriteTracks, i)}
                      title={`Reproducir «${t.title}»`}
                      aria-label={`Reproducir ${t.title}`}
                      className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-sub opacity-0 transition-all hover:bg-green hover:text-black group-hover:opacity-100 focus:opacity-100"
                    >
                      <Play className="h-4 w-4 fill-current" />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Moods */}
          {moods.length > 0 && (
            <section>
              <SectionHead title="Moods que pides" />
              <div className="flex flex-wrap gap-2">
                {moods.map((m) => (
                  <span
                    key={m.name}
                    className="rounded-full border border-line bg-card px-3 py-1.5 text-sm font-semibold"
                  >
                    {m.name}
                    <span className="ml-1.5 text-xs font-bold text-green">×{m.count}</span>
                  </span>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
