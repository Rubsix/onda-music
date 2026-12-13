"use client";

import { ArrowRight, Clock3, Disc3, Dices, Eye, Headphones, Loader2, Mic2, Music2, Play, Radio, Share2, Sparkles, UserRound } from "lucide-react";
import { motion } from "framer-motion";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { usePlayer, usePlayerClock } from "@/hooks/player";
import { useListeningHistory } from "@/lib/listening-history";
import { useTasteProfile } from "@/lib/taste-profile";
import { buildContextDJQueue, CONTEXT_DJ_PRESETS, getContextDJPreset, type ContextDJKey, type ContextDJQueue } from "@/lib/context-dj";
import { sessionHeaders } from "@/lib/api";
import { getBlindDuelClipWindow } from "@/lib/blind-duel";
import { buildListeningStats } from "@/lib/listening-stats";
import { DJ_VOICE_OPTIONS, getSavedDjVoice, setSavedDjVoice, speakLiviSpanish, type DjVoiceId } from "@/components/DjLivi";
import { toast } from "@/lib/toast";
import { artistLine, toTrack, type SearchResults, type SpArtist, type SpPlaylist, type SpTrack, type Track } from "@/lib/types";
import AudioSearchButton from "@/components/AudioSearchButton";
import { Cover } from "@/components/ui";
import { apiFetch } from "@/lib/backend";
import TurnPlaylist from "@/components/TurnPlaylist";
import PlayfulTools from "@/components/PlayfulTools";
import type { CustomPlaylist } from "@/hooks/useLocalPlaylists";

const panel = "rounded-3xl border border-white/10 bg-white/[0.035] p-5 sm:p-6";
const button = "inline-flex items-center justify-center gap-2 rounded-full border border-white/15 px-4 py-2 text-xs font-bold text-white transition-colors hover:border-white/30 hover:bg-white/[0.06] disabled:cursor-not-allowed disabled:opacity-50";

function uniqueTracks(tracks: Track[]): Track[] {
  const seen = new Set<string>();
  return tracks.filter((track) => {
    if (!track?.key || seen.has(track.key)) return false;
    seen.add(track.key);
    return true;
  });
}

function ScrollReveal({ children, delay = 0 }: { children: ReactNode; delay?: number }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 18 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.12 }}
      transition={{ duration: 0.52, delay, ease: "easeOut" }}
    >
      {children}
    </motion.div>
  );
}

function LiveSleeve({ seed, blindDuelActive }: { seed: Track | null; blindDuelActive: boolean }) {
  const player = usePlayer();
  const livePositionMs = usePlayerClock(1000); // tinte decorativo: 1 Hz basta
  const track = blindDuelActive ? null : player.current ?? seed;
  const hue = Math.round((livePositionMs / 1_000 * 5 + 138) % 360);
  const playing = Boolean(player.current && !player.paused);
  return (
    <section
      className={`live-cover relative isolate mb-8 overflow-hidden rounded-[2rem] border border-white/10 p-5 sm:p-7 ${playing ? "live-cover--playing" : ""}`}
      style={{ background: `linear-gradient(125deg, hsl(${hue} 38% 17% / .98), #101412 64%, #090b0a)` }}
    >
      <div
        aria-hidden="true"
        className="live-cover-glow pointer-events-none absolute -right-12 -top-20 h-64 w-64 rounded-full blur-3xl"
        style={{ background: `hsl(${hue} 78% 50% / .22)` }}
      />
      <div className="relative flex flex-col gap-6 sm:flex-row sm:items-center">
        <div className="relative mx-auto h-40 w-40 shrink-0 sm:mx-0 sm:h-48 sm:w-48">
          <div className="live-cover-vinyl absolute inset-0 grid place-items-center rounded-full border border-white/10 bg-black/65 shadow-[0_18px_60px_rgba(0,0,0,0.55)]">
            <span aria-hidden="true" className="live-cover-orbit absolute inset-2 rounded-full border border-white/15" />
            <span aria-hidden="true" className="absolute inset-5 rounded-full border border-dashed border-white/15" />
            <span className="live-cover-art-frame relative h-28 w-28 overflow-hidden rounded-full border-[7px] border-black shadow-[0_0_0_1px_rgba(255,255,255,.2)] sm:h-32 sm:w-32">
              <Cover
                src={track?.image ?? null}
                alt={blindDuelActive ? "Identidad oculta durante el duelo" : track?.title ?? "ONDA"}
                className="live-cover-art-image h-full w-full"
                rounded="rounded-full"
              />
              <span className="absolute inset-[42%] grid place-items-center rounded-full border border-white/20 bg-black/80 text-green-hi">
                <Disc3 className="h-4 w-4" />
              </span>
            </span>
          </div>
          <span className={`absolute -bottom-1 -right-1 grid h-9 w-9 place-items-center rounded-full border-4 border-[#111513] ${playing ? "bg-green text-black" : "bg-white/10 text-white/60"}`}>
            {playing ? <span className="flex h-3 items-end gap-0.5"><i className="h-2 w-0.5 animate-pulse bg-current" /><i className="h-3 w-0.5 animate-pulse [animation-delay:120ms] bg-current" /><i className="h-1.5 w-0.5 animate-pulse [animation-delay:240ms] bg-current" /></span> : <Music2 className="h-4 w-4" />}
          </span>
        </div>
        <div className="min-w-0 flex-1 text-center sm:text-left">
          <p className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-black/25 px-3 py-1 text-[10px] font-extrabold uppercase tracking-[0.2em] text-green-hi">
            <span className={`live-cover-status h-1.5 w-1.5 rounded-full ${playing ? "bg-green-hi" : "bg-white/35"}`} /> ONDA · portada viva
          </p>
          <h2 className="mt-3 text-2xl font-black tracking-tight sm:text-3xl">{blindDuelActive ? "Duelo a ciegas en curso" : track ? track.title : "Tu próxima canción, otra experiencia"}</h2>
          <p className="mt-1 truncate text-sm text-white/60">{blindDuelActive ? "Identidad oculta · compara los fragmentos A y B." : track ? artistLine(track) : "La escena ya está viva; pon música para que siga su pulso."}</p>
          <div className="live-cover-spectrum mx-auto mt-5 flex h-9 max-w-lg items-end justify-center gap-1 sm:mx-0 sm:justify-start" aria-hidden="true">
            {Array.from({ length: 28 }).map((_, index) => {
              const height = 8 + ((index * 13 + 3) % 23);
              return (
                <span
                  key={index}
                  className={`live-cover-spectrum-bar w-1 rounded-full ${playing ? "bg-green-hi/80" : "bg-white/25"}`}
                  style={{ height: `${height}px`, animationDelay: `${-(index % 9) * 0.11}s` }}
                />
              );
            })}
          </div>
          <p className="mt-4 text-[11px] leading-relaxed text-white/45">El vinilo, la luz y el ecualizador se animan incluso en pausa; al reproducir, siguen el pulso de la música.</p>
        </div>
      </div>
    </section>
  );
}

const QUICK_MOODS = [
  { id: "protagonista", label: "Modo protagonista", emoji: "🎬", prompt: "Arma una sesión cinematográfica, épica y emocionante para sentirme protagonista de una película." },
  { id: "energia", label: "Necesito energía", emoji: "⚡", prompt: "Pon canciones enérgicas y motivadoras para levantarme el ánimo y activar el cuerpo." },
  { id: "desconexion", label: "Desconectarme", emoji: "🌿", prompt: "Crea una selección tranquila, cálida y envolvente para desconectarme un rato." },
  { id: "domingo", label: "Domingo existencial", emoji: "🌧️", prompt: "Una mezcla introspectiva y bonita para un domingo existencial, con melancolía pero sin hundirme." },
  { id: "sorpresa", label: "Sorpréndeme", emoji: "🪩", prompt: "Sorpréndeme con música variada que encaje con mis gustos, pero que no sea lo más obvio." },
  { id: "fiesta", label: "Que se arme", emoji: "🎉", prompt: "Sube la energía con canciones bailables y contagiosas para armar la fiesta." },
] as const;

const ARCHETYPES = [
  { id: "refugio", name: "La canción-refugio", emoji: "🫶", description: "Cuando algo te gusta, vuelves a ello. Y está perfecto." },
  { id: "explorador", name: "El explorador", emoji: "🧭", description: "Tu curiosidad musical siempre te lleva a algo nuevo." },
  { id: "nocturno", name: "El noctámbulo", emoji: "🌙", description: "Tus mejores descubrimientos aparecen cuando cae la noche." },
  { id: "coleccionista", name: "El coleccionista", emoji: "💿", description: "Tu biblioteca mental no deja ningún estilo por fuera." },
  { id: "impredecible", name: "El impredecible", emoji: "🎲", description: "Tu próxima canción nunca se puede adivinar." },
] as const;

function subscribeDjVoice(listener: () => void) {
  if (typeof window === "undefined") return () => undefined;
  window.addEventListener("storage", listener);
  window.addEventListener("onda-dj-voice-change", listener);
  return () => {
    window.removeEventListener("storage", listener);
    window.removeEventListener("onda-dj-voice-change", listener);
  };
}

function FunCorner({ tracks }: { tracks: Track[] }) {
  const player = usePlayer();
  const history = useListeningHistory();
  const taste = useTasteProfile();
  const [rolling, setRolling] = useState(false);
  const [moodBusy, setMoodBusy] = useState<string | null>(null);
  const [moodError, setMoodError] = useState("");
  const voice = useSyncExternalStore<DjVoiceId>(subscribeDjVoice, getSavedDjVoice, () => "salome");
  const [voicePreviewing, setVoicePreviewing] = useState(false);
  const [copied, setCopied] = useState(false);
  const operationId = useRef(0);
  const pool = useMemo(() => uniqueTracks(tracks), [tracks]);
  const stats = useMemo(() => buildListeningStats(history), [history]);

  const spinRoulette = () => {
    if (!pool.length || rolling) return;
    setRolling(true);
    window.setTimeout(() => {
      const candidates = pool.filter((track) => track.key !== player.current?.key);
      const source = candidates.length ? candidates : pool;
      const selected = source[Math.floor(Math.random() * source.length)];
      player.play([selected], 0, `onda-roulette:${Date.now()}`);
      player.flash(`🎲 La ruleta eligió ${selected.title}`);
      setRolling(false);
    }, 650);
  };

  const makeMoodMix = async (mood: (typeof QUICK_MOODS)[number]) => {
    setMoodBusy(mood.id);
    setMoodError("");
    try {
      const favoriteTracks = uniqueTracks([...taste.favoriteTracks, ...history.map((entry) => entry.track), ...pool]).slice(0, 24);
      const favoriteArtists = Array.from(new Set([
        ...taste.topArtists.slice(0, 8).map((artist) => artist.name),
        ...history.slice(0, 30).map((entry) => entry.track.artists[0]?.name ?? ""),
      ].filter(Boolean))).slice(0, 10);
      const response = await apiFetch("/api/dj", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...sessionHeaders() },
        body: JSON.stringify({
          prompt: `${mood.prompt} Personaliza según mis gustos. Devuelve una cola variada de canciones para escuchar ahora.`,
          userName: "amigo",
          favoriteArtists,
          favoriteTracks,
        }),
        signal: AbortSignal.timeout(25_000),
      });
      const body = await response.json().catch(() => ({})) as { tracks?: Track[]; error?: string };
      if (!response.ok) throw new Error(body.error ?? `DJ Livi respondió HTTP ${response.status}.`);
      const queue = uniqueTracks(body.tracks ?? []);
      if (!queue.length) throw new Error("No encontramos canciones para ese mood. Prueba con otro.");
      player.play(queue, 0, `onda-mood:${mood.id}:${++operationId.current}`);
      player.flash(`${mood.emoji} Sesión «${mood.label}» lista · ${queue.length} canciones`);
    } catch (reason) {
      setMoodError((reason as Error).message || "No pudimos crear la sesión. Inténtalo de nuevo.");
    } finally {
      setMoodBusy(null);
    }
  };

  const nightRatio = history.length
    ? history.filter((entry) => {
        const hour = new Date(entry.playedAt).getHours();
        return hour >= 21 || hour < 5;
      }).length / history.length
    : 0;
  const repeatRatio = history.length ? (stats.topTracks[0]?.plays ?? 0) / history.length : 0;
  const archetype = history.length < 5
    ? null
    : repeatRatio >= 0.28
      ? ARCHETYPES[0]
      : taste.discoveries.length >= 3
        ? ARCHETYPES[1]
        : nightRatio >= 0.4
          ? ARCHETYPES[2]
          : stats.uniqueArtists >= 15
            ? ARCHETYPES[3]
            : ARCHETYPES[4];
  const topTrack = stats.topTracks[0];
  const summary = `Mi escucha en ONDA: ${history.length} reproducciones, ${stats.uniqueArtists} artistas y ${topTrack ? `mi canción más repetida fue ${topTrack.track.title}` : "muchas canciones por descubrir"}.`;

  const previewVoice = async () => {
    setVoicePreviewing(true);
    try {
      await speakLiviSpanish("¡Ey! Esta es mi vibra de DJ Livi. ¿Qué ponemos a sonar?", true, voice);
    } finally {
      setVoicePreviewing(false);
    }
  };

  const shareSummary = async () => {
    try {
      await navigator.clipboard.writeText(summary);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  const jumpTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "center" });

  return (
    <section data-tour="quick-tools" className={`${panel} mb-8 border-fuchsia-200/15 bg-gradient-to-br from-fuchsia-300/[0.07] via-white/[0.025] to-transparent`}>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-[0.17em] text-fuchsia-200"><Sparkles className="h-4 w-4" /> Juega con tu música</p>
          <h2 className="mt-1 text-xl font-extrabold sm:text-2xl">Un toque y cambia la vibra</h2>
          <p className="mt-2 max-w-2xl text-xs leading-relaxed text-sub">Experiencias rápidas, sesiones por mood y pequeñas sorpresas basadas en tu escucha. Las sesiones se reproducen en ONDA; no modifican tus playlists de Spotify.</p>
        </div>
        <button type="button" onClick={spinRoulette} disabled={!pool.length || rolling} className="inline-flex items-center gap-2 rounded-full bg-fuchsia-200 px-4 py-2.5 text-xs font-extrabold text-[#1a1020] transition-transform hover:scale-[1.03] disabled:opacity-55">
          <Dices className={`h-4 w-4 ${rolling ? "animate-spin" : ""}`} /> {rolling ? "Girando…" : "Ruleta musical"}
        </button>
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
        <article className="rounded-2xl border border-white/[0.08] bg-black/15 p-4">
          <div className="flex items-center gap-2"><span className="grid h-9 w-9 place-items-center rounded-xl bg-fuchsia-200/10 text-fuchsia-100"><Music2 className="h-4 w-4" /></span><div><h3 className="text-xs font-extrabold">¿Qué mood tienes?</h3><p className="text-[10px] text-sub">DJ Livi arma una sesión para este momento.</p></div></div>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {QUICK_MOODS.map((mood) => <button key={mood.id} type="button" onClick={() => void makeMoodMix(mood)} disabled={Boolean(moodBusy)} className="rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-[10px] font-bold text-white/80 transition-colors hover:border-fuchsia-200/40 hover:bg-fuchsia-200/10 disabled:opacity-55">{mood.emoji} {moodBusy === mood.id ? "Creando…" : mood.label}</button>)}
          </div>
          {moodError && <p role="alert" className="mt-2 text-[10px] text-amber-200">{moodError}</p>}
        </article>

        <article className="rounded-2xl border border-white/[0.08] bg-black/15 p-4">
          <div className="flex items-center gap-2"><span className="grid h-9 w-9 place-items-center rounded-xl bg-cyan-200/10 text-cyan-100"><Mic2 className="h-4 w-4" /></span><div><h3 className="text-xs font-extrabold">Elige tu DJ</h3><p className="text-[10px] text-sub">La voz elegida también se usa en DJ Livi.</p></div></div>
          <select aria-label="Voz de DJ Livi" value={voice} onChange={(event) => { setSavedDjVoice(event.target.value as DjVoiceId); window.dispatchEvent(new Event("onda-dj-voice-change")); }} className="mt-3 w-full rounded-xl border border-white/10 bg-[#141815] px-3 py-2 text-xs font-bold text-white outline-none focus:border-cyan-200/40">
            {DJ_VOICE_OPTIONS.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
          </select>
          <button type="button" onClick={() => void previewVoice()} disabled={voicePreviewing} className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-white/10 px-3 py-1.5 text-[10px] font-bold text-white/75 hover:text-white disabled:opacity-50"><Mic2 className="h-3 w-3" />{voicePreviewing ? "Hablando…" : "Escuchar prueba"}</button>
        </article>

        <article className="rounded-2xl border border-white/[0.08] bg-black/15 p-4">
          <div className="flex items-center gap-2"><span className="grid h-9 w-9 place-items-center rounded-xl bg-green/10 text-green-hi"><UserRound className="h-4 w-4" /></span><div><h3 className="text-xs font-extrabold">Tu personaje musical</h3><p className="text-[10px] text-sub">Un retrato local según tu historial de ONDA.</p></div></div>
          {archetype ? <div className="mt-3 flex items-start gap-2"><span className="text-2xl">{archetype.emoji}</span><div><p className="text-sm font-black text-green-hi">{archetype.name}</p><p className="mt-1 text-[10px] leading-relaxed text-white/55">{archetype.description}</p></div></div> : <p className="mt-3 text-[10px] leading-relaxed text-sub">Sigue escuchando: con cinco reproducciones ONDA te asignará un personaje musical.</p>}
          {archetype && <p className="mt-2 text-[9px] text-white/35">Solo usa tu historial guardado en este dispositivo.</p>}
        </article>
      </div>

      <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-[1.2fr_0.8fr]">
        <article className="flex flex-wrap items-center gap-3 rounded-2xl border border-white/[0.08] bg-black/15 p-4">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-amber-200/10 text-amber-100"><Sparkles className="h-4 w-4" /></span>
          <div className="min-w-0 flex-1"><h3 className="text-xs font-extrabold">Tu música últimamente</h3><p className="mt-1 text-[10px] leading-relaxed text-sub">{history.length ? `${history.length} escuchas · ${stats.uniqueArtists} artistas · ${topTrack ? `más repetida: ${topTrack.track.title} (${topTrack.plays}×)` : "sigue explorando"}` : "Tu resumen aparece cuando empieces a escuchar en ONDA."}</p></div>
          {history.length > 0 && <button type="button" onClick={() => void shareSummary()} className="inline-flex items-center gap-1.5 rounded-full border border-white/10 px-3 py-2 text-[10px] font-bold text-white/70 hover:text-white"><Share2 className="h-3.5 w-3.5" />{copied ? "Copiado" : "Compartir texto"}</button>}
        </article>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={() => jumpTo("onda-blind-duel")} className="flex items-center gap-2 rounded-2xl border border-white/[0.08] bg-black/15 p-3 text-left transition-colors hover:bg-white/[0.06]"><Eye className="h-4 w-4 shrink-0 text-fuchsia-200" /><span><span className="block text-[10px] font-extrabold">Modo sorpresa</span><span className="block text-[9px] text-sub">Adivina a ciegas</span></span></button>
          <button type="button" onClick={() => jumpTo("onda-song-routes")} className="flex items-center gap-2 rounded-2xl border border-white/[0.08] bg-black/15 p-3 text-left transition-colors hover:bg-white/[0.06]"><ArrowRight className="h-4 w-4 shrink-0 text-cyan-200" /><span><span className="block text-[10px] font-extrabold">Salta de canción</span><span className="block text-[9px] text-sub">Abre una ruta musical</span></span></button>
        </div>
      </div>
    </section>
  );
}

function ListeningArchive({ onOpenHistory }: { onOpenHistory: () => void }) {
  const player = usePlayer();
  const history = useListeningHistory();
  const latest = useMemo(() => {
    const seen = new Set<string>();
    const unique: typeof history = [];
    for (const entry of history) {
      if (seen.has(entry.track.key)) continue;
      seen.add(entry.track.key);
      unique.push(entry);
      if (unique.length === 5) break;
    }
    return unique;
  }, [history]);
  return (
    <section id="onda-listening-archive" className={`${panel} mb-8`}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-[0.17em] text-green-hi"><Clock3 className="h-4 w-4" /> Arqueología de escucha</p>
          <h2 className="mt-1 text-xl font-extrabold">Tu historial de canciones</h2>
        </div>
        <button type="button" onClick={onOpenHistory} className="inline-flex items-center gap-1.5 text-xs font-bold text-white/65 transition-colors hover:text-white">Abrir archivo <ArrowRight className="h-3.5 w-3.5" /></button>
      </div>
      {latest.length > 0 ? (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-5">
          {latest.map((entry) => (
            <button key={entry.id} type="button" onClick={() => player.play([entry.track], 0, "listening-history")} className="flex min-w-0 items-center gap-3 rounded-2xl bg-black/20 p-2.5 text-left transition-colors hover:bg-white/[0.07]">
              <Cover src={entry.track.image} alt="" className="h-11 w-11 shrink-0" rounded="rounded-lg" />
              <span className="min-w-0 flex-1"><span className="block truncate text-xs font-bold">{entry.track.title}</span><span className="block truncate text-[10px] text-sub">{artistLine(entry.track)}</span><span className="mt-0.5 block text-[9px] text-white/40">{new Intl.DateTimeFormat("es-CO", { dateStyle: "medium" }).format(entry.playedAt)}</span></span>
            </button>
          ))}
        </div>
      ) : (
        <p className="rounded-2xl border border-dashed border-white/10 px-4 py-6 text-center text-xs text-sub">Las canciones que escuches desde ahora quedarán guardadas aquí, solo en este navegador.</p>
      )}
    </section>
  );
}

function ContextDJ() {
  const player = usePlayer();
  const taste = useTasteProfile();
  const history = useListeningHistory();
  const [contextKey, setContextKey] = useState<ContextDJKey>("commute");
  const [minutes, setMinutes] = useState(20);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [lastRun, setLastRun] = useState<{ contextKey: ContextDJKey; minutes: number; queue: ContextDJQueue } | null>(null);
  const preset = getContextDJPreset(contextKey);
  const favoriteTracks = useMemo(
    () => uniqueTracks([...taste.favoriteTracks, ...history.map((entry) => entry.track)]).slice(0, 20),
    [taste.favoriteTracks, history],
  );
  const favoriteArtists = useMemo(() => {
    const names = [
      ...taste.topArtists.slice(0, 5).map((artist) => artist.name),
      ...history.map((entry) => entry.track.artists[0]?.name ?? ""),
    ];
    return Array.from(new Map(names.filter(Boolean).map((name) => [name.normalize("NFD").toLowerCase(), name])).values()).slice(0, 6);
  }, [taste.topArtists, history]);

  const makeContextMix = async () => {
    setBusy(true);
    setError("");
    try {
      let assignedMinutes = 0;
      const phaseTrackLists = await Promise.all(preset.phases.map(async (phase, index) => {
        const phaseMinutes = index === preset.phases.length - 1
          ? Math.max(1, minutes - assignedMinutes)
          : Math.max(1, Math.round(minutes * phase.weight));
        assignedMinutes += phaseMinutes;
        const response = await apiFetch("/api/dj", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...sessionHeaders() },
          body: JSON.stringify({
            prompt: `Pon música ${preset.djPrompt}. Elige canciones para la fase «${phase.label}»: ${phase.prompt} (${phaseMinutes} minutos) de una sesión de ${minutes} minutos. Mantén variedad y respeta el contexto.`,
            userName: "amigo",
            favoriteArtists,
            favoriteTracks,
          }),
          signal: AbortSignal.timeout(25_000),
        });
        const body = await response.json().catch(() => ({})) as { tracks?: Track[]; error?: string };
        if (!response.ok) throw new Error(body.error ?? `DJ Livi respondió HTTP ${response.status}.`);
        return body.tracks ?? [];
      }));

      const queue = buildContextDJQueue(preset, phaseTrackLists, minutes);
      if (!queue.tracks.length) throw new Error("No llegaron canciones para construir esta cola. Prueba otro contexto o duración.");
      setLastRun({ contextKey, minutes, queue });
      player.play(queue.tracks, 0, `context-dj:${contextKey}:${Date.now()}`);
      player.flash(`🎧 DJ por contexto · ${queue.tracks.length} canciones para ${preset.label.toLowerCase()}`);
    } catch (reason) {
      setError((reason as Error).message || "No pudimos crear la cola contextual.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className={`${panel} mb-8 border-cyan-100/15 bg-gradient-to-br from-cyan-200/[0.055] via-white/[0.025] to-transparent`}>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.1fr)_minmax(270px,0.9fr)] lg:items-center">
        <div>
          <p className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-[0.17em] text-cyan-200"><Radio className="h-4 w-4" /> DJ por contexto</p>
          <h2 className="mt-1 text-xl font-extrabold sm:text-2xl">¿Qué pide tu momento?</h2>
          <p className="mt-2 max-w-xl text-xs leading-relaxed text-sub">Elige un plan y una duración. DJ Livi arma una cola en ONDA con entrada, desarrollo y cierre, usando también tus señales de gusto.</p>

          <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {CONTEXT_DJ_PRESETS.map((option) => {
              const selected = contextKey === option.key;
              return (
                <button key={option.key} type="button" onClick={() => setContextKey(option.key)} aria-pressed={selected} className={`flex min-w-0 items-start gap-2.5 rounded-2xl border p-3 text-left transition-all ${selected ? "border-cyan-100/45 bg-cyan-100/[0.09] shadow-[0_8px_28px_rgba(34,211,238,0.08)]" : "border-white/[0.07] bg-black/15 hover:border-white/20 hover:bg-white/[0.04]"}`}>
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-white/[0.07] text-lg">{option.emoji}</span>
                  <span className="min-w-0"><span className={`block text-xs font-extrabold ${selected ? "text-cyan-50" : "text-white/85"}`}>{option.label}</span><span className="mt-1 block text-[10px] leading-relaxed text-sub">{option.description}</span></span>
                </button>
              );
            })}
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            {[12, 20, 30, 45].map((value) => <button key={value} type="button" onClick={() => setMinutes(value)} aria-pressed={minutes === value} className={`rounded-full border px-3.5 py-2 text-xs font-bold transition-colors ${minutes === value ? "border-green bg-green text-black" : "border-white/15 text-white/70 hover:text-white"}`}>{value} min</button>)}
          </div>
          <button type="button" onClick={() => void makeContextMix()} disabled={busy} className="mt-4 inline-flex items-center gap-2 rounded-full bg-white px-4 py-2.5 text-xs font-extrabold text-black transition-transform hover:scale-[1.03] disabled:opacity-60">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}{busy ? "DJ Livi está eligiendo…" : "Crear cola en ONDA"}
          </button>
          {error && <p role="alert" className="mt-3 text-xs text-amber-200">{error}</p>}
          {lastRun?.contextKey === contextKey && <p className="mt-2 text-[10px] text-white/45">Última cola: {lastRun.queue.tracks.length} canciones · objetivo {lastRun.minutes} min · sin crear playlists de Spotify.</p>}
        </div>

        <div className="rounded-3xl border border-white/[0.08] bg-black/15 p-4 sm:p-5">
          <div className="mb-3 flex items-center gap-2"><span className="grid h-9 w-9 place-items-center rounded-xl bg-cyan-100/10 text-lg">{preset.emoji}</span><div><p className="text-xs font-extrabold">{preset.label}</p><p className="text-[10px] text-sub">Por qué la cola tiene este ritmo</p></div></div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3">
            {preset.phases.map((phase, index) => {
              const selectedPhase = lastRun?.contextKey === contextKey ? lastRun.queue.phases[index] : null;
              return <article key={phase.key} className={`rounded-2xl border border-white/[0.07] px-3 py-3 ${index === 1 ? "bg-green/[0.08]" : "bg-white/[0.02]"}`}><span className="mb-2 block h-1 rounded-full bg-gradient-to-r from-green/30 via-green-hi to-cyan-200/65" style={{ opacity: index === 1 ? 1 : 0.55 }} /><div className="flex items-center justify-between gap-2"><span className="text-[11px] font-extrabold">{phase.label}</span>{selectedPhase && <span className="text-[9px] font-bold text-cyan-100/70">{selectedPhase.tracks.length} temas</span>}</div><p className="mt-1.5 text-[10px] leading-relaxed text-sub">{phase.reason}</p></article>;
            })}
          </div>
          {lastRun?.contextKey === contextKey && <p role="status" className="mt-3 rounded-xl border border-cyan-100/10 bg-cyan-100/[0.04] px-3 py-2 text-[10px] leading-relaxed text-cyan-50/70">Cola de {lastRun.queue.tracks.length} canciones lista en ONDA. La secuencia se reproduce aquí; no se crea ni modifica ninguna playlist de Spotify.</p>}
        </div>
      </div>
    </section>
  );
}

type BlindDuelClip = {
  label: "A" | "B";
  trackKey: string;
  startMs: number;
  endMs: number;
  started: boolean;
  finished: boolean;
  awaitingPause: boolean;
};

function pickDuelPair(tracks: Track[], round: number): [Track | null, Track | null] {
  const pool = uniqueTracks(tracks);
  if (pool.length < 2) return [pool[0] ?? null, null];
  const offset = (round * 2) % pool.length;
  return [pool[offset], pool[(offset + Math.max(1, Math.floor(pool.length / 2))) % pool.length]];
}

function BlindDuel({ tracks }: { tracks: Track[] }) {
  const player = usePlayer();
  const { current, contextId, paused, seek, toggle } = player;
  const positionMs = usePlayerClock(); // el recorte A/B necesita precisión de ~250 ms
  const clipRef = useRef<BlindDuelClip | null>(null);
  const [clipAttempt, setClipAttempt] = useState(0);
  const [round, setRound] = useState(0);
  const [pair, setPair] = useState<[Track | null, Track | null]>(() => pickDuelPair(tracks, 0));
  const [winner, setWinner] = useState<"A" | "B" | null>(null);
  const [a, b] = pair[1] ? pair : pickDuelPair(tracks, round);

  useEffect(() => {
    const clip = clipRef.current;
    if (!clip || contextId !== `home-blind-duel:${clip.label}` || current?.key !== clip.trackKey) return;
    if (clip.finished) {
      if (clip.awaitingPause) {
        if (paused) clip.awaitingPause = false;
        return;
      }
      if (!paused) {
        clip.finished = false;
        clip.started = false;
        seek(clip.startMs);
      }
      return;
    }
    if (paused) return;
    if (!clip.started) {
      clip.started = true;
      seek(clip.startMs);
      return;
    }
    if (positionMs < clip.startMs - 300) {
      seek(clip.startMs);
      return;
    }
    if (positionMs >= clip.endMs) {
      clip.finished = true;
      clip.awaitingPause = true;
      toggle();
    }
  }, [clipAttempt, contextId, current?.key, paused, positionMs, seek, toggle]);

  const playCandidate = (label: "A" | "B", track: Track) => {
    setPair([a, b]);
    const { startMs, endMs } = getBlindDuelClipWindow(track.key, round, label, track.durationMs);
    clipRef.current = {
      label,
      trackKey: track.key,
      startMs,
      endMs,
      started: false,
      finished: false,
      awaitingPause: false,
    };
    setClipAttempt((attempt) => attempt + 1);
    player.play([track], 0, `home-blind-duel:${label}`);
  };
  const chooseWinner = (label: "A" | "B") => {
    setPair([a, b]);
    setWinner(label);
  };
  const startNextDuel = () => {
    if (!paused && contextId?.startsWith("home-blind-duel:")) toggle();
    clipRef.current = null;
    setClipAttempt((attempt) => attempt + 1);
    const nextRound = round + 1;
    setWinner(null);
    setRound(nextRound);
    setPair(pickDuelPair(tracks, nextRound));
  };

  return (
    <section id="onda-blind-duel" className={`${panel} mb-8`}>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-[0.17em] text-fuchsia-200"><Headphones className="h-4 w-4" /> Duelo a ciegas</p>
          <h2 className="mt-1 text-xl font-extrabold">¿Cuál te gana sin saber quién es?</h2>
          <p className="mt-2 max-w-xl text-xs leading-relaxed text-sub">Compara fragmentos aleatorios de 12 segundos. El reproductor oculta canción, artista y portada hasta que votes.</p>
        </div>
        {winner && <button type="button" onClick={startNextDuel} className="text-xs font-bold text-green-hi hover:text-white">Siguiente duelo →</button>}
      </div>
      {a && b ? (
        <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
          {([["A", a], ["B", b]] as const).map(([label, track]) => (
            <div key={label} className={`min-w-0 rounded-2xl border p-4 transition-colors ${winner === label ? "border-green/50 bg-green/10" : "border-white/10 bg-black/15"}`}>
              <div className="flex items-center gap-3">
                <span className="grid h-12 w-12 place-items-center rounded-xl bg-white/10 text-lg font-black">{label}</span>
                <div className="min-w-0 flex-1"><p className="text-sm font-extrabold">Pista {label}</p><p className="text-[11px] text-sub">{player.contextId === `home-blind-duel:${label}` && player.current?.key === track.key ? (player.paused ? "En pausa · fragmento de 12 s" : "Fragmento de 12 s sonando") : "Identidad oculta"}</p></div>
                <button type="button" onClick={() => playCandidate(label, track)} aria-label={`Escuchar fragmento de la pista ${label}`} className="grid h-10 w-10 place-items-center rounded-full bg-green text-black transition-transform hover:scale-105"><Play className="h-4 w-4 fill-current" /></button>
              </div>
              {winner === label && <p className="mt-3 border-t border-white/10 pt-3 text-xs font-bold">{track.title} · {artistLine(track)}</p>}
              {!winner && <button type="button" onClick={() => chooseWinner(label)} className="mt-4 w-full rounded-full border border-white/15 py-2 text-xs font-bold transition-colors hover:border-green/50 hover:text-green-hi">Me quedo con {label}</button>}
            </div>
          ))}
        </div>
      ) : (
        <div className="mt-4 rounded-2xl border border-dashed border-white/10 px-4 py-6 text-center text-xs text-sub">
          <p>Cuando tengas al menos dos canciones en tu historial o recomendaciones, podrás enfrentarlas aquí.</p>
          {uniqueTracks(tracks).length > 1 && <button type="button" onClick={() => setPair(pickDuelPair(tracks, round))} className="mt-3 font-bold text-green-hi hover:text-white">Cargar candidatas</button>}
        </div>
      )}
    </section>
  );
}

function SongRoutes({ seed, history }: { seed: Track | null; history: ReturnType<typeof useListeningHistory> }) {
  const player = usePlayer();
  const [routeMode, setRouteMode] = useState<"near" | "unexpected" | "influence" | "version" | "archive">("near");
  const [relatedArtists, setRelatedArtists] = useState<SpArtist[]>([]);
  const [routeTracks, setRouteTracks] = useState<Track[]>([]);
  const [sourceArtist, setSourceArtist] = useState("");
  const [versionType, setVersionType] = useState("live");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const archive = history.filter((entry) => entry.track.key !== seed?.key).slice(0, 6);
  const seedArtist = seed?.artists[0];

  const findRelated = async () => {
    if (!seedArtist?.id) {
      setError("Esta canción no tiene un artista de Spotify vinculado para trazar relaciones.");
      return;
    }
    setBusy(true); setError(""); setRouteTracks([]); setSourceArtist("");
    try {
      const data = await apiFetch(`/api/spotify/artists/${encodeURIComponent(seedArtist.id)}/related-artists`, { headers: sessionHeaders(), cache: "no-store" });
      const body = await data.json().catch(() => ({})) as { artists?: SpArtist[]; error?: { message?: string } };
      if (!data.ok) throw new Error(body.error?.message ?? `Error ${data.status}`);
      setRelatedArtists((body.artists ?? []).slice(0, 8));
      if (!body.artists?.length) setError("Spotify no devolvió artistas relacionados para este punto de partida.");
    } catch (reason) {
      setError((reason as Error).message || "No pudimos abrir la ruta musical.");
    } finally { setBusy(false); }
  };

  const followArtist = async (artist: SpArtist) => {
    setBusy(true); setError(""); setSourceArtist(artist.name);
    try {
      const data = await apiFetch(`/api/spotify/artists/${encodeURIComponent(artist.id)}/top-tracks`, { headers: sessionHeaders(), cache: "no-store" });
      const body = await data.json().catch(() => ({})) as { tracks?: SpTrack[]; error?: { message?: string } };
      if (!data.ok) throw new Error(body.error?.message ?? `Error ${data.status}`);
      setRouteTracks((body.tracks ?? []).slice(0, 8).map((track) => toTrack(track)));
      if (!body.tracks?.length) setError(`No encontramos canciones principales de ${artist.name}.`);
    } catch (reason) {
      setError((reason as Error).message || "No pudimos seguir esa ruta.");
    } finally { setBusy(false); }
  };

  const findVersion = async (kind: string) => {
    if (!seed) return;
    setVersionType(kind); setBusy(true); setError(""); setRouteTracks([]); setSourceArtist("");
    try {
      const query = encodeURIComponent(`${seed.title} ${seedArtist?.name ?? ""} ${kind}`);
      const data = await apiFetch(`/api/spotify/search?q=${query}&type=track&limit=20&market=from_token`, { headers: sessionHeaders(), cache: "no-store" });
      const body = await data.json().catch(() => ({})) as SearchResults & { error?: { message?: string } };
      if (!data.ok) throw new Error(body.error?.message ?? `Error ${data.status}`);
      const matches = (body.tracks?.items ?? []).map((track) => toTrack(track)).filter((track) => track.key !== seed.key);
      setRouteTracks(matches.slice(0, 8));
      if (!matches.length) setError(`No encontramos una versión ${kind} en la búsqueda actual.`);
    } catch (reason) {
      setError((reason as Error).message || "No pudimos buscar otra versión.");
    } finally { setBusy(false); }
  };

  const findViaDj = async (path: "unexpected" | "influence") => {
    if (!seed) return;
    setRouteMode(path);
    setBusy(true); setError(""); setRouteTracks([]); setSourceArtist("");
    const prompt = path === "unexpected"
      ? `Descubrimiento inesperado tomando como referencia "${seed.title}" de ${seedArtist?.name ?? "este artista"}; busca estilos y artistas alejados.`
      : `Explora artistas y sonidos que inspiraron a ${seedArtist?.name ?? "este artista"}, tomando "${seed.title}" como referencia.`;
    try {
      const response = await apiFetch("/api/dj", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...sessionHeaders() },
        body: JSON.stringify({
          prompt,
          discoveryMode: path,
          userName: "amigo",
          currentTrack: { spotifyId: seed.spotifyId, title: seed.title, artist: seedArtist?.name },
          favoriteTracks: [seed],
        }),
        signal: AbortSignal.timeout(25_000),
      });
      const body = await response.json().catch(() => ({})) as { tracks?: Track[]; error?: string };
      if (!response.ok) throw new Error(body.error ?? `DJ Livi respondió HTTP ${response.status}.`);
      const matches = uniqueTracks((body.tracks ?? []).filter((track) => track.key !== seed.key && !track.artists.some((artist) => artist.name.toLowerCase() === (seedArtist?.name ?? "").toLowerCase())));
      setRouteTracks(matches.slice(0, 8));
      if (!matches.length) setError(path === "unexpected" ? "No llegó una sugerencia inesperada para esta canción." : "No encontramos una influencia musical que podamos reproducir.");
    } catch (reason) {
      setError((reason as Error).message || "No pudimos abrir este camino de descubrimiento.");
    } finally { setBusy(false); }
  };

  const showTrackRows = routeTracks.length > 0;
  return (
    <section id="onda-song-routes" className={`${panel} mb-8`}>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-[0.17em] text-violet-200"><Sparkles className="h-4 w-4" /> Rutas de sonido</p>
          <h2 className="mt-1 text-xl font-extrabold">Una canción. Tres caminos de descubrimiento.</h2>
          <p className="mt-2 text-xs leading-relaxed text-sub">{seed ? <>Punto de partida: <b className="text-white">{seed.title}</b> · {seedArtist?.name ?? "artista desconocido"}</> : "Pon una canción para abrir tres caminos de descubrimiento."}</p>
        </div>
        {busy && <Loader2 className="h-5 w-5 animate-spin text-green-hi" />}
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={!seed || busy} onClick={() => { setRouteMode("near"); void findRelated(); }} className={`${button} ${routeMode === "near" ? "border-green/40 bg-green/10 text-green-hi" : ""}`}>Parecida</button>
        <button type="button" disabled={!seed || busy} onClick={() => void findViaDj("unexpected")} className={`${button} ${routeMode === "unexpected" ? "border-green/40 bg-green/10 text-green-hi" : ""}`}>Inesperada</button>
        <button type="button" disabled={!seed || busy} onClick={() => void findViaDj("influence")} className={`${button} ${routeMode === "influence" ? "border-green/40 bg-green/10 text-green-hi" : ""}`}>Influencias</button>
        <button type="button" disabled={!seed || busy} onClick={() => { setRouteMode("version"); void findVersion(versionType); }} className={`${button} ${routeMode === "version" ? "border-green/40 bg-green/10 text-green-hi" : ""}`}>Versiones</button>
        <button type="button" disabled={!seed} onClick={() => { setRouteMode("archive"); setError(""); }} className={`${button} ${routeMode === "archive" ? "border-green/40 bg-green/10 text-green-hi" : ""}`}>Tu archivo</button>
      </div>
      {routeMode === "version" && (
        <div className="mt-3 flex flex-wrap gap-2">
          {["live", "acoustic", "cover", "remix"].map((kind) => <button key={kind} type="button" disabled={busy} onClick={() => void findVersion(kind)} className={`rounded-full px-3 py-1.5 text-[11px] font-bold capitalize ${versionType === kind ? "bg-white text-black" : "bg-white/10 text-white/70 hover:text-white"}`}>{kind === "live" ? "En vivo" : kind === "acoustic" ? "Acústica" : kind === "cover" ? "Cover" : "Remix"}</button>)}
        </div>
      )}
      {routeMode === "near" && relatedArtists.length > 0 && (
        <div className="mt-4 flex flex-wrap gap-2">
          {relatedArtists.map((artist) => <button key={artist.id} type="button" disabled={busy} onClick={() => void followArtist(artist)} className={`rounded-full border px-3 py-1.5 text-xs font-bold transition-colors ${sourceArtist === artist.name ? "border-green/40 bg-green/10 text-green-hi" : "border-white/10 bg-black/15 text-white/70 hover:text-white"}`}>{artist.name}</button>)}
        </div>
      )}
      {routeMode === "archive" && (
        <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {archive.map((entry) => <button key={entry.id} type="button" onClick={() => player.play([entry.track], 0, "listening-history-archive")} className="flex min-w-0 items-center gap-3 rounded-xl bg-black/20 p-2 text-left hover:bg-white/[0.07]"><Cover src={entry.track.image} alt="" className="h-10 w-10 shrink-0" rounded="rounded-md" /><span className="min-w-0 flex-1"><span className="block truncate text-xs font-bold">{entry.track.title}</span><span className="block truncate text-[10px] text-sub">{artistLine(entry.track)}</span></span><span className="text-[10px] text-white/40">{new Intl.DateTimeFormat("es-CO", { month: "short", day: "numeric" }).format(entry.playedAt)}</span></button>)}
          {archive.length === 0 && <p className="text-xs text-sub">Todavía falta archivo suficiente para encontrar un salto temporal.</p>}
        </div>
      )}
      {showTrackRows && routeMode !== "archive" && (
        <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {routeTracks.map((track) => <button key={track.key} type="button" onClick={() => player.play([track], 0, "song-route")} className="flex min-w-0 items-center gap-3 rounded-xl bg-black/20 p-2.5 text-left transition-colors hover:bg-white/[0.07]"><Cover src={track.image} alt="" className="h-11 w-11 shrink-0" rounded="rounded-lg" /><span className="min-w-0 flex-1"><span className="block truncate text-xs font-bold">{track.title}</span><span className="block truncate text-[10px] text-sub">{artistLine(track)}</span></span><Play className="h-4 w-4 shrink-0 text-green-hi" /></button>)}
        </div>
      )}
      {error && <p role="status" className="mt-3 text-xs leading-relaxed text-amber-200">{error}</p>}
    </section>
  );
}


export default function HomeExperiences({ seedTracks, onRecognized, onOpenHistory, spotifyPlaylists, localPlaylists }: { seedTracks: Track[]; onRecognized: (query: string) => void; onOpenHistory: () => void; spotifyPlaylists: SpPlaylist[]; localPlaylists: CustomPlaylist[] }) {
  const player = usePlayer();
  const blindDuelActive = player.contextId?.startsWith("home-blind-duel:") ?? false;
  const currentTrack = blindDuelActive ? null : player.current;
  const history = useListeningHistory();
  const seeds = useMemo(() => uniqueTracks([...(currentTrack ? [currentTrack] : []), ...history.map((entry) => entry.track), ...seedTracks]), [currentTrack, history, seedTracks]);
  const seed = blindDuelActive ? null : seeds[0] ?? null;
  return (
    <HomeExperienceContent
      seed={seed}
      seeds={seeds}
      history={history}
      blindDuelActive={blindDuelActive}
      onRecognized={onRecognized}
      onOpenHistory={onOpenHistory}
      spotifyPlaylists={spotifyPlaylists}
      localPlaylists={localPlaylists}
    />
  );
}

function HomeExperienceContent({
  seed,
  seeds,
  history,
  blindDuelActive,
  onRecognized,
  onOpenHistory,
  spotifyPlaylists,
  localPlaylists,
}: {
  seed: Track | null;
  seeds: Track[];
  history: ReturnType<typeof useListeningHistory>;
  blindDuelActive: boolean;
  onRecognized: (query: string) => void;
  onOpenHistory: () => void;
  spotifyPlaylists: SpPlaylist[];
  localPlaylists: CustomPlaylist[];
}) {
  return (
    <div className="mt-6" data-tour="home-discover">
      <ScrollReveal><LiveSleeve seed={seed} blindDuelActive={blindDuelActive} /></ScrollReveal>
      <ScrollReveal delay={0.02}><FunCorner tracks={seeds} /></ScrollReveal>
      <ScrollReveal delay={0.03}><PlayfulTools tracks={seeds} spotifyPlaylists={spotifyPlaylists} localPlaylists={localPlaylists} /></ScrollReveal>
      <ScrollReveal delay={0.04}>
        <div className="mb-8 flex flex-col gap-4 rounded-3xl border border-white/10 bg-gradient-to-r from-green/[0.10] via-white/[0.035] to-transparent p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
          <div className="flex items-center gap-3">
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-green/15 text-green-hi"><Music2 className="h-5 w-5" /></span>
            <div><p className="text-sm font-extrabold">¿Qué canción está sonando por ahí?</p><p className="mt-1 text-xs text-sub">Reconócela con el micrófono y llévala directo a ONDA.</p></div>
          </div>
          <AudioSearchButton onRecognized={onRecognized} />
        </div>
      </ScrollReveal>
      <ScrollReveal delay={0.02}><ListeningArchive onOpenHistory={onOpenHistory} /></ScrollReveal>
      <ScrollReveal><SongRoutes key={seed?.key ?? "empty"} seed={seed} history={history} /></ScrollReveal>
      <ScrollReveal delay={0.03}><ContextDJ /></ScrollReveal>
      <ScrollReveal><TurnPlaylist seed={seed} /></ScrollReveal>
      <ScrollReveal delay={0.02}><BlindDuel tracks={seeds.slice(0, 24)} /></ScrollReveal>
    </div>
  );
}
