"use client";

import { useEffect, useMemo, useState } from "react";
import { Blend as BlendIcon, CalendarClock, Clock3, Ear, History, Hourglass, Play, Timer } from "lucide-react";
import { usePlayerControls } from "@/hooks/player";
import { buildGuessRounds, guessPool } from "@/lib/lab/guess";
import { aYearAgo, describeAgo, rediscover } from "@/lib/lab/rediscover";
import { daypartOf, formatHour, musicClock, WEEKDAYS } from "@/lib/lab/clock";
import { fitToDuration, type FittedList } from "@/lib/lab/fit-list";
import { blendLists } from "@/lib/lab/blend";
import { DECADES, FIRST_YEAR, rangeLabel, timeMachineQueries } from "@/lib/lab/time-machine";
import { setLabLive } from "@/lib/lab/store";
import type { ListeningEntry } from "@/lib/listening-history";
import { resolveModeSource } from "@/lib/mode-sources";
import type { Track } from "@/lib/types";
import { Cover } from "@/components/ui";
import { readBestGuess, readyGuessKeys, snapshotSession } from "@/components/lab/LabGuessGame";
import { Card, Chips, formatLength, PlaylistSelect, Primary, Secondary, usePlayMood, usePlaylistOptions } from "@/components/lab/LabUi";

export type LabHistory = { entries: ListeningEntry[]; loaded: boolean };

function Loading() {
  return <p className="text-sm text-sub">Leyendo tu historial…</p>;
}

/** Lo más escuchado del historial, de más a menos. */
function topPlayed(entries: readonly ListeningEntry[], limit: number): Track[] {
  const plays = new Map<string, { track: Track; plays: number }>();
  for (const entry of entries) {
    if (!entry.track?.key) continue;
    const current = plays.get(entry.track.key) ?? { track: entry.track, plays: 0 };
    current.plays++;
    plays.set(entry.track.key, current);
  }
  return [...plays.values()].sort((a, b) => b.plays - a.plays).slice(0, limit).map((item) => item.track);
}

/* ------------------------------ adivina la canción ------------------------------ */

export function GuessCard({ history }: { history: LabHistory }) {
  const player = usePlayerControls();
  const pool = useMemo(() => guessPool(history.entries), [history.entries]);
  const [best, setBest] = useState(0);
  useEffect(() => { setBest(readBestGuess()); }, []);
  const [starting, setStarting] = useState(false);
  const start = async () => {
    if (pool.length < 4) { player.flash("Necesito al menos 4 canciones distintas en tu historial."); return; }
    setStarting(true);
    const ready = await readyGuessKeys(pool);
    setStarting(false);
    const rounds = buildGuessRounds(pool, undefined, undefined, new Set(ready));
    if (!rounds.length) { player.flash("Necesito al menos 4 canciones distintas en tu historial."); return; }
    setLabLive({ guessGame: { id: Date.now(), rounds, pool, ready, saved: snapshotSession(player) } });
  };
  return (
    <Card icon={<Ear className="h-6 w-6" />} tone="bg-pink-500/15 text-pink-300" title="Adivina la canción"
      description="Suenan 15 s de una de tus canciones sin ver cuál es y eliges entre 4. Cuanto antes aciertes, más puntos. Al salir vuelve lo que estabas escuchando, en el mismo segundo.">
      {!history.loaded && pool.length < 4 ? <Loading /> : pool.length >= 4 ? (
        <div className="flex flex-wrap items-center gap-3">
          <Primary onClick={() => { void start(); }} disabled={starting}><Play className="h-4 w-4 fill-current" /> Jugar · 8 rondas</Primary>
          {best > 0 && <p className="text-sm text-sub">Tu récord: <b className="text-white">{best}</b> puntos</p>}
        </div>
      ) : (
        <p className="text-sm text-sub">Escucha unas cuantas canciones más y vuelve: el juego usa tu propio historial.</p>
      )}
    </Card>
  );
}

/* ---------------------------------- redescubre ---------------------------------- */

export function RediscoverCard({ history }: { history: LabHistory }) {
  const player = usePlayerControls();
  const [now] = useState(() => Date.now());
  const items = useMemo(() => rediscover(history.entries, now), [history.entries, now]);
  const yearAgo = useMemo(() => aYearAgo(history.entries, now), [history.entries, now]);
  return (
    <Card icon={<History className="h-6 w-6" />} tone="bg-teal-500/15 text-teal-300" title="Redescubre"
      description="Canciones que escuchaste muchas veces y llevan más de un mes sin sonar. También, lo que escuchabas por estas fechas hace un año.">
      {!history.loaded && !items.length ? <Loading /> : items.length ? (
        <>
          <ul className="mb-3 space-y-2">
            {items.slice(0, 3).map((item) => (
              <li key={item.track.key} className="flex min-w-0 items-center gap-3">
                <Cover src={item.track.image} alt={item.track.title} className="h-10 w-10 shrink-0" rounded="rounded" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold">{item.track.title}</p>
                  <p className="truncate text-xs text-sub">{item.plays} veces · la última {describeAgo(now - item.lastPlayedAt)}</p>
                </div>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <Primary onClick={() => player.play(items.map((item) => item.track), 0, "lab:rediscover")}>
              <Play className="h-4 w-4 fill-current" /> Escuchar {items.length}
            </Primary>
            {yearAgo.length >= 5 && <Secondary onClick={() => player.play(yearAgo, 0, "lab:year-ago")}><CalendarClock className="h-4 w-4" /> Hace un año</Secondary>}
          </div>
        </>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-sub">Todavía no hay canciones olvidadas: las que más escuchas siguen sonando. Vuelve en unas semanas.</p>
          {yearAgo.length >= 5 && <Secondary onClick={() => player.play(yearAgo, 0, "lab:year-ago")}><CalendarClock className="h-4 w-4" /> Hace un año</Secondary>}
        </div>
      )}
    </Card>
  );
}

/* -------------------------------- reloj musical -------------------------------- */

export function ClockCard({ history }: { history: LabHistory }) {
  const player = usePlayerControls();
  const clock = useMemo(() => musicClock(history.entries), [history.entries]);
  const [nowPart] = useState(() => daypartOf(new Date().getHours()));
  return (
    <Card icon={<Clock3 className="h-6 w-6" />} tone="bg-violet-500/15 text-violet-300" title="Tu reloj musical"
      description="A qué hora y qué días escuchas más (últimos 90 días) y lo que suena en cada parte del día. Toca una para escucharla.">
      {!history.loaded && clock.total < 20 ? <Loading /> : clock.total < 20 ? (
        <p className="text-sm text-sub">Necesito un poco más de historial para dibujar tu reloj.</p>
      ) : (
        <div className="space-y-4">
          <p className="text-sm">
            Tu hora pico: <b>{clock.peakHour === null ? "—" : formatHour(clock.peakHour)}</b> · Tu día: <b>{clock.peakDay === null ? "—" : WEEKDAYS[clock.peakDay]}</b>
          </p>
          <div className="min-w-0" role="img" aria-label="Mapa de calor de tus escuchas por día y hora">
            {clock.grid.map((row, day) => (
              <div key={day} className="mb-[3px] flex min-w-0 items-center gap-2">
                <span className="w-4 shrink-0 text-[10px] font-bold text-sub">{WEEKDAYS[day][0]}</span>
                <div className="grid min-w-0 flex-1 gap-[2px]" style={{ gridTemplateColumns: "repeat(24, minmax(0, 1fr))" }}>
                  {row.map((count, hour) => (
                    <span key={hour} title={`${WEEKDAYS[day]} ${formatHour(hour)}: ${count}`} className="aspect-square rounded-[2px]"
                      style={{ backgroundColor: count ? `rgba(30, 215, 96, ${0.18 + (0.82 * count) / Math.max(1, clock.max)})` : "rgba(255, 255, 255, 0.06)" }} />
                  ))}
                </div>
              </div>
            ))}
            <div className="ml-6 mt-1 flex justify-between text-[10px] text-sub"><span>12 a. m.</span><span>6 a. m.</span><span>12 p. m.</span><span>6 p. m.</span><span>11 p. m.</span></div>
          </div>
          <ul className="divide-y divide-white/5">
            {clock.dayparts.map((part) => (
              <li key={part.id} className="flex min-w-0 items-center gap-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold">{part.label}{part.id === nowPart ? " · ahora" : ""}</p>
                  <p className="truncate text-xs text-sub">{part.plays ? `${part.plays} escuchas${part.topArtist ? ` · sobre todo ${part.topArtist}` : ""}` : "Casi nunca escuchas a esta hora"}</p>
                </div>
                <button type="button" disabled={!part.tracks.length} aria-label={`Escuchar tu ${part.label.toLowerCase()}`}
                  onClick={() => player.play(part.tracks, 0, `lab:daypart:${part.id}`)}
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/10 hover:bg-white/20 disabled:opacity-30">
                  <Play className="h-4 w-4 fill-current" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

/* ------------------------------- lista a la medida ------------------------------- */

const FIT_MINUTES = [10, 20, 30, 45, 60, 90];

export function FitListCard({ history }: { history: LabHistory }) {
  const player = usePlayerControls();
  const [minutes, setMinutes] = useState(30);
  const [custom, setCustom] = useState("");
  const [source, setSource] = useState("liked");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<FittedList | null>(null);
  const playlists = usePlaylistOptions(true);
  const options = useMemo(() => [{ id: "history", name: "Lo que más escuchas" }, ...playlists], [playlists]);
  const target = custom ? Math.max(5, Math.min(240, Number(custom) || 0)) : minutes;
  const build = async () => {
    setBusy(true);
    try {
      const tracks = source === "history" ? topPlayed(history.entries, 400) : (await resolveModeSource(source)) ?? [];
      const fitted = fitToDuration(tracks, target * 60_000);
      if (!fitted.tracks.length) { player.flash("No encontré canciones en esa lista."); return; }
      setResult(fitted);
      player.play(fitted.tracks, 0, `lab:fit:${target}`);
    } catch {
      player.flash("No se pudo abrir esa lista.");
    } finally {
      setBusy(false);
    }
  };
  const endsAt = result ? new Date(Date.now() + result.totalMs).toLocaleTimeString("es", { hour: "numeric", minute: "2-digit" }) : null;
  return (
    <Card icon={<Timer className="h-6 w-6" />} tone="bg-orange-500/15 text-orange-300" title="Lista a la medida"
      description="Dime cuánto tiempo tienes (el viaje, la ducha, el gym) y armo una lista que dure eso, con tu música. Al terminar, se detiene.">
      <div className="space-y-3">
        <Chips label="Duración" value={custom ? 0 : minutes} onChange={(value) => { setMinutes(value); setCustom(""); }}
          options={FIT_MINUTES.map((id) => ({ id, label: id >= 60 ? `${id / 60 === 1 ? "1 h" : "1 h 30"}` : `${id} min` }))} />
        <label className="flex min-w-0 items-center gap-2 text-sm text-sub">
          Otro:
          <input inputMode="numeric" value={custom} onChange={(event) => setCustom(event.target.value.replace(/\D/g, "").slice(0, 3))} placeholder="min"
            className="w-20 rounded-lg bg-white/10 px-3 py-1.5 text-sm text-white outline-none placeholder:text-white/40" />
          minutos
        </label>
        <PlaylistSelect label="Con qué música" value={source} onChange={setSource} options={options} />
        <Primary onClick={() => void build()} busy={busy}><Hourglass className="h-4 w-4" /> Armar {target} min</Primary>
        {result && <p className="text-sm text-sub">Dura <b className="text-white">{formatLength(result.totalMs)}</b> · {result.tracks.length} canciones · termina a las <b className="text-white">{endsAt}</b> si no la pausas</p>}
      </div>
    </Card>
  );
}

/* ------------------------------- máquina del tiempo ------------------------------- */

export function TimeMachineCard() {
  const { busy, run } = usePlayMood();
  const thisYear = new Date().getFullYear();
  const [range, setRange] = useState("2005");
  const year = /^\d{4}$/.test(range) ? Number(range) : Number(range.slice(0, 4)) + 5;
  return (
    <Card icon={<CalendarClock className="h-6 w-6" />} tone="bg-amber-500/15 text-amber-300" title="Máquina del tiempo"
      description="Elige un año, desde 1950 hasta hoy, o una década, y suenan los éxitos de entonces.">
      <div className="space-y-3">
        <Chips label="Décadas" value={range} onChange={setRange} options={DECADES.map((item) => ({ id: item.id, label: item.label }))} />
        <div className="flex min-w-0 items-center gap-2 text-sm text-sub">
          <button type="button" onClick={() => setRange(String(Math.max(FIRST_YEAR, Math.min(thisYear, year) - 1)))} aria-label="Un año antes"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/10 text-lg font-extrabold text-white hover:bg-white/15">−</button>
          <span className="w-12 shrink-0 text-center text-lg font-extrabold tabular-nums text-white">{/^\d{4}$/.test(range) ? range : "—"}</span>
          <button type="button" onClick={() => setRange(String(Math.min(thisYear, Math.max(FIRST_YEAR, year) + 1)))} aria-label="Un año después"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/10 text-lg font-extrabold text-white hover:bg-white/15">+</button>
          <input type="range" min={FIRST_YEAR} max={thisYear} value={Math.min(thisYear, year)} aria-label="Año"
            onChange={(event) => setRange(event.target.value)} className="min-w-0 flex-1 accent-[#1ed760]" />
        </div>
        <Primary onClick={() => void run("time", timeMachineQueries(range), `lab:time:${range}`, 50)} busy={busy === "time"}>
          <Play className="h-4 w-4 fill-current" /> Viajar a {rangeLabel(range)}
        </Primary>
      </div>
    </Card>
  );
}

/* --------------------------------- mezcla de dos --------------------------------- */

export function BlendCard() {
  const player = usePlayerControls();
  const options = usePlaylistOptions(true);
  const [first, setFirst] = useState("liked");
  const [second, setSecond] = useState("");
  const [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState<string | null>(null);
  const secondId = second || options.find((item) => item.id !== first)?.id || "";
  const blend = async () => {
    if (!secondId || secondId === first) { player.flash("Elige dos listas distintas."); return; }
    setBusy(true);
    try {
      const [a, b] = await Promise.all([resolveModeSource(first), resolveModeSource(secondId)]);
      if (!a?.length || !b?.length) { player.flash("Una de las listas está vacía o no se pudo abrir."); return; }
      const result = blendLists(a, b);
      setSummary(`${result.tracks.length} canciones · ${result.shared} en común${result.shared ? " (suenan primero)" : ""}`);
      player.play(result.tracks, 0, "lab:blend");
    } catch {
      player.flash("No se pudo armar la mezcla.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card icon={<BlendIcon className="h-6 w-6" />} tone="bg-sky-500/15 text-sky-300" title="Mezcla de dos"
      description="Junta dos listas en una sola: lo que tienen en común suena primero y después se van turnando.">
      <div className="space-y-2">
        <PlaylistSelect label="Primera lista" value={first} onChange={setFirst} options={options} />
        <PlaylistSelect label="Segunda lista" value={secondId} onChange={setSecond} options={options.filter((item) => item.id !== first)} />
        <div className="pt-1"><Primary onClick={() => void blend()} busy={busy} disabled={options.length < 2}>Mezclar</Primary></div>
        {options.length < 2 && <p className="text-xs text-sub">Necesitas al menos una playlist además de tus me gusta.</p>}
        {summary && <p className="text-sm text-sub">{summary}</p>}
      </div>
    </Card>
  );
}

