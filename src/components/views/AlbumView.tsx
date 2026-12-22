"use client";

import useSWR from "swr";
import { AnimatePresence, motion } from "framer-motion";
import { Check, ChevronDown, Disc3, Expand, Headphones, Pause, Play, RotateCcw, SkipBack, SkipForward, Sparkles, X } from "lucide-react";
import { createPortal } from "react-dom";
import { useCallback, useEffect, useRef, useState } from "react";
import { usePlayer } from "@/hooks/player";
import { useAndroidBack } from "@/hooks/useAndroidBack";
import { useDominantColor } from "@/hooks/useDominantColor";
import { useSaved } from "@/hooks/useSaved";
import { sp, spAllFast } from "@/lib/api";
import { humanDuration, msToTime } from "@/lib/format";
import { downloadAlbumCollection } from "@/lib/download-collections";
import { artistLine, pickImage, toTrack, type Paging, type SpAlbumLite, type SpTrack, type View } from "@/lib/types";
import { Cover, DetailHeader, ErrorState, HeaderSkeleton, HeartBtn, PlayButton, PlaylistModeBar, TableSkeleton, TrackTable } from "@/components/ui";
import { DownloadButton } from "@/components/DownloadButton";
import { countdownLabel, isPresaved, releaseMoment, togglePresave, usePresavesVersion, type Presave } from "@/lib/release-countdown";
import { toast } from "@/lib/toast";

/** Álbum anunciado: cuenta regresiva y «Guardar al salir». */
function AlbumCountdown(release: Presave) {
  usePresavesVersion();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const saved = isPresaved(release.albumId);
  return (
    <div className="mx-4 mt-4 flex flex-wrap items-center gap-3 rounded-2xl border border-violet-300/30 bg-violet-500/15 px-4 py-3 md:mx-6">
      <span className="min-w-0 flex-1 text-sm">
        <b>Sale en {countdownLabel(releaseMoment(release.releaseDate), now)}</b>
        <span className="block text-xs text-sub">Estreno el {new Date(releaseMoment(release.releaseDate)).toLocaleDateString("es", { weekday: "long", day: "numeric", month: "long" })}</span>
      </span>
      <button
        type="button"
        aria-pressed={saved}
        onClick={() => toast(togglePresave(release) ? "Lo guardaremos en tu biblioteca el día del estreno" : "Ya no se guardará al salir")}
        className={`rounded-full px-4 py-2 text-sm font-bold ${saved ? "bg-violet-300 text-black" : "border border-white/25 hover:border-white/50"}`}
      >
        {saved ? "✓ Se guardará al salir" : "Guardar al salir"}
      </button>
    </div>
  );
}

interface FullAlbum extends SpAlbumLite {
  uri: string;
  tracks: Paging<SpTrack>;
  copyrights?: { text: string }[];
}

async function loadAlbum(id: string) {
  const al = await sp<FullAlbum>(`albums/${id}?market=from_token`);
  let items = al.tracks?.items ?? [];
  if (al.tracks?.next) items = [...items, ...(await spAllFast<SpTrack>(al.tracks.next, 500))];
  return { album: al, tracks: items.map((t) => toTrack(t, al)) };
}

export default function AlbumView({ id, navigate }: { id: string; navigate: (v: View) => void }) {
  const player = usePlayer();
  const [immersiveOpen, setImmersiveOpen] = useState(false);
  const ownsFullscreen = useRef(false);
  const { data, error } = useSWR(`album-${id}`, () => loadAlbum(id));
  const image = pickImage(data?.album.images, "lg");
  const color = useDominantColor(image);
  const { saved, toggle } = useSaved(data?.album.uri);
  const tracks = data?.tracks ?? [];
  const albumModeContext = `album-mode:${id}`;
  const sideAContext = `${albumModeContext}:side-a`;
  const sideBContext = `${albumModeContext}:side-b`;
  const activeAlbumMode = [albumModeContext, sideAContext, sideBContext].includes(player.contextId ?? "");
  const activeSide = player.contextId === sideAContext ? "A" : player.contextId === sideBContext ? "B" : null;
  const isCtx = player.contextId === id || activeAlbumMode;
  const playContext = activeAlbumMode ? player.contextId : id;
  const splitAt = Math.ceil(tracks.length / 2);
  const sideATracks = tracks.slice(0, splitAt);
  const sideBTracks = tracks.slice(splitAt);
  const displayedTracks =
    activeAlbumMode && player.queue.length > 0
      ? player.queue
      : isCtx && player.shuffleMode !== "off" && player.queue.length > 0
        ? player.queue
        : tracks;
  const sessionIndex = activeAlbumMode && player.queue.length > 0 ? player.queueIndex : -1;
  const sideDuration = (sideTracks: typeof tracks) => humanDuration(sideTracks.reduce((total, track) => total + track.durationMs, 0));
  const startAlbum = () => void player.setShuffleMode("off", tracks, albumModeContext, true);
  const startSide = (side: "A" | "B") => {
    const sideTracks = side === "A" ? sideATracks : sideBTracks;
    if (sideTracks.length) void player.setShuffleMode("off", sideTracks, side === "A" ? sideAContext : sideBContext, true);
  };
  const leaveAlbumMode = () => void player.setShuffleMode("off", tracks, id, false);
  const openImmersive = () => {
    if (!activeAlbumMode) startAlbum();
    setImmersiveOpen(true);
    if (typeof document !== "undefined" && !document.fullscreenElement && document.documentElement.requestFullscreen) {
      ownsFullscreen.current = true;
      void document.documentElement.requestFullscreen().catch(() => {
        ownsFullscreen.current = false;
        // El escenario in-app sigue cubriendo la ventana si el navegador deniega fullscreen.
      });
    }
  };
  const closeImmersive = useCallback(() => {
    setImmersiveOpen(false);
    const shouldExitFullscreen = ownsFullscreen.current;
    ownsFullscreen.current = false;
    if (shouldExitFullscreen && typeof document !== "undefined" && document.fullscreenElement && document.exitFullscreen) {
      void document.exitFullscreen().catch(() => undefined);
    }
  }, []);
  useAndroidBack(immersiveOpen, () => { closeImmersive(); return true; }, 330);

  if (error) return <ErrorState title="No pudimos cargar este álbum" />;

  return (
    <>
      <div>
        {!data ? (
        <div className="px-4 pb-6 pt-14 md:px-6"><HeaderSkeleton /></div>
      ) : (
        <DetailHeader
          color={color}
          image={image}
          kind={data.album.album_type === "single" ? "Sencillo" : "Álbum"}
          title={data.album.name}
          meta={
            <>
              {(data.album.artists ?? []).map((a, i) => (
                <span key={a.id ?? i}>
                  {i > 0 && " · "}
                  <button type="button" onClick={() => a.id && navigate({ type: "artist", id: a.id })} className="font-bold text-white hover:underline">
                    {a.name}
                  </button>
                </span>
              ))}
              {data.album.release_date && ` · ${data.album.release_date.slice(0, 4)}`}
              {` · ${tracks.length} canciones, ${humanDuration(tracks.reduce((a, t) => a + t.durationMs, 0))}`}
            </>
          }
        />
      )}

      {data?.album.id && data.album.release_date && /^\d{4}-\d{2}-\d{2}$/.test(data.album.release_date) && releaseMoment(data.album.release_date) > Date.now() && (
        <AlbumCountdown
          albumId={data.album.id}
          uri={data.album.uri ?? `spotify:album:${data.album.id}`}
          name={data.album.name}
          artist={(data.album.artists ?? [])[0]?.name ?? ""}
          image={image}
          releaseDate={data.album.release_date}
        />
      )}

      {tracks.length > 0 && (
        <div className="flex flex-wrap items-center gap-4 px-4 py-5 md:px-6">
          <PlayButton className="h-14 w-14 shrink-0" playing={isCtx && !player.paused} onClick={() => (isCtx ? player.toggle() : player.play(tracks, 0, id))} />
          <HeartBtn liked={saved} onToggle={() => void toggle()} size={30} visible />
          {!activeAlbumMode && <PlaylistModeBar tracks={tracks} contextId={id} />}
          <DownloadButton
            tracks={tracks}
            playlist={data ? downloadAlbumCollection(id, data.album.name, image) : undefined}
          />
        </div>
      )}

      {tracks.length > 0 && (
        <section data-tour="album-session" aria-label="Sesión de escucha de álbum" className="relative mx-4 mb-7 overflow-hidden rounded-3xl border border-white/10 bg-gradient-to-br from-white/[0.09] via-[#141820] to-black md:mx-6">
          <div aria-hidden="true" className="pointer-events-none absolute -right-20 -top-24 h-72 w-72 rounded-full opacity-20 blur-3xl" style={{ backgroundColor: color ?? undefined }} />
          <div className="relative grid grid-cols-1 gap-6 p-5 md:grid-cols-[minmax(0,1fr)_minmax(280px,0.8fr)] md:gap-8 md:p-7">
            <div className="flex min-w-0 flex-col justify-center">
              <div className="mb-3 inline-flex w-fit items-center gap-2 rounded-full border border-green/25 bg-green/10 px-3 py-1 text-[11px] font-black uppercase tracking-[0.18em] text-green-hi">
                <Headphones className="h-3.5 w-3.5" /> Sesión de álbum
              </div>
              <h2 className="text-xl font-black tracking-tight text-white sm:text-2xl">Dale play al disco completo.</h2>
              <p className="mt-2 max-w-xl text-sm leading-relaxed text-white/60">
                Sin saltos aleatorios: escucha la secuencia de principio a fin o elige una cara para una escucha más corta.
              </p>

              {activeAlbumMode && sessionIndex >= 0 && (
                <div className="mt-5 max-w-xl rounded-2xl border border-white/10 bg-black/25 p-4">
                  <div className="flex items-center justify-between gap-3 text-xs">
                    <span className="font-bold text-white">{activeSide ? `Cara ${activeSide}` : "Álbum en curso"}</span>
                    <span className="text-white/55">Pista {Math.min(sessionIndex + 1, player.queue.length)} de {player.queue.length}</span>
                  </div>
                  <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-label="Progreso de la sesión" aria-valuemin={0} aria-valuemax={player.queue.length} aria-valuenow={Math.min(sessionIndex + 1, player.queue.length)}>
                    <div className="h-full rounded-full bg-green transition-[width] duration-500" style={{ width: `${Math.min(100, ((sessionIndex + 1) / player.queue.length) * 100)}%` }} />
                  </div>
                  <p className="mt-2 truncate text-xs text-white/55">{player.current?.title ?? player.queue[sessionIndex]?.title}</p>
                </div>
              )}

              <div className="mt-5 flex flex-wrap items-center gap-2.5">
                <button type="button" onClick={startAlbum} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-green px-4 text-sm font-extrabold text-black transition hover:scale-[1.02] hover:bg-green-hi active:scale-[0.98]">
                  {activeAlbumMode && !activeSide ? <RotateCcw className="h-4 w-4" /> : <Disc3 className="h-4 w-4" />}
                  {activeAlbumMode && !activeSide ? "Reiniciar desde el inicio" : "Escuchar álbum completo"}
                </button>
                <button type="button" onClick={openImmersive} className="inline-flex min-h-11 items-center gap-2 rounded-full border border-white/15 bg-white/[0.04] px-4 text-sm font-bold text-white/75 transition hover:border-white/30 hover:bg-white/10 hover:text-white">
                  <Expand className="h-4 w-4" /> Experiencia inmersiva
                </button>
                {activeAlbumMode && (
                  <button type="button" onClick={leaveAlbumMode} className="inline-flex min-h-11 items-center gap-2 rounded-full border border-white/15 bg-white/[0.04] px-4 text-sm font-bold text-white/75 transition hover:border-white/30 hover:bg-white/10 hover:text-white">
                    <X className="h-4 w-4" /> Salir del modo álbum
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 self-center">
              {[{ side: "A" as const, sideTracks: sideATracks, context: sideAContext }, { side: "B" as const, sideTracks: sideBTracks, context: sideBContext }].map(({ side, sideTracks, context }) => {
                const isActiveSide = player.contextId === context;
                const disabled = sideTracks.length === 0;
                return (
                  <button key={side} type="button" disabled={disabled} onClick={() => startSide(side)} aria-pressed={isActiveSide} className={`group relative min-h-40 overflow-hidden rounded-2xl border p-4 text-left transition-all disabled:cursor-not-allowed disabled:opacity-40 ${isActiveSide ? "border-green/50 bg-green/10 shadow-[0_0_28px_rgba(29,185,84,0.12)]" : "border-white/10 bg-black/25 hover:-translate-y-0.5 hover:border-white/25 hover:bg-white/[0.06]"}`}>
                    <div className="flex items-center justify-between">
                      <span className="grid h-9 w-9 place-items-center rounded-xl bg-white/10 text-sm font-black text-white">{side}</span>
                      {isActiveSide ? <Check className="h-4 w-4 text-green" /> : <Sparkles className="h-4 w-4 text-white/45 transition group-hover:text-green" />}
                    </div>
                    <p className="mt-6 text-sm font-extrabold text-white">Cara {side}</p>
                    <p className="mt-1 text-xs text-white/50">{sideTracks.length} pistas · {sideDuration(sideTracks)}</p>
                    {sideTracks.length > 0 && <p className="mt-2 line-clamp-2 text-[11px] leading-relaxed text-white/40">{sideTracks[0].title}{sideTracks.length > 1 ? ` → ${sideTracks[sideTracks.length - 1].title}` : ""}</p>}
                  </button>
                );
              })}
            </div>
          </div>
        </section>
      )}

      {!data ? (
        <TableSkeleton />
      ) : (
        <>
          {activeAlbumMode && activeSide && <p className="px-4 pb-3 text-xs font-bold uppercase tracking-widest text-green-hi md:px-6">Mostrando la cara {activeSide}</p>}
          <TrackTable
            tracks={displayedTracks}
            showAlbum={false}
            showCover={isCtx && player.shuffleMode !== "off"}
            onPlayRow={(i) => {
              if (activeAlbumMode) {
                player.play(displayedTracks, i, playContext);
              } else if (isCtx && player.shuffleMode !== "off" && player.queue.length > 0) {
                player.playAt(i);
              } else {
                player.play(tracks, i, playContext);
              }
            }}
            onOpenArtist={(a) => navigate({ type: "artist", id: a })}
          />
          {data.album.copyrights?.[0] && <p className="px-6 pt-6 text-xs text-dim">{data.album.copyrights[0].text}</p>}
        </>
      )}
    </div>
      {typeof document !== "undefined" && createPortal(
        <AnimatePresence>
          {immersiveOpen && (
            <AlbumImmersiveExperience
              key={id}
              title={data?.album.name ?? "Álbum"}
              artists={(data?.album.artists ?? []).map((artist) => artist.name).join(" · ")}
              image={image}
              color={color}
              tracks={activeAlbumMode && player.queue.length > 0 ? player.queue : tracks}
              sessionContext={activeAlbumMode ? player.contextId ?? albumModeContext : albumModeContext}
              onClose={closeImmersive}
            />
          )}
        </AnimatePresence>,
        document.body,
      )}
    </>
  );
}

function AlbumImmersiveExperience({
  title,
  artists,
  image,
  color,
  tracks,
  sessionContext,
  onClose,
}: {
  title: string;
  artists: string;
  image: string | null;
  color: string | null;
  tracks: ReturnType<typeof toTrack>[];
  sessionContext: string;
  onClose: () => void;
}) {
  const player = usePlayer();
  const currentTrack = player.current ?? tracks[0] ?? null;
  const duration = player.durationMs || currentTrack?.durationMs || 1;
  const progress = Math.min(duration, player.positionMs);
  const currentIndex = Math.max(0, player.queueIndex);
  const playing = Boolean(currentTrack && !player.paused);

  useEffect(() => {
    const oldOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = oldOverflow;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label={`Experiencia inmersiva: ${title}`}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.28 }}
      onClick={onClose}
      className="fixed inset-0 z-[9999] overflow-y-auto bg-[#070908] text-white"
      style={{ backgroundImage: `radial-gradient(ellipse at 50% 38%, color-mix(in srgb, ${color ?? "#284f3b"} 45%, transparent) 0%, #101512 38%, #070908 78%)` }}
    >
      <motion.div
        initial={{ scale: 0.96, y: 22, filter: "blur(8px)" }}
        animate={{ scale: 1, y: 0, filter: "blur(0px)" }}
        exit={{ scale: 0.97, y: 12, filter: "blur(5px)" }}
        transition={{ type: "spring", stiffness: 110, damping: 20 }}
        onClick={(event) => event.stopPropagation()}
        className="relative mx-auto flex min-h-[100dvh] w-full max-w-6xl flex-col items-center justify-between px-5 pb-7 pt-4 sm:px-10 sm:pb-10 sm:pt-6"
      >
        <header className="flex w-full items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-white/10 bg-black/25 text-green-hi"><Disc3 className="h-5 w-5" /></span>
            <div className="min-w-0"><p className="text-[11px] font-black uppercase tracking-[0.24em] text-green-hi">ONDA · escucha inmersiva</p><p className="mt-0.5 truncate text-xs text-white/55">{title}</p></div>
          </div>
          <button type="button" aria-label="Cerrar experiencia inmersiva" title="Cerrar y salir de pantalla completa" onClick={onClose} className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-white/15 bg-black/25 text-white/80 transition hover:bg-white/10 hover:text-white"><ChevronDown className="h-5 w-5" /></button>
        </header>

        <div className="my-5 flex w-full flex-1 flex-col items-center justify-center">
          <motion.div
            initial={{ scale: 0.78, rotate: -7, y: 28 }}
            animate={{ scale: 1, rotate: 0, y: 0 }}
            transition={{ type: "spring", stiffness: 80, damping: 16, delay: 0.08 }}
            className="relative mx-auto aspect-square w-[min(86vw,520px)]"
            aria-label="Carátula del álbum con el vinilo girando a medio salir"
          >
            <motion.div
              className="absolute left-[35%] top-1/2 z-0 aspect-square w-[66%] -translate-y-1/2 overflow-hidden rounded-full border border-white/15 shadow-[0_20px_90px_rgba(0,0,0,.7)]"
              animate={{ rotate: playing ? 360 : 0 }}
              transition={playing ? { duration: 8, ease: "linear", repeat: Infinity } : { duration: 0.6, ease: "easeOut" }}
              style={{ background: "repeating-radial-gradient(circle at center, #272a2a 0px, #111313 3px, #242727 4px, #101212 7px)" }}
            >
              <span aria-hidden="true" className="absolute inset-[8%] rounded-full border border-white/10" />
              <span aria-hidden="true" className="absolute inset-[17%] rounded-full border border-white/[0.08]" />
              <span aria-hidden="true" className="absolute inset-[26%] rounded-full border border-white/[0.08]" />
              <span className="absolute inset-[37%] overflow-hidden rounded-full border-[5px] border-black/80 shadow-[0_0_0_1px_rgba(255,255,255,.25)]">
                <Cover src={image} alt="Etiqueta del vinilo" className="h-full w-full" rounded="rounded-full" />
              </span>
              <span className="absolute left-1/2 top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/70 bg-black" />
            </motion.div>
            <motion.div
              initial={{ x: -32, rotate: -3 }}
              animate={{ x: 0, rotate: 0 }}
              transition={{ type: "spring", stiffness: 95, damping: 17, delay: 0.16 }}
              className="absolute left-[4%] top-1/2 z-10 aspect-square w-[66%] -translate-y-1/2 overflow-hidden rounded-[3px] border border-white/20 bg-black shadow-[0_24px_70px_rgba(0,0,0,.65)]"
            >
              <Cover src={image} alt={`Portada de ${title}`} className="h-full w-full" rounded="rounded-[3px]" size={640} />
              <span aria-hidden="true" className="pointer-events-none absolute inset-0 bg-gradient-to-br from-white/15 via-transparent to-black/30" />
              <span aria-hidden="true" className="pointer-events-none absolute inset-2 border border-white/10" />
            </motion.div>
            <motion.span
              aria-hidden="true"
              className="absolute bottom-[8%] left-[12%] h-4 w-4 rounded-full bg-green-hi shadow-[0_0_30px_rgba(134,239,172,.9)]"
              animate={{ opacity: playing ? [0.45, 1, 0.45] : 0.45, scale: playing ? [0.85, 1.15, 0.85] : 1 }}
              transition={{ duration: 2.2, repeat: playing ? Infinity : 0, ease: "easeInOut" }}
            />
          </motion.div>

          <div className="mt-5 w-full max-w-xl text-center">
            <p className="text-[11px] font-black uppercase tracking-[0.24em] text-white/40">{playing ? "Reproduciendo ahora" : "Sesión de álbum"} · Pista {Math.min(currentIndex + 1, Math.max(1, player.queue.length || tracks.length))} de {player.queue.length || tracks.length}</p>
            <h2 className="mt-2 line-clamp-2 text-2xl font-black tracking-tight sm:text-3xl">{currentTrack?.title ?? title}</h2>
            <p className="mt-1 truncate text-sm text-white/55">{currentTrack ? artistLine(currentTrack) : artists}</p>
          </div>
        </div>

        <div className="w-full max-w-xl">
          <div className="flex items-center gap-3 text-[11px] tabular-nums text-white/40">
            <span>{msToTime(progress)}</span>
            <input type="range" aria-label="Posición de la canción" min={0} max={duration} step={1000} value={progress} onChange={(event) => player.seek(Number(event.target.value))} className="h-1.5 min-w-0 flex-1 cursor-pointer accent-green" />
            <span>{msToTime(duration)}</span>
          </div>
          <div className="mt-5 flex items-center justify-center gap-8">
            <button type="button" aria-label="Canción anterior" onClick={() => player.previous()} className="grid h-12 w-12 place-items-center rounded-full text-white/75 transition hover:bg-white/10 hover:text-white"><SkipBack className="h-5 w-5 fill-current" /></button>
            <button type="button" aria-label={playing ? "Pausar" : "Reproducir"} onClick={() => player.current ? player.toggle() : tracks.length && player.play(tracks, 0, sessionContext)} className="grid h-16 w-16 place-items-center rounded-full bg-white text-black shadow-[0_10px_36px_rgba(255,255,255,.15)] transition hover:scale-105 active:scale-95">{playing ? <Pause className="h-7 w-7 fill-current" /> : <Play className="h-7 w-7 translate-x-0.5 fill-current" />}</button>
            <button type="button" aria-label="Canción siguiente" onClick={() => player.next()} className="grid h-12 w-12 place-items-center rounded-full text-white/75 transition hover:bg-white/10 hover:text-white"><SkipForward className="h-5 w-5 fill-current" /></button>
          </div>
          <div className="mt-5 flex items-center justify-center gap-3">
            <span className="text-[11px] font-bold uppercase tracking-[0.16em] text-white/40">Volumen</span>
            <input type="range" aria-label="Volumen" min={0} max={1} step={0.01} value={player.volume} onChange={(event) => player.setVolume(Number(event.target.value))} className="h-1 w-24 cursor-pointer accent-white" />
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}
