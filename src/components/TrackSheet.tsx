"use client";

/**
 * Menú de la canción estilo Spotify: hoja inferior que se abre al tocar la
 * barra de reproducción (en cualquier parte que no sea un botón). Reúne las
 * acciones ya implementadas en ONDA: compartir, playlist, fila, álbum/artista,
 * jam, descarga, dedicatoria, apagado automático y radio de la canción.
 */

import { openCredits } from "@/components/CreditsSheet";
import { createPortal } from "react-dom";
import { useEffect, useState } from "react";
import {
  Check,
  CirclePlus,
  Disc3,
  Download,
  Eye,
  EyeOff,
  AlarmClockOff,
  Gift,
  Heart,
  Link2,
  ListMusic,
  ListPlus,
  Loader2,
  MicVocal,
  Radio,
  Share2,
  Clapperboard,
  Image as ImageIcon,
  Timer,
  Trash2,
  Users,
  Info,
  MessageCircle,
} from "lucide-react";
import { usePlayer } from "@/hooks/player";
import { canLike, useLikes } from "@/hooks/useLikes";
import { useAndroidBack } from "@/hooks/useAndroidBack";
import { artistLine, type Track, type View } from "@/lib/types";
import { Cover, openPicker } from "@/components/ui";
import { openDedicate } from "@/components/DedicateModal";
import { isAndroid, Onda } from "@/lib/native";
import { trackShareLink } from "@/lib/public-web";
import { toast } from "@/lib/toast";
import { chatTrackFrom, shareToFriend } from "@/lib/social-client";
import { saveCoverImage, shareTrackCard } from "@/lib/share-card";
import { useLabFeature } from "@/lib/lab/flags";
import { setLabLive } from "@/lib/lab/store";
import { queueDownloads } from "@/lib/downloads";
import { removeTrackOffline, useOfflineIndex, useOnline } from "@/lib/offline";
import { SNOOZE_DAYS, isHiddenIn, isSnoozed, setHiddenIn, snoozeTrack, unsnoozeTrack, useListeningControls } from "@/lib/listening-controls";

const SLEEP_PRESETS = [15, 30, 45, 60];

function shareTrack(track: Track) {
  const text = `${track.title} — ${artistLine(track)}`;
  const url = trackShareLink(track);
  if (isAndroid()) {
    void Onda.share({ title: track.title, text, url }).catch(() => undefined);
    return;
  }
  if (typeof navigator.share === "function") {
    void navigator.share({ title: track.title, text, url: url || window.location.href }).catch(() => undefined);
    return;
  }
  void navigator.clipboard
    ?.writeText(url ? `${text} · ${url}` : text)
    .then(() => toast("Enlace copiado para compartir"))
    .catch(() => toast("No se pudo compartir la canción"));
}

export default function TrackSheet({
  track,
  onClose,
  navigate,
  canJam = false,
  onOpenAlbum,
  onOpenArtist,
  playlistId,
}: {
  track: Track;
  onClose: () => void;
  /** Playlist desde la que se abrió: habilita «Ocultar en esta playlist». */
  playlistId?: string | null;
  /** Sin navigate (modo offline) se ocultan las filas que cambian de vista. */
  navigate?: (v: View) => void;
  /** Mostrar «Empezar una jam» solo cuando el gestor de jams está montado. */
  canJam?: boolean;
  /** Alternativas a navigate para vistas que abren álbum/artista con callbacks. */
  onOpenAlbum?: (id: string) => void;
  onOpenArtist?: (id: string) => void;
}) {
  const p = usePlayer();
  const clipFeature = useLabFeature("status-clip") && isAndroid();
  const { likedOf, toggle } = useLikes([track]);
  const online = useOnline();
  const offlineEntry = useOfflineIndex().find((entry) => entry.key === track.key);
  const [sleepOpen, setSleepOpen] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const controls = useListeningControls();
  const hiddenHere = isHiddenIn(controls, playlistId, track.key);
  const snoozed = isSnoozed(controls, track.key);

  useAndroidBack(true, () => {
    onClose();
    return true;
  }, 90);

  // Bloquear el scroll del fondo mientras la hoja está abierta.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const firstArtist = track.artists.find((a) => a.id);
  void p.positionMs; // repinta la cuenta atrás del temporizador
  const sleepEndOfTrack = p.sleepAt != null && p.sleepAt < 0;
  const sleepLeft = p.sleepAt && p.sleepAt > 0 ? p.sleepAt - Date.now() : null;
  const sleepLabel = sleepEndOfTrack
    ? "fin de la canción"
    : sleepLeft != null && sleepLeft > 0
      ? sleepLeft < 90_000
        ? `${Math.ceil(sleepLeft / 1000)}s`
        : `${Math.round(sleepLeft / 60000)} min`
      : null;

  const row =
    "flex w-full items-center gap-4 px-5 py-3.5 text-left text-[15px] font-medium text-white transition-colors hover:bg-white/[0.06] active:bg-white/10";
  const icon = "h-5 w-5 shrink-0 text-white/70";

  const close = (after?: () => void) => {
    onClose();
    after?.();
  };

  return createPortal(
    <div className="fixed inset-0 z-[110]" role="dialog" aria-label={`Opciones de ${track.title}`}>
      {/* Fondo: un toque fuera cierra la hoja. SIN desenfoque de fondo
          (backdrop-filter): en el WebView de Android, aplicarlo sobre
          contenido que se repinta (la barra de progreso del reproductor
          avanza cada tick) hace parpadear toda la hoja. */}
      <button
        type="button"
        aria-label="Cerrar menú"
        onClick={onClose}
        className="absolute inset-0 h-full w-full cursor-default bg-black/60 animate-[fade-in_.2s_ease-out]"
      />
      <div className="absolute inset-x-0 bottom-0 mx-auto flex max-h-[82dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl border-t border-white/10 bg-[#1f1f1f] shadow-[0_-24px_80px_rgba(0,0,0,0.8)] animate-[sheet-up_.26s_cubic-bezier(0.22,0.68,0.36,1)]">
        {/* Asa de arrastre (visual) */}
        <div className="flex justify-center pb-1 pt-2.5">
          <span className="h-1 w-10 rounded-full bg-white/25" />
        </div>

        {/* Cabecera con la canción */}
        <div className="flex items-center gap-3 border-b border-white/10 px-5 pb-3.5 pt-1.5">
          <Cover src={track.image} alt={track.title} className="h-12 w-12 shrink-0" rounded="rounded-md" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[15px] font-bold text-white">{track.title}</p>
            <p className="truncate text-[13px] text-sub">{artistLine(track)}</p>
          </div>
          {canLike(track) && (
            <button
              type="button"
              aria-label={likedOf(track) ? "Quitar de Tus me gusta" : "Guardar en Tus me gusta"}
              onClick={() => void toggle(track)}
              className="grid h-10 w-10 shrink-0 place-items-center rounded-full transition-transform active:scale-90"
            >
              <Heart className={`h-6 w-6 ${likedOf(track) ? "fill-green text-green" : "text-white/70"}`} />
            </button>
          )}
        </div>

        {/* Opciones */}
        <div className="overflow-y-auto overscroll-contain pb-[max(env(safe-area-inset-bottom),1rem)] pt-1.5">
          <button type="button" className={row} onClick={() => close(() => shareTrack(track))}>
            <Share2 className={icon} /> Compartir
          </button>
          <button type="button" className={row} onClick={() => close(() => void shareTrackCard(track))}>
            <ImageIcon className={icon} /> Compartir tarjeta
          </button>
          {clipFeature && p.current?.key === track.key && (
            <button type="button" className={row} onClick={() => close(() => setLabLive({ clipOpen: true }))}>
              <Clapperboard className={icon} /> Clip para estados
            </button>
          )}
          {track.image && (
            <button type="button" className={row} onClick={() => close(() => void saveCoverImage(track))}>
              <Download className={icon} /> Guardar portada
            </button>
          )}
          <button type="button" className={row} onClick={() => close(() => openCredits(track))}>
            <Info className={icon} /> Ver créditos
          </button>

          <button
            type="button"
            className={row}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              openPicker(track, { top: r.top, bottom: r.bottom, left: r.left, right: r.right });
            }}
          >
            <CirclePlus className={icon} /> Agregar a playlist
          </button>

          <button
            type="button"
            className={row}
            onClick={() =>
              close(() => {
                p.addToQueue(track);
                toast("Agregada a la fila");
              })
            }
          >
            <ListPlus className={icon} /> Agregar a la fila
          </button>

          {navigate && (
            <button type="button" className={row} onClick={() => close(() => navigate({ type: "queue" }))}>
              <ListMusic className={icon} /> Ir a fila
            </button>
          )}

          {(navigate || onOpenAlbum) && track.album?.id && (
            <button
              type="button"
              className={row}
              onClick={() =>
                close(() => {
                  const id = track.album!.id!;
                  if (onOpenAlbum) onOpenAlbum(id);
                  else navigate?.({ type: "album", id });
                })
              }
            >
              <Disc3 className={icon} /> Ir al álbum
            </button>
          )}

          {(navigate || onOpenArtist) && firstArtist?.id && (
            <button
              type="button"
              className={row}
              onClick={() =>
                close(() => {
                  const id = firstArtist.id!;
                  if (onOpenArtist) onOpenArtist(id);
                  else navigate?.({ type: "artist", id });
                })
              }
            >
              <MicVocal className={icon} /> Ir al artista
            </button>
          )}

          {canJam && (
            <button
              type="button"
              className={row}
              onClick={() => close(() => window.dispatchEvent(new CustomEvent("onda:open-jam")))}
            >
              <Users className={icon} /> Empezar una jam
            </button>
          )}

          <div className="mx-5 my-1.5 h-px bg-white/10" />

          {(track.videoId || track.spotifyId) && (
            offlineEntry ? (
              <button
                type="button"
                className={row}
                onClick={() =>
                  close(() => {
                    void removeTrackOffline(track.key);
                    toast("Descarga eliminada");
                  })
                }
              >
                <Trash2 className={icon} /> Quitar la descarga
              </button>
            ) : (
              <button
                type="button"
                className={row}
                disabled={!online || downloading}
                onClick={() => {
                  setDownloading(true);
                  void queueDownloads([track])
                    .then((added) => toast(added > 0 ? "Descarga en camino" : "Ya estaba descargada o en cola"))
                    .catch(() => toast("No se pudo iniciar la descarga"))
                    .finally(() => close());
                }}
              >
                {downloading ? <Loader2 className={`${icon} animate-spin`} /> : <Download className={icon} />}
                Descargar sin conexión
              </button>
            )
          )}

          {(track.spotifyId || track.videoId) && (
            <button type="button" className={row} onClick={() => close(() => openDedicate(track))}>
              <Gift className={icon} /> Dedicar esta canción
            </button>
          )}

          {(track.spotifyId || track.videoId) && (
            <button
              type="button"
              className={row}
              onClick={() => close(() => { const shared = chatTrackFrom(track); if (shared) shareToFriend({ kind: "track", track: shared }); })}
            >
              <MessageCircle className={icon} /> Enviar a un amigo
            </button>
          )}

          {track.spotifyId && (
            <button
              type="button"
              className={row}
              onClick={() =>
                close(() => {
                  void navigator.clipboard
                    ?.writeText(`https://open.spotify.com/track/${track.spotifyId}`)
                    .then(() => toast("Enlace de Spotify copiado"))
                    .catch(() => toast("No se pudo copiar el enlace"));
                })
              }
            >
              <Link2 className={icon} /> Copiar enlace
            </button>
          )}

          <div className="mx-5 my-1.5 h-px bg-white/10" />

          {/* Apagado automático con submenú en línea */}
          <button
            type="button"
            className={row}
            aria-expanded={sleepOpen}
            onClick={() => setSleepOpen((v) => !v)}
          >
            <Timer className={`${icon} ${sleepLabel ? "text-green" : ""}`} />
            <span className="min-w-0 flex-1">
              Apagado automático
              {sleepLabel && <span className="ml-2 text-[12px] font-bold text-green">· {sleepLabel}</span>}
            </span>
          </button>
          {sleepOpen && (
            <div className="px-5 pb-2">
              <div className="flex flex-wrap gap-1.5">
                {SLEEP_PRESETS.map((minutes) => {
                  const active =
                    p.sleepAt != null && p.sleepAt > 0 && Math.abs(p.sleepAt - Date.now() - minutes * 60000) < 45_000;
                  return (
                    <button
                      key={minutes}
                      type="button"
                      onClick={() => p.setSleepTimer(minutes)}
                      className={`inline-flex items-center gap-1 rounded-full px-3.5 py-2 text-xs font-extrabold transition-colors ${
                        active ? "bg-green text-black" : "bg-white/10 text-white hover:bg-white/15"
                      }`}
                    >
                      {active && <Check className="h-3.5 w-3.5" />}
                      {minutes} min
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => p.setSleepTimer(-1)}
                  className={`inline-flex items-center gap-1 rounded-full px-3.5 py-2 text-xs font-extrabold transition-colors ${
                    sleepEndOfTrack ? "bg-green text-black" : "bg-white/10 text-white hover:bg-white/15"
                  }`}
                >
                  {sleepEndOfTrack && <Check className="h-3.5 w-3.5" />}
                  Fin de la canción
                </button>
                {(sleepLabel || sleepEndOfTrack) && (
                  <button
                    type="button"
                    onClick={() => p.setSleepTimer(null)}
                    className="rounded-full bg-white/10 px-3.5 py-2 text-xs font-extrabold text-amber-200 hover:bg-white/15"
                  >
                    Desactivar
                  </button>
                )}
              </div>
            </div>
          )}

          <button
            type="button"
            className={row}
            onClick={() => close(() => void p.startRadio())}
          >
            <Radio className={icon} /> Ir a radio de la canción
          </button>

          {playlistId && (
            <button
              type="button"
              className={row}
              onClick={() => close(() => {
                setHiddenIn(playlistId, track, !hiddenHere);
                toast(hiddenHere ? "La canción vuelve a sonar en esta playlist." : "Oculta: sigue en la lista, pero se saltará al reproducirla.");
              })}
            >
              {hiddenHere ? <Eye className={icon} /> : <EyeOff className={icon} />}
              {hiddenHere ? "Mostrar en esta playlist" : "Ocultar en esta playlist"}
            </button>
          )}
          <button
            type="button"
            className={row}
            onClick={() => close(() => {
              if (snoozed) unsnoozeTrack(track.key);
              else snoozeTrack(track);
              toast(snoozed ? "Ya no está pospuesta." : `Pospuesta ${SNOOZE_DAYS} días: no sonará en ningún lado hasta entonces.`);
            })}
          >
            <AlarmClockOff className={icon} />
            {snoozed ? "Quitar de pospuestas" : `Posponer ${SNOOZE_DAYS} días`}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
