"use client";

import { Loader2, Mic, Music2, Radio, RotateCcw, Square, X } from "lucide-react";
import { createPortal } from "react-dom";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAndroidBack } from "@/hooks/useAndroidBack";
import { apiFetch } from "@/lib/backend";

const MAX_RECORDING_MS = 10_000;

type Status = "idle" | "recording" | "recognizing" | "found" | "error";
type RecognizedSong = {
  title: string;
  artist: string;
  album: string | null;
  spotifyTrackId: string | null;
  spotifyUrl: string | null;
};

function audioMimeType(): string | undefined {
  if (typeof MediaRecorder === "undefined" || !MediaRecorder.isTypeSupported) return undefined;
  return ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4"]
    .find((type) => MediaRecorder.isTypeSupported(type));
}

function failureMessage(reason: string): string {
  switch (reason) {
    case "not_configured":
      return "La búsqueda por audio todavía no está configurada. Añade AUDD_API_TOKEN al servidor para activarla.";
    case "not_found":
      return "No reconocimos la canción. Prueba acercando el dispositivo a la música y vuelve a intentarlo.";
    case "rate_limited":
      return "Se hicieron muchas búsquedas seguidas. Espera un minuto y prueba otra vez.";
    case "file_too_large":
      return "La grabación superó el tamaño permitido. Inténtalo de nuevo.";
    case "unsupported_audio":
      return "Este formato de audio no es compatible con el buscador.";
    case "provider_unavailable":
    case "provider_error":
      return "El servicio de reconocimiento no respondió. Inténtalo de nuevo en un momento.";
    case "microphone":
      return "No pudimos acceder al micrófono. Revisa el permiso del navegador.";
    case "unsupported_browser":
      return "Este navegador no permite grabar audio desde la página.";
    case "too_short":
      return "No se captó suficiente audio. Mantén la música sonando mientras grabamos.";
    default:
      return "No se pudo identificar la canción. Inténtalo de nuevo.";
  }
}

export default function AudioSearchButton({
  onRecognized,
}: {
  onRecognized: (query: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<Status>("idle");
  const [elapsedMs, setElapsedMs] = useState(0);
  const [song, setSong] = useState<RecognizedSong | null>(null);
  const [error, setError] = useState("");
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [checkingConfig, setCheckingConfig] = useState(false);

  const openRef = useRef(false);
  const cancelledRef = useRef(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const startedAtRef = useRef(0);
  const timeoutRef = useRef<number | null>(null);
  const tickerRef = useRef<number | null>(null);

  const clearTimers = useCallback(() => {
    if (timeoutRef.current !== null) window.clearTimeout(timeoutRef.current);
    if (tickerRef.current !== null) window.clearInterval(tickerRef.current);
    timeoutRef.current = null;
    tickerRef.current = null;
  }, []);

  const releaseStream = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  }, []);

  const close = useCallback(() => {
    openRef.current = false;
    cancelledRef.current = true;
    clearTimers();
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") recorder.stop();
    else releaseStream();
    setOpen(false);
  }, [clearTimers, releaseStream]);

  useAndroidBack(open, () => { close(); return true; }, 95);
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [close, open]);

  useEffect(() => {
    return () => {
      cancelledRef.current = true;
      clearTimers();
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== "inactive") recorder.stop();
      releaseStream();
    };
  }, [clearTimers, releaseStream]);

  const identify = useCallback(async (blob: Blob) => {
    setStatus("recognizing");
    setError("");
    try {
      const extension = blob.type.includes("mp4") ? "m4a" : blob.type.includes("ogg") ? "ogg" : "webm";
      const file = new File([blob], `onda-audio-sample.${extension}`, {
        type: blob.type || "audio/webm",
      });
      const form = new FormData();
      form.append("file", file);
      const response = await apiFetch("/api/recognize", { method: "POST", body: form });
      const data = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        reason?: string;
        song?: RecognizedSong;
      };
      if (cancelledRef.current) return;
      if (data.ok && data.song?.title && data.song.artist) {
        setSong(data.song);
        setStatus("found");
      } else {
        setError(failureMessage(data.reason ?? "unknown"));
        setStatus("error");
      }
    } catch {
      if (cancelledRef.current) return;
      setError(failureMessage("network"));
      setStatus("error");
    }
  }, []);

  const startRecording = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError(failureMessage("unsupported_browser"));
      setStatus("error");
      return;
    }

    cancelledRef.current = false;
    setSong(null);
    setError("");
    setElapsedMs(0);

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
    } catch {
      if (cancelledRef.current) return;
      setError(failureMessage("microphone"));
      setStatus("error");
      return;
    }

    if (cancelledRef.current || !openRef.current) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }

    streamRef.current = stream;
    chunksRef.current = [];
    startedAtRef.current = Date.now();

    try {
      const mimeType = audioMimeType();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      recorderRef.current = recorder;
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onerror = () => {
        clearTimers();
        releaseStream();
        if (!cancelledRef.current) {
          setError(failureMessage("microphone"));
          setStatus("error");
        }
      };
      recorder.onstop = () => {
        clearTimers();
        recorderRef.current = null;
        releaseStream();
        if (cancelledRef.current) return;
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
        chunksRef.current = [];
        if (blob.size < 1_000) {
          setError(failureMessage("too_short"));
          setStatus("error");
          return;
        }
        void identify(blob);
      };
      recorder.start();
      setStatus("recording");

      tickerRef.current = window.setInterval(() => {
        setElapsedMs(Math.min(MAX_RECORDING_MS, Date.now() - startedAtRef.current));
      }, 200);
      timeoutRef.current = window.setTimeout(() => {
        if (recorder.state !== "inactive") recorder.stop();
      }, MAX_RECORDING_MS);
    } catch {
      clearTimers();
      releaseStream();
      setError(failureMessage("unsupported_browser"));
      setStatus("error");
    }
  }, [clearTimers, identify, releaseStream]);

  const stopRecording = () => {
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") recorder.stop();
  };

  const show = () => {
    cancelledRef.current = false;
    openRef.current = true;
    setStatus("idle");
    setError("");
    setSong(null);
    setElapsedMs(0);
    setConfigured(null);
    setCheckingConfig(true);
    setOpen(true);
    void apiFetch("/api/recognize", { cache: "no-store" })
      .then((response) => response.json())
      .then((data: { enabled?: boolean }) => {
        if (openRef.current) setConfigured(data.enabled === true);
      })
      .catch(() => {
        if (openRef.current) setConfigured(true);
      })
      .finally(() => {
        if (openRef.current) setCheckingConfig(false);
      });
  };

  const searchInOnda = () => {
    if (!song) return;
    onRecognized(`${song.title} ${song.artist}`.trim());
    close();
  };

  return (
    <>
      <button
        type="button"
        onClick={show}
        aria-label="Buscar una canción por audio"
        title="Buscar por audio, como Shazam"
        className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-white/10 bg-white/5 text-white/80 transition-all hover:border-green/40 hover:bg-green/10 hover:text-green-hi"
      >
        <Mic className="h-5 w-5" />
      </button>

      {open && typeof document !== "undefined" && createPortal(
        <div className="fixed inset-0 z-[95] grid place-items-center p-4">
          <button
            type="button"
            aria-label="Cerrar búsqueda por audio"
            className="absolute inset-0 cursor-default bg-black/75 backdrop-blur-md"
            onClick={close}
          />
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="audio-search-title"
            className="relative w-full max-w-sm animate-pop-in rounded-[2rem] border border-white/10 bg-[#141716] p-6 text-center shadow-[0_30px_100px_rgba(0,0,0,0.7)]"
          >
            <button
              type="button"
              onClick={close}
              aria-label="Cerrar"
              className="tap absolute right-4 top-4 grid h-9 w-9 place-items-center rounded-full text-white/60 hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>

            <div className="mx-auto mb-5 grid h-16 w-16 place-items-center rounded-full bg-green/10 text-green">
              {status === "recording" ? <Radio className="h-7 w-7 animate-pulse" /> : <Music2 className="h-7 w-7" />}
            </div>
            <p className="mb-1 text-[11px] font-extrabold uppercase tracking-[0.22em] text-green-hi">ONDA · reconocimiento de audio</p>
            <h2 id="audio-search-title" className="text-xl font-extrabold">¿Qué está sonando?</h2>
            <p className="mx-auto mt-2 max-w-xs text-xs leading-relaxed text-white/55">
              Acerca el dispositivo a la música. Grabaremos hasta 10 segundos para identificarla.
            </p>

            {status === "idle" && configured === false ? (
              <p className="mt-4 rounded-2xl border border-amber-200/15 bg-amber-200/[0.06] px-4 py-3 text-left text-[11px] leading-relaxed text-amber-100/90">
                {failureMessage("not_configured")}
              </p>
            ) : status === "idle" ? (
              <p className="mt-4 rounded-2xl bg-white/[0.04] px-4 py-3 text-[11px] leading-relaxed text-white/45">
                {checkingConfig ? "Comprobando el servicio de reconocimiento…" : "La muestra se envía a AudD para reconocer la canción y no se guarda en ONDA."}
              </p>
            ) : null}

            {status === "recording" && (
              <div className="mt-6">
                <div className="mb-3 flex h-10 items-center justify-center gap-1.5" aria-label="Grabando">
                  {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((bar) => (
                    <span
                      key={bar}
                      className="w-1 animate-eq1 rounded-full bg-green"
                      style={{ height: `${12 + ((bar * 13) % 24)}px`, animationDelay: `${bar * -90}ms` }}
                    />
                  ))}
                </div>
                <p className="text-sm font-bold tabular-nums text-white">Escuchando… {Math.ceil(elapsedMs / 1_000)} / 10 s</p>
                <div className="mx-auto mt-3 h-1.5 w-48 overflow-hidden rounded-full bg-white/10">
                  <div className="h-full rounded-full bg-green transition-[width]" style={{ width: `${(elapsedMs / MAX_RECORDING_MS) * 100}%` }} />
                </div>
              </div>
            )}

            {status === "recognizing" && (
              <div className="mt-7 flex flex-col items-center gap-3 text-sm font-semibold text-white/75">
                <Loader2 className="h-7 w-7 animate-spin text-green" />
                Analizando la grabación…
              </div>
            )}

            {status === "found" && song && (
              <div className="mt-6 rounded-2xl border border-green/20 bg-green/[0.07] p-4 text-left">
                <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-green-hi">Canción identificada</p>
                <p className="truncate text-lg font-extrabold">{song.title}</p>
                <p className="truncate text-sm text-white/60">{song.artist}</p>
                {song.album && <p className="mt-1 truncate text-xs text-white/40">{song.album}</p>}
              </div>
            )}

            {status === "error" && (
              <div className="mt-5 rounded-2xl border border-amber-200/15 bg-amber-200/[0.06] px-4 py-3 text-left text-xs leading-relaxed text-amber-100/90">
                {error}
              </div>
            )}

            <div className="mt-6 flex gap-2">
              {status === "recording" ? (
                <button
                  type="button"
                  onClick={stopRecording}
                  className="flex w-full items-center justify-center gap-2 rounded-full bg-green py-3 text-sm font-extrabold text-black transition-transform hover:scale-[1.02] active:scale-95"
                >
                  <Square className="h-4 w-4 fill-current" />
                  Detener y buscar
                </button>
              ) : status === "recognizing" ? (
                <button type="button" disabled className="flex w-full items-center justify-center rounded-full bg-white/10 py-3 text-sm font-bold text-white/50">
                  Identificando…
                </button>
              ) : status === "found" ? (
                <>
                  <button type="button" onClick={close} className="flex-1 rounded-full border border-white/15 py-3 text-sm font-bold text-white/80 hover:border-white/35">
                    Cerrar
                  </button>
                  <button type="button" onClick={searchInOnda} className="flex-[1.5] rounded-full bg-green py-3 text-sm font-extrabold text-black transition-transform hover:scale-[1.02] active:scale-95">
                    Buscar en ONDA
                  </button>
                </>
              ) : status === "error" ? (
                <>
                  <button type="button" onClick={close} className="flex-1 rounded-full border border-white/15 py-3 text-sm font-bold text-white/80 hover:border-white/35">
                    Cerrar
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setStatus("idle");
                      setError("");
                    }}
                    className="flex flex-1 items-center justify-center gap-2 rounded-full bg-white py-3 text-sm font-extrabold text-black"
                  >
                    <RotateCcw className="h-4 w-4" /> Reintentar
                  </button>
                </>
              ) : (
                <>
                  <button type="button" onClick={close} className="flex-1 rounded-full border border-white/15 py-3 text-sm font-bold text-white/80 hover:border-white/35">
                    Cancelar
                  </button>
                  <button
                    type="button"
                    onClick={() => void startRecording()}
                    disabled={checkingConfig || configured === false}
                    className="flex flex-[1.5] items-center justify-center gap-2 rounded-full bg-green py-3 text-sm font-extrabold text-black transition-transform hover:scale-[1.02] active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Mic className="h-4 w-4" />
                    {checkingConfig ? "Comprobando…" : configured === false ? "No configurado" : "Empezar a escuchar"}
                  </button>
                </>
              )}
            </div>
          </section>
        </div>,
        document.body,
      )}
    </>
  );
}
