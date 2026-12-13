"use client";

import { CalendarDays, Clock3, Disc3, Flame, Loader2, Play, Share2, Sparkles, Trophy } from "lucide-react";
import { lazy, Suspense, useMemo, useState } from "react";
import { usePlayer } from "@/hooks/player";
import type { ListeningArchiveSnapshot } from "@/lib/listening-archive";
import { buildMonthlyListeningWrapped, type WrappedSourceFilter } from "@/lib/listening-wrapped";
import { buildWrappedStats, type WrappedStats } from "@/lib/wrapped";
import { artistLine } from "@/lib/types";
import { useWrappedGenreRanking } from "@/lib/use-wrapped-genres";
import { Cover } from "@/components/ui";
import { sharePngImage } from "@/lib/share-image";

const WrappedStory = lazy(() => import("@/components/WrappedStory"));

function localMonthKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function monthLabel(value: string): string {
  const [year, month] = value.split("-").map(Number);
  return new Intl.DateTimeFormat("es-CO", { month: "long", year: "numeric" }).format(new Date(year, month - 1, 1));
}

function formatCount(value: number): string {
  return value.toLocaleString("es-CO");
}

function formatAverage(value: number): string {
  return new Intl.NumberFormat("es-CO", { maximumFractionDigits: 1 }).format(value);
}

function monthActivity(month: string, days: ListeningArchiveSnapshot["days"]): { day: number; plays: number }[] {
  const [year, monthNumber] = month.split("-").map(Number);
  if (!year || !monthNumber) return [];
  const count = new Date(year, monthNumber, 0).getDate();
  const counts = new Map<number, number>();
  for (const day of days) {
    if (!day.date.startsWith(`${month}-`)) continue;
    counts.set(Number(day.date.slice(-2)), day.plays);
  }
  return Array.from({ length: count }, (_, index) => ({ day: index + 1, plays: counts.get(index + 1) ?? 0 }));
}

function createWrappedShareImage(
  wrapped: ReturnType<typeof buildMonthlyListeningWrapped>,
  monthName: string,
  sourceLabel: string,
): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 1350;
  const context = canvas.getContext("2d");
  if (!context) return Promise.reject(new Error("No se pudo crear la tarjeta."));

  const background = context.createLinearGradient(0, 0, 1080, 1350);
  background.addColorStop(0, "#071b14");
  background.addColorStop(0.55, "#101723");
  background.addColorStop(1, "#25102b");
  context.fillStyle = background;
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "rgba(29, 185, 84, 0.16)";
  context.beginPath();
  context.arc(930, 150, 280, 0, Math.PI * 2);
  context.fill();
  context.fillStyle = "rgba(217, 70, 239, 0.10)";
  context.beginPath();
  context.arc(100, 1120, 310, 0, Math.PI * 2);
  context.fill();

  context.textAlign = "left";
  context.fillStyle = "#86efac";
  context.font = "800 28px system-ui, sans-serif";
  context.fillText("ONDA  ·  WRAPPED", 76, 104);
  context.fillStyle = "#ffffff";
  context.font = "900 62px system-ui, sans-serif";
  context.fillText(monthName, 76, 190, 920);
  context.fillStyle = "rgba(255,255,255,0.64)";
  context.font = "700 24px system-ui, sans-serif";
  context.fillText(sourceLabel.toLocaleUpperCase("es-CO"), 78, 236);

  context.fillStyle = "#ffffff";
  context.font = "900 150px system-ui, sans-serif";
  context.fillText(formatCount(wrapped.totalPlays), 70, 462, 940);
  context.fillStyle = "#86efac";
  context.font = "800 30px system-ui, sans-serif";
  context.fillText("REPRODUCCIONES", 82, 518);

  const stats = [
    [formatCount(wrapped.uniqueTracks), "canciones"],
    [formatCount(wrapped.uniqueArtists), "artistas"],
  ];
  stats.forEach(([value, label], index) => {
    const x = 76 + index * 470;
    context.fillStyle = "rgba(255,255,255,0.08)";
    context.fillRect(x, 584, 420, 142);
    context.fillStyle = "#ffffff";
    context.font = "850 52px system-ui, sans-serif";
    context.fillText(value, x + 26, 648, 360);
    context.fillStyle = "rgba(255,255,255,0.62)";
    context.font = "600 24px system-ui, sans-serif";
    context.fillText(label, x + 28, 691);
  });

  context.fillStyle = "rgba(255,255,255,0.08)";
  context.fillRect(76, 770, 890, 300);
  context.fillStyle = "#67e8f9";
  context.font = "800 24px system-ui, sans-serif";
  context.fillText("TU CANCIÓN MÁS REPETIDA", 106, 824);
  context.fillStyle = "#ffffff";
  context.font = "850 42px system-ui, sans-serif";
  context.fillText(wrapped.topTracks[0]?.track.title ?? "Tu banda sonora", 106, 896, 820);
  context.fillStyle = "rgba(255,255,255,0.68)";
  context.font = "600 28px system-ui, sans-serif";
  context.fillText(wrapped.topTracks[0] ? artistLine(wrapped.topTracks[0].track) : "", 108, 944, 820);
  context.fillStyle = "#86efac";
  context.font = "750 24px system-ui, sans-serif";
  context.fillText(
    wrapped.topTracks[0] ? `${formatCount(wrapped.topTracks[0].plays)} reproducciones` : "",
    108,
    1000,
    820,
  );

  context.fillStyle = "rgba(255,255,255,0.72)";
  context.font = "700 26px system-ui, sans-serif";
  context.fillText(`ARTISTA DEL MES  ·  ${wrapped.topArtists[0]?.name ?? "—"}`, 78, 1154, 900);
  context.fillStyle = "rgba(255,255,255,0.72)";
  context.font = "700 24px system-ui, sans-serif";
  context.fillText(`ÁLBUM DESTACADO  ·  ${wrapped.topAlbums[0]?.name ?? "—"}`, 78, 1204, 900);
  context.fillStyle = "rgba(255,255,255,0.42)";
  context.font = "600 22px system-ui, sans-serif";
  context.fillText("Hecho con ONDA  ·  Tus escuchas, tu historia", 78, 1280);

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("No se pudo exportar la tarjeta.")), "image/png");
  });
}

export default function MonthlyWrappedPanel({ archive }: { archive: ListeningArchiveSnapshot }) {
  const player = usePlayer();
  const currentMonth = localMonthKey(new Date());
  const [requestedMonth, setRequestedMonth] = useState("");
  const [sourceFilter, setSourceFilter] = useState<WrappedSourceFilter>("all");
  const [showAllTracks, setShowAllTracks] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [shareMessage, setShareMessage] = useState<string | null>(null);
  const [storyStats, setStoryStats] = useState<WrappedStats | null>(null);
  const defaultMonth = currentMonth;
  const monthKey = archive.months.some((item) => item.month === requestedMonth) || requestedMonth === currentMonth
    ? requestedMonth
    : defaultMonth;
  const selectedMonth = archive.months.find((item) => item.month === monthKey);
  const wrapped = useMemo(
    () => buildMonthlyListeningWrapped(selectedMonth, archive.days, sourceFilter),
    [selectedMonth, archive.days, sourceFilter],
  );
  const genreRanking = useWrappedGenreRanking(wrapped.topArtists);
  const activity = useMemo(() => monthActivity(monthKey, archive.days), [monthKey, archive.days]);
  const busiestDayPlays = activity.reduce((max, day) => Math.max(max, day.plays), 0);
  const [activityYear, activityMonth] = monthKey.split("-").map(Number);
  const activityStartOffset = activityYear && activityMonth
    ? (new Date(activityYear, activityMonth - 1, 1).getDay() + 6) % 7
    : 0;
  const monthOptions = archive.months.map((item) => item.month);
  if (!monthOptions.includes(currentMonth)) monthOptions.unshift(currentMonth);

  const playTrack = (track: (typeof wrapped.topTracks)[number]["track"]) => {
    player.play([track], 0, `monthly-wrapped:${monthKey}`);
  };
  const openStory = () => {
    const stats = buildWrappedStats(archive, monthKey, sourceFilter);
    if (stats) setStoryStats(stats);
  };
  const dayLabel = wrapped.busiestDay
    ? new Intl.DateTimeFormat("es-CO", { weekday: "long", day: "numeric", month: "long" })
        .format(new Date(`${wrapped.busiestDay.date}T12:00:00`))
    : "—";
  const sourceLabel = sourceFilter === "all" ? "Todas las fuentes" : sourceFilter === "spotify" ? "Spotify" : "YouTube";
  const shareSummary = `${formatCount(wrapped.totalPlays)} reproducciones · ${wrapped.topTracks[0]?.track.title ?? "Tu mes en música"} · ${monthLabel(monthKey)}`;

  const shareWrapped = async () => {
    setSharing(true);
    setShareMessage(null);
    try {
      const blob = await createWrappedShareImage(wrapped, monthLabel(monthKey), sourceLabel);
      const result = await sharePngImage(blob, {
        fileName: `onda-wrapped-${monthKey || "mes"}.png`,
        title: `ONDA Wrapped · ${monthLabel(monthKey)}`,
        text: shareSummary,
      });
      if (result === "shared") setShareMessage("Tarjeta compartida.");
      else if (result === "downloaded") setShareMessage("Tarjeta descargada como PNG para compartirla.");
    } catch (error) {
      setShareMessage((error as Error).message || "No se pudo preparar la tarjeta.");
    } finally {
      setSharing(false);
    }
  };

  return (
    <>
    <section className="mb-8 overflow-hidden rounded-3xl border border-white/10 bg-gradient-to-br from-green/[0.09] via-cyan-300/[0.035] to-fuchsia-400/[0.06] p-5 sm:p-6">
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-[0.17em] text-green-hi">
            <Sparkles className="h-4 w-4" /> ONDA Wrapped mensual
          </p>
          <h2 className="mt-1 text-xl font-extrabold">Tu mes en música</h2>
          <p className="mt-1 max-w-xl text-xs text-sub">
            {monthKey === currentMonth ? "Escuchas registradas este mes hasta hoy." : "Todas tus escuchas registradas durante este mes."}
            {" "}Se calcula desde el archivo mensual, no solo con las 5.000 escuchas recientes.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 rounded-full border border-white/10 bg-black/25 px-3 py-2 text-xs font-bold capitalize text-white">
            <CalendarDays className="h-4 w-4 text-green-hi" />
            <span className="sr-only">Elegir mes del Wrapped</span>
            <select
              value={monthKey}
              onChange={(event) => {
                setRequestedMonth(event.target.value);
                setShowAllTracks(false);
                setShareMessage(null);
              }}
              aria-label="Elegir mes del Wrapped"
              className="max-w-40 bg-transparent capitalize outline-none"
            >
              {monthOptions.map((month) => <option key={month} value={month} className="bg-panel">{monthLabel(month)}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-2 rounded-full border border-white/10 bg-black/25 px-3 py-2 text-xs font-bold text-white">
            <span className="sr-only">Filtrar Wrapped por fuente</span>
            <select
              value={sourceFilter}
              onChange={(event) => {
                setSourceFilter(event.target.value as WrappedSourceFilter);
                setShowAllTracks(false);
                setShareMessage(null);
              }}
              aria-label="Filtrar Wrapped por fuente"
              className="max-w-40 bg-transparent outline-none"
            >
              <option value="all" className="bg-panel">Todas las fuentes</option>
              <option value="spotify" className="bg-panel">Spotify</option>
              <option value="youtube" className="bg-panel">YouTube</option>
            </select>
          </label>
          <button
            type="button"
            disabled={wrapped.totalPlays === 0 || !selectedMonth}
            onClick={openStory}
            className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3.5 py-2 text-xs font-extrabold text-white transition-colors hover:bg-white/15 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5 fill-current" /> Ver mi historia
          </button>
          <button
            type="button"
            disabled={sharing || wrapped.totalPlays === 0}
            onClick={() => void shareWrapped()}
            className="inline-flex items-center gap-2 rounded-full bg-green px-3.5 py-2 text-xs font-extrabold text-black transition-colors hover:bg-green-hi disabled:cursor-not-allowed disabled:opacity-50"
          >
            {sharing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Share2 className="h-4 w-4" />}
            {sharing ? "Preparando…" : "Compartir tarjeta"}
          </button>
        </div>
      </div>

      {wrapped.totalPlays === 0 ? (
        <div className="rounded-2xl border border-dashed border-white/15 bg-black/15 px-4 py-8 text-center">
          <Disc3 className="mx-auto mb-3 h-8 w-8 text-white/35" />
          <p className="text-sm font-bold">
            {sourceFilter === "all"
              ? `Todavía no hay escuchas registradas en ${monthLabel(monthKey)}.`
              : `No hay reproducciones de ${sourceLabel} registradas en ${monthLabel(monthKey)}.`}
          </p>
          <p className="mt-1 text-xs text-sub">Cuando reproduzcas música en ONDA, el Wrapped sumará el mes completo sin un tope de canciones o reproducciones.</p>
        </div>
      ) : (
        <>
          <div className="relative isolate mb-4 overflow-hidden rounded-[1.75rem] border border-white/10 bg-[#0b1013] p-4 sm:p-6">
            <div aria-hidden="true" className="pointer-events-none absolute -right-12 -top-28 h-72 w-72 rounded-full bg-lime-300/20 blur-[90px]" />
            <div aria-hidden="true" className="pointer-events-none absolute -bottom-32 left-1/4 h-64 w-64 rounded-full bg-violet-500/25 blur-[90px]" />
            <div className="relative grid grid-cols-1 gap-5 sm:grid-cols-[minmax(0,1fr)_minmax(15rem,0.8fr)] sm:items-center">
              <div className="min-w-0">
                <p className="flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-[0.2em] text-lime-200">
                  <Sparkles className="h-3.5 w-3.5" /> Tu resumen · {monthLabel(monthKey)}
                </p>
                <p className="mt-3 text-5xl font-black tabular-nums tracking-tight sm:text-6xl">{formatCount(wrapped.totalPlays)}</p>
                <p className="mt-1 text-sm font-bold text-white/75">reproducciones en {sourceLabel.toLocaleLowerCase("es-CO")}</p>
                <p className="mt-2 max-w-md text-xs leading-relaxed text-white/55">
                  Un mes lleno de canciones, artistas y momentos que se quedaron contigo.
                </p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <span className="rounded-full border border-white/10 bg-white/[0.07] px-3 py-1.5 text-[11px] font-bold text-white/80">
                    {formatCount(wrapped.uniqueTracks)} canciones
                  </span>
                  <span className="rounded-full border border-white/10 bg-white/[0.07] px-3 py-1.5 text-[11px] font-bold text-white/80">
                    {formatCount(wrapped.uniqueArtists)} artistas
                  </span>
                  {wrapped.timeStatsAvailable && (
                    <span className="rounded-full border border-white/10 bg-white/[0.07] px-3 py-1.5 text-[11px] font-bold text-white/80">
                      {formatCount(wrapped.activeDays)} días con música
                    </span>
                  )}
                </div>
              </div>
              {wrapped.topTracks[0] && (
                <div className="flex min-w-0 items-center gap-3 rounded-2xl border border-white/10 bg-black/30 p-3 sm:p-4">
                  <Cover src={wrapped.topTracks[0].track.image} alt="" className="h-20 w-20 shrink-0 rounded-xl shadow-[0_12px_38px_rgba(0,0,0,.45)] sm:h-24 sm:w-24" />
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-lime-200"><Trophy className="h-3 w-3" /> La canción del mes</p>
                    <p className="mt-1 truncate text-sm font-extrabold">{wrapped.topTracks[0].track.title}</p>
                    <p className="truncate text-[11px] text-white/60">{artistLine(wrapped.topTracks[0].track)}</p>
                    <p className="mt-1.5 text-[11px] font-bold text-white/80">{formatCount(wrapped.topTracks[0].plays)} reproducciones</p>
                  </div>
                  <button type="button" onClick={() => playTrack(wrapped.topTracks[0].track)} aria-label={`Reproducir ${wrapped.topTracks[0].track.title}`} className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-lime-200 text-black transition-transform hover:scale-105 active:scale-95">
                    <Play className="ml-0.5 h-4 w-4 fill-current" />
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[
              ["Canciones distintas", formatCount(wrapped.uniqueTracks)],
              ["Artistas distintos", formatCount(wrapped.uniqueArtists)],
              ["Días activos", wrapped.timeStatsAvailable ? formatCount(wrapped.activeDays) : "—"],
              ["Promedio por día activo", wrapped.timeStatsAvailable ? `${formatAverage(wrapped.averagePlaysPerActiveDay)}×` : "—"],
            ].map(([label, count]) => (
              <div key={label} className="rounded-2xl border border-white/[0.08] bg-black/20 p-3.5">
                <p className="text-[11px] font-semibold text-sub">{label}</p>
                <p className="mt-1 text-2xl font-black tabular-nums">{count}</p>
              </div>
            ))}
          </div>

          {!wrapped.trackListComplete && (
            <p role="status" className="mt-3 rounded-xl border border-amber-200/20 bg-amber-200/[0.06] px-3 py-2 text-[11px] leading-relaxed text-amber-100/80">
              El archivo conserva las reproducciones del mes, pero el detalle de canciones pudo alcanzar el antiguo tope de 80. Las nuevas escuchas ya se guardan sin ese límite.
            </p>
          )}
          {sourceFilter !== "all" && !wrapped.sourceStatsComplete && (
            <p role="status" className="mt-3 rounded-xl border border-amber-200/20 bg-amber-200/[0.06] px-3 py-2 text-[11px] leading-relaxed text-amber-100/80">
              El archivo de este mes es antiguo o incompleto: el total de {sourceLabel} se calcula con las canciones conservadas y puede ser menor que el real.
            </p>
          )}
          {!wrapped.timeStatsAvailable && (
            <p className="mt-3 rounded-xl border border-white/[0.08] bg-black/15 px-3 py-2 text-[11px] text-sub">
              Los días activos y el día más musical se muestran en «Todas las fuentes»; el archivo guarda esos datos por día, no por plataforma.
            </p>
          )}

          {wrapped.timeStatsAvailable && (
            <div className="mt-4 rounded-2xl border border-white/[0.08] bg-black/20 p-4 sm:p-5">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wide text-white/85"><CalendarDays className="h-3.5 w-3.5 text-lime-200" /> Tu ritmo del mes</h3>
                  <p className="mt-1 text-[11px] text-white/50">Cada día brilla según cuántas reproducciones acumulaste.</p>
                </div>
                {wrapped.busiestDay && (
                  <p className="flex items-center gap-1.5 rounded-full bg-white/[0.07] px-3 py-1.5 text-[11px] font-bold capitalize text-white/80">
                    <Flame className="h-3 w-3 text-orange-200" /> {dayLabel} · {formatCount(wrapped.busiestDay.plays)}
                  </p>
                )}
              </div>
              <div role="group" className="grid grid-cols-7 gap-1.5 sm:gap-2" aria-label={`Actividad musical de ${monthLabel(monthKey)}`}>
                {["L", "M", "X", "J", "V", "S", "D"].map((weekday, index) => (
                  <span key={`${weekday}-${index}`} className="grid aspect-square place-items-center text-[11px] font-bold text-white/35">{weekday}</span>
                ))}
                {Array.from({ length: activityStartOffset }, (_, index) => <span key={`blank-${index}`} aria-hidden="true" />)}
                {activity.map((day) => {
                  const intensity = day.plays > 0 ? 0.2 + 0.72 * (day.plays / Math.max(1, busiestDayPlays)) : 0.04;
                  return (
                    <span
                      key={day.day}
                      title={`Día ${day.day}: ${formatCount(day.plays)} reproducciones`}
                      aria-label={`Día ${day.day}: ${formatCount(day.plays)} reproducciones`}
                      className="grid aspect-square place-items-center rounded-lg border border-white/[0.04] text-[11px] font-bold tabular-nums text-white/75 sm:rounded-xl sm:text-[11px]"
                      style={{ backgroundColor: `rgba(190, 242, 100, ${intensity})` }}
                    >
                      {day.day}
                    </span>
                  );
                })}
              </div>
              <p className="mt-3 flex items-center gap-1.5 text-[11px] text-white/45"><Clock3 className="h-3 w-3" /> {formatCount(wrapped.activeDays)} días activos de {activity.length}</p>
            </div>
          )}

          <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
            <div className="min-w-0 rounded-2xl border border-white/[0.08] bg-black/20 p-4">
              <p className="mb-3 flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-wide text-green-hi"><Trophy className="h-3.5 w-3.5" /> Canción más repetida</p>
              {wrapped.topTracks[0] ? (
                <button type="button" onClick={() => playTrack(wrapped.topTracks[0].track)} className="group flex w-full min-w-0 items-center gap-3 text-left">
                  <Cover src={wrapped.topTracks[0].track.image} alt="" className="h-14 w-14 shrink-0 rounded-lg shadow-lg" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-extrabold">{wrapped.topTracks[0].track.title}</span>
                    <span className="mt-0.5 block truncate text-xs text-sub">{artistLine(wrapped.topTracks[0].track)}</span>
                    <span className="mt-1 block text-[11px] font-bold text-green-hi">{formatCount(wrapped.topTracks[0].plays)} reproducciones</span>
                  </span>
                  <Play className="h-4 w-4 shrink-0 fill-current text-white/40 group-hover:text-green-hi" />
                </button>
              ) : <p className="text-xs text-sub">No hay canciones detalladas en este resumen.</p>}
            </div>

            <div className="rounded-2xl border border-white/[0.08] bg-black/20 p-4">
              <p className="mb-3 flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-wide text-cyan-200"><Disc3 className="h-3.5 w-3.5" /> Artista del mes</p>
              {wrapped.topArtists[0] ? (
                <button
                  type="button"
                  onClick={() => wrapped.topArtists[0].topTrack && playTrack(wrapped.topArtists[0].topTrack)}
                  disabled={!wrapped.topArtists[0].topTrack}
                  aria-label={`Escuchar una canción de ${wrapped.topArtists[0].name}`}
                  className="group flex w-full items-center gap-3 text-left disabled:cursor-default"
                >
                  <Cover src={wrapped.topArtists[0].image} alt="" className="h-14 w-14 shrink-0 shadow-lg" rounded="rounded-full" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-lg font-black">{wrapped.topArtists[0].name}</span>
                    <span className="mt-1 block text-xs text-sub">En {formatCount(wrapped.topArtists[0].plays)} reproducciones · toca para escuchar</span>
                  </span>
                  <Play className="h-4 w-4 shrink-0 fill-current text-white/40 group-hover:text-cyan-200" />
                </button>
              ) : <p className="text-xs text-sub">No hay artistas detallados en este resumen.</p>}
            </div>

            <div className="rounded-2xl border border-white/[0.08] bg-black/20 p-4">
              <p className="mb-3 flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-wide text-fuchsia-200"><CalendarDays className="h-3.5 w-3.5" /> Día más musical</p>
              {wrapped.busiestDay ? (
                <>
                  <p className="truncate text-base font-extrabold capitalize">{dayLabel}</p>
                  <p className="mt-1 text-xs text-sub">{formatCount(wrapped.busiestDay.plays)} reproducciones registradas</p>
                </>
              ) : (
                <p className="text-xs text-sub">
                  {wrapped.timeStatsAvailable ? "Aún no hay días activos." : "Disponible al seleccionar Todas las fuentes."}
                </p>
              )}
            </div>
            <div className="rounded-2xl border border-white/[0.08] bg-black/20 p-4">
              <p className="mb-3 flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-wide text-violet-200"><Disc3 className="h-3.5 w-3.5" /> Álbum del mes</p>
              {wrapped.topAlbums[0] ? (
                <div className="flex items-center gap-3">
                  <Cover src={wrapped.topAlbums[0].image} alt="" className="h-14 w-14 shrink-0 rounded-lg shadow-lg" />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-black">{wrapped.topAlbums[0].name}</p>
                    <p className="truncate text-[11px] text-sub">{wrapped.topAlbums[0].artist}</p>
                    <p className="mt-1 text-[11px] font-bold text-violet-200">{formatCount(wrapped.topAlbums[0].plays)} reproducciones</p>
                  </div>
                </div>
              ) : <p className="text-xs text-sub">El archivo no conserva álbumes para este mes.</p>}
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3 xl:grid-cols-3">
            <WrappedRanking
              title="Canciones que marcaron el mes"
              items={wrapped.topTracks.slice(0, 5).map(({ track, plays }) => ({
                key: track.key,
                title: track.title,
                subtitle: artistLine(track),
                plays,
                image: track.image,
                onPlay: () => playTrack(track),
              }))}
            />
            <WrappedRanking
              title="Artistas más escuchados"
              items={wrapped.topArtists.slice(0, 5).map((artist) => ({
                key: artist.id,
                title: artist.name,
                subtitle: "Artista",
                plays: artist.plays,
                image: artist.image,
                onPlay: artist.topTrack ? () => playTrack(artist.topTrack!) : undefined,
              }))}
            />
            <WrappedRanking
              title="Álbumes más escuchados"
              items={wrapped.topAlbums.slice(0, 5).map((album) => ({
                key: album.id,
                title: album.name,
                subtitle: album.artist,
                plays: album.plays,
                image: album.image,
                onPlay: album.topTrack ? () => playTrack(album.topTrack!) : undefined,
              }))}
            />
            <WrappedRanking
              title="Géneros más escuchados"
              items={genreRanking.genres.slice(0, 5).map((genre) => ({
                key: genre.id,
                title: genre.name,
                subtitle: `${formatCount(genre.artistCount)} ${genre.artistCount === 1 ? "artista" : "artistas"}`,
                plays: genre.plays,
                image: genre.image,
              }))}
              emptyMessage={genreRanking.pending ? "Buscando géneros de tus artistas…" : "Aún no hay géneros disponibles para los artistas con ID de Spotify."}
            />
            <WrappedRanking
              title="Playlists más escuchadas este mes"
              items={wrapped.topPlaylists.slice(0, 5).map((playlist) => ({
                key: playlist.id,
                title: playlist.name,
                subtitle: "Playlist reproducida desde ONDA",
                plays: playlist.plays,
                image: playlist.image,
              }))}
              emptyMessage={monthKey === currentMonth
                ? "Empieza a escuchar una playlist desde ONDA; sus reproducciones de este mes aparecerán aquí."
                : wrapped.playlistStatsComplete
                  ? "No hay reproducciones de playlists registradas para este mes."
                  : "El historial antiguo no guardaba la playlist de origen; las escuchas nuevas se contabilizan aquí."}
            />
          </div>
          {!wrapped.playlistStatsComplete && wrapped.topPlaylists.length > 0 && (
            <p role="status" className="mt-3 rounded-xl border border-amber-200/20 bg-amber-200/[0.06] px-3 py-2 text-[11px] leading-relaxed text-amber-100/80">
              El ranking cuenta las reproducciones atribuidas a playlists; algunas escuchas antiguas no guardan su lista de origen.
            </p>
          )}
          {wrapped.topTracks.length > 5 && (
            <div className="mt-3">
              <button
                type="button"
                aria-expanded={showAllTracks}
                aria-controls="monthly-wrapped-all-tracks"
                onClick={() => setShowAllTracks((show) => !show)}
                className="rounded-full border border-white/10 bg-black/20 px-3.5 py-2 text-xs font-bold text-white/75 transition-colors hover:bg-white/10 hover:text-white"
              >
                {showAllTracks ? "Ocultar canciones" : `Ver las ${formatCount(wrapped.topTracks.length)} canciones del mes`}
              </button>
              {showAllTracks && (
                <div id="monthly-wrapped-all-tracks" className="mt-2 max-h-96 overflow-y-auto rounded-2xl border border-white/[0.08]">
                  <WrappedRanking
                    title="Todas las canciones del mes"
                    items={wrapped.topTracks.map(({ track, plays }) => ({
                      key: track.key,
                      title: track.title,
                      subtitle: artistLine(track),
                      plays,
                      image: track.image,
                      onPlay: () => playTrack(track),
                    }))}
                  />
                </div>
              )}
            </div>
          )}
          <p className="mt-4 border-t border-white/[0.08] pt-3 text-[11px] leading-relaxed text-white/45">
            Las cifras cuentan todas las reproducciones archivadas del mes; el Top 5 es solo una selección visual. Las estadísticas no se limitan por cantidad de escuchas.
          </p>
        </>
      )}
      {shareMessage && (
        <p role="status" className="mt-3 text-xs text-green-hi">{shareMessage}</p>
      )}
    </section>
    {storyStats && (
      <Suspense fallback={null}>
        <WrappedStory stats={storyStats} onClose={() => setStoryStats(null)} />
      </Suspense>
    )}
    </>
  );
}

function WrappedRanking({
  title,
  items,
  emptyMessage,
}: {
  title: string;
  items: { key: string; title: string; subtitle: string; plays: number; image?: string | null; onPlay?: () => void }[];
  emptyMessage?: string;
}) {
  if (items.length === 0 && !emptyMessage) return null;
  return (
    <div className="min-w-0 rounded-2xl border border-white/[0.08] bg-black/15 p-4">
      <h3 className="mb-2 text-xs font-extrabold uppercase tracking-wide text-white/75">{title}</h3>
      {items.length > 0 ? (
        <div className="space-y-0.5">
          {items.map((item, index) => {
            const content = (
              <>
                <span className="grid h-7 w-7 shrink-0 place-items-center text-xs font-black text-green-hi">{String(index + 1).padStart(2, "0")}</span>
                {item.image && <Cover src={item.image} alt="" className="h-9 w-9 shrink-0 rounded-md" />}
                <span className="min-w-0 flex-1"><span className="block truncate text-xs font-bold">{item.title}</span><span className="block truncate text-[11px] text-sub">{item.subtitle}</span></span>
                <span className="shrink-0 rounded-full bg-white/[0.07] px-2 py-1 text-[11px] font-bold text-white/70">{formatCount(item.plays)}×</span>
              </>
            );
            return item.onPlay ? (
              <button key={item.key} type="button" onClick={item.onPlay} className="flex w-full items-center gap-2 rounded-lg px-1 py-1.5 text-left hover:bg-white/[0.06]">{content}</button>
            ) : (
              <div key={item.key} className="flex items-center gap-2 rounded-lg px-1 py-1.5">{content}</div>
            );
          })}
        </div>
      ) : (
        <p className="text-[11px] leading-relaxed text-sub">{emptyMessage}</p>
      )}
    </div>
  );
}
