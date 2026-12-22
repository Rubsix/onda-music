"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { CircleDot, Dices, Flame, Gift, Lock, Play, Sparkles, Trash2, Undo2 } from "lucide-react";
import { usePlayerControls } from "@/hooks/player";
import { sp } from "@/lib/api";
import { CAPSULE_WAITS, loadCapsules, opensIn, readyCapsules, saveCapsules, sealCapsule, type TimeCapsule } from "@/lib/lab/capsule";
import { musicPulse } from "@/lib/lab/pulse";
import { roulettePool, rouletteQueue, spinRoulette } from "@/lib/lab/roulette";
import { secondChance } from "@/lib/lab/second-chance";
import { toTrack, type SearchResults, type Track } from "@/lib/types";
import { Cover } from "@/components/ui";
import { Card, Chips, Primary, Secondary } from "@/components/lab/LabUi";
import type { LabHistory } from "@/components/lab/LabMoreCards";
import { snapshotSession } from "@/components/lab/LabGuessGame";
import { readBestGenreTurns } from "@/components/lab/LabGenreRoulette";
import { setLabLive } from "@/lib/lab/store";

function Loading() {
  return <p className="text-sm text-sub">Leyendo tu historial…</p>;
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="min-w-0 rounded-xl bg-white/5 p-2.5 sm:p-3">
      <p className="truncate text-xs text-sub">{label}</p>
      <p className="truncate text-xl font-extrabold tabular-nums sm:text-2xl">{value}</p>
      {hint && <p className="truncate text-xs text-sub">{hint}</p>}
    </div>
  );
}

/* ---------------------------------- tus números ---------------------------------- */

export function PulseCard({ history }: { history: LabHistory }) {
  const player = usePlayerControls();
  const [now] = useState(() => Date.now());
  const pulse = useMemo(() => musicPulse(history.entries, now), [history.entries, now]);
  const change = pulse.weekChange;
  return (
    <Card icon={<Flame className="h-6 w-6" />} tone="bg-red-500/15 text-red-300" title="Tus números"
      description="Tu racha de días con música, cuánto llevas hoy y cómo va esta semana frente a la anterior. Se calcula en tu dispositivo.">
      {!history.loaded && !history.entries.length ? <Loading /> : !history.entries.length ? (
        <p className="text-sm text-sub">Escucha algo y vuelve: aquí aparecerán tus números.</p>
      ) : (
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-2 sm:gap-3">
            <Stat label="Racha" value={`${pulse.streak} ${pulse.streak === 1 ? "día" : "días"}`} hint={pulse.bestStreak > pulse.streak ? `Tu récord: ${pulse.bestStreak}` : pulse.streak > 1 ? "¡Tu mejor racha!" : undefined} />
            <Stat label="Hoy" value={`${pulse.todayMinutes} min`} hint={`${pulse.todayPlays} canciones`} />
            <Stat label="7 días" value={`${pulse.weekMinutes} min`}
              hint={change === null ? undefined : change === 0 ? "= semana pasada" : `${change > 0 ? "▲" : "▼"} ${Math.abs(change)}% semana pasada`} />
          </div>
          {pulse.todayTop && (
            <div className="flex min-w-0 items-center gap-3 rounded-xl bg-white/5 p-3">
              <Cover src={pulse.todayTop.track.image} alt="" className="h-11 w-11 shrink-0" rounded="rounded" />
              <div className="min-w-0 flex-1">
                <p className="text-xs text-sub">La que más repites hoy · {pulse.todayTop.plays} veces</p>
                <p className="truncate text-sm font-bold">{pulse.todayTop.track.title}</p>
              </div>
              <button type="button" aria-label={`Escuchar ${pulse.todayTop.track.title}`} onClick={() => player.play([pulse.todayTop!.track], 0, "lab:pulse")}
                className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/10 hover:bg-white/20"><Play className="h-4 w-4 fill-current" /></button>
            </div>
          )}
          {pulse.newArtists.length > 0 && (
            <p className="text-sm text-sub">
              <Sparkles className="mr-1 inline h-4 w-4 text-green" />
              Este mes descubriste {pulse.newArtists.length} {pulse.newArtists.length === 1 ? "artista" : "artistas"}: <b className="text-white">{pulse.newArtists.slice(0, 4).join(", ")}</b>{pulse.newArtists.length > 4 ? "…" : ""}
            </p>
          )}
        </div>
      )}
    </Card>
  );
}

/* --------------------------------- ruleta musical --------------------------------- */

export function RouletteCard({ history }: { history: LabHistory }) {
  const player = usePlayerControls();
  const pool = useMemo(() => roulettePool(history.entries), [history.entries]);
  const [shown, setShown] = useState<Track | null>(null);
  const [spinning, setSpinning] = useState(false);
  const last = useRef<string | undefined>(undefined);
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach((id) => window.clearTimeout(id)), []);
  const spin = () => {
    if (spinning || pool.length < 5) return;
    const winner = spinRoulette(pool, Math.random, last.current);
    if (!winner) return;
    setSpinning(true);
    // Pasan portadas cada vez más despacio y se detiene en la elegida.
    let delay = 40;
    let elapsed = 0;
    for (let step = 0; step < 12; step++) {
      elapsed += delay;
      const pick = pool[Math.floor(Math.random() * pool.length)].track;
      timers.current.push(window.setTimeout(() => setShown(pick), elapsed));
      delay = Math.round(delay * 1.17);
    }
    timers.current.push(window.setTimeout(() => {
      setShown(winner);
      setSpinning(false);
      last.current = winner.key;
      player.play(rouletteQueue(winner, pool), 0, "lab:roulette");
    }, elapsed + delay));
  };
  return (
    <Card icon={<Dices className="h-6 w-6" />} tone="bg-purple-500/15 text-purple-300" title="Ruleta musical"
      description="No sabes qué poner: gira la ruleta y sale una de tus canciones, con más suerte para las que casi no escuchas. Después siguen otras tuyas.">
      {!history.loaded && pool.length < 5 ? <Loading /> : pool.length < 5 ? (
        <p className="text-sm text-sub">Necesito al menos 5 canciones distintas en tu historial.</p>
      ) : (
        <div className="flex min-w-0 flex-wrap items-center gap-4">
          <div className={`relative h-20 w-20 shrink-0 overflow-hidden rounded-xl bg-white/5 ${spinning ? "ring-2 ring-purple-300/70" : ""}`}>
            {shown ? <Cover src={shown.image} alt="" className="h-full w-full" rounded="rounded-xl" /> : <Dices className="absolute inset-0 m-auto h-8 w-8 text-white/40" />}
          </div>
          <div className="min-w-0 flex-1">
            {shown && !spinning ? (
              <>
                <p className="truncate text-sm font-bold">{shown.title}</p>
                <p className="truncate text-xs text-sub">{shown.artists.map((artist) => artist.name).join(", ")}</p>
              </>
            ) : <p className="text-sm text-sub">{spinning ? "Girando…" : `${pool.length} canciones en la ruleta`}</p>}
            <div className="mt-2"><Primary onClick={spin} disabled={spinning}><Dices className="h-4 w-4" /> {shown && !spinning ? "Otra vez" : "Girar"}</Primary></div>
          </div>
        </div>
      )}
    </Card>
  );
}

/* --------------------------- dales otra oportunidad --------------------------- */

export function SecondChanceCard({ history }: { history: LabHistory }) {
  const player = usePlayerControls();
  const [now] = useState(() => Date.now());
  const tracks = useMemo(() => secondChance(history.entries, now), [history.entries, now]);
  return (
    <Card icon={<Undo2 className="h-6 w-6" />} tone="bg-cyan-500/15 text-cyan-300" title="Dales otra oportunidad"
      description="Canciones de artistas que pasaron por tu historial una o dos veces y no volviste a escuchar. Quizá te gustan más de lo que crees.">
      {!history.loaded && !tracks.length ? <Loading /> : tracks.length < 3 ? (
        <p className="text-sm text-sub">Todavía no hay suficientes artistas «de paso» en tu historial.</p>
      ) : (
        <div className="space-y-3">
          <div className="flex -space-x-3">
            {tracks.slice(0, 6).map((track) => (
              <Cover key={track.key} src={track.image} alt="" className="h-11 w-11 shrink-0 border-2 border-card" rounded="rounded-full" />
            ))}
          </div>
          <p className="truncate text-sm text-sub">{tracks.slice(0, 3).map((track) => track.artists[0]?.name).join(" · ")}{tracks.length > 3 ? ` y ${tracks.length - 3} más` : ""}</p>
          <Primary onClick={() => player.play(tracks, 0, "lab:second-chance")}><Play className="h-4 w-4 fill-current" /> Escuchar {tracks.length}</Primary>
        </div>
      )}
    </Card>
  );
}

/* -------------------------------- cápsula del tiempo -------------------------------- */

export function CapsuleCard() {
  const player = usePlayerControls();
  const [capsules, setCapsules] = useState<TimeCapsule[]>([]);
  useEffect(() => { setCapsules(loadCapsules()); }, []);
  const [song, setSong] = useState<Track | null>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Track[]>([]);
  const [message, setMessage] = useState("");
  const [days, setDays] = useState<number>(30);
  const [now] = useState(() => Date.now());
  useEffect(() => {
    if (query.trim().length < 2) return;
    let alive = true;
    const timer = window.setTimeout(() => {
      void sp<SearchResults>(`search?q=${encodeURIComponent(query.trim())}&type=track&limit=5&market=from_token`)
        .then((data) => { if (alive) setResults((data?.tracks?.items ?? []).filter((item) => item?.id).map((item) => toTrack(item))); })
        .catch(() => { if (alive) setResults([]); });
    }, 350);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [query]);
  const update = (next: TimeCapsule[]) => { saveCapsules(next); setCapsules(next); };
  const seal = () => {
    if (!song) return;
    update([...capsules, sealCapsule(song, message, days)]);
    player.flash(`Cápsula sellada: se abre ${opensIn(sealCapsule(song, "", days))}.`);
    setSong(null); setMessage(""); setQuery(""); setResults([]);
  };
  const open = (capsule: TimeCapsule) => {
    update(capsules.map((item) => (item.id === capsule.id ? { ...item, openedAt: Date.now() } : item)));
    player.play([capsule.track], 0, "lab:capsule");
  };
  const ready = readyCapsules(capsules, now);
  const sealed = capsules.filter((capsule) => capsule.opensAt > now);
  const opened = capsules.filter((capsule) => capsule.openedAt).slice(-3).reverse();
  const current = player.current;
  return (
    <Card icon={<Gift className="h-6 w-6" />} tone="bg-pink-500/15 text-pink-300" title="Cápsula del tiempo"
      description="Guarda una canción con un mensaje para tu yo del futuro. Queda sellada hasta la fecha que elijas; se guarda solo en este teléfono.">
      <div className="space-y-3">
        {ready.map((capsule) => (
          <div key={capsule.id} className="rounded-xl border border-pink-300/30 bg-pink-500/10 p-3">
            <p className="text-xs font-bold uppercase tracking-widest text-pink-200">¡Cápsula lista!</p>
            <p className="mt-1 text-sm">La guardaste el {new Date(capsule.createdAt).toLocaleDateString("es", { day: "numeric", month: "long", year: "numeric" })}.</p>
            <div className="mt-2"><Primary onClick={() => open(capsule)}><Gift className="h-4 w-4" /> Abrir</Primary></div>
          </div>
        ))}
        {opened.map((capsule) => (
          <div key={capsule.id} className="flex min-w-0 items-start gap-3 rounded-xl bg-white/5 p-3">
            <Cover src={capsule.track.image} alt="" className="h-11 w-11 shrink-0" rounded="rounded" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-bold">{capsule.track.title}</p>
              {capsule.message && <p className="mt-0.5 break-words text-sm text-sub">«{capsule.message}»</p>}
            </div>
            <button type="button" aria-label="Borrar cápsula" onClick={() => update(capsules.filter((item) => item.id !== capsule.id))}
              className="grid h-9 w-9 shrink-0 place-items-center rounded-full hover:bg-white/10"><Trash2 className="h-4 w-4" /></button>
          </div>
        ))}
        {song ? (
          <div className="space-y-3 rounded-xl bg-white/5 p-3">
            <p className="flex min-w-0 items-center justify-between gap-2 text-sm">
              <span className="min-w-0 truncate">Canción: <b>{song.title}</b> · {song.artists[0]?.name}</span>
              <button type="button" className="shrink-0 text-xs font-bold text-sub hover:text-white" onClick={() => setSong(null)}>Cambiar</button>
            </p>
            <textarea value={message} onChange={(event) => setMessage(event.target.value.slice(0, 280))} rows={3} maxLength={280}
              placeholder="¿Qué quieres decirle a tu yo del futuro?" aria-label="Mensaje de la cápsula"
              className="w-full resize-none rounded-lg bg-white/10 px-3 py-2 text-sm outline-none placeholder:text-white/40" />
            <Chips label="Se abre en" value={days} onChange={setDays} options={CAPSULE_WAITS.map((item) => ({ id: item.id as number, label: item.label }))} />
            <Primary onClick={seal}><Lock className="h-4 w-4" /> Sellar cápsula</Primary>
          </div>
        ) : (
          <div className="space-y-2">
            {current && <Secondary onClick={() => setSong(current)}><Play className="h-4 w-4" /> Usar la que suena: {current.title}</Secondary>}
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="O busca una canción" aria-label="Canción para la cápsula"
              className="w-full rounded-lg bg-white/10 px-3 py-2 text-sm outline-none placeholder:text-white/40" />
            <ul className="divide-y divide-white/5">
              {(query.trim().length >= 2 ? results : []).map((item) => (
                <li key={item.key}>
                  <button type="button" onClick={() => { setSong(item); setQuery(""); setResults([]); }} className="flex w-full items-center gap-3 py-2 text-left hover:bg-white/5">
                    <Cover src={item.image} alt="" className="h-9 w-9 shrink-0" rounded="rounded" />
                    <span className="min-w-0 flex-1 truncate text-sm"><b>{item.title}</b> <span className="text-sub">· {item.artists.map((artist) => artist.name).join(", ")}</span></span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {sealed.length > 0 && (
          <p className="text-xs text-sub">
            <Lock className="mr-1 inline h-3.5 w-3.5" />
            {sealed.length} {sealed.length === 1 ? "cápsula sellada" : "cápsulas selladas"} · la próxima se abre {opensIn([...sealed].sort((a, b) => a.opensAt - b.opensAt)[0], now)}
          </p>
        )}
      </div>
    </Card>
  );
}


/* -------------------------------- ruleta de géneros -------------------------------- */

export function GenreRouletteCard() {
  const player = usePlayerControls();
  const [best, setBest] = useState(0);
  useEffect(() => { setBest(readBestGenreTurns()); }, []);
  return (
    <Card icon={<CircleDot className="h-6 w-6" />} tone="bg-orange-500/15 text-orange-300" title="Ruleta de géneros"
      description="Gira la ruleta y te toca un género al azar: suenan 10 canciones de él. Una vez que giras no puedes salir hasta terminar el turno; desde el segundo giro puedes retirarte.">
      <div className="flex flex-wrap items-center gap-3">
        <Primary onClick={() => setLabLive({ genreGame: { id: Date.now(), saved: snapshotSession(player) } })}><CircleDot className="h-4 w-4" /> Abrir la ruleta</Primary>
        {best > 0 && <span className="text-xs text-sub">Tu récord: {best} {best === 1 ? "turno" : "turnos"}</span>}
      </div>
    </Card>
  );
}
