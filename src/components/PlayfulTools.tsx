"use client";

import { cardFont, drawBrand, loadCover, wrapText } from "@/lib/share-card";
import { canvasToPng, savePngImage } from "@/lib/share-image";
import { Activity, ArrowLeft, CalendarClock, Clipboard, Disc3, Loader2, Music2, RefreshCw, Sparkles, ThumbsUp, Ticket, Trophy, Users } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { usePlayer } from "@/hooks/player";
import type { CustomPlaylist } from "@/hooks/useLocalPlaylists";
import { sp, spAllFast } from "@/lib/api";
import { fetchSmartRecommendations } from "@/lib/shuffle-modes";
import { useListeningHistory } from "@/lib/listening-history";
import { chooseLyricsClue, isLyricsGuessCorrect } from "@/lib/lyrics-guess";
import { compareTasteProfiles, decodeTasteMatchCode, encodeTasteMatchCode, type TasteMatchProfile, type TasteMatchResult } from "@/lib/taste-match";
import { recordRecommendationFeedback, useTasteProfile } from "@/lib/taste-profile";
import { artistLine, toTrack, type SpArtist, type SpPlaylist, type SpTrack, type Track } from "@/lib/types";
import { Cover } from "@/components/ui";
import { toast } from "@/lib/toast";

const shell = "rounded-3xl border border-white/10 bg-white/[0.035] p-4 sm:p-5";
const smallButton = "inline-flex items-center justify-center gap-1.5 rounded-full border border-white/15 px-3 py-2 text-[11px] font-bold text-white/80 transition-colors hover:border-white/30 hover:bg-white/[0.06] disabled:cursor-not-allowed disabled:opacity-50";

type FeatureTab = "swipe" | "match" | "memory" | "doctor" | "forgotten" | "festival" | "lyrics" | "time-travel";

function uniqueTracks(tracks: Track[]): Track[] {
  const seen = new Set<string>();
  return tracks.filter((track) => Boolean(track?.key) && !seen.has(track.key) && Boolean(seen.add(track.key)));
}

function useCurrentTimestamp(): number {
  const [now, setNow] = useState(0);
  useEffect(() => {
    const timer = window.setTimeout(() => setNow(Date.now()), 0);
    return () => window.clearTimeout(timer);
  }, []);
  return now;
}

export default function PlayfulTools({
  tracks,
  spotifyPlaylists,
  localPlaylists,
}: {
  tracks: Track[];
  spotifyPlaylists: SpPlaylist[];
  localPlaylists: CustomPlaylist[];
}) {
  const [tab, setTab] = useState<FeatureTab>("swipe");
  const options: { id: FeatureTab; title: string; description: string }[] = [
    { id: "swipe", title: "Descubre", description: "Desliza canciones nuevas" },
    { id: "match", title: "Match", description: "Compara gustos con alguien" },
    { id: "memory", title: "Memoria", description: "Empareja portada y canción" },
    { id: "doctor", title: "Playlist doctor", description: "Analiza y crea una portada" },
    { id: "forgotten", title: "Olvidadas", description: "Rescata viejas favoritas" },
    { id: "festival", title: "Festival", description: "Arma tu propio cartel" },
    { id: "lyrics", title: "Adivina", description: "Descifra la canción por la letra" },
    { id: "time-travel", title: "Máquina del tiempo", description: "Vuelve a una sesión antigua" },
  ];


  return (
    <section id="onda-playful-tools" data-tour="playful-tools" className="mb-8 rounded-3xl border border-white/10 bg-gradient-to-br from-cyan-300/[0.055] via-white/[0.025] to-fuchsia-300/[0.045] p-4 sm:p-6">
      <div className="mb-4">
        <p className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-[0.17em] text-cyan-100"><Sparkles className="h-4 w-4" /> Más para jugar con música</p>
        <h2 className="mt-1 text-xl font-extrabold">Descubre, compara y juega</h2>
      </div>
      <div role="tablist" aria-label="Experiencias musicales" className="mb-4 flex gap-2 overflow-x-auto pb-1">
        {options.map((option) => <button key={option.id} type="button" role="tab" aria-selected={tab === option.id} onClick={() => setTab(option.id)} className={`shrink-0 rounded-2xl border px-3 py-2 text-left transition-colors ${tab === option.id ? "border-cyan-100/35 bg-cyan-100/[0.09]" : "border-white/[0.07] bg-black/15 hover:bg-white/[0.05]"}`}><span className="block text-xs font-extrabold">{option.title}</span><span className="mt-0.5 block text-[11px] text-sub">{option.description}</span></button>)}
      </div>
      {tab === "swipe" && <SwipeDiscovery tracks={tracks} />}
      {tab === "match" && <TasteMatch />}
      {tab === "memory" && <CoverMemory tracks={tracks} />}
      {tab === "doctor" && <PlaylistDoctor spotifyPlaylists={spotifyPlaylists} localPlaylists={localPlaylists} />}
      {tab === "forgotten" && <ForgottenSongs />}
      {tab === "festival" && <PersonalFestival tracks={tracks} />}
      {tab === "lyrics" && <LyricsGuess tracks={tracks} />}
      {tab === "time-travel" && <ListeningTimeTravel />}
    </section>
  );
}

function SwipeDiscovery({ tracks }: { tracks: Track[] }) {
  const player = usePlayer();
  const taste = useTasteProfile();
  const [batch, setBatch] = useState<Track[]>([]);
  const [index, setIndex] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [offset, setOffset] = useState(0);
  const pointerStart = useRef<number | null>(null);
  const candidates = uniqueTracks(tracks);
  const current = batch[index] ?? null;

  const loadBatch = async () => {
    setLoading(true);
    setError("");
    setIndex(0);
    try {
      const alreadyRecommended = candidates.filter((track) => track.isRecommended);
      const recommendations = alreadyRecommended.length >= 4
        ? alreadyRecommended
        : await fetchSmartRecommendations(candidates, 12, taste.topArtists.slice(0, 8).map((artist) => artist.name));
      const fresh = uniqueTracks(recommendations).filter((track) => !batch.some((old) => old.key === track.key));
      if (!fresh.length) throw new Error("No llegaron canciones nuevas esta vez. Prueba de nuevo más tarde.");
      setBatch(fresh);
    } catch (reason) {
      setError((reason as Error).message || "No pudimos cargar descubrimientos.");
    } finally {
      setLoading(false);
      setOffset(0);
    }
  };

  const vote = (direction: "more" | "less") => {
    if (!current) return;
    recordRecommendationFeedback(current, direction);
    if (direction === "more") {
      player.addToQueue(current);
      toast(`Añadida a la cola: ${current.title}`);
    }
    setOffset(0);
    setIndex((previous) => previous + 1);
  };

  const finishSwipe = (event: React.PointerEvent<HTMLDivElement>) => {
    if (pointerStart.current === null) return;
    const delta = event.clientX - pointerStart.current;
    pointerStart.current = null;
    setOffset(0);
    if (delta > 75) vote("more");
    else if (delta < -75) vote("less");
  };

  return (
    <div className={`${shell} border-cyan-100/10`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h3 className="text-sm font-extrabold">Una canción a la vez</h3><p className="mt-1 text-[11px] text-sub">Derecha: me interesa y va a la cola. Izquierda: no es para mí. También puedes usar los botones.</p></div>
        <button type="button" onClick={() => void loadBatch()} disabled={loading || candidates.length === 0} className={smallButton}>{loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}{batch.length ? "Otra tanda" : "Cargar descubrimientos"}</button>
      </div>
      {current ? (
        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-[180px_1fr] md:items-center">
          <div
            role="group"
            aria-label="Desliza a la derecha si te interesa o a la izquierda para pasar"
            onPointerDown={(event) => { pointerStart.current = event.clientX; event.currentTarget.setPointerCapture(event.pointerId); }}
            onPointerMove={(event) => { if (pointerStart.current !== null) setOffset(event.clientX - pointerStart.current); }}
            onPointerUp={finishSwipe}
            onPointerCancel={() => { pointerStart.current = null; setOffset(0); }}
            style={{ transform: `translateX(${Math.max(-100, Math.min(100, offset))}px) rotate(${Math.max(-8, Math.min(8, offset / 12))}deg)`, touchAction: "pan-y" }}
            className="mx-auto w-40 cursor-grab select-none transition-transform active:cursor-grabbing md:w-44"
          >
            <Cover src={current.image} alt={current.title} className="aspect-square w-full shadow-xl" rounded="rounded-2xl" size={640} />
            <p className="mt-2 text-center text-[11px] font-bold text-white/50">{index + 1} / {batch.length}</p>
          </div>
          <div className="min-w-0">
            <p className="text-lg font-extrabold">{current.title}</p><p className="mt-1 text-sm text-sub">{artistLine(current)}</p>
            <p className="mt-3 rounded-xl border border-cyan-100/10 bg-cyan-100/[0.04] px-3 py-2 text-[11px] leading-relaxed text-cyan-50/75">La selección aprende de tus respuestas. Si te interesa, se guarda como señal en tu perfil local y se añade a la cola de ONDA; no publica nada en Spotify.</p>
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" onClick={() => vote("less")} className={smallButton}><ArrowLeft className="h-3.5 w-3.5" /> Pasar</button>
              <button type="button" onClick={() => vote("more")} className="inline-flex items-center justify-center gap-1.5 rounded-full bg-green px-3 py-2 text-[11px] font-extrabold text-black"><ThumbsUp className="h-3.5 w-3.5" /> Me interesa</button>
              {current.spotifyId && <button type="button" onClick={() => player.play([current], 0, "swipe-discovery-preview")} className={smallButton}><Disc3 className="h-3.5 w-3.5" /> Escuchar</button>}
            </div>
          </div>
        </div>
      ) : (
        <div className="mt-4 rounded-2xl border border-dashed border-white/10 px-4 py-7 text-center">
          <p className="text-xs text-sub">{batch.length && index >= batch.length ? "¡Terminaste la tanda! Carga otra para seguir explorando." : "Carga una tanda personalizada y descubre canciones sin salir de ONDA."}</p>
          {error && <p role="alert" className="mt-2 text-xs text-amber-200">{error}</p>}
          {!loading && <button type="button" onClick={() => void loadBatch()} disabled={candidates.length === 0} className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-cyan-100 px-4 py-2 text-xs font-extrabold text-black disabled:opacity-50"><Sparkles className="h-3.5 w-3.5" /> Probar descubrimientos</button>}
          {candidates.length === 0 && <p className="mt-2 text-[11px] text-white/40">Escucha algunas canciones primero para que ONDA pueda recomendarte algo.</p>}
        </div>
      )}
    </div>
  );
}

function TasteMatch() {
  const taste = useTasteProfile();
  const history = useListeningHistory();
  const [friendCode, setFriendCode] = useState("");
  const [result, setResult] = useState<TasteMatchResult | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const ownProfile = useMemo<TasteMatchProfile>(() => {
    const artists = Array.from(new Set([
      ...taste.topArtists.map((artist) => artist.name),
      ...history.map((entry) => entry.track.artists[0]?.name ?? ""),
    ].filter(Boolean))).slice(0, 20);
    const trackMap = new Map<string, { title: string; artist: string }>();
    for (const track of [...taste.favoriteTracks, ...history.map((entry) => entry.track)]) {
      const artist = track.artists[0]?.name ?? "";
      if (track.title && artist && !trackMap.has(`${track.title.toLowerCase()}|${artist.toLowerCase()}`)) {
        trackMap.set(`${track.title.toLowerCase()}|${artist.toLowerCase()}`, { title: track.title, artist });
      }
    }
    return { artists, tracks: Array.from(trackMap.values()).slice(0, 20) };
  }, [taste.topArtists, taste.favoriteTracks, history]);
  const code = useMemo(() => encodeTasteMatchCode(ownProfile), [ownProfile]);

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setError("No pudimos copiarlo. Puedes seleccionar y copiar el código manualmente.");
    }
  };

  const compare = () => {
    setError("");
    try {
      setResult(compareTasteProfiles(ownProfile, decodeTasteMatchCode(friendCode)));
    } catch (reason) {
      setResult(null);
      setError((reason as Error).message);
    }
  };

  return (
    <div className={`${shell} border-fuchsia-200/10`}>
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2 md:items-start">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-extrabold"><Users className="h-4 w-4 text-fuchsia-200" /> Tu match musical</h3>
          <p className="mt-1 text-[11px] leading-relaxed text-sub">Comparen artistas y canciones favoritas. El código solo contiene nombres de música —sin correo, usuario ni datos de Spotify— y se comparte cuando tú lo copias.</p>
          <button type="button" onClick={() => void copyCode()} disabled={!ownProfile.artists.length && !ownProfile.tracks.length} className={`${smallButton} mt-3`}><Clipboard className="h-3.5 w-3.5" />{copied ? "Código copiado" : "Copiar mi código"}</button>
          {(ownProfile.artists.length > 0 || ownProfile.tracks.length > 0) && <details className="mt-2"><summary className="cursor-pointer text-[11px] font-semibold text-white/50 hover:text-white/75">Ver o copiar el código manualmente</summary><textarea readOnly value={code} aria-label="Mi código de match musical" rows={3} className="mt-2 w-full rounded-xl border border-white/10 bg-black/25 p-2 font-mono text-[11px] text-white/70" /></details>}
          {error && <p role="alert" className="mt-2 text-[11px] text-amber-200">{error}</p>}
        </div>
        <div>
          <label htmlFor="onda-match-code" className="text-[11px] font-bold text-white/80">Pega el código de otra persona</label>
          <textarea id="onda-match-code" value={friendCode} onChange={(event) => setFriendCode(event.target.value.slice(0, 12_000))} rows={3} placeholder="ONDA-MATCH1:…" className="mt-2 w-full resize-y rounded-xl border border-white/10 bg-black/25 p-3 font-mono text-[11px] text-white outline-none placeholder:text-white/30 focus:border-fuchsia-200/40" />
          <button type="button" onClick={compare} disabled={!friendCode.trim()} className="mt-2 rounded-full bg-fuchsia-200 px-4 py-2 text-[11px] font-extrabold text-black disabled:opacity-45">Ver nuestro match</button>
        </div>
      </div>
      {result && <div role="status" className="mt-4 rounded-2xl border border-fuchsia-200/15 bg-fuchsia-200/[0.05] p-4">
        <div className="flex flex-wrap items-center gap-3"><span className="text-3xl font-black text-fuchsia-100">{result.score}%</span><div><p className="text-xs font-extrabold">Compatibilidad musical (por diversión)</p><p className="mt-0.5 text-[11px] text-sub">{result.sharedArtists.length} artistas y {result.sharedTracks.length} canciones en común</p></div></div>
        {result.sharedArtists.length > 0 && <p className="mt-3 text-[11px] text-white/75"><b>Artistas en común:</b> {result.sharedArtists.join(", ")}</p>}
        {result.sharedTracks.length > 0 && <p className="mt-1 text-[11px] text-white/65"><b>Canciones:</b> {result.sharedTracks.map((track) => `${track.title} · ${track.artist}`).join("; ")}</p>}
        {!result.sharedArtists.length && !result.sharedTracks.length && <p className="mt-2 text-[11px] text-white/60">Todavía no tienen coincidencias. ¡Buen pretexto para pasarse música!</p>}
      </div>}
      {!ownProfile.artists.length && !ownProfile.tracks.length && <p className="mt-3 text-[11px] text-white/45">Tu código se habilita cuando ONDA tenga algo de historial o gustos.</p>}
    </div>
  );
}

type MemoryCard = { id: string; track: Track; face: "cover" | "title" };

function CoverMemory({ tracks }: { tracks: Track[] }) {
  const pool = useMemo(() => uniqueTracks(tracks), [tracks]);
  const [cards, setCards] = useState<MemoryCard[]>([]);
  const [flipped, setFlipped] = useState<number[]>([]);
  const [matched, setMatched] = useState<number[]>([]);
  const [moves, setMoves] = useState(0);
  const lockRef = useRef(false);

  const startGame = () => {
    const selected = [...pool].sort(() => Math.random() - 0.5).slice(0, 4);
    const next = selected.flatMap((track, index) => [
      { id: `${track.key}:cover:${index}`, track, face: "cover" as const },
      { id: `${track.key}:title:${index}`, track, face: "title" as const },
    ]).sort(() => Math.random() - 0.5);
    setCards(next);
    setFlipped([]);
    setMatched([]);
    setMoves(0);
    lockRef.current = false;
  };

  const flipCard = (index: number) => {
    if (lockRef.current || flipped.includes(index) || matched.includes(index)) return;
    const next = [...flipped, index];
    setFlipped(next);
    if (next.length < 2) return;
    setMoves((count) => count + 1);
    const [first, second] = next;
    if (cards[first]?.track.key === cards[second]?.track.key) {
      setMatched((previous) => [...previous, first, second]);
      setFlipped([]);
      return;
    }
    lockRef.current = true;
    window.setTimeout(() => {
      setFlipped([]);
      lockRef.current = false;
    }, 750);
  };

  const done = cards.length > 0 && matched.length === cards.length;

  return (
    <div className={`${shell} border-amber-100/10`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h3 className="flex items-center gap-2 text-sm font-extrabold"><Disc3 className="h-4 w-4 text-amber-100" /> Memoria de portadas</h3><p className="mt-1 text-[11px] text-sub">Encuentra qué portada corresponde a cada canción en la menor cantidad de intentos.</p></div>
        <button type="button" onClick={startGame} disabled={pool.length < 4} className={smallButton}><RefreshCw className="h-3.5 w-3.5" />{cards.length ? "Nueva ronda" : "Empezar"}</button>
      </div>
      {cards.length ? <>
        <p className="mt-3 text-[11px] text-white/55">Intentos: {moves} · Parejas: {matched.length / 2}/4</p>
        <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4">
          {cards.map((card, index) => {
            const revealed = flipped.includes(index) || matched.includes(index);
            return <button key={card.id} type="button" onClick={() => flipCard(index)} aria-label={revealed ? `${card.face === "cover" ? "Portada" : card.track.title}, ${artistLine(card.track)}` : `Revelar carta ${index + 1}`} aria-pressed={revealed} className={`aspect-square overflow-hidden rounded-xl border transition-all ${matched.includes(index) ? "border-green/40 bg-green/10" : revealed ? "border-amber-100/35 bg-white/[0.06]" : "border-white/10 bg-black/25 hover:border-white/25"}`}>
              {revealed ? card.face === "cover" ? <Cover src={card.track.image} alt="" className="h-full w-full" rounded="rounded-xl" /> : <span className="flex h-full flex-col items-center justify-center gap-1 p-2"><Music2 className="h-4 w-4 text-amber-100" /><span className="line-clamp-2 text-[11px] font-extrabold">{card.track.title}</span><span className="line-clamp-1 text-[10px] text-sub">{artistLine(card.track)}</span></span> : <span className="grid h-full place-items-center text-xl font-black text-white/35">♪</span>}
            </button>;
          })}
        </div>
        {done && <p role="status" className="mt-3 flex items-center gap-2 text-xs font-extrabold text-green-hi"><Trophy className="h-4 w-4" /> ¡Completado en {moves} intentos!</p>}
      </> : <div className="mt-4 rounded-xl border border-dashed border-white/10 px-4 py-6 text-center text-xs text-sub">{pool.length < 4 ? "Necesitas al menos cuatro canciones en tu historial o recomendaciones." : "Empieza una ronda: hay cuatro parejas escondidas."}</div>}
    </div>
  );
}

function ForgottenSongs() {
  const player = usePlayer();
  const history = useListeningHistory();
  const now = useCurrentTimestamp();
  const [minimumDays, setMinimumDays] = useState(90);
  const oldestByTrack = useMemo(() => {
    const latest = new Map<string, { track: Track; playedAt: number }>();
    for (const entry of history) {
      const previous = latest.get(entry.track.key);
      if (!previous || entry.playedAt > previous.playedAt) latest.set(entry.track.key, { track: entry.track, playedAt: entry.playedAt });
    }
    return Array.from(latest.values())
      .map((item) => ({ ...item, daysAgo: Math.floor((now - item.playedAt) / 86_400_000) }))
      .filter((item) => item.daysAgo >= minimumDays)
      .sort((a, b) => b.daysAgo - a.daysAgo)
      .slice(0, 12);
  }, [history, minimumDays, now]);
  const allForgotten = useMemo(() => {
    const latest = new Map<string, number>();
    for (const entry of history) latest.set(entry.track.key, Math.max(latest.get(entry.track.key) ?? 0, entry.playedAt));
    return Array.from(latest.values()).filter((playedAt) => Math.floor((now - playedAt) / 86_400_000) >= minimumDays).length;
  }, [history, minimumDays, now]);

  return (
    <div className={`${shell} border-amber-100/10`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h3 className="flex items-center gap-2 text-sm font-extrabold"><RefreshCw className="h-4 w-4 text-amber-100" /> Rescata canciones olvidadas</h3><p className="mt-1 text-[11px] text-sub">Encuentra temas que no has vuelto a escuchar y dales otra oportunidad.</p></div>
        <div className="flex items-center gap-1.5">{[30, 90, 365].map((days) => <button key={days} type="button" aria-pressed={minimumDays === days} onClick={() => setMinimumDays(days)} className={`rounded-full px-2.5 py-1.5 text-[11px] font-bold ${minimumDays === days ? "bg-amber-100 text-black" : "border border-white/10 text-white/65"}`}>{days === 365 ? "1 año" : `${days} días`}</button>)}</div>
      </div>
      {oldestByTrack.length ? <>
        <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {oldestByTrack.slice(0, 6).map((item) => <button key={item.track.key} type="button" onClick={() => player.play([item.track], 0, "forgotten-track") } className="flex min-w-0 items-center gap-3 rounded-xl bg-black/15 p-2 text-left transition-colors hover:bg-white/[0.06]"><Cover src={item.track.image} alt="" className="h-11 w-11 shrink-0" rounded="rounded-lg" /><span className="min-w-0 flex-1"><span className="block truncate text-xs font-bold">{item.track.title}</span><span className="block truncate text-[11px] text-sub">{artistLine(item.track)}</span></span><span className="shrink-0 rounded-full bg-amber-100/10 px-2 py-1 text-[11px] font-bold text-amber-100">hace {item.daysAgo} d</span></button>)}
        </div>
        <button type="button" onClick={() => { player.play(oldestByTrack.map((item) => item.track), 0, `forgotten-mix:${minimumDays}`); player.flash(`⏳ Volviendo a ${allForgotten} canciones olvidadas`); }} className="mt-3 rounded-full bg-amber-100 px-4 py-2 text-[11px] font-extrabold text-black">Reproducir las {Math.min(allForgotten, 12)} más olvidadas</button>
      </> : <p className="mt-4 rounded-xl border border-dashed border-white/10 px-4 py-6 text-center text-xs text-sub">Aún no hay canciones con tanta antigüedad en el historial de ONDA. Puedes importar tu archivo musical desde Historial.</p>}
    </div>
  );
}

function PersonalFestival({ tracks }: { tracks: Track[] }) {
  const player = usePlayer();
  const taste = useTasteProfile();
  const [headlinerId, setHeadlinerId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [festival, setFestival] = useState<{ title: string; openers: { name: string; tracks: Track[] }[]; headliner: Track[]; encore: Track[] } | null>(null);
  const artists = useMemo(() => {
    const map = new Map<string, { id: string; name: string }>();
    for (const artist of taste.topArtists) if (artist.id) map.set(artist.id, { id: artist.id, name: artist.name });
    for (const track of tracks) for (const artist of track.artists) if (artist.id && !map.has(artist.id)) map.set(artist.id, { id: artist.id, name: artist.name });
    return Array.from(map.values()).slice(0, 24);
  }, [taste.topArtists, tracks]);
  const selectedId = headlinerId || artists[0]?.id || "";

  const makeFestival = async () => {
    const headliner = artists.find((artist) => artist.id === selectedId);
    if (!headliner) return;
    setBusy(true);
    setError("");
    setFestival(null);
    try {
      const [headlinerResult, relatedResult] = await Promise.all([
        sp<{ tracks?: SpTrack[] }>(`artists/${encodeURIComponent(headliner.id)}/top-tracks?market=from_token`),
        sp<{ artists?: { id: string; name: string }[] }>(`artists/${encodeURIComponent(headliner.id)}/related-artists`),
      ]);
      const supports = (relatedResult.artists ?? []).filter((artist) => artist.id !== headliner.id).slice(0, 3);
      const supportLists = await Promise.all(supports.map((artist) => sp<{ tracks?: SpTrack[] }>(`artists/${encodeURIComponent(artist.id)}/top-tracks?market=from_token`).then((result) => (result.tracks ?? []).map((item) => toTrack(item))).catch(() => [] as Track[])));
      const headlinerTracks = uniqueTracks((headlinerResult.tracks ?? []).map((item) => toTrack(item))).slice(0, 6);
      const openers = supports.slice(0, 2).map((artist, index) => ({ name: artist.name, tracks: (supportLists[index] ?? []).slice(0, 2) })).filter((act) => act.tracks.length > 0);
      const encore = (supportLists[2] ?? supportLists[0] ?? []).slice(2, 4);
      if (!headlinerTracks.length) throw new Error("No encontramos canciones principales para este artista.");
      const set = { title: headliner.name, openers, headliner: headlinerTracks, encore };
      setFestival(set);
      const lineup = [...openers.flatMap((act) => act.tracks), ...headlinerTracks, ...encore];
      player.play(lineup, 0, `onda-festival:${headliner.id}:${Date.now()}`);
      player.flash(`🎟️ Festival de ${headliner.name} · ${lineup.length} canciones`);
    } catch (reason) {
      setError((reason as Error).message || "No pudimos armar el festival. Prueba con otro artista.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`${shell} border-fuchsia-200/10`}>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-[1fr_auto] md:items-end"><div><h3 className="flex items-center gap-2 text-sm font-extrabold"><Ticket className="h-4 w-4 text-fuchsia-200" /> Tu festival imaginario</h3><p className="mt-1 text-[11px] text-sub">Elige el artista principal. ONDA busca teloneros relacionados, arma el set y lo reproduce como una sola sesión.</p></div><div className="flex gap-2"><select aria-label="Artista principal del festival" value={selectedId} onChange={(event) => setHeadlinerId(event.target.value)} className="min-w-0 rounded-xl border border-white/10 bg-[#141815] px-3 py-2 text-xs font-bold text-white outline-none">{artists.map((artist) => <option key={artist.id} value={artist.id}>{artist.name}</option>)}</select><button type="button" onClick={() => void makeFestival()} disabled={busy || !selectedId} className="rounded-full bg-fuchsia-200 px-4 py-2 text-[11px] font-extrabold text-black disabled:opacity-50">{busy ? "Armando…" : "Armar festival"}</button></div></div>
      {error && <p role="alert" className="mt-3 text-xs text-amber-200">{error}</p>}
      {festival && <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
        {festival.openers.map((act) => <div key={act.name} className="rounded-xl border border-white/[0.07] bg-black/15 p-3"><p className="text-[11px] font-extrabold uppercase tracking-wide text-fuchsia-100">Telonero</p><p className="mt-1 text-xs font-bold">{act.name}</p><p className="mt-2 text-[11px] text-sub">{act.tracks.map((track) => track.title).join(" · ")}</p></div>)}
        <div className="rounded-xl border border-fuchsia-200/20 bg-fuchsia-200/[0.06] p-3"><p className="text-[11px] font-extrabold uppercase tracking-wide text-fuchsia-100">Artista principal</p><p className="mt-1 text-xs font-bold">{festival.title}</p><p className="mt-2 text-[11px] text-sub">{festival.headliner.map((track) => track.title).join(" · ")}</p></div>
        {festival.encore.length > 0 && <div className="rounded-xl border border-white/[0.07] bg-black/15 p-3 sm:col-span-3"><p className="text-[11px] font-extrabold uppercase tracking-wide text-amber-100">Bis</p><p className="mt-1 text-[11px] text-sub">{festival.encore.map((track) => track.title).join(" · ")}</p></div>}
      </div>}
      {!artists.length && <p className="mt-4 text-[11px] text-sub">Necesitas artistas de Spotify en tu perfil o en las canciones recientes para armar el festival.</p>}
    </div>
  );
}

function LyricsGuess({ tracks }: { tracks: Track[] }) {
  const player = usePlayer();
  const [round, setRound] = useState<{ track: Track; line: string } | null>(null);
  const [answer, setAnswer] = useState("");
  const [result, setResult] = useState<"correct" | "revealed" | null>(null);
  const [attempts, setAttempts] = useState(0);
  const [score, setScore] = useState(0);
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lyricsCache = useRef(new Map<string, { words?: unknown }[]>());
  const usedTracks = useRef(new Set<string>());
  const eligible = useMemo(() => uniqueTracks(tracks).filter((track) => Boolean(track.spotifyId)), [tracks]);

  const newRound = async () => {
    if (busy || eligible.length === 0) return;
    setBusy(true);
    setError("");
    setResult(null);
    setFeedback("");
    setAnswer("");
    setAttempts(0);
    setRound(null);
    try {
      let pool = eligible.filter((track) => !usedTracks.current.has(track.key));
      if (pool.length === 0) {
        usedTracks.current.clear();
        pool = eligible;
      }
      // Baraja sin sesgo y prueba más temas en paralelo: muchas canciones
      // simplemente no tienen letra disponible en Spotify.
      const shuffleTracks = (items: Track[]) => {
        const shuffled = [...items];
        for (let i = shuffled.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
        }
        return shuffled;
      };
      const cachedWithLyrics = pool.filter((track) => {
        const cached = track.spotifyId ? lyricsCache.current.get(track.spotifyId) : undefined;
        return Boolean(cached && chooseLyricsClue(cached, () => 0.5));
      });
      const untested = pool.filter((track) => Boolean(track.spotifyId && !lyricsCache.current.has(track.spotifyId)));
      const cachedWithoutLyrics = pool.filter((track) => {
        const id = track.spotifyId;
        return Boolean(id && lyricsCache.current.has(id) && !chooseLyricsClue(lyricsCache.current.get(id) ?? [], () => 0.5));
      });
      const candidates = [...shuffleTracks(cachedWithLyrics), ...shuffleTracks(untested), ...shuffleTracks(cachedWithoutLyrics)].slice(0, 20);
      let cursor = 0;
      const winner: { value: { track: Track; line: string } | null } = { value: null };
      const worker = async () => {
        while (!winner.value && cursor < candidates.length) {
          const track = candidates[cursor++];
          const id = track.spotifyId;
          if (!id) continue;
          let lines = lyricsCache.current.get(id);
          if (!lines) {
            try {
              const lyrics = await sp<{ lines?: { words?: unknown }[] }>(`lyrics/${encodeURIComponent(id)}`);
              lines = Array.isArray(lyrics?.lines) ? lyrics.lines : [];
            } catch {
              lines = [];
            }
            lyricsCache.current.set(id, lines);
          }
          const line = chooseLyricsClue(lines);
          if (line && !winner.value) winner.value = { track, line };
        }
      };
      await Promise.all(Array.from({ length: Math.min(4, candidates.length) }, () => worker()));
      const found = winner.value;
      if (!found) throw new Error("No encontramos letras disponibles en las canciones probadas. Intenta de nuevo: buscaremos otros temas de tu historial.");
      usedTracks.current.add(found.track.key);
      setRound(found);
    } catch (reason) {
      setError((reason as Error).message || "No pudimos preparar el acertijo. Comprueba tu conexión e inténtalo otra vez.");
    } finally {
      setBusy(false);
    }
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!round || !answer.trim() || result) return;
    const nextAttempt = attempts + 1;
    setAttempts(nextAttempt);
    if (isLyricsGuessCorrect(answer, round.track)) {
      setResult("correct");
      setScore((current) => current + Math.max(1, 4 - nextAttempt));
      setFeedback(`¡Esa era! +${Math.max(1, 4 - nextAttempt)} puntos`);
      return;
    }
    setAnswer("");
    if (nextAttempt >= 3) {
      setResult("revealed");
      setFeedback("Se acabaron los intentos. ¡A por la siguiente!");
    } else {
      setFeedback(`No es esa. ${3 - nextAttempt === 1 ? "Te queda un intento." : `Te quedan ${3 - nextAttempt} intentos.`}`);
    }
  };

  return (
    <div className={`${shell} border-violet-200/10`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-extrabold"><Music2 className="h-4 w-4 text-violet-200" /> Adivina por la letra</h3>
          <p className="mt-1 text-[11px] text-sub">Adivina una canción de tu historial o tus descubrimientos. Tienes tres intentos por ronda.</p>
        </div>
        <div className="flex items-center gap-2">
          <span className="rounded-full border border-violet-200/15 bg-violet-200/[0.06] px-3 py-2 text-[11px] font-extrabold text-violet-100">{score} pts</span>
          <button type="button" onClick={() => void newRound()} disabled={busy || !eligible.length} className={smallButton}>
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            {busy ? "Buscando letra…" : round ? "Otra canción" : "Empezar"}
          </button>
        </div>
      </div>
      {busy && <p role="status" className="mt-3 text-[11px] text-violet-100/70">Buscando una canción con letra disponible…</p>}
      {round && <>
        <blockquote className="mt-4 rounded-2xl border border-violet-200/10 bg-violet-200/[0.045] p-4 text-sm font-semibold leading-relaxed text-white/90">“{round.line}”</blockquote>
        <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-white/45"><span>{result ? "Ronda terminada" : `Intento ${Math.min(attempts + 1, 3)} de 3`}</span><span>{attempts > 0 && !result ? feedback : "Escribe el título o el nombre de un artista"}</span></div>
        {result ? (
          <div className="mt-3 rounded-xl border border-white/[0.07] bg-black/20 p-3">
            <p className={`text-xs font-extrabold ${result === "correct" ? "text-green-hi" : "text-white/70"}`}>{result === "correct" ? "¡Correcto!" : "Respuesta"} · {round.track.title} — {artistLine(round.track)}</p>
            <div className="mt-2 flex flex-wrap gap-3">
              <button type="button" onClick={() => player.play([round.track], 0, "lyrics-guess-answer")} className="text-[11px] font-bold text-green-hi hover:text-white">Escuchar la respuesta →</button>
              <button type="button" onClick={() => void newRound()} className="text-[11px] font-bold text-violet-100 hover:text-white">Siguiente ronda →</button>
            </div>
          </div>
        ) : (
          <form onSubmit={submit} className="mt-3 flex flex-wrap gap-2">
            <input autoComplete="off" value={answer} onChange={(event) => setAnswer(event.target.value)} aria-label="Adivina título o artista" placeholder="Título o artista…" className="min-w-0 flex-1 rounded-xl border border-white/10 bg-black/25 px-3 py-2 text-xs text-white outline-none placeholder:text-white/35 focus:border-violet-200/40" />
            <button type="submit" disabled={!answer.trim()} className="rounded-full bg-violet-200 px-4 py-2 text-[11px] font-extrabold text-black disabled:opacity-50">Adivinar</button>
            <button type="button" onClick={() => { setResult("revealed"); setFeedback("Respuesta revelada"); }} className="rounded-full border border-white/10 px-3 py-2 text-[11px] font-bold text-white/65">Revelar</button>
          </form>
        )}
      </>}
      {error && <p role="alert" className="mt-3 rounded-xl border border-amber-200/10 bg-amber-100/[0.04] px-3 py-2 text-[11px] text-amber-100">{error}</p>}
      {!eligible.length && <p className="mt-4 text-[11px] text-sub">Aún no hay canciones de Spotify para buscar. Escucha o guarda algunos temas y vuelve a probar.</p>}
    </div>
  );
}

function ListeningTimeTravel() {
  const player = usePlayer();
  const history = useListeningHistory();
  const now = useCurrentTimestamp();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const datedEntries = useMemo(() => history.filter((entry) => now - entry.playedAt >= 7 * 86_400_000).slice(0, 80), [history, now]);
  const selected = datedEntries.find((entry) => entry.id === selectedId) ?? datedEntries[0] ?? null;
  const nearby = selected ? history.filter((entry) => Math.abs(entry.playedAt - selected.playedAt) <= 3 * 60 * 60 * 1000).sort((a, b) => a.playedAt - b.playedAt) : [];
  const dateLabel = selected ? new Intl.DateTimeFormat("es-CO", { dateStyle: "full", timeStyle: "short" }).format(selected.playedAt) : "";

  const replaySession = () => {
    if (!selected || !nearby.length) return;
    const selectedIndex = Math.max(0, nearby.findIndex((entry) => entry.id === selected.id));
    player.play(nearby.map((entry) => entry.track), selectedIndex, `onda-time-travel:${selected.playedAt}`);
  };

  return (
    <div className={`${shell} border-sky-100/10`}>
      <div className="flex items-center gap-2"><CalendarClock className="h-4 w-4 text-sky-100" /><div><h3 className="text-sm font-extrabold">Máquina del tiempo musical</h3><p className="mt-1 text-[11px] text-sub">Vuelve a una sesión de otro día y mira qué escuchabas alrededor de esa canción.</p></div></div>
      {selected ? <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <div className="max-h-64 space-y-1 overflow-y-auto pr-1">{datedEntries.slice(0, 16).map((entry) => <button key={entry.id} type="button" onClick={() => setSelectedId(entry.id)} className={`flex w-full min-w-0 items-center gap-2 rounded-xl p-2 text-left ${selected.id === entry.id ? "bg-sky-100/10" : "hover:bg-white/[0.05]"}`}><Cover src={entry.track.image} alt="" className="h-9 w-9 shrink-0" rounded="rounded-md" /><span className="min-w-0 flex-1"><span className="block truncate text-[11px] font-bold">{entry.track.title}</span><span className="block truncate text-[11px] text-sub">{artistLine(entry.track)}</span></span><span className="shrink-0 text-[10px] text-white/40">{new Intl.DateTimeFormat("es-CO", { dateStyle: "medium" }).format(entry.playedAt)}</span></button>)}</div>
        <div className="rounded-2xl border border-sky-100/10 bg-black/15 p-4"><p className="text-[11px] font-extrabold uppercase tracking-wide text-sky-100">Tu recuerdo · {dateLabel}</p><h4 className="mt-2 text-sm font-extrabold">{selected.track.title}</h4><p className="mt-1 text-[11px] text-sub">{nearby.length} canciones registradas en una ventana de tres horas.</p><div className="mt-3 max-h-28 space-y-1 overflow-y-auto">{nearby.slice(0, 8).map((entry) => <p key={entry.id} className={`truncate text-[11px] ${entry.id === selected.id ? "font-bold text-sky-100" : "text-white/60"}`}>{new Intl.DateTimeFormat("es-CO", { timeStyle: "short" }).format(entry.playedAt)} · {entry.track.title}</p>)}</div><button type="button" onClick={replaySession} className="mt-3 rounded-full bg-sky-100 px-3 py-2 text-[11px] font-extrabold text-black">Revivir esta sesión</button></div>
      </div> : <p className="mt-4 rounded-xl border border-dashed border-white/10 px-4 py-6 text-center text-xs text-sub">Necesitas escuchas antiguas guardadas en ONDA. El historial local se queda en este dispositivo.</p>}
    </div>
  );
}

interface PlaylistItem { item?: SpTrack | null; track?: SpTrack | null }

/** Portada de playlist en 1200 px: mosaico de cuatro portadas grandes con el título. */
async function makePlaylistCover(title: string, tracks: Track[]): Promise<Blob> {
  const SIZE = 1200, HALF = SIZE / 2;
  const canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No se pudo crear la portada.");
  const picks = uniqueTracks(tracks).slice(0, 4);
  const [images, font] = await Promise.all([Promise.all(picks.map((track) => loadCover(track.image))), cardFont()]);
  const palette = ["#166534", "#7e22ce", "#0e7490", "#be123c"];
  for (let index = 0; index < 4; index++) {
    const x = (index % 2) * HALF;
    const y = Math.floor(index / 2) * HALF;
    const image = images[index] ?? images.find(Boolean) ?? null;
    if (image) {
      const side = Math.min(image.naturalWidth, image.naturalHeight);
      ctx.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, x, y, HALF, HALF);
    } else {
      const tile = ctx.createLinearGradient(x, y, x + HALF, y + HALF);
      tile.addColorStop(0, palette[index]); tile.addColorStop(1, "#10151d");
      ctx.fillStyle = tile; ctx.fillRect(x, y, HALF, HALF);
      ctx.fillStyle = "rgba(255,255,255,.65)"; ctx.font = `900 140px ${font}`; ctx.textAlign = "center";
      ctx.fillText(picks[index]?.title.slice(0, 1).toLocaleUpperCase("es-CO") || "♪", x + HALF / 2, y + HALF / 2 + 50);
      ctx.textAlign = "left";
    }
  }
  const veil = ctx.createLinearGradient(0, SIZE * 0.45, 0, SIZE);
  veil.addColorStop(0, "rgba(0,0,0,0)"); veil.addColorStop(1, "rgba(0,0,0,.88)");
  ctx.fillStyle = veil; ctx.fillRect(0, 0, SIZE, SIZE);
  drawBrand(ctx, font, 64, SIZE - 250, "left", 0.8);
  ctx.fillStyle = "#fff";
  ctx.font = `900 76px ${font}`;
  ctx.fillText(wrapText(title, SIZE - 128, (text) => ctx.measureText(text).width, 1)[0] ?? title, 62, SIZE - 140);
  ctx.fillStyle = "rgba(255,255,255,.65)"; ctx.font = `600 30px ${font}`;
  ctx.fillText(`${uniqueTracks(tracks).length} canciones · Hecha en ONDA`, 64, SIZE - 80);
  return canvasToPng(canvas);
}

function PlaylistDoctor({ spotifyPlaylists, localPlaylists }: { spotifyPlaylists: SpPlaylist[]; localPlaylists: CustomPlaylist[] }) {
  const player = usePlayer();
  const [selection, setSelection] = useState("queue");
  const [loadedTracks, setLoadedTracks] = useState<Track[]>([]);
  const [loadedName, setLoadedName] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [coverTitle, setCoverTitle] = useState("");
  const [coverBusy, setCoverBusy] = useState(false);
  const [coverStatus, setCoverStatus] = useState("");
  const requestId = useRef(0);
  const options = useMemo(() => [
    ...localPlaylists.filter((playlist) => !playlist.managed).map((playlist) => ({ id: `local:${playlist.id}`, name: `${playlist.name} · ONDA` })),
    ...spotifyPlaylists.map((playlist) => ({ id: `spotify:${playlist.id}`, name: `${playlist.name} · Spotify` })),
  ], [localPlaylists, spotifyPlaylists]);
  const tracks = selection === "queue" ? player.queue : loadedTracks;
  const unique = uniqueTracks(tracks);
  const artistCounts = new Map<string, number>();
  for (const track of unique) {
    const artist = track.artists[0]?.name || "Artista desconocido";
    artistCounts.set(artist, (artistCounts.get(artist) ?? 0) + 1);
  }
  const topArtist = [...artistCounts.entries()].sort((a, b) => b[1] - a[1])[0];
  const topShare = unique.length ? (topArtist?.[1] ?? 0) / unique.length : 0;
  const durationMinutes = Math.round(unique.reduce((sum, track) => sum + (track.durationMs || 0), 0) / 60_000);
  const score = unique.length ? Math.max(0, Math.min(100, Math.round(38 + (artistCounts.size / unique.length) * 38 + Math.min(unique.length, 16) * 1.5 - (tracks.length - unique.length) * 5 - (topShare > 0.55 ? 12 : 0)))) : 0;
  const suggestions = !unique.length ? [] : [
    ...(tracks.length > unique.length ? [`Hay ${tracks.length - unique.length} canciones repetidas; quitar duplicados haría la lista más variada.`] : []),
    ...(topShare > 0.55 && topArtist ? [`${Math.round(topShare * 100)}% de la lista es de ${topArtist[0]}; puedes intercalar otros artistas.`] : []),
    ...(unique.length < 10 ? ["Es una lista cortita: añadir algunas canciones le daría más recorrido."] : []),
    ...(!(tracks.length > unique.length) && topShare <= 0.55 && unique.length >= 10 ? ["La mezcla está bien repartida. Podrías probar un orden distinto para cambiar la energía."] : []),
  ];

  const choosePlaylist = async (value: string) => {
    const activeRequest = ++requestId.current;
    setSelection(value);
    setError("");
    setLoading(false);
    if (value === "queue") {
      setLoadedTracks([]);
      setLoadedName("");
      return;
    }
    const [source, id] = value.split(":", 2);
    if (source === "local") {
      const playlist = localPlaylists.find((item) => item.id === id);
      setLoadedTracks(playlist?.tracks ?? []);
      setLoadedName(playlist?.name ?? "Playlist ONDA");
      return;
    }
    const playlist = spotifyPlaylists.find((item) => item.id === id);
    setLoadedName(playlist?.name ?? "Playlist Spotify");
    setLoading(true);
    try {
      const entries = await spAllFast<PlaylistItem>(`playlists/${encodeURIComponent(id)}/items?limit=100&market=from_token&additional_types=track`, 10_000);
      if (activeRequest === requestId.current) {
        setLoadedTracks(entries.map((entry) => entry.item ?? entry.track).filter((track): track is SpTrack => Boolean(track?.name)).map((track) => toTrack(track)));
      }
    } catch (reason) {
      if (activeRequest === requestId.current) {
        setError((reason as Error).message || "No pudimos leer esta playlist.");
        setLoadedTracks([]);
      }
    } finally {
      if (activeRequest === requestId.current) setLoading(false);
    }
  };

  const playSelection = () => {
    if (!unique.length) return;
    const contextId = selection === "queue" ? `playlist-doctor:${Date.now()}` : selection.split(":")[1];
    player.play(unique, 0, contextId);
    player.flash(`🩺 Reproduciendo ${loadedName || "tu selección"} en ONDA`);
  };

  const createCover = async () => {
    setCoverBusy(true);
    setCoverStatus("");
    try {
      const title = coverTitle.trim() || loadedName || "Mi playlist ONDA";
      const blob = await makePlaylistCover(title, unique);
      const result = await savePngImage(blob, { fileName: `onda-portada-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "playlist"}.png`, title: `Portada · ${title}` });
      setCoverStatus(result === "saved" ? "Portada guardada en tu galería (Imágenes › ONDA)." : result === "downloaded" ? "Portada descargada en PNG. Puedes usarla o compartirla donde quieras." : result === "shared" ? "Portada lista para compartir." : "");
    } catch (reason) {
      setCoverStatus((reason as Error).message || "No pudimos crear la portada.");
    } finally {
      setCoverBusy(false);
    }
  };

  return (
    <div className={`${shell} border-green/10`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h3 className="flex items-center gap-2 text-sm font-extrabold"><Activity className="h-4 w-4 text-green-hi" /> Playlist doctor</h3><p className="mt-1 text-[11px] text-sub">Revisa la cola actual o elige una playlist; el diagnóstico no edita tu lista.</p></div>
        <select aria-label="Elegir playlist para analizar" value={selection} onChange={(event) => void choosePlaylist(event.target.value)} className="max-w-full rounded-xl border border-white/10 bg-[#141815] px-3 py-2 text-[11px] font-bold text-white outline-none focus:border-green/40"><option value="queue">Cola actual de ONDA</option>{options.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}</select>
      </div>
      {loading ? <p className="mt-4 flex items-center gap-2 text-xs text-sub"><Loader2 className="h-4 w-4 animate-spin" />Leyendo canciones…</p> : unique.length ? <>
        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div className="rounded-xl bg-black/20 p-3"><p className="text-lg font-black">{score}</p><p className="text-[11px] text-sub">índice de variedad</p></div>
          <div className="rounded-xl bg-black/20 p-3"><p className="text-lg font-black">{unique.length}</p><p className="text-[11px] text-sub">canciones únicas</p></div>
          <div className="rounded-xl bg-black/20 p-3"><p className="text-lg font-black">{artistCounts.size}</p><p className="text-[11px] text-sub">artistas distintos</p></div>
          <div className="rounded-xl bg-black/20 p-3"><p className="text-lg font-black">{durationMinutes} min</p><p className="text-[11px] text-sub">duración aproximada</p></div>
        </div>
        <div className="mt-3 rounded-xl border border-white/[0.07] bg-black/15 p-3"><p className="text-[11px] font-extrabold uppercase tracking-wide text-white/70">Diagnóstico</p><ul className="mt-2 space-y-1">{suggestions.map((suggestion) => <li key={suggestion} className="text-[11px] leading-relaxed text-sub">• {suggestion}</li>)}</ul></div>
        <div className="mt-3 flex flex-wrap items-center gap-2"><button type="button" onClick={playSelection} className="inline-flex items-center gap-1.5 rounded-full bg-green px-3 py-2 text-[11px] font-extrabold text-black"><Music2 className="h-3.5 w-3.5" />Reproducir en ONDA</button><span className="text-[11px] text-white/40">{loadedName || "La cola que está cargada"} · solo analiza y reproduce, no escribe en Spotify.</span></div>
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-white/[0.07] bg-black/10 p-3"><input value={coverTitle} onChange={(event) => setCoverTitle(event.target.value.slice(0, 48))} placeholder={`Título de portada · ${loadedName || "Mi playlist"}`} aria-label="Texto de la portada" className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/25 px-3 py-2 text-[11px] text-white outline-none placeholder:text-white/35 focus:border-green/35" /><button type="button" onClick={() => void createCover()} disabled={coverBusy} className={smallButton}>{coverBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Disc3 className="h-3.5 w-3.5" />}{coverBusy ? "Creando…" : "Crear portada PNG"}</button></div>
        {coverStatus && <p role="status" className="mt-2 text-[11px] text-green-hi">{coverStatus}</p>}
      </> : <div className="mt-4 rounded-xl border border-dashed border-white/10 px-4 py-7 text-center text-xs text-sub">{error || "Pon una cola o elige una playlist para ver su diagnóstico."}</div>}
      {error && unique.length > 0 && <p role="alert" className="mt-2 text-[11px] text-amber-200">{error}</p>}
    </div>
  );
}
