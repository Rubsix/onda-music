"use client";

/**
 * Explorar: feed vertical de descubrimientos. Una canción por pantalla; al
 * llegar a ella suena su parte central (el «gancho»). Desliza para la
 * siguiente, dale ♥ para guardarla o «Escuchar completa» para seguir con ella.
 */

import { Heart, Loader2, Play, RefreshCw, Volume2, VolumeX } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePlayer } from "@/hooks/player";
import { canLike, useLikes } from "@/hooks/useLikes";
import { exploreHookMs, buildExploreFeed, EXPLORE_CONTEXT } from "@/lib/explore-feed";
import { useListeningHistory } from "@/lib/listening-history";
import { buildMix } from "@/lib/reco";
import { useTasteProfile } from "@/lib/taste-profile";
import { artistLine, type Track, type View } from "@/lib/types";
import { getYouTubeMode } from "@/lib/youtube-mode";
import { AddToPlaylistBtn, Cover } from "@/components/ui";

export default function ExploreView({ navigate }: { navigate: (v: View) => void }) {
  const player = usePlayer();
  const taste = useTasteProfile();
  const history = useListeningHistory();
  const [feed, setFeed] = useState<Track[]>([]);
  const [loading, setLoading] = useState(true);
  const [active, setActive] = useState(0);
  const [muted, setMuted] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const likes = useLikes(feed.slice(Math.max(0, active - 1), active + 2));
  const playerRef = useRef(player);
  playerRef.current = player;

  const known = useMemo(() => new Set(history.map((entry) => entry.track.key)), [history]);
  const artists = useMemo(() => taste.topArtists.slice(0, 8).map((a) => a.name), [taste.topArtists]);

  const load = useCallback(async (append = false) => {
    setLoading(true);
    try {
      const seedArtists = [...artists].sort(() => Math.random() - 0.5).slice(0, 4);
      const raw = await buildMix(seedArtists.length ? seedArtists : ["Bad Bunny", "Taylor Swift", "Karol G", "The Weeknd"], known).catch(() => [] as Track[]);
      setFeed((prev) => {
        const next = buildExploreFeed(raw, append ? prev : [], known, getYouTubeMode());
        return append ? [...prev, ...next] : next;
      });
    } finally {
      setLoading(false);
    }
  }, [artists, known]);

  useEffect(() => { void load(false); /* solo al entrar */ // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // La tarjeta visible es la que suena.
  useEffect(() => {
    const root = containerRef.current;
    if (!root || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting && entry.intersectionRatio > 0.6) setActive(Number((entry.target as HTMLElement).dataset.index));
      }
    }, { root, threshold: [0.6] });
    root.querySelectorAll("[data-index]").forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [feed.length]);

  // Reproducir el gancho de la canción activa.
  useEffect(() => {
    const track = feed[active];
    if (!track || muted) return;
    const p = playerRef.current;
    p.play([track], 0, EXPLORE_CONTEXT);
    // Precarga las 2 siguientes: al deslizar el audio ya está resuelto.
    for (const next of feed.slice(active + 1, active + 3)) p.prefetch(next);
    const target = exploreHookMs(track.durationMs);
    // Salta al gancho en cuanto empieza a sonar (no con una espera fija).
    const started = Date.now();
    const timer = window.setInterval(() => {
      const now = playerRef.current;
      if (now.current?.key !== track.key || Date.now() - started > 8_000) { window.clearInterval(timer); return; }
      if (!now.paused && target > 0) {
        now.seek(target);
        window.clearInterval(timer);
      }
    }, 150);
    // Cerca del final del feed: traer más.
    if (active >= feed.length - 3 && !loading) void load(true);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, feed[active]?.key, muted]);

  // Al salir de Explorar, la vista previa se detiene.
  useEffect(() => () => {
    const p = playerRef.current;
    if (p.contextId === EXPLORE_CONTEXT && !p.paused) void p.toggle();
  }, []);

  const toggleMute = () => {
    const p = playerRef.current;
    if (!muted && p.contextId === EXPLORE_CONTEXT && !p.paused) void p.toggle();
    setMuted((m) => !m);
  };

  const listenFull = (track: Track) => {
    // Sigue desde el principio y con el resto del feed detrás.
    player.play(feed.slice(feed.indexOf(track)), 0, `${EXPLORE_CONTEXT}:full`);
    navigate({ type: "home" });
  };

  if (loading && feed.length === 0) {
    return (
      <div className="grid h-[70vh] place-items-center text-sub">
        <Loader2 className="h-8 w-8 animate-spin" />
      </div>
    );
  }

  if (feed.length === 0) {
    return (
      <div className="flex h-[70vh] flex-col items-center justify-center gap-3 px-6 text-center">
        <p className="text-lg font-bold">No encontramos descubrimientos ahora</p>
        <button type="button" onClick={() => void load(false)} className="inline-flex items-center gap-2 rounded-full bg-white px-5 py-2 text-sm font-bold text-black">
          <RefreshCw className="h-4 w-4" /> Reintentar
        </button>
      </div>
    );
  }

  return (
    <div className="relative">
      <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-center justify-between p-4">
        <h1 className="text-xl font-extrabold drop-shadow">Explorar</h1>
        <button
          type="button"
          onClick={toggleMute}
          aria-label={muted ? "Activar vistas previas" : "Silenciar vistas previas"}
          className="pointer-events-auto grid h-10 w-10 place-items-center rounded-full bg-black/40 backdrop-blur"
        >
          {muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
        </button>
      </div>
      <div
        ref={containerRef}
        className="no-scrollbar h-[calc(100dvh-9rem)] snap-y snap-mandatory overflow-y-auto md:h-[calc(100dvh-8rem)]"
      >
        {feed.map((track, i) => (
          <section
            key={track.key}
            data-index={i}
            className="relative flex h-full snap-start snap-always flex-col items-center justify-center gap-6 overflow-hidden px-6"
            aria-label={`${track.title} de ${artistLine(track)}`}
          >
            {track.image && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={track.image} alt="" aria-hidden className="absolute inset-0 h-full w-full scale-125 object-cover opacity-40 blur-3xl" />
            )}
            <div className="absolute inset-0 bg-gradient-to-b from-black/30 via-black/10 to-black/80" />
            <Cover size={640} src={track.image} alt={track.title} className={`relative z-[1] aspect-square w-[min(78vw,420px)] shadow-2xl transition-transform duration-500 ${i === active ? "scale-100" : "scale-90 opacity-70"}`} rounded="rounded-xl" />
            <div className="relative z-[1] w-full max-w-md">
              <p className="truncate text-2xl font-black">{track.title}</p>
              <p className="truncate text-base text-white/80">{artistLine(track)}</p>
              <div className="mt-4 flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => listenFull(track)}
                  className="inline-flex items-center gap-2 rounded-full bg-green px-5 py-2.5 text-sm font-bold text-black active:scale-95"
                >
                  <Play className="h-4 w-4 fill-current" /> Escuchar completa
                </button>
                {canLike(track) && (
                  <button
                    type="button"
                    aria-label={likes.likedOf(track) ? "Quitar de Tus me gusta" : "Guardar en Tus me gusta"}
                    onClick={() => void likes.toggle(track)}
                    className="grid h-11 w-11 place-items-center rounded-full bg-black/30 backdrop-blur active:scale-90"
                  >
                    <Heart className={`h-6 w-6 ${likes.likedOf(track) ? "fill-green text-green" : ""}`} />
                  </button>
                )}
                <span className="grid h-11 w-11 place-items-center rounded-full bg-black/30 backdrop-blur">
                  <AddToPlaylistBtn track={track} />
                </span>
              </div>
            </div>
            {i === 0 && <p className="absolute bottom-4 z-[1] text-xs text-white/60">Desliza hacia arriba para descubrir más</p>}
          </section>
        ))}
        {loading && (
          <div className="grid h-24 place-items-center text-sub"><Loader2 className="h-6 w-6 animate-spin" /></div>
        )}
      </div>
    </div>
  );
}
