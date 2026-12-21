"use client";

import { Check, Clock3, Copy, ExternalLink, Gift, Loader2, Mic, Music2, Plus, Scissors, Search, Share2, Sparkles, Square, Trash2, X } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { artistLine, toTrack, type SearchResults, type Track } from "@/lib/types";
import { sessionHeaders } from "@/lib/api";
import {
  MAIL_AUDIO_MAX_BYTES,
  MAIL_EXCERPT_MAX_MS,
  MAIL_EXCERPT_MIN_MS,
  MAIL_VOICE_NOTE_MAX_BYTES,
  MAIL_VOICE_NOTE_MAX_DURATION_MS,
  MAIL_MAX_TRACKS,
  MAIL_SCHEDULE_MAX_AHEAD_MS,
  MAIL_SCHEDULE_MIN_LEAD_MS,
  MAIL_THEME_IDS,
  type MailTheme,
  type MailTrack,
} from "@/lib/mail-repo";
import { useDismiss } from "@/hooks/useDismiss";
import { toast } from "@/lib/toast";
import { apiFetch } from "@/lib/backend";
import { giftLink } from "@/lib/public-web";
import { rememberMailHistoryItem } from "@/lib/mail-history";

/**
 * Buzón de canciones (lado REMITENTE): desde el menú de una canción se
 * genera un enlace de dedicatoria. El receptor puede ver información propia
 * del reproductor de YouTube; el nombre de quien envía no se comparte.
 *
 * Mismo patrón que PickerHost: estado en módulo + host único en la raiz,
 * para que el modal sobreviva a los re-renders/cierres del menu que lo
 * abrió.
 */

type DedicateState = { track: Track } | null;
let state: DedicateState = null;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => l());
}
export function openDedicate(track: Track) {
  state = { track };
  emit();
}
export function closeDedicate() {
  state = null;
  emit();
}
function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}
function useDedicateState(): DedicateState {
  return useSyncExternalStore(subscribe, () => state, () => null);
}

export function DedicateHost() {
  const s = useDedicateState();
  if (!s) return null;
  return <DedicateModal track={s.track} onClose={closeDedicate} />;
}

type Step = "form" | "sending" | "done";
type AudioMode = "youtube" | "upload" | "url";

const VOICE_NOTE_MAX_MS = MAIL_VOICE_NOTE_MAX_DURATION_MS;
const THEME_LABELS: Record<MailTheme, { label: string; emoji: string }> = {
  classic: { label: "Clásico", emoji: "💚" },
  birthday: { label: "Cumpleaños", emoji: "🎂" },
  love: { label: "Romántico", emoji: "💌" },
  friendship: { label: "Amistad", emoji: "🫶" },
  celebration: { label: "Fiesta", emoji: "🎉" },
  nostalgia: { label: "Nostalgia", emoji: "✨" },
};

function formatTime(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1_000));
  return `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, "0")}`;
}

function formatSchedule(ms: number): string {
  return new Intl.DateTimeFormat("es-CO", { dateStyle: "medium", timeStyle: "short" }).format(ms);
}

function toMailTrack(track: Track): MailTrack {
  return {
    spTrackId: track.spotifyId ?? null,
    videoId: track.videoId ?? null,
    title: track.title,
    artist: artistLine(track) || "Desconocido",
    message: null,
    durationMs: Number.isFinite(track.durationMs) && track.durationMs > 0 ? Math.floor(track.durationMs) : null,
    coverUrl: track.image ?? null,
    excerptStartMs: null,
    excerptEndMs: null,
  };
}

function DedicateModal({ track, onClose }: { track: Track; onClose: () => void }) {
  const [message, setMessage] = useState("");
  const [step, setStep] = useState<Step>("form");
  const [code, setCode] = useState("");
  const [err, setErr] = useState("");
  const [copied, setCopied] = useState(false);
  const [audioMode, setAudioMode] = useState<AudioMode>("youtube");
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [audioUrl, setAudioUrl] = useState("");
  const [theme, setTheme] = useState<MailTheme>("classic");
  const [miniMix, setMiniMix] = useState(false);
  const [selectedTracks, setSelectedTracks] = useState<MailTrack[]>([]);
  const [collectionTitle, setCollectionTitle] = useState("Nuestra mini-mixtape");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<Track[]>([]);
  const [searchingFor, setSearchingFor] = useState("");
  const [searchError, setSearchError] = useState("");
  const [scheduledLocal, setScheduledLocal] = useState("");
  const [guessEnabled, setGuessEnabled] = useState(false);
  const [guessClue, setGuessClue] = useState("");
  const [voiceNoteFile, setVoiceNoteFile] = useState<File | null>(null);
  const [voiceNotePreviewUrl, setVoiceNotePreviewUrl] = useState("");
  const [voiceNoteDurationMs, setVoiceNoteDurationMs] = useState(0);
  const [recording, setRecording] = useState(false);
  const [recordingMs, setRecordingMs] = useState(0);
  const [voiceNoteError, setVoiceNoteError] = useState("");
  const recorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recordingTimerRef = useRef<number | null>(null);
  const voiceNotePreviewUrlRef = useRef<string | null>(null);
  const voiceChunksRef = useRef<Blob[]>([]);
  const recordingStartedAtRef = useRef(0);
  const mountedRef = useRef(true);
  const [dedicateExcerpt, setDedicateExcerpt] = useState(false);
  const [excerptStartMs, setExcerptStartMs] = useState(0);
  const [excerptEndMs, setExcerptEndMs] = useState(() => Math.min(track.durationMs || 30_000, 30_000));
  const msgRef = useRef<HTMLTextAreaElement | null>(null);
  useDismiss(true, onClose, 85);

  useEffect(() => {
    msgRef.current?.focus();
  }, []);

  useEffect(() => {
    const query = searchQuery.trim();
    if (!miniMix || step !== "form" || query.length < 2) return;
    let active = true;
    const timer = window.setTimeout(() => {
      setSearchingFor(query);
      setSearchError("");
      void (async () => {
        try {
          const response = await apiFetch(`/api/spotify/search?q=${encodeURIComponent(query)}&type=track&limit=10&market=from_token`, {
            headers: sessionHeaders(),
            cache: "no-store",
          });
          const result = await response.json().catch(() => ({})) as SearchResults & { error?: { message?: string } };
          if (!active) return;
          if (!response.ok) {
            setSearchError(result.error?.message ?? "No se pudo buscar en Spotify.");
            setSearchResults([]);
            return;
          }
          setSearchResults((result.tracks?.items ?? []).map((item) => toTrack(item)));
        } catch {
          if (active) setSearchError("No se pudo completar la búsqueda. Inténtalo de nuevo.");
        } finally {
          if (active) setSearchingFor("");
        }
      })();
    }, 300);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [miniMix, searchQuery, step]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (recordingTimerRef.current !== null) window.clearInterval(recordingTimerRef.current);
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== "inactive") {
        recorder.ondataavailable = null;
        recorder.onstop = null;
        recorder.stop();
      }
      mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
      if (voiceNotePreviewUrlRef.current) URL.revokeObjectURL(voiceNotePreviewUrlRef.current);
    };
  }, []);

  const setVoiceNote = (file: File | null, durationMs = 0) => {
    if (voiceNotePreviewUrlRef.current) URL.revokeObjectURL(voiceNotePreviewUrlRef.current);
    voiceNotePreviewUrlRef.current = null;
    setVoiceNotePreviewUrl("");
    setVoiceNoteFile(file);
    setVoiceNoteDurationMs(file ? durationMs : 0);
    if (file) {
      const previewUrl = URL.createObjectURL(file);
      voiceNotePreviewUrlRef.current = previewUrl;
      setVoiceNotePreviewUrl(previewUrl);
    }
  };

  const stopVoiceRecording = () => {
    if (recordingTimerRef.current !== null) {
      window.clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") recorder.stop();
  };

  const startVoiceRecording = async () => {
    setVoiceNoteError("");
    setVoiceNote(null);
    setRecordingMs(0);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setVoiceNoteError("Este navegador no permite grabar audio aquí.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mountedRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      mediaStreamRef.current = stream;
      const mimeType = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"]
        .find((candidate) => MediaRecorder.isTypeSupported(candidate));
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recorderRef.current = recorder;
      voiceChunksRef.current = [];
      recordingStartedAtRef.current = Date.now();
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) voiceChunksRef.current.push(event.data);
        const totalSize = voiceChunksRef.current.reduce((total, chunk) => total + chunk.size, 0);
        if (totalSize > MAIL_VOICE_NOTE_MAX_BYTES && recorder.state !== "inactive") recorder.stop();
      };
      recorder.onerror = () => {
        setVoiceNoteError("La grabación se interrumpió. Inténtalo otra vez.");
        stopVoiceRecording();
      };
      recorder.onstop = () => {
        const elapsed = Math.min(Date.now() - recordingStartedAtRef.current, VOICE_NOTE_MAX_MS);
        setRecording(false);
        if (recordingTimerRef.current !== null) {
          window.clearInterval(recordingTimerRef.current);
          recordingTimerRef.current = null;
        }
        mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
        mediaStreamRef.current = null;
        const blob = new Blob(voiceChunksRef.current, { type: recorder.mimeType || "audio/webm" });
        voiceChunksRef.current = [];
        recorderRef.current = null;
        if (blob.size === 0) {
          setVoiceNoteError("No se capturó audio. Comprueba el micrófono e inténtalo otra vez.");
          return;
        }
        if (blob.size > MAIL_VOICE_NOTE_MAX_BYTES) {
          setVoiceNoteError("La nota superó el límite de 512 KiB. Grábala un poco más corta.");
          return;
        }
        const extension = blob.type.includes("mp4") ? "m4a" : blob.type.includes("ogg") ? "ogg" : "webm";
        setVoiceNote(new File([blob], `nota-de-voz.${extension}`, { type: blob.type || "audio/webm" }), elapsed);
      };
      recorder.start(250);
      setRecordingMs(0);
      setRecording(true);
      recordingTimerRef.current = window.setInterval(() => {
        const elapsed = Date.now() - recordingStartedAtRef.current;
        setRecordingMs(Math.min(elapsed, VOICE_NOTE_MAX_MS));
        if (elapsed >= VOICE_NOTE_MAX_MS && recorder.state !== "inactive") recorder.stop();
      }, 250);
    } catch (error) {
      if (!mountedRef.current) return;
      mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
      const denied = error instanceof DOMException && error.name === "NotAllowedError";
      setVoiceNoteError(denied ? "Permite el acceso al micrófono para grabar." : "No se pudo iniciar la grabación.");
    }
  };

  // En el shell Android el origen es onda.local: el regalo se comparte con el dominio público.
  const link = code ? giftLink(code) : "";
  const durationMs = Number.isFinite(track.durationMs) ? Math.max(0, Math.floor(track.durationMs)) : 0;
  const canSelectExcerpt = durationMs >= MAIL_EXCERPT_MIN_MS;
  const excerptMaxEndMs = Math.min(durationMs, excerptStartMs + MAIL_EXCERPT_MAX_MS);

  const updateExcerptStart = (value: string) => {
    const maxStartMs = Math.max(0, durationMs - MAIL_EXCERPT_MIN_MS);
    const start = Math.min(Math.max(0, Number(value) * 1_000), maxStartMs);
    const minEnd = start + MAIL_EXCERPT_MIN_MS;
    const maxEnd = Math.min(durationMs, start + MAIL_EXCERPT_MAX_MS);
    const currentEnd = Math.min(Math.max(excerptEndMs, minEnd), maxEnd);
    setExcerptStartMs(start);
    setExcerptEndMs(currentEnd);
  };

  const updateExcerptEnd = (value: string) => {
    const minEnd = excerptStartMs + MAIL_EXCERPT_MIN_MS;
    const maxEnd = Math.min(durationMs, excerptStartMs + MAIL_EXCERPT_MAX_MS);
    setExcerptEndMs(Math.min(Math.max(Number(value) * 1_000, minEnd), maxEnd));
  };

  const toggleMiniMix = (enabled: boolean) => {
    setMiniMix(enabled);
    setErr("");
    if (enabled) {
      setAudioMode("youtube");
      setAudioFile(null);
      setAudioUrl("");
      setVoiceNote(null);
      setVoiceNoteError("");
      setDedicateExcerpt(false);
      setSelectedTracks([toMailTrack(track)]);
    } else {
      setSelectedTracks([]);
      setSearchQuery("");
      setSearchResults([]);
    }
  };

  const addMixtapeTrack = (candidate: Track) => {
    const next = toMailTrack(candidate);
    const duplicate = selectedTracks.some((selected) =>
      (next.spTrackId && selected.spTrackId === next.spTrackId) ||
      (next.videoId && selected.videoId === next.videoId) ||
      (selected.title.toLocaleLowerCase() === next.title.toLocaleLowerCase() &&
        selected.artist.toLocaleLowerCase() === next.artist.toLocaleLowerCase()),
    );
    if (duplicate) {
      setErr("Esa canción ya está en la mini-mixtape.");
      return;
    }
    if (selectedTracks.length >= MAIL_MAX_TRACKS) return;
    setSelectedTracks((current) => [...current, next]);
    setErr("");
  };

  const create = async () => {
    if (audioMode === "upload" && !audioFile) {
      setErr("Elige un archivo de audio antes de generar el enlace.");
      return;
    }
    if (audioMode === "upload" && audioFile && audioFile.size > MAIL_AUDIO_MAX_BYTES) {
      setErr("El archivo supera el límite de 4 MiB.");
      return;
    }
    if (audioMode === "url" && !audioUrl.trim()) {
      setErr("Pega el enlace HTTPS al archivo de audio.");
      return;
    }
    if (miniMix && selectedTracks.length < 2) {
      setErr("Añade al menos dos canciones a la mini-mixtape.");
      return;
    }
    if (guessEnabled && !guessClue.trim()) {
      setErr("Escribe una pista para que la otra persona pueda adivinar.");
      return;
    }

    let scheduledAt: number | null = null;
    if (scheduledLocal) {
      const parsed = new Date(scheduledLocal).getTime();
      const now = Date.now();
      if (!Number.isFinite(parsed) || parsed < now + MAIL_SCHEDULE_MIN_LEAD_MS) {
        setErr("Elige una fecha y hora que estén al menos un minuto en el futuro.");
        return;
      }
      if (parsed > now + MAIL_SCHEDULE_MAX_AHEAD_MS) {
        setErr("Puedes programar el regalo hasta 90 días por adelantado.");
        return;
      }
      scheduledAt = Math.floor(parsed);
    }

    setStep("sending");
    setErr("");
    const firstGiftTrack = miniMix ? selectedTracks[0] : toMailTrack(track);
    const payload = {
      action: "create",
      audioMode,
      audioUrl: audioMode === "url" ? audioUrl.trim() : null,
      title: firstGiftTrack.title,
      artist: firstGiftTrack.artist,
      spTrackId: firstGiftTrack.spTrackId,
      videoId: firstGiftTrack.videoId,
      durationMs: firstGiftTrack.durationMs,
      coverUrl: firstGiftTrack.coverUrl,
      tracks: miniMix ? JSON.stringify(selectedTracks) : null,
      collectionTitle: miniMix ? collectionTitle.trim() : null,
      theme,
      scheduledAt,
      guessClue: guessEnabled ? guessClue.trim() : null,
      voiceNoteDurationMs: !miniMix && audioMode === "youtube" && voiceNoteFile ? voiceNoteDurationMs : null,
      message: message.trim() || null,
      excerptStartMs: !miniMix && audioMode === "youtube" && dedicateExcerpt ? excerptStartMs : null,
      excerptEndMs: !miniMix && audioMode === "youtube" && dedicateExcerpt ? excerptEndMs : null,
    };
    try {
      let res: Response;
      if ((audioMode === "upload" && audioFile) || (audioMode === "youtube" && voiceNoteFile)) {
        const form = new FormData();
        for (const [key, value] of Object.entries(payload)) {
          form.append(key, value == null ? "" : String(value));
        }
        if (audioMode === "upload" && audioFile) form.append("audioFile", audioFile);
        if (audioMode === "youtube" && voiceNoteFile) form.append("voiceNoteFile", voiceNoteFile);
        res = await apiFetch("/api/mail", { method: "POST", body: form });
      } else {
        res = await apiFetch("/api/mail", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
      }
      const d = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        code?: string;
        managementToken?: string;
        createdAt?: number;
        reason?: string;
      };
      if (d.ok && d.code) {
        setCode(d.code);
        if (d.managementToken) {
          rememberMailHistoryItem({
            code: d.code,
            managementToken: d.managementToken,
            title: firstGiftTrack.title,
            artist: firstGiftTrack.artist,
            collectionTitle: miniMix ? collectionTitle.trim() || "Nuestra mini-mixtape" : null,
            trackCount: miniMix ? selectedTracks.length : 1,
            scheduledAt,
            theme,
            createdAt: Number.isFinite(d.createdAt) ? Number(d.createdAt) : Date.now(),
          });
        }
        setStep("done");
      } else {
        setErr(
          d.reason === "bad_track"
            ? "Esta canción no se puede dedicar (falta su ID)."
            : d.reason === "bad_mixtape"
              ? "La mini-mixtape debe tener entre 2 y 5 canciones distintas de Spotify."
              : d.reason === "bad_schedule"
                ? "La fecha debe estar entre un minuto y 90 días en el futuro."
                : d.reason === "bad_excerpt"
                  ? "El fragmento debe durar entre 5 segundos y 2 minutos."
                  : d.reason === "bad_audio_file"
                    ? "El archivo debe ser un audio compatible y no superar 4 MiB."
                    : d.reason === "bad_audio_url"
                      ? "Usa un enlace HTTPS público y directo a un archivo de audio."
                      : d.reason === "audio_too_large"
                        ? "El archivo supera el límite de 4 MiB."
                        : d.reason === "bad_voice_note"
                          ? "La nota debe ser un audio compatible y no superar 512 KiB."
                          : d.reason === "voice_note_too_large"
                            ? "La nota de voz supera el límite de 512 KiB."
                            : "No se pudo crear el enlace. Inténtalo de nuevo.",
        );
        setStep("form");
      }
    } catch {
      setErr("Sin conexión con el servidor.");
      setStep("form");
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      toast("Enlace de dedicatoria copiado");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast("No se pudo copiar (cópialo a mano)");
    }
  };

  const artist = track.artists?.[0]?.name ?? "";

  return createPortal(
    <div className="fixed inset-0 z-[70] grid animate-fade-in place-items-center p-4">
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onClose} />
      <div role="dialog" aria-modal="true" aria-labelledby="dedicate-title" className="mailbox-modal dedicate-modal relative max-h-[92dvh] w-full max-w-md animate-pop-in overflow-y-auto rounded-[1.75rem] border border-white/10 p-6 pt-0 shadow-2xl">
        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar"
          className="tap absolute right-4 top-4 z-10 grid h-8 w-8 place-items-center rounded-full bg-black/25 text-white transition-colors hover:bg-black/40"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="mailbox-hero relative -mx-6 mb-5 flex items-center gap-4 overflow-hidden px-6 pb-6 pt-6 pr-12">
          <div aria-hidden="true" className="mailbox-hero__stripes" />
          <span className="mailbox-hero__envelope" aria-hidden="true">
            <span className="mailbox-hero__flap" />
            <Gift className="relative mt-2 h-5 w-5 text-[#c81d4e]" />
          </span>
          <div className="relative">
            <h2 id="dedicate-title" className="text-xl font-black tracking-tight">{miniMix ? "Crear una mini-mixtape" : "Dedicar esta canción"}</h2>
            <p className="text-xs text-white/80">
              {miniMix ? "Elige varias canciones para un solo regalo." : "Elige YouTube, sube un audio o pega un enlace directo."}
            </p>
          </div>
        </div>

        <div className="dedicate-song-stamp mb-4 flex items-center gap-3 px-3 py-3">
          {track.image && <img src={track.image} alt="" className="dedicate-song-stamp__cover" />}
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-bold">{track.title}</p>
            <p className="truncate text-xs text-sub">{artist}</p>
          </div>
        </div>

        {(step === "form" || step === "sending") && (
          <>
            <label className="mb-4 flex cursor-pointer items-start gap-3 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3">
              <input
                type="checkbox"
                checked={miniMix}
                disabled={step === "sending" || recording}
                onChange={(event) => toggleMiniMix(event.target.checked)}
                className="mt-1 h-4 w-4 accent-[#1db954]"
              />
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-green/15 text-green-hi"><Music2 className="h-4 w-4" /></span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-extrabold">Crear mini-mixtape</span>
                <span className="mt-0.5 block text-[11px] leading-relaxed text-sub">Junta de 2 a {MAIL_MAX_TRACKS} canciones en un solo regalo.</span>
              </span>
            </label>

            {miniMix && (
              <section className="mb-4 rounded-2xl border border-green/20 bg-green/[0.045] p-4">
                <label htmlFor="dedicate-mix-title" className="mb-2 block text-xs font-bold text-sub">Nombre del regalo musical</label>
                <input
                  id="dedicate-mix-title"
                  type="text"
                  value={collectionTitle}
                  onChange={(event) => setCollectionTitle(event.target.value.slice(0, 80))}
                  maxLength={80}
                  disabled={step === "sending"}
                  className="mb-3 w-full rounded-xl border border-white/10 bg-black/20 px-3 py-2.5 text-sm outline-none focus:border-green/60"
                />
                <div className="mb-4 space-y-2">
                  {selectedTracks.map((selected, index) => (
                    <div key={`${selected.spTrackId ?? selected.videoId ?? selected.title}-${index}`} className="flex items-center gap-3 rounded-xl bg-white/[0.045] px-3 py-2.5">
                      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-green/15 text-[11px] font-extrabold text-green-hi">{index + 1}</span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-bold">{selected.title}</p>
                        <p className="truncate text-[11px] text-sub">{selected.artist}</p>
                        <textarea
                          value={selected.message ?? ""}
                          onChange={(event) => {
                            const value = event.target.value.slice(0, 160);
                            setSelectedTracks((current) => current.map((item, currentIndex) =>
                              currentIndex === index ? { ...item, message: value.trim() ? value : null } : item,
                            ));
                          }}
                          rows={1}
                          maxLength={160}
                          disabled={step === "sending"}
                          aria-label={`Mensaje para ${selected.title}`}
                          placeholder="Nota personal para esta canción…"
                          className="mt-1.5 w-full resize-y rounded-lg border border-white/10 bg-black/20 px-2.5 py-2 text-[11px] outline-none placeholder:text-white/30 focus:border-green/50"
                        />
                      </div>
                      <button
                        type="button"
                        aria-label={`Quitar ${selected.title}`}
                        disabled={step === "sending"}
                        onClick={() => setSelectedTracks((current) => current.filter((_, currentIndex) => currentIndex !== index))}
                        className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-sub hover:bg-white/10 hover:text-white disabled:opacity-40"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                  <p className="text-right text-[11px] text-white/40">{selectedTracks.length}/{MAIL_MAX_TRACKS} canciones</p>
                </div>
                <label htmlFor="dedicate-mix-search" className="mb-2 block text-xs font-bold text-sub">Añade canciones desde Spotify</label>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-sub" />
                  <input
                    id="dedicate-mix-search"
                    type="search"
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                    disabled={step === "sending" || selectedTracks.length >= MAIL_MAX_TRACKS}
                    placeholder="Busca por canción o artista…"
                    className="w-full rounded-xl border border-white/10 bg-black/20 py-2.5 pl-9 pr-10 text-sm outline-none placeholder:text-sub focus:border-green/60"
                  />
                  {searchingFor === searchQuery.trim() && <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-green-hi" />}
                </div>
                {searchError && <p role="alert" className="mt-2 text-[11px] text-amber-200">{searchError}</p>}
                {searchQuery.trim().length >= 2 && (
                  <div className="mt-2 max-h-48 space-y-1 overflow-y-auto">
                    {searchResults.map((result) => {
                      const candidate = toMailTrack(result);
                      const exists = selectedTracks.some((selected) =>
                        (candidate.spTrackId && selected.spTrackId === candidate.spTrackId) ||
                        (candidate.videoId && selected.videoId === candidate.videoId) ||
                        (selected.title.toLocaleLowerCase() === candidate.title.toLocaleLowerCase() && selected.artist.toLocaleLowerCase() === candidate.artist.toLocaleLowerCase()),
                      );
                      return (
                        <button
                          key={result.key}
                          type="button"
                          disabled={step === "sending" || exists || selectedTracks.length >= MAIL_MAX_TRACKS}
                          onClick={() => addMixtapeTrack(result)}
                          className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors hover:bg-white/[0.07] disabled:opacity-45"
                        >
                          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-white/10 text-green-hi">
                            {exists ? <Check className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-bold">{result.title}</span>
                            <span className="block truncate text-[11px] text-sub">{artistLine(result)}</span>
                          </span>
                          <span className="text-[11px] font-bold text-white/40">{exists ? "Añadida" : "Añadir"}</span>
                        </button>
                      );
                    })}
                    {!searchingFor && searchResults.length === 0 && !searchError && <p className="px-3 py-3 text-[11px] text-sub">Sin resultados para esta búsqueda.</p>}
                  </div>
                )}
              </section>
            )}

            {!miniMix && <fieldset className="mb-4">
              <legend className="mb-2 text-xs font-bold text-sub">Fuente del audio</legend>
              <div className="grid grid-cols-3 gap-2">
                {([
                  ["youtube", "YouTube"],
                  ["upload", "Subir audio"],
                  ["url", "Pegar enlace"],
                ] as const).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={audioMode === mode}
                    disabled={step === "sending" || recording}
                    onClick={() => {
                      if (mode !== "youtube") {
                        setVoiceNote(null);
                        setVoiceNoteError("");
                      }
                      setAudioMode(mode);
                    }}
                    className={`rounded-xl border px-2 py-2 text-xs font-bold transition-colors ${audioMode === mode ? "border-green bg-green/15 text-green-hi" : "border-white/10 bg-white/[0.03] text-sub hover:border-white/25"} disabled:opacity-60`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </fieldset>}

            {!miniMix && audioMode === "upload" && (
              <div className="mb-4 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
                <label htmlFor="dedicate-audio-file" className="mb-2 block text-xs font-bold text-white">
                  Archivo de audio
                </label>
                <input
                  id="dedicate-audio-file"
                  type="file"
                  accept="audio/*,.mp3,.m4a,.aac,.wav,.ogg,.opus,.flac,.webm"
                  disabled={step === "sending"}
                  onChange={(event) => setAudioFile(event.target.files?.[0] ?? null)}
                  className="block w-full text-xs text-sub file:mr-3 file:rounded-full file:border-0 file:bg-green file:px-3 file:py-2 file:text-xs file:font-bold file:text-black"
                />
                <p className="mt-2 text-[11px] leading-relaxed text-sub">
                  MP3, M4A, AAC, WAV, OGG, FLAC o WebM; máximo 4 MiB.
                </p>
                {audioFile && (
                  <p className="mt-2 truncate text-[11px] text-green-hi" title={audioFile.name}>
                    {audioFile.name} · {(audioFile.size / (1024 * 1024)).toFixed(2)} MiB
                  </p>
                )}
              </div>
            )}

            {!miniMix && audioMode === "url" && (
              <div className="mb-4 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
                <label htmlFor="dedicate-audio-url" className="mb-2 block text-xs font-bold text-white">
                  Enlace al archivo de audio
                </label>
                <input
                  id="dedicate-audio-url"
                  type="url"
                  inputMode="url"
                  value={audioUrl}
                  onChange={(event) => setAudioUrl(event.target.value)}
                  disabled={step === "sending"}
                  placeholder="https://…/cancion.mp3"
                  className="w-full rounded-xl border border-white/10 bg-black/20 px-3 py-2.5 text-sm outline-none placeholder:text-sub focus:border-green/60"
                />
                <p className="mt-2 text-[11px] leading-relaxed text-sub">
                  Debe ser un enlace HTTPS público y directo al archivo, no una página de YouTube.
                </p>
              </div>
            )}

            {!miniMix && audioMode !== "youtube" && (
              <p className="mb-3 rounded-xl border border-green/15 bg-green/[0.05] px-3 py-2 text-[11px] leading-relaxed text-sub">
                Se reproducirá el archivo que elegiste, en lugar de «{track.title}».
              </p>
            )}

            {!miniMix && audioMode === "youtube" && (
              <section className="mb-4 rounded-2xl border border-green/20 bg-green/[0.055] p-4 text-left">
                <div className="mb-3 flex items-center gap-3">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-green/15 text-green-hi">
                    <Mic className="h-4 w-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-bold text-white">Añade una nota de voz</span>
                    <span className="block text-[11px] leading-relaxed text-sub">Se escuchará junto a la canción · hasta 45 s.</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => (recording ? stopVoiceRecording() : void startVoiceRecording())}
                    disabled={step === "sending"}
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-2 text-xs font-extrabold transition-colors disabled:opacity-50 ${recording ? "bg-red-400/15 text-red-200 hover:bg-red-400/25" : "bg-green text-black hover:bg-green-hi"}`}
                  >
                    {recording ? <Square className="h-3.5 w-3.5 fill-current" /> : <Mic className="h-3.5 w-3.5" />}
                    {recording ? `Detener · ${formatTime(recordingMs)}` : voiceNoteFile ? "Grabar otra" : "Grabar"}
                  </button>
                </div>
                <p className="mb-3 text-[11px] leading-relaxed text-white/40">
                  El audio se guarda como parte de la dedicatoria. Límite: 512 KiB; el navegador pedirá permiso para usar el micrófono.
                </p>
                {voiceNoteFile && voiceNotePreviewUrl && (
                  <div className="flex items-center gap-2">
                    <audio src={voiceNotePreviewUrl} controls preload="metadata" aria-label="Vista previa de tu nota de voz" className="h-10 min-w-0 flex-1" />
                    <button
                      type="button"
                      onClick={() => setVoiceNote(null)}
                      aria-label="Quitar nota de voz"
                      className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-sub transition-colors hover:bg-white/10 hover:text-white"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                )}
                {recording && <p className="mt-2 text-[11px] font-semibold text-red-200" role="status">Grabando… {formatTime(recordingMs)} / {formatTime(VOICE_NOTE_MAX_MS)}</p>}
                {voiceNoteError && <p className="mt-2 text-[11px] leading-relaxed text-amber-200" role="alert">{voiceNoteError}</p>}
              </section>
            )}

            {!miniMix && <>
            <label className={`mb-2 flex items-center gap-3 rounded-2xl border px-4 py-3 ${canSelectExcerpt && audioMode === "youtube" ? "cursor-pointer border-white/10 bg-white/[0.03]" : "border-white/5 opacity-50"}`}>
              <input
                type="checkbox"
                checked={audioMode === "youtube" && dedicateExcerpt}
                disabled={!canSelectExcerpt || audioMode !== "youtube" || step === "sending"}
                onChange={(e) => setDedicateExcerpt(e.target.checked)}
                className="h-4 w-4 accent-[#1db954]"
              />
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white/5 text-green">
                <Scissors className="h-4 w-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-bold">Dedicar solo una parte</span>
                <span className="block text-[11px] leading-relaxed text-sub">
                  {audioMode !== "youtube"
                    ? "La selección de fragmento solo aplica al reproductor de YouTube."
                    : canSelectExcerpt
                      ? "El reproductor de YouTube reproducirá únicamente el fragmento que elijas."
                      : "No conocemos la duración de esta canción."}
                </span>
              </span>
            </label>

            {audioMode === "youtube" && dedicateExcerpt && canSelectExcerpt && (
              <div className="mb-4 space-y-3 rounded-2xl border border-green/20 bg-green/[0.06] px-4 py-3">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-xs font-bold text-white">Elige el fragmento</p>
                  <span className="rounded-full bg-green/15 px-2.5 py-1 text-[11px] font-bold tabular-nums text-green-hi">
                    {formatTime(excerptStartMs)} – {formatTime(excerptEndMs)}
                  </span>
                </div>
                <label className="block text-[11px] font-semibold text-sub">
                  Desde {formatTime(excerptStartMs)}
                  <input
                    aria-label="Inicio del fragmento"
                    type="range"
                    min={0}
                    max={Math.max(0, Math.floor((durationMs - MAIL_EXCERPT_MIN_MS) / 1_000))}
                    step={1}
                    value={Math.floor(excerptStartMs / 1_000)}
                    onChange={(e) => updateExcerptStart(e.target.value)}
                    disabled={step === "sending"}
                    className="onda-range mt-2 block w-full"
                  />
                </label>
                <label className="block text-[11px] font-semibold text-sub">
                  Hasta {formatTime(excerptEndMs)}
                  <input
                    aria-label="Final del fragmento"
                    type="range"
                    min={Math.ceil((excerptStartMs + MAIL_EXCERPT_MIN_MS) / 1_000)}
                    max={Math.floor(excerptMaxEndMs / 1_000)}
                    step={1}
                    value={Math.floor(excerptEndMs / 1_000)}
                    onChange={(e) => updateExcerptEnd(e.target.value)}
                    disabled={step === "sending"}
                    className="onda-range mt-2 block w-full"
                  />
                </label>
                <p className="text-[11px] leading-relaxed text-sub">
                  Duración permitida: de 5 segundos a 2 minutos.
                </p>
              </div>
            )}
            </>}

            <fieldset className="mb-4">
              <legend className="mb-2 text-xs font-bold text-sub">Tema del sobre</legend>
              <div className="grid grid-cols-3 gap-2">
                {MAIL_THEME_IDS.map((themeId) => {
                  const option = THEME_LABELS[themeId];
                  return (
                    <button
                      key={themeId}
                      type="button"
                      aria-pressed={theme === themeId}
                      disabled={step === "sending"}
                      onClick={() => setTheme(themeId)}
                      className={`rounded-xl border px-2 py-2 text-xs font-bold transition-colors ${theme === themeId ? "border-green/50 bg-green/15 text-white" : "border-white/10 bg-white/[0.03] text-sub hover:border-white/25"} disabled:opacity-60`}
                    >
                      <span className="mr-1.5" aria-hidden="true">{option.emoji}</span>{option.label}
                    </button>
                  );
                })}
              </div>
            </fieldset>

            <label className="mb-4 flex cursor-pointer items-start gap-3 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3">
              <input
                type="checkbox"
                checked={guessEnabled}
                disabled={step === "sending"}
                onChange={(event) => setGuessEnabled(event.target.checked)}
                className="mt-1 h-4 w-4 accent-[#1db954]"
              />
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-green/15 text-green-hi"><Sparkles className="h-4 w-4" /></span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-extrabold">Sorpresa con adivinanza</span>
                <span className="mt-0.5 block text-[11px] leading-relaxed text-sub">La canción quedará oculta hasta responder o elegir revelarla.</span>
              </span>
            </label>
            {guessEnabled && (
              <div className="mb-4 rounded-2xl border border-green/20 bg-green/[0.045] p-4">
                <label htmlFor="dedicate-clue" className="mb-2 block text-xs font-bold text-sub">Escribe una pista</label>
                <textarea
                  id="dedicate-clue"
                  value={guessClue}
                  onChange={(event) => setGuessClue(event.target.value.slice(0, 120))}
                  rows={2}
                  maxLength={120}
                  disabled={step === "sending"}
                  placeholder="«La escuchamos en aquel viaje por carretera…»"
                  className="w-full resize-none rounded-xl border border-white/10 bg-black/20 px-3 py-2.5 text-sm outline-none placeholder:text-sub focus:border-green/60"
                />
                <p className="mt-2 text-[11px] leading-relaxed text-sub">La respuesta puede ser el título o artista de la primera canción.</p>
              </div>
            )}

            <section className="mb-4 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
              <div className="mb-2 flex items-center gap-2 text-xs font-bold text-white"><Clock3 className="h-4 w-4 text-green-hi" /> Apertura programada</div>
              <label htmlFor="dedicate-schedule" className="mb-2 block text-[11px] text-sub">Elige cuándo podrá abrirlo</label>
              <input
                id="dedicate-schedule"
                type="datetime-local"
                value={scheduledLocal}
                onChange={(event) => setScheduledLocal(event.target.value)}
                disabled={step === "sending"}
                className="w-full rounded-xl border border-white/10 bg-black/20 px-3 py-2.5 text-sm text-white outline-none focus:border-green/60"
              />
              <p className="mt-2 text-[11px] leading-relaxed text-sub">Déjalo vacío para abrirlo ahora. Puedes programarlo entre 1 minuto y 90 días; se usa tu hora local.</p>
            </section>

            <label className="mb-1 block text-xs font-bold text-sub" htmlFor="dedicate-msg">
              Mensaje opcional (anónimo)
            </label>
            <textarea
              id="dedicate-msg"
              ref={msgRef}
              value={message}
              onChange={(e) => setMessage(e.target.value.slice(0, 160))}
              rows={2}
              placeholder="«Solo quería que la escucharas hoy…»"
              className="mb-1 w-full resize-none rounded-2xl border border-white/10 bg-white/5 px-4 py-3 text-sm outline-none placeholder:text-sub focus:border-white/30"
            />
            <p className="mb-4 text-right text-[11px] tabular-nums text-sub">{message.length}/160</p>

            {err && <p className="mb-3 text-xs text-amber-200">{err}</p>}

            <div className="flex gap-2">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 rounded-full border border-white/15 py-2.5 text-sm font-bold transition-colors hover:border-white/40"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void create()}
                disabled={step === "sending" || recording}
                className="flex flex-[2] items-center justify-center gap-2 rounded-full bg-green py-2.5 text-sm font-extrabold text-black transition-transform hover:scale-[1.02] active:scale-95 disabled:opacity-60"
              >
                {step === "sending" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Gift className="h-4 w-4" />
                )}
                {step === "sending" ? "Creando enlace…" : miniMix ? "Crear mini-mixtape" : "Generar enlace"}
              </button>
            </div>
          </>
        )}

        {step === "done" && (
          <div className="animate-fade-up text-center">
            <p className="mb-4 text-sm leading-relaxed text-sub">
              Comparte este enlace: {miniMix
                ? <>abrirá <strong className="text-white">{collectionTitle.trim() || "Nuestra mini-mixtape"}</strong> con {selectedTracks.length} canciones.</>
                : audioMode === "youtube"
                  ? <>abrirá el reproductor visible de YouTube{dedicateExcerpt ? " con el fragmento elegido" : ""}.</>
                  : <>reproducirá el audio {audioMode === "upload" ? "que subiste" : "del enlace indicado"}.</>}
              {voiceNoteFile && !miniMix ? " También incluirá tu nota de voz." : ""}
              {scheduledLocal && <span className="mt-2 block text-green-hi">Disponible el {formatSchedule(new Date(scheduledLocal).getTime())}.</span>}
              {guessEnabled && <span className="mt-1 block">La persona recibirá una pista antes de descubrir la canción.</span>}
            </p>
            <div className="mb-4 grid grid-cols-[auto_minmax(0,1fr)] items-center gap-4 rounded-2xl border border-white/10 bg-white/[0.04] p-4 text-left">
              <div className="rounded-xl bg-white p-2 shadow-lg">
                <QRCodeSVG
                  value={link}
                  size={128}
                  level="M"
                  bgColor="#ffffff"
                  fgColor="#07120b"
                  title="Código QR de la dedicatoria"
                />
              </div>
              <div className="min-w-0">
                <p className="mb-2 text-xs font-bold text-white">Escanea para abrir</p>
                <p className="mb-3 break-all text-xs leading-relaxed text-sub">{link}</p>
                <p className="text-[11px] leading-relaxed text-white/40">El QR solo contiene el enlace privado de la dedicatoria.</p>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => void copy()}
                className="flex items-center justify-center gap-1.5 rounded-full bg-white px-2 py-2.5 text-xs font-extrabold text-black transition-transform hover:scale-[1.02] active:scale-95"
              >
                {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                {copied ? "Copiado" : "Copiar"}
              </button>
              <a
                href={`https://wa.me/?text=${encodeURIComponent(miniMix ? `Te preparé una mini-mixtape de ${selectedTracks.length} canciones 🎶 ${link}` : `Te dediqué una canción 💌 ${link}`)}`}
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-center gap-1.5 rounded-full bg-green px-2 py-2.5 text-xs font-extrabold text-black transition-transform hover:scale-[1.02] active:scale-95"
              >
                <Share2 className="h-4 w-4" />
                WhatsApp
              </a>
              <button
                type="button"
                onClick={() => window.open(link, "_blank", "noopener")}
                className="flex items-center justify-center gap-1.5 rounded-full border border-white/15 px-2 py-2.5 text-xs font-bold transition-colors hover:border-white/40"
              >
                <ExternalLink className="h-4 w-4" />
                Vista
              </button>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
