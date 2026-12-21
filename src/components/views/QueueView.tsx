"use client";

import { isBlindPlaybackContext } from "@/lib/playback-context";
import { Bookmark, Eraser, GripVertical, ListMusic, Play, Plus, Save, Sparkles, TimerReset, Trash2, X } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { usePlayer, usePlayerClock } from "@/hooks/player";
import { humanDuration, msToTime } from "@/lib/format";
import { artistLine } from "@/lib/types";
import { Cover, EqBars, SectionHead } from "@/components/ui";
import { saveQueueForLater, removeSavedQueue, useSavedQueues } from "@/lib/saved-queues";
import { useLocalPlaylists } from "@/hooks/useLocalPlaylists";
import { useDismiss } from "@/hooks/useDismiss";
import { toast } from "@/lib/toast";
import { tracksRequireLocalOnlyPlaylist } from "@/lib/playlist-sources";

/** Etiqueta legible a partir del contextId de la cola. */
function contextLabel(ctx: string | null): string {
  if (!ctx) return "Lista";
  if (ctx === "liked") return "Tus me gusta";
  if (ctx === "recent") return "Recientes";
  if (ctx === "top") return "Tus tops";
  if (ctx === "offline") return "Offline";
  if (ctx === "home") return "Inicio";
  if (ctx === "dj") return "DJ Livi";
  if (ctx === "fullrandom") return "Full Random";
  if (ctx.startsWith("search:")) return `Búsqueda «${ctx.slice(7)}»`;
  if (ctx.startsWith("radio:")) return "Radio de canción";
  if (ctx.startsWith("smart:")) return "Continuación inteligente";
  if (ctx.startsWith("jam:")) return `Jam ${ctx.slice(4)}`;
  if (ctx.startsWith("mix")) return "Mix";
  return "Lista";
}

/**
 * Vista completa de la cola: todo lo que va a sonar (sin tope de 30),
 * con reproducir/eliminar por canción, arrastre para reordenar,
 * limpiar cola y quitar duplicados.
 */
export default function QueueView() {
  const p = usePlayer();
  const { current, queue, queueIndex, contextId, durationMs } = p;
  const positionMs = usePlayerClock();
  const blindDuel = isBlindPlaybackContext(contextId);
  const savedQueues = useSavedQueues();
  const { createPlaylist, addTracksToPlaylist } = useLocalPlaylists();
  const [playlistName, setPlaylistName] = useState("");
  const [playlistDialogOpen, setPlaylistDialogOpen] = useState(false);
  const [savingPlaylist, setSavingPlaylist] = useState(false);
  useDismiss(playlistDialogOpen, () => { if (!savingPlaylist) setPlaylistDialogOpen(false); }, 100);
  const [saveError, setSaveError] = useState("");
  const currentQueueTracks = useMemo(() => queue.slice(queueIndex), [queue, queueIndex]);

  const saveCurrentQueueForLater = () => {
    try {
      const snapshot = saveQueueForLater(currentQueueTracks, contextId);
      toast(`Cola «${snapshot.name}» guardada para después`);
    } catch (error) {
      toast((error as Error).message || "No se pudo guardar la cola.");
    }
  };

  const saveQueueAsPlaylist = async () => {
    const tracks = currentQueueTracks;
    if (tracks.length === 0) return;
    setSavingPlaylist(true);
    setSaveError("");
    try {
      const name = playlistName.trim() || `Cola · ${new Intl.DateTimeFormat("es-CO", { day: "numeric", month: "short" }).format(Date.now())}`;
      const playlistId = await createPlaylist(name, "Cola guardada desde ONDA.", null, { localOnly: tracksRequireLocalOnlyPlaylist(tracks) });
      await addTracksToPlaylist(playlistId, tracks);
      setPlaylistDialogOpen(false);
      setPlaylistName("");
      toast(`Cola guardada como playlist «${name}»`);
    } catch (error) {
      setSaveError((error as Error).message || "No se pudo crear la playlist.");
    } finally {
      setSavingPlaylist(false);
    }
  };

  const upNext = queue.slice(queueIndex + 1);
  const remainingMs = upNext.reduce((acc, t) => acc + (t.durationMs || 0), 0);
  const totalUp = upNext.length;

  /* Ventana de render: las sesiones largas de DJ Livi («pon 30 horas de X»)
     traen cientos de canciones; montar todas las filas congela la pestaña.
     Se muestran las primeras y el resto se abre a demanda. */
  const [upWindow, setUpWindow] = useState<{ ctx: string | null; size: number }>({ ctx: null, size: 40 });
  // Al cambiar de lista la ventana vuelve a 40 filas (sin efectos: se deriva aquí).
  const visibleUp = upWindow.ctx === contextId ? upWindow.size : 40;
  const shownUp = upNext.slice(0, visibleUp);
  const hiddenUp = totalUp - shownUp.length;

  /* Reordenar por arrastre (misma técnica que el panel de reproducción):
     el asa mueve la fila bajo el puntero en vivo; listeners en window. */
  const rowRefs = useRef(new Map<number, HTMLDivElement | null>());
  const [dragAbs, setDragAbs] = useState<number | null>(null);
  const dragAbsRef = useRef<number | null>(null);
  const movedRef = useRef(false);
  const suppressClickRef = useRef(false);

  const startDrag = (e: React.PointerEvent, abs: number) => {
    e.preventDefault();
    dragAbsRef.current = abs;
    movedRef.current = false;
    setDragAbs(abs);
    const move = (ev: PointerEvent) => {
      const from = dragAbsRef.current;
      if (from === null) return;
      for (const [idx, el] of rowRefs.current) {
        if (!el || idx === from) continue;
        const r = el.getBoundingClientRect();
        if (ev.clientY >= r.top && ev.clientY <= r.bottom) {
          p.moveInQueue(from, idx);
          dragAbsRef.current = idx;
          movedRef.current = true;
          setDragAbs(idx);
          break;
        }
      }
    };
    const up = () => {
      if (movedRef.current) suppressClickRef.current = true;
      dragAbsRef.current = null;
      setDragAbs(null);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  const playRow = (abs: number) => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    p.playAt(abs);
  };

  const seekRatio = durationMs > 0 ? Math.min(1, positionMs / durationMs) : 0;

  if (current && blindDuel) {
    const label = contextId?.split(":").at(-1) ?? "?";
    return (
      <div className="px-4 pt-2 md:px-6">
        <div className="mb-5">
          <h1 className="flex items-center gap-2 text-2xl font-black tracking-tight md:text-3xl"><ListMusic className="h-7 w-7 text-green" />Cola de reproducción</h1>
          <p className="mt-1 text-sm text-sub">Duelo a ciegas · Pista {label}</p>
        </div>
        <section className="max-w-2xl rounded-2xl border border-white/10 bg-card p-5 sm:p-7">
          <div className="flex items-center gap-4">
            <Cover src={null} alt="Identidad oculta durante el duelo" className="h-16 w-16 shrink-0" rounded="rounded-lg" />
            <div className="min-w-0 flex-1"><p className="font-bold">Pista {label}</p><p className="text-sm text-sub">La identidad se revela después de votar.</p></div>
            <button type="button" onClick={p.toggle} aria-label={p.paused ? "Reproducir" : "Pausar"} className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-green text-black">{p.paused ? <Play className="h-5 w-5 fill-current" /> : <span className="flex gap-1"><span className="h-4 w-1.5 rounded-sm bg-current" /><span className="h-4 w-1.5 rounded-sm bg-current" /></span>}</button>
          </div>
          <div className="mt-5 flex items-center gap-3 text-[11px] tabular-nums text-sub"><span>{msToTime(positionMs)}</span><div className="h-1 flex-1 overflow-hidden rounded-full bg-white/15"><div className="h-full rounded-full bg-green" style={{ width: `${seekRatio * 100}%` }} /></div><span>{msToTime(durationMs)}</span></div>
        </section>
      </div>
    );
  }

  return (
    <div className="px-4 pt-2 md:px-6">
      {/* Encabezado */}
      <div data-tour="queue-view" className="mb-5 flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-black tracking-tight md:text-3xl">
            <ListMusic className="h-7 w-7 text-green" />
            Cola de reproducción
          </h1>
          <p className="mt-1 text-sm text-sub">
            {current ? (
              <>
                Sonando de <b className="text-white">{contextLabel(contextId)}</b>
                {totalUp > 0 && (
                  <>
                    {" "}
                    · siguen {totalUp} {totalUp === 1 ? "canción" : "canciones"}
                    {remainingMs > 0 && <> · {humanDuration(remainingMs)} restantes</>}
                  </>
                )}
              </>
            ) : (
              "Aún no suena nada"
            )}
          </p>
        </div>
        {current && currentQueueTracks.length > 0 && (
          <div className="flex flex-wrap shrink-0 gap-2">
            <button
              type="button"
              onClick={saveCurrentQueueForLater}
              title="Guardar la canción actual y lo que sigue para retomarlo luego"
              className="inline-flex items-center gap-1.5 rounded-full border border-green/30 bg-green/10 px-3 py-1.5 text-xs font-bold text-green-hi transition-colors hover:bg-green/20"
            >
              <Bookmark className="h-3.5 w-3.5" /> Guardar para después
            </button>
            <button
              type="button"
              onClick={() => {
                setPlaylistName("");
                setPlaylistDialogOpen(true);
              }}
              title="Crear una playlist con la canción actual y las siguientes"
              className="inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1.5 text-xs font-bold transition-colors hover:border-white"
            >
              <Save className="h-3.5 w-3.5" /> Guardar como playlist
            </button>
            {totalUp > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => p.dedupeQueue()}
                  title="Quitar canciones repetidas de la cola"
                  className="inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1.5 text-xs font-bold transition-colors hover:border-white"
                >
                  <TimerReset className="h-3.5 w-3.5" /> Duplicados
                </button>
                <button
                  type="button"
                  onClick={() => p.clearUpcoming()}
                  title="Quitar todo lo que sigue a la actual"
                  className="inline-flex items-center gap-1.5 rounded-full border border-red-400/40 bg-red-500/10 px-3 py-1.5 text-xs font-bold text-red-200 transition-colors hover:bg-red-500/20"
                >
                  <Eraser className="h-3.5 w-3.5" /> Limpiar cola
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {!current ? (
        <div className="grid place-items-center rounded-2xl border border-white/10 bg-card px-6 py-16 text-center">
          <ListMusic className="mb-3 h-10 w-10 text-sub/50" />
          <p className="max-w-sm text-sm text-sub">
            Dale al play a cualquier canción y aquí verás toda su cola: qué sigue, en qué orden,
            con tiempo restante. Puedes reordenar, quitar o limpiar.
          </p>
        </div>
      ) : (
        <div className="space-y-8">
          {/* Sonando ahora */}
          <section>
            <p className="mb-2 px-1 text-xs font-extrabold uppercase tracking-widest text-sub">
              Sonando ahora
            </p>
            <div className="flex items-center gap-3 rounded-2xl border border-green/30 bg-card p-3">
              <div className="relative shrink-0">
                <Cover src={current.image} alt={current.title} className="h-16 w-16" rounded="rounded-lg" />
                <EqBars active={!p.paused} className="absolute -bottom-1.5 -right-1.5 h-4" />
              </div>
              <div className="min-w-0 flex-1">
                <p className={`truncate text-base font-bold ${current.isRecommended ? "track-glow" : ""}`}>
                  {current.title}
                  {current.isRecommended && <Sparkles className="ml-1.5 inline h-3.5 w-3.5 text-emerald-300" />}
                </p>
                <p className="truncate text-sm text-sub">{artistLine(current)}</p>
                <div className="mt-1.5 flex items-center gap-2">
                  <span className="text-[11px] tabular-nums text-sub">{msToTime(positionMs)}</span>
                  <div className="h-1 flex-1 overflow-hidden rounded-full bg-white/15">
                    <div className="h-full rounded-full bg-green" style={{ width: `${seekRatio * 100}%` }} />
                  </div>
                  <span className="text-[11px] tabular-nums text-sub">{msToTime(durationMs)}</span>
                </div>
              </div>
              <button
                type="button"
                onClick={p.toggle}
                aria-label={p.paused ? "Reproducir" : "Pausar"}
                className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-green text-black transition-transform active:scale-95"
              >
                {p.paused ? (
                  <Play className="h-5 w-5 translate-x-[1px] fill-current" />
                ) : (
                  <span className="flex gap-1">
                    <span className="h-4 w-1.5 rounded-sm bg-current" />
                    <span className="h-4 w-1.5 rounded-sm bg-current" />
                  </span>
                )}
              </button>
            </div>
          </section>

          {/* A continuación (completo) */}
          <section>
            <SectionHead
              title={`A continuación (${totalUp})`}
              action={
                totalUp > 0 ? (
                  <span className="text-xs font-semibold text-sub">
                    {remainingMs > 0 ? `${humanDuration(remainingMs)} en total` : ""}
                  </span>
                ) : null
              }
            />
            {totalUp === 0 ? (
              <div className="rounded-2xl border border-white/10 bg-card px-6 py-10 text-center">
                <p className="text-sm text-sub">
                  La cola terminó aquí. Añade canciones con «+» (menú de cualquier canción) o
                  abre otra lista para que siga la fiesta.
                </p>
              </div>
            ) : (
              <div className="space-y-0.5">
                {shownUp.map((t, i) => {
                  const abs = queueIndex + 1 + i;
                  const dragging = dragAbs === abs;
                  return (
                    <div
                      key={`${t.key}-${i}`}
                      ref={(el) => {
                        if (el) rowRefs.current.set(abs, el);
                        else rowRefs.current.delete(abs);
                      }}
                      className={`group flex items-center gap-2 rounded-lg pr-1 transition-colors ${
                        dragging ? "bg-white/10 opacity-70" : "hover:bg-white/5"
                      } ${dragAbs !== null ? "select-none" : ""}`}
                    >
                      <span className="w-6 shrink-0 text-right text-xs tabular-nums text-sub/70">
                        {i + 1}
                      </span>
                      <button
                        type="button"
                        onClick={() => playRow(abs)}
                        title={`Reproducir «${t.title}» ahora`}
                        className="flex min-w-0 flex-1 items-center gap-3 rounded-lg p-1.5 text-left"
                      >
                        <span className="relative grid h-10 w-10 shrink-0 place-items-center">
                          <Cover src={t.image} alt={t.title} className="h-10 w-10" rounded="rounded-[4px]" />
                          <span className="absolute inset-0 hidden place-items-center rounded-[4px] bg-black/50 group-hover:grid">
                            <Play className="h-4 w-4 fill-current text-white" />
                          </span>
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1.5">
                            <span className={`truncate text-sm font-semibold ${t.isRecommended ? "track-glow" : ""}`}>
                              {t.title}
                            </span>
                            {t.isRecommended && <Sparkles className="h-3 w-3 shrink-0 text-emerald-300" />}
                          </span>
                          <span className="block truncate text-xs text-sub">
                            {t.themeTag ? `${t.themeTag} · ` : ""}
                            {artistLine(t)}
                          </span>
                        </span>
                      </button>
                      <span className="w-10 shrink-0 text-right text-xs tabular-nums text-sub/70">
                        {t.durationMs ? msToTime(t.durationMs) : "–"}
                      </span>
                      <button
                        type="button"
                        onClick={() => p.removeFromQueue(abs)}
                        title={`Quitar «${t.title}» de la cola`}
                        aria-label={`Quitar ${t.title} de la cola`}
                        className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-sub/60 opacity-0 transition-all hover:bg-red-500/20 hover:text-red-200 group-hover:opacity-100 focus:opacity-100"
                      >
                        <X className="h-4 w-4" />
                      </button>
                      <span
                        role="button"
                        aria-label={`Arrastrar ${t.title} para reordenar`}
                        title="Arrastra para reordenar"
                        onPointerDown={(e) => startDrag(e, abs)}
                        className="grid h-8 w-7 shrink-0 cursor-grab touch-none place-items-center rounded-md text-sub/50 hover:bg-white/10 hover:text-white active:cursor-grabbing"
                      >
                        <GripVertical className="h-4 w-4" />
                      </span>
                    </div>
                  );
                })}
                {hiddenUp > 0 && (
                  <button
                    type="button"
                    onClick={() => setUpWindow({ ctx: contextId, size: visibleUp + 60 })}
                    className="mt-3 w-full rounded-xl border border-dashed border-white/15 px-4 py-3 text-xs font-bold text-sub transition-colors hover:border-white/40 hover:text-white"
                  >
                    Mostrar más canciones ({hiddenUp} restantes)
                  </button>
                )}
              </div>
            )}
          </section>
        </div>
      )}

      <SavedQueuesSection
        queues={savedQueues}
        onResume={(tracks) => p.play(tracks, 0, "saved-queue")}
        onRemove={removeSavedQueue}
      />

      {playlistDialogOpen && (
        <div className="fixed inset-0 z-[100] grid place-items-center bg-black/70 p-4" onMouseDown={(event) => {
          if (event.target === event.currentTarget && !savingPlaylist) setPlaylistDialogOpen(false);
        }}>
          <section role="dialog" aria-modal="true" aria-labelledby="save-queue-title" className="w-full max-w-md rounded-2xl border border-white/10 bg-panel p-5 shadow-2xl">
            <h2 id="save-queue-title" className="text-lg font-extrabold">Guardar cola como playlist</h2>
            <p className="mt-1 text-sm text-sub">Se guardarán {currentQueueTracks.length} canciones, empezando por la actual.</p>
            <input
              autoFocus
              value={playlistName}
              onChange={(event) => setPlaylistName(event.target.value)}
              maxLength={100}
              placeholder="Nombre de la playlist"
              aria-label="Nombre de la playlist"
              className="mt-4 h-11 w-full rounded-xl border border-white/15 bg-black/30 px-3 text-sm outline-none focus:border-green/60"
            />
            {saveError && <p role="alert" className="mt-3 rounded-lg bg-red-400/10 px-3 py-2 text-xs text-red-100">{saveError}</p>}
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" disabled={savingPlaylist} onClick={() => setPlaylistDialogOpen(false)} className="rounded-full border border-white/15 px-4 py-2 text-xs font-bold text-white/75 hover:text-white disabled:opacity-40">Cancelar</button>
              <button type="button" disabled={savingPlaylist} onClick={() => void saveQueueAsPlaylist()} className="inline-flex items-center gap-2 rounded-full bg-green px-4 py-2 text-xs font-extrabold text-black hover:bg-green-hi disabled:opacity-50">
                {savingPlaylist ? <span className="h-3 w-3 animate-spin rounded-full border-2 border-black/20 border-t-black" /> : <Plus className="h-3.5 w-3.5" />}
                Crear playlist
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

function SavedQueuesSection({
  queues,
  onResume,
  onRemove,
}: {
  queues: ReturnType<typeof useSavedQueues>;
  onResume: (tracks: import("@/lib/types").Track[]) => void;
  onRemove: (id: string) => void;
}) {
  if (queues.length === 0) return null;
  return (
    <section className="mt-9">
      <SectionHead title="Colas guardadas" action={<span className="text-xs text-sub">{queues.length}</span>} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {queues.map((saved) => (
          <article key={saved.id} className="flex min-w-0 items-center gap-3 rounded-2xl border border-white/10 bg-card/70 p-3">
            <Cover src={saved.tracks[0]?.image} alt="" className="h-12 w-12 shrink-0 rounded-lg" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-bold">{saved.name}</p>
              <p className="truncate text-xs text-sub">{saved.tracks.length} canciones · {new Intl.DateTimeFormat("es-CO", { day: "numeric", month: "short", year: "numeric" }).format(saved.savedAt)}</p>
            </div>
            <button type="button" onClick={() => onResume(saved.tracks)} aria-label={`Reanudar ${saved.name}`} title="Reanudar cola" className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-green text-black hover:bg-green-hi"><Play className="h-4 w-4 fill-current" /></button>
            <button type="button" onClick={() => onRemove(saved.id)} aria-label={`Eliminar ${saved.name}`} title="Eliminar cola guardada" className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-sub hover:bg-red-400/10 hover:text-red-200"><Trash2 className="h-4 w-4" /></button>
          </article>
        ))}
      </div>
    </section>
  );
}
