"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  AlarmClock, Brain, Car, CloudSun, FlaskConical, Footprints, Loader2, MapPin, Moon, Pencil, Play, Share2,
  Smartphone, Sparkles, Square, Trash2, Trophy, Waves,
} from "lucide-react";
import { usePlayerControls } from "@/hooks/player";
import { GRADUATED_LAB_CARDS, PLACED_LAB_CARDS, useLabAccess } from "@/lib/lab/flags";
import { apiFetch, getBackendUrl } from "@/lib/backend";
import { AMBIENT_KINDS, ambientStatus, setAmbientVolume, startAmbient, stopAmbient, type AmbientKind } from "@/lib/lab/ambient";
import { FOCUS_QUERIES, formatRemaining, loadFocus, saveFocus, startFocus, stopFocus, type FocusState } from "@/lib/lab/focus";
import { sp } from "@/lib/api";
import { alarmMix, alarmMoment, describeAlarm } from "@/lib/lab/alarm-mix";
import { moodTracks } from "@/lib/lab/mood-tracks";
import {
  currentPosition, loadPlaces, placeAt, placesEnabled, placeTracks, removePlace, renamePlace, savePlaces, setPlacesEnabled,
  type PlaceMemory,
} from "@/lib/lab/places";
import { buildSleepQueue, SLEEP_STAGES } from "@/lib/lab/sleep";
import { runModeOn, setLabLive, setRunModeOn, useLabLive } from "@/lib/lab/store";
import { buildTrivia, lyricQuestion, triviaShareText, type TriviaQuestion } from "@/lib/lab/trivia";
import type { WeatherNow } from "@/lib/lab/weather";
import { useListeningHistory, useStatsListeningHistory, type ListeningEntry } from "@/lib/listening-history";
import { fetchLyrics } from "@/lib/lyrics";
import { isAndroid, Onda } from "@/lib/native";
import { resolveModeSource } from "@/lib/mode-sources";
import { toTrack, type SearchResults, type Track } from "@/lib/types";
import { AndroidOnly, Card, Chips, PlaylistSelect, Primary, Secondary, Toggle, usePlayMood, usePlaylistOptions } from "@/components/lab/LabUi";
import { CapsuleCard, GenreRouletteCard, PulseCard, RouletteCard, SecondChanceCard } from "@/components/lab/LabNewCards";
import { BlendCard, ClockCard, FitListCard, GuessCard, RediscoverCard, TimeMachineCard } from "@/components/lab/LabMoreCards";
import { FusionCard } from "@/components/lab/LabFusionCard";
import { CarModeCard, SharedPlaylistCard, StatusClipCard, TranslatedLyricsCard } from "@/components/lab/LabStudioCards";

type LabCategory = "all" | "listen" | "play" | "phone";

const CATEGORIES: { id: LabCategory; label: string }[] = [
  { id: "all", label: "Todo" },
  { id: "listen", label: "Para escuchar" },
  { id: "play", label: "Juegos y datos" },
  { id: "phone", label: "Con el teléfono" },
];

/** Laboratorio: funciones experimentales que solo aparecen en ONDA Test. */
export default function LabView() {
  const android = isAndroid();
  const access = useLabAccess();
  const extras = access === "extras";
  const history = useStatsListeningHistory();
  const [category, setCategory] = useState<LabCategory>("all");
  const cards: { id: string; category: Exclude<LabCategory, "all">; node: ReactNode; isNew?: boolean }[] = [
    { id: "car-mode", category: "phone", node: <CarModeCard />, isNew: true },
    { id: "translated-lyrics", category: "listen", node: <TranslatedLyricsCard />, isNew: true },
    { id: "status-clip", category: "phone", node: <StatusClipCard />, isNew: true },
    { id: "fusion", category: "listen", node: <FusionCard />, isNew: true },
    { id: "shared-playlist", category: "listen", node: <SharedPlaylistCard />, isNew: true },
    { id: "genre-roulette", category: "play", node: <GenreRouletteCard /> },
    { id: "pulse", category: "play", node: <PulseCard history={history} /> },
    { id: "roulette", category: "listen", node: <RouletteCard history={history} /> },
    { id: "second-chance", category: "listen", node: <SecondChanceCard history={history} /> },
    { id: "capsule", category: "play", node: <CapsuleCard /> },
    { id: "guess", category: "play", node: <GuessCard history={history} /> },
    { id: "visualizer", category: "listen", node: <VisualizerCard /> },
    { id: "rediscover", category: "listen", node: <RediscoverCard history={history} /> },
    { id: "fit", category: "listen", node: <FitListCard history={history} /> },
    { id: "focus", category: "listen", node: <FocusCard /> },
    { id: "sleep", category: "listen", node: <SleepCard /> },
    { id: "time", category: "listen", node: <TimeMachineCard /> },
    { id: "blend", category: "listen", node: <BlendCard /> },
    { id: "weather", category: "listen", node: <WeatherCard /> },
    { id: "clock", category: "play", node: <ClockCard history={history} /> },
    { id: "trivia", category: "play", node: <TriviaCard history={history.entries} /> },
    { id: "places", category: "phone", node: <PlacesCard /> },
    { id: "run", category: "phone", node: android ? <RunCard /> : <AndroidOnly icon={<Footprints className="h-6 w-6" />} title="Modo correr" text="Usa el sensor de pasos del teléfono: pruébalo en ONDA Test para Android." /> },
    { id: "gestures", category: "phone", node: android ? <GesturesCard /> : <AndroidOnly icon={<Smartphone className="h-6 w-6" />} title="Gestos" text="Agitar para cambiar de canción y voltear para pausar: solo en el teléfono." /> },
    { id: "alarm", category: "phone", node: android ? <AlarmCard /> : <AndroidOnly icon={<AlarmClock className="h-6 w-6" />} title="Despertador con DJ Livi" text="Necesita las alarmas del teléfono: solo en ONDA Test para Android." /> },
    { id: "devices", category: "phone", node: android ? <DevicesCard /> : <AndroidOnly icon={<Car className="h-6 w-6" />} title="Audífonos y carro" text="Detecta lo que conectas al teléfono: solo en ONDA Test para Android." /> },
  ];
  // En la app oficial («Extras») solo se ven las que pasaron a ella y no tienen otro sitio.
  const offered = extras ? cards.filter((card) => GRADUATED_LAB_CARDS.has(card.id) && !PLACED_LAB_CARDS.has(card.id)) : cards;
  const visible = offered.filter((card) => category === "all" || card.category === category);
  return (
    <div className="mx-auto w-full min-w-0 max-w-3xl px-4 pb-10 pt-5 md:px-8 md:pt-8">
      {extras ? (
        <>
          <h1 className="mb-2 text-3xl font-extrabold tracking-tight md:text-4xl">Extras</h1>
          <p className="mb-5 max-w-2xl text-sm leading-6 text-sub">
            Modos, juegos y listas especiales para escuchar a tu manera.
          </p>
        </>
      ) : (
        <>
          <p className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-[0.2em] text-green">
            <FlaskConical className="h-4 w-4" /> Solo en ONDA Test
          </p>
          <h1 className="mb-2 text-3xl font-extrabold tracking-tight md:text-4xl">Laboratorio</h1>
          <p className="mb-5 max-w-2xl text-sm leading-6 text-sub">
            {cards.length} funciones en prueba; {GRADUATED_LAB_CARDS.size} ya están también en la app oficial. Si algo falla o no te convence, se ajusta antes.
          </p>
        </>
      )}
      <div className="mb-5"><Chips label="Categorías" value={category} onChange={setCategory} options={CATEGORIES} /></div>
      {/* grid-cols-1 = minmax(0, 1fr): la columna nunca crece más que la pantalla. */}
      <div className="grid grid-cols-1 gap-4">
        {visible.map((card) => (
          <div key={card.id} className="relative min-w-0">
            {!extras && GRADUATED_LAB_CARDS.has(card.id) && <span className="pointer-events-none absolute -top-2 left-4 z-[1] rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-white shadow backdrop-blur">En la oficial</span>}
            {card.isNew && !extras && <span className="pointer-events-none absolute -top-2 right-4 z-[1] rounded-full shadow bg-green px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-black">Nuevo</span>}
            {card.node}
          </div>
        ))}
      </div>
    </div>
  );
}

/* Card, botones, chips y usePlayMood viven en components/lab/LabUi.tsx. */

/* -------------------------------- 10 · visualizador -------------------------------- */

function VisualizerCard() {
  const { current } = usePlayerControls();
  return (
    <Card icon={<Sparkles className="h-6 w-6" />} tone="bg-fuchsia-500/15 text-fuchsia-300" title="Visualizador"
      description="Pantalla completa que late con la música: en el PC mide el sonido real; en el teléfono sigue el BPM de la canción.">
      <Primary onClick={() => setLabLive({ visualizerOpen: true })} disabled={!current}>Abrir visualizador</Primary>
      {!current && <p className="mt-2 text-xs text-sub">Pon una canción primero.</p>}
    </Card>
  );
}

/* ------------------------------------ 7 · enfoque ------------------------------------ */

function FocusCard() {
  const { busy, run, player } = usePlayMood();
  const [state, setState] = useState<FocusState>(() => loadFocus());
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => { setNow(Date.now()); setState(loadFocus()); }, 1_000);
    return () => window.clearInterval(timer);
  }, []);
  const update = (next: FocusState) => { saveFocus(next); setState(next); };
  const start = async () => {
    const next = startFocus(state);
    update(next);
    const sameMix = player.contextId === "lab:focus" && player.queue.length > 0;
    if (sameMix) player.setPlaybackPaused(false);
    else await run("focus", FOCUS_QUERIES, "lab:focus", 60);
  };
  const stop = () => { update(stopFocus(state)); player.flash("Enfoque terminado."); };
  const active = state.phase !== "idle";
  return (
    <Card icon={<Brain className="h-6 w-6" />} tone="bg-sky-500/15 text-sky-300" title="Modo enfoque"
      description="Bloques de concentración con música instrumental y sin la voz de Livi; al terminar suena una campanita, se pausa para descansar y luego sigue sola.">
      {active ? (
        <div className="flex flex-wrap items-center gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-sub">{state.phase === "focus" ? "Concentración" : "Descanso"}</p>
            <p className="text-4xl font-extrabold tabular-nums">{formatRemaining(state.endsAt - now)}</p>
          </div>
          <Secondary onClick={stop}><Square className="h-4 w-4" /> Terminar</Secondary>
        </div>
      ) : (
        <div className="space-y-3">
          <Chips value={state.focusMin} onChange={(focusMin) => update({ ...state, focusMin, breakMin: focusMin >= 50 ? 10 : 5 })}
            options={[{ id: 25, label: "25 + 5 min" }, { id: 50, label: "50 + 10 min" }, { id: 90, label: "90 + 10 min" }]} />
          <Primary onClick={() => void start()} busy={busy === "focus"}><Play className="h-4 w-4 fill-current" /> Empezar</Primary>
        </div>
      )}
      <p className="mt-3 text-xs text-sub">Bloques terminados hoy: <b className="text-white">{state.today}</b></p>
    </Card>
  );
}

/* ------------------------------------ 6 · dormir ------------------------------------ */

function SleepCard() {
  const player = usePlayerControls();
  const [minutes, setMinutes] = useState(30);
  const [kind, setKind] = useState<AmbientKind | "none">("lluvia");
  const [volume, setVolume] = useState(0.35);
  const [busy, setBusy] = useState(false);
  /** Modo dormir completo (música + temporizador) activo. */
  const [running, setRunning] = useState(false);
  /** El sonido de fondo que suena AHORA (también si volviste al Laboratorio después). */
  const [ambientOn, setAmbientOn] = useState<AmbientKind | null>(null);
  useEffect(() => {
    void ambientStatus().then((state) => {
      if (!state.running || !state.kind) return;
      setAmbientOn(state.kind);
      setKind(state.kind);
    }).catch(() => undefined);
  }, []);
  const ambientMinutes = () => (running ? minutes + 5 : 0);
  /** Antes el botón se marcaba pero el sonido seguía igual: ahora cambia o se quita al momento. */
  const chooseKind = async (next: AmbientKind | "none") => {
    setKind(next);
    if (!ambientOn) return;
    try {
      if (next === "none") { await stopAmbient(1_500); setAmbientOn(null); }
      else if (next !== ambientOn) { await startAmbient(next, volume, ambientMinutes()); setAmbientOn(next); }
    } catch {
      player.flash("No se pudo cambiar el sonido.");
    }
  };
  const start = async () => {
    setBusy(true);
    try {
      const stages = await Promise.all(SLEEP_STAGES.map((queries) => moodTracks(queries, 25)));
      const queue = buildSleepQueue(stages, minutes);
      if (queue.length) player.play(queue, 0, "lab:sleep");
      player.setSleepTimer(minutes);
      if (kind !== "none") { await startAmbient(kind, volume, minutes + 5); setAmbientOn(kind); }
      else if (ambientOn) { await stopAmbient(); setAmbientOn(null); }
      setRunning(true);
      player.flash(`Modo dormir: ${minutes} min. La música se irá calmando.`);
    } catch {
      player.flash("No se pudo preparar el modo dormir.");
    } finally {
      setBusy(false);
    }
  };
  const soundOnly = async () => {
    if (kind === "none") return;
    try { await startAmbient(kind, volume); setAmbientOn(kind); }
    catch { player.flash("No se pudo poner el sonido."); }
  };
  const stop = async () => {
    await stopAmbient();
    setAmbientOn(null);
    if (running) player.setSleepTimer(null);
    setRunning(false);
  };
  return (
    <Card icon={<Moon className="h-6 w-6" />} tone="bg-indigo-500/15 text-indigo-300" title="Modo dormir"
      description="Música cada vez más tranquila, un sonido de fondo (lluvia, olas…) que sigue con la pantalla apagada y un apagado muy suave al final.">
      <div className="space-y-3">
        <Chips value={minutes} onChange={(next) => {
          setMinutes(next);
          // Con el modo dormir activo, el botón debe cambiar el temporizador de verdad.
          if (running) { player.setSleepTimer(next); player.flash(`Se apagará en ${next} min.`); }
        }} options={[15, 30, 45, 60, 90].map((id) => ({ id, label: `${id} min` }))} />
        <Chips value={kind} onChange={(next) => void chooseKind(next)} options={[...AMBIENT_KINDS, { id: "none" as const, label: "Sin sonido" }]} />
        {ambientOn && <p className="text-xs text-sub">Sonando: <b className="text-white">{AMBIENT_KINDS.find((item) => item.id === ambientOn)?.label}</b> · toca otro para cambiarlo o «Sin sonido» para quitarlo.</p>}
        {kind !== "none" && (
          <label className="flex items-center gap-3 text-sm text-sub">
            <Waves className="h-4 w-4" /> Volumen del fondo
            <input type="range" min={0.05} max={1} step={0.05} value={volume} className="flex-1 accent-[#1ed760]"
              onChange={(event) => { const value = Number(event.target.value); setVolume(value); if (ambientOn) void setAmbientVolume(value); }} />
          </label>
        )}
        <div className="flex flex-wrap gap-2">
          <Primary onClick={() => void start()} busy={busy}><Moon className="h-4 w-4" /> {running ? "Reiniciar" : "Dormir"}</Primary>
          {kind !== "none" && !ambientOn && <Secondary onClick={() => void soundOnly()}>Solo el sonido</Secondary>}
          {(running || ambientOn) && <Secondary onClick={() => void stop()}><Square className="h-4 w-4" /> Parar</Secondary>}
        </div>
      </div>
    </Card>
  );
}

/* ------------------------------------ 4 · clima ------------------------------------ */

function WeatherCard() {
  const { busy, run } = usePlayMood();
  const [weather, setWeather] = useState<WeatherNow | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    apiFetch("/api/lab/weather", { signal: AbortSignal.timeout(10_000) })
      .then((response) => (response.ok ? response.json() as Promise<WeatherNow> : Promise.reject(new Error(String(response.status)))))
      .then((data) => {
        if (!alive) return;
        // Una respuesta incompleta no debe tumbar toda la pantalla del Laboratorio.
        if (!data?.mood?.title || !Array.isArray(data.mood.queries)) throw new Error("bad_weather");
        setWeather(data);
        setError(false);
      })
      .catch(() => { if (alive) setError(true); });
    return () => { alive = false; };
  }, [attempt]);
  return (
    <Card icon={<CloudSun className="h-6 w-6" />} tone="bg-amber-500/15 text-amber-300" title="Música según el clima"
      description="Mira el clima donde estás (ciudad aproximada por tu conexión, sin pedir GPS) y arma una lista que le queda.">
      {weather ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-2xl font-extrabold">{weather.temperature}° · {weather.mood.title}</p>
            <p className="text-sm text-sub">{weather.city ? `${weather.city} · ` : ""}{weather.mood.description}</p>
          </div>
          <Primary onClick={() => void run("weather", weather.mood.queries, `lab:weather:${weather.mood.id}`)} busy={busy === "weather"}>
            <Play className="h-4 w-4 fill-current" /> Escuchar
          </Primary>
        </div>
      ) : error ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-sub">No pude saber el clima ahora mismo.</p>
          <Secondary onClick={() => { setError(false); setAttempt((value) => value + 1); }}>Reintentar</Secondary>
        </div>
      ) : (
        <p className="flex items-center gap-2 text-sm text-sub"><Loader2 className="h-4 w-4 animate-spin" /> Mirando el cielo…</p>
      )}
    </Card>
  );
}

/* ------------------------------------ 8 · trivia ------------------------------------ */

function TriviaCard({ history }: { history: readonly ListeningEntry[] }) {
  const player = usePlayerControls();
  const [questions, setQuestions] = useState<TriviaQuestion[] | null>(null);
  const [index, setIndex] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [score, setScore] = useState(0);
  const [loading, setLoading] = useState(false);
  const enough = useMemo(() => new Set(history.map((entry) => entry.track.key)).size >= 8, [history]);
  const start = async () => {
    setLoading(true);
    const base = buildTrivia(history);
    // Una pregunta de letra con alguna de tus favoritas (si hay letra disponible).
    let lyric: TriviaQuestion | null = null;
    const candidate = base.find((question) => question.track)?.track;
    if (candidate) {
      try {
        const lyrics = await fetchLyrics(candidate);
        lyric = lyricQuestion(candidate, lyrics.lines.map((line) => line.words));
      } catch { /* sin letra */ }
    }
    const all = lyric ? [...base.slice(0, 6), lyric] : base.slice(0, 7);
    setQuestions(all);
    setIndex(0); setPicked(null); setScore(0); setLoading(false);
  };
  const question = questions?.[index];
  const finished = questions && index >= questions.length;
  const choose = (option: number) => {
    if (picked !== null || !question) return;
    setPicked(option);
    if (option === question.answer) setScore((value) => value + 1);
  };
  const share = async () => {
    if (!questions) return;
    const text = triviaShareText(score, questions.length);
    try {
      if (isAndroid()) await Onda.share({ title: "Trivia ONDA", text });
      else if (navigator.share) await navigator.share({ text });
      else { await navigator.clipboard.writeText(text); player.flash("Copiado para compartir."); }
    } catch { /* cancelado */ }
  };
  return (
    <Card icon={<Trophy className="h-6 w-6" />} tone="bg-yellow-500/15 text-yellow-300" title="Trivia de tu música"
      description="Preguntas armadas con lo que escuchas: tu canción del mes, quién canta qué, completa la letra… Todo se calcula en tu dispositivo.">
      {!questions && (
        enough ? <Primary onClick={() => void start()} busy={loading}>Jugar</Primary>
          : <p className="text-sm text-sub">Escucha unas cuantas canciones más y vuelve: necesito algo de historial para preguntarte.</p>
      )}
      {questions && questions.length === 0 && <p className="text-sm text-sub">Aún no hay suficientes datos para una trivia.</p>}
      {question && (
        <div>
          <p className="mb-1 text-xs font-bold text-sub">Pregunta {index + 1} de {questions!.length} · {score} aciertos</p>
          <p className="mb-3 font-bold leading-6">{question.prompt}</p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {question.options.map((option, i) => {
              const state = picked === null ? "" : i === question.answer ? "border-green bg-green/20" : i === picked ? "border-red-400 bg-red-500/20" : "opacity-60";
              return (
                <button key={option + i} type="button" onClick={() => choose(i)}
                  className={`rounded-xl border border-white/15 px-3 py-2.5 text-left text-sm font-semibold hover:border-white/40 ${state}`}>
                  {option}
                </button>
              );
            })}
          </div>
          {picked !== null && (
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <p className="text-sm text-sub">{picked === question.answer ? "¡Correcto! " : "Casi. "}{question.detail}</p>
              <Primary onClick={() => { setIndex((value) => value + 1); setPicked(null); }}>Siguiente</Primary>
            </div>
          )}
        </div>
      )}
      {finished && questions!.length > 0 && (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-2xl font-extrabold">{score}/{questions!.length}</p>
          <Secondary onClick={() => void share()}><Share2 className="h-4 w-4" /> Compartir</Secondary>
          <Primary onClick={() => void start()} busy={loading}>Otra ronda</Primary>
        </div>
      )}
    </Card>
  );
}

/* ------------------------------------ 9 · lugares ------------------------------------ */

function PlacesCard() {
  const player = usePlayerControls();
  const live = useLabLive();
  const [enabled, setEnabled] = useState(() => placesEnabled());
  const [places, setPlaces] = useState<PlaceMemory[]>(() => loadPlaces());
  const [here, setHere] = useState<PlaceMemory | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  useEffect(() => { setPlaces(loadPlaces()); }, [live.placeName]);
  const enable = async (value: boolean) => {
    if (!value) { setPlacesEnabled(false); setEnabled(false); return; }
    setLocating(true);
    const position = await currentPosition();
    setLocating(false);
    if (!position) { player.flash("Sin permiso de ubicación: no puedo recordar lugares."); return; }
    setPlacesEnabled(true); setEnabled(true);
    setHere(placeAt(loadPlaces(), position.lat, position.lon));
  };
  useEffect(() => {
    if (!enabled) return;
    void currentPosition().then((position) => { if (position) setHere(placeAt(loadPlaces(), position.lat, position.lon)); });
  }, [enabled]);
  const update = (next: PlaceMemory[]) => { savePlaces(next); setPlaces(next); };
  return (
    <Card icon={<MapPin className="h-6 w-6" />} tone="bg-emerald-500/15 text-emerald-300" title="Recuerdos por lugar"
      description="Recuerda qué escuchas en cada sitio (casa, trabajo, el gym). La ubicación se redondea a ~1 km y se guarda solo en este dispositivo.">
      <Toggle checked={enabled} onChange={(value) => void enable(value)} label={locating ? "Pidiendo ubicación…" : "Recordar lugares"} />
      {enabled && here && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white/5 p-3">
          <p className="text-sm">Estás en <b>{here.name}</b> · {here.plays.length} canciones</p>
          <Primary onClick={() => player.play(placeTracks(here), 0, `lab:place:${here.id}`)}><Play className="h-4 w-4 fill-current" /> Lo de aquí</Primary>
        </div>
      )}
      {enabled && places.length === 0 && <p className="mt-2 text-sm text-sub">Escucha algo (30 s o más) y aparecerá aquí tu primer lugar.</p>}
      <ul className="mt-3 divide-y divide-white/5">
        {places.map((place) => (
          <li key={place.id} className="flex items-center gap-3 py-2.5">
            {editing === place.id ? (
              <input autoFocus defaultValue={place.name} maxLength={40} aria-label="Nombre del lugar"
                className="min-w-0 flex-1 rounded bg-white/10 px-2 py-1 text-sm outline-none"
                onBlur={(event) => { update(renamePlace(places, place.id, event.target.value)); setEditing(null); }}
                onKeyDown={(event) => { if (event.key === "Enter") (event.target as HTMLInputElement).blur(); }} />
            ) : (
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold">{place.name}</p>
                <p className="truncate text-xs text-sub">{place.plays.slice(0, 3).map((play) => play.track.title).join(" · ")}</p>
              </div>
            )}
            <button type="button" aria-label={`Escuchar ${place.name}`} onClick={() => player.play(placeTracks(place), 0, `lab:place:${place.id}`)} className="grid h-9 w-9 place-items-center rounded-full bg-white/10 hover:bg-white/20"><Play className="h-4 w-4 fill-current" /></button>
            <button type="button" aria-label={`Renombrar ${place.name}`} onClick={() => setEditing(place.id)} className="grid h-9 w-9 place-items-center rounded-full hover:bg-white/10"><Pencil className="h-4 w-4" /></button>
            <button type="button" aria-label={`Borrar ${place.name}`} onClick={() => update(removePlace(places, place.id))} className="grid h-9 w-9 place-items-center rounded-full hover:bg-white/10"><Trash2 className="h-4 w-4" /></button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/* --------------------------------- 1 · correr (Android) --------------------------------- */

function RunCard() {
  const live = useLabLive();
  const [on, setOn] = useState(() => runModeOn());
  const toggle = async (value: boolean) => {
    setOn(value); setRunModeOn(value);
    setLabLive({ runBpm: null, cadence: 0 });
    await Onda.labMotion({ running: value }).catch(() => undefined);
  };
  return (
    <Card icon={<Footprints className="h-6 w-6" />} tone="bg-orange-500/15 text-orange-300" title="Modo correr"
      description="Cuenta tus pasos con el teléfono y elige canciones a tu ritmo. Si aceleras de verdad (20 s seguidos), cambia la música.">
      <Toggle checked={on} onChange={(value) => void toggle(value)} label="Seguir mi paso" />
      {on && (
        <div className="mt-3 grid grid-cols-2 gap-3">
          <div className="rounded-xl bg-white/5 p-3"><p className="text-xs text-sub">Tu paso</p><p className="text-2xl font-extrabold tabular-nums">{live.cadence || "—"}<span className="text-sm font-semibold text-sub"> pasos/min</span></p></div>
          <div className="rounded-xl bg-white/5 p-3"><p className="text-xs text-sub">Música</p><p className="text-2xl font-extrabold tabular-nums">{live.runLoading ? "…" : live.runBpm ?? "—"}<span className="text-sm font-semibold text-sub"> BPM</span></p></div>
        </div>
      )}
      {on && <p className="mt-2 text-xs text-sub">Funciona con la pantalla apagada mientras la música suena.</p>}
    </Card>
  );
}

/* --------------------------------- 2 · gestos (Android) --------------------------------- */

function GesturesCard() {
  const [state, setState] = useState({ shake: false, flip: false, shakeBack: false, wave: false });
  const [hasProximity, setHasProximity] = useState(true);
  useEffect(() => {
    void Onda.labMotion({}).then((value) => {
      setState({ shake: value.shake, flip: value.flip, shakeBack: Boolean(value.shakeBack), wave: Boolean(value.wave) });
      setHasProximity(value.hasProximity !== false);
    }).catch(() => undefined);
  }, []);
  const set = async (patch: Partial<typeof state>) => {
    const next = { ...state, ...patch };
    setState(next);
    await Onda.labMotion(next).catch(() => undefined);
  };
  return (
    <Card icon={<Smartphone className="h-6 w-6" />} tone="bg-cyan-500/15 text-cyan-300" title="Gestos"
      description="Controla la música sin mirar el teléfono. Funcionan con la pantalla apagada mientras suena algo.">
      <Toggle checked={state.shake} onChange={(shake) => void set({ shake })} label="Agitar dos veces → siguiente canción" />
      <Toggle checked={state.shakeBack} onChange={(shakeBack) => void set({ shakeBack })} label="Agitar tres veces → canción anterior" />
      <Toggle checked={state.flip} onChange={(flip) => void set({ flip })} label="Boca abajo → pausa (al voltearlo, sigue)" />
      {hasProximity && <Toggle checked={state.wave} onChange={(wave) => void set({ wave })} label="Pasar la mano dos veces sobre la pantalla → pausa o sigue" />}
    </Card>
  );
}

/* ------------------------------- 3 · despertador (Android) ------------------------------- */

type AlarmMusic = "history" | "queue" | "playlist" | "song";
type AlarmInfo = { enabled: boolean; at: number; hour: number; minute: number; repeat: boolean; label?: string };

function AlarmCard() {
  const player = usePlayerControls();
  const history = useListeningHistory();
  const [info, setInfo] = useState<AlarmInfo | null>(null);
  const [time, setTime] = useState("07:00");
  /** null = la próxima vez que llegue esa hora; 0 hoy, 1 mañana, 2 pasado mañana. */
  const [dayOffset, setDayOffset] = useState<number | null>(null);
  const [repeat, setRepeat] = useState(false);
  const [music, setMusic] = useState<AlarmMusic>("history");
  const [playlistId, setPlaylistId] = useState("liked");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Track[]>([]);
  const [song, setSong] = useState<Track | null>(null);
  const [greeting, setGreeting] = useState("");
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    void Onda.labAlarm({ action: "get" }).then((value) => {
      setInfo(value);
      setTime(`${String(value.hour).padStart(2, "0")}:${String(value.minute).padStart(2, "0")}`);
      setRepeat(value.repeat);
    }).catch(() => undefined);
  }, []);
  const playlistOptions = usePlaylistOptions(music === "playlist");
  useEffect(() => {
    if (music !== "song" || query.trim().length < 2) return;
    let alive = true;
    const timer = window.setTimeout(() => {
      void sp<SearchResults>(`search?q=${encodeURIComponent(query.trim())}&type=track&limit=6&market=from_token`)
        .then((data) => { if (alive) setResults((data?.tracks?.items ?? []).filter((item) => item?.id).map((item) => toTrack(item))); })
        .catch(() => { if (alive) setResults([]); });
    }, 350);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [music, query]);
  const [hour, minute] = time.split(":").map(Number) as [number, number];
  const valid = Number.isFinite(hour) && Number.isFinite(minute);
  const moment = valid ? alarmMoment(now, hour, minute, dayOffset) : null;
  const todayPassed = valid && alarmMoment(now, hour, minute, 0).getTime() <= now.getTime();
  const inPast = moment !== null && moment.getTime() <= now.getTime();
  const save = async () => {
    if (!moment || inPast) { player.flash("Esa hora de hoy ya pasó: elige «Mañana»."); return; }
    setBusy(true);
    try {
      let tracks: Track[] = [];
      let label = "Lo que escuchas a esa hora";
      if (music === "queue" && player.queue.length) {
        tracks = player.queue.slice(Math.max(0, player.queueIndex), Math.max(0, player.queueIndex) + 60);
        label = "Lo que estabas escuchando";
      } else if (music === "playlist") {
        const loaded = (await resolveModeSource(playlistId)) ?? [];
        tracks = loaded.slice(0, 100);
        label = playlistOptions.find((item) => item.id === playlistId)?.name ?? "Playlist";
        if (!tracks.length) { player.flash("Esa playlist está vacía o no se pudo abrir."); return; }
      } else if (music === "song") {
        if (!song) { player.flash("Busca y toca una canción primero."); return; }
        // Primero tu canción; después sigue con lo tuyo para que no se quede en silencio.
        tracks = [song, ...alarmMix(history, hour, minute, now, 30).filter((item) => item.key !== song.key)];
        label = `${song.title} · ${song.artists[0]?.name ?? ""}`;
      }
      if (music === "history" || (music === "queue" && !tracks.length)) tracks = alarmMix(history, hour, minute, now);
      // Sin historial suficiente: completar con una búsqueda (solo como relleno).
      if (tracks.length < 10) tracks = [...tracks, ...(await moodTracks(["morning acoustic pop", "pop alegre"], 25 - tracks.length))];
      const result = await Onda.labAlarm({ action: "set", hour, minute, repeat, tracks, backend: getBackendUrl(), greeting: greeting.trim().slice(0, 200), at: moment.getTime(), label });
      setInfo(result);
      player.flash(`Despertador: ${describeAlarm(new Date(result.at), new Date())}.`);
    } catch {
      player.flash("No se pudo programar el despertador.");
    } finally {
      setBusy(false);
    }
  };
  const cancel = async () => setInfo(await Onda.labAlarm({ action: "cancel" }));
  return (
    <Card icon={<AlarmClock className="h-6 w-6" />} tone="bg-rose-500/15 text-rose-300" title="Despertador con DJ Livi"
      description="Te despierta con música que sube poco a poco y, a los 25 s, Livi te da los buenos días con la hora y la fecha. Si una canción no carga, salta a la siguiente; si no hay internet, suena el tono de alarma del teléfono.">
      {info?.enabled && info.at > 0 && (
        <p className="mb-3 rounded-xl bg-white/5 p-3 text-sm">
          Sonará <b>{describeAlarm(new Date(info.at), now)}</b>{info.repeat ? " · todos los días" : ""}
          {info.label ? <><br /><span className="text-sub">Música: {info.label}</span></> : null}
        </p>
      )}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <input type="time" value={time} onChange={(event) => setTime(event.target.value)} aria-label="Hora del despertador"
            className="rounded-lg bg-white/10 px-3 py-2 text-2xl font-extrabold tabular-nums outline-none [color-scheme:dark]" />
          <Toggle checked={repeat} onChange={setRepeat} label="Repetir todos los días" />
        </div>
        <div className="flex flex-wrap gap-2">
          {[{ id: 0, label: "Hoy" }, { id: 1, label: "Mañana" }, { id: 2, label: "Pasado mañana" }].map((option) => {
            const selected = dayOffset === null ? option.id === (todayPassed ? 1 : 0) : dayOffset === option.id;
            const disabled = option.id === 0 && todayPassed;
            return (
              <button key={option.id} type="button" disabled={disabled} aria-pressed={selected} onClick={() => setDayOffset(option.id)}
                className={`rounded-full px-3 py-1.5 text-sm font-semibold disabled:opacity-40 ${selected ? "bg-white text-black" : "bg-white/10 hover:bg-white/15"}`}>
                {option.label}
              </button>
            );
          })}
        </div>
        {moment && <p className={`text-xs ${inPast ? "text-red-300" : "text-sub"}`}>{inPast ? "Esa hora de hoy ya pasó." : `Sonará ${describeAlarm(moment, now)}`}</p>}
        <Chips value={music} onChange={setMusic} options={[
          { id: "history", label: "Lo que escuchas a esa hora" },
          { id: "queue", label: "Lo que estoy escuchando" },
          { id: "playlist", label: "Una playlist" },
          { id: "song", label: "Una canción" },
        ]} />
        {music === "playlist" && (
          <PlaylistSelect label="Playlist del despertador" value={playlistId} onChange={setPlaylistId} options={playlistOptions} />
        )}
        {music === "song" && (
          <div className="space-y-2">
            {song ? (
              <p className="flex items-center justify-between gap-2 rounded-xl bg-green/15 px-3 py-2 text-sm">
                <span className="min-w-0 truncate">Sonará primero: <b>{song.title}</b> · {song.artists[0]?.name}</span>
                <button type="button" className="text-xs font-bold text-sub hover:text-white" onClick={() => setSong(null)}>Cambiar</button>
              </p>
            ) : (
              <>
                <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Busca la canción para despertar" aria-label="Canción para despertar"
                  className="w-full rounded-lg bg-white/10 px-3 py-2 text-sm outline-none placeholder:text-white/40" />
                <ul className="divide-y divide-white/5">
                  {(query.trim().length >= 2 ? results : []).map((item) => (
                    <li key={item.key}>
                      <button type="button" onClick={() => { setSong(item); setQuery(""); setResults([]); }}
                        className="flex w-full items-center gap-3 py-2 text-left hover:bg-white/5">
                        <span className="min-w-0 flex-1 truncate text-sm"><b>{item.title}</b> <span className="text-sub">· {item.artists.map((artist) => artist.name).join(", ")}</span></span>
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
        <input value={greeting} onChange={(event) => setGreeting(event.target.value)} maxLength={200} placeholder="Mensaje para Livi (opcional): «Hoy tienes gym»" aria-label="Mensaje para Livi (opcional)"
          className="w-full rounded-lg bg-white/10 px-3 py-2 text-sm outline-none placeholder:text-white/40" />
        <div className="flex flex-wrap gap-2">
          <Primary onClick={() => void save()} busy={busy} disabled={!valid || inPast}>{info?.enabled ? "Guardar cambios" : "Activar"}</Primary>
          {info?.enabled && <Secondary onClick={() => void cancel()}>Desactivar</Secondary>}
          <Secondary onClick={() => void Onda.labAlarm({ action: "test" })}>Probar ahora</Secondary>
        </div>
      </div>
    </Card>
  );
}

/* ------------------------- 5 · audífonos y carro (Android) ------------------------- */

function DevicesCard() {
  const player = usePlayerControls();
  const [state, setState] = useState<{ enabled: boolean; cars: string[]; connected: { name: string; bluetooth: boolean }[]; hasDriveMix: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = () => void Onda.labDevices({}).then(setState).catch(() => undefined);
  useEffect(() => { refresh(); const timer = window.setInterval(refresh, 5_000); return () => window.clearInterval(timer); }, []);
  const setEnabled = async (enabled: boolean) => {
    setBusy(true);
    try {
      const patch: Parameters<typeof Onda.labDevices>[0] = { enabled, backend: getBackendUrl() };
      // El mix para manejar se prepara ahora para que el aviso funcione aunque la app esté cerrada.
      if (enabled && !state?.hasDriveMix) patch.driveTracks = await moodTracks(["música para manejar", "road trip hits", "reggaeton para el carro"], 40);
      setState(await Onda.labDevices(patch));
    } catch {
      player.flash("No se pudo activar el aviso. Revisa la conexión e inténtalo otra vez.");
    } finally { setBusy(false); }
  };
  const toggleCar = async (name: string) => {
    const cars = state?.cars ?? [];
    const next = cars.includes(name) ? cars.filter((car) => car !== name) : [...cars, name];
    setState(await Onda.labDevices({ cars: next }));
    player.flash(next.includes(name) ? `${name} marcado como tu carro.` : `${name} ya no es tu carro.`);
  };
  const refreshMix = async () => {
    setBusy(true);
    try { setState(await Onda.labDevices({ driveTracks: await moodTracks(["música para manejar", "road trip hits", "reggaeton para el carro"], 40), backend: getBackendUrl() })); player.flash("Mix para manejar renovado."); }
    catch { player.flash("No se pudo renovar el mix."); }
    finally { setBusy(false); }
  };
  return (
    <Card icon={<Car className="h-6 w-6" />} tone="bg-lime-500/15 text-lime-300" title="Audífonos y carro"
      description="Al conectar audífonos o el Bluetooth del carro, ONDA te ofrece seguir donde ibas; si es tu carro, también un mix para manejar.">
      <Toggle checked={Boolean(state?.enabled)} onChange={(value) => void setEnabled(value)} label={busy ? "Preparando…" : "Avisarme al conectar"} />
      {state && state.connected.length > 0 && (
        <div className="mt-3">
          <p className="mb-2 text-xs font-bold uppercase tracking-widest text-sub">Conectado ahora</p>
          {state.connected.map((device) => (
            <div key={device.name} className="flex items-center justify-between gap-3 py-1.5 text-sm">
              <span className="truncate">{device.name}</span>
              <Secondary onClick={() => void toggleCar(device.name)}>{state.cars.includes(device.name) ? "Es mi carro ✓" : "Es mi carro"}</Secondary>
            </div>
          ))}
        </div>
      )}
      {state && state.connected.length === 0 && <p className="mt-2 text-xs text-sub">Conecta el Bluetooth del carro una vez para marcarlo aquí.</p>}
      {state?.cars.length ? <p className="mt-2 text-xs text-sub">Carros: {state.cars.join(", ")}</p> : null}
      {state?.enabled && <div className="mt-3"><Secondary onClick={() => void refreshMix()} disabled={busy}>Renovar mix para manejar</Secondary></div>}
    </Card>
  );
}
