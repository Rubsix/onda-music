"use client";

import { Mic, MicOff } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { isAndroid, Onda } from "@/lib/native";

type RecognitionAlternative = { transcript?: string };
type RecognitionResult = ArrayLike<RecognitionAlternative> & { isFinal?: boolean };
type RecognitionEvent = { results: ArrayLike<RecognitionResult>; resultIndex?: number };
type RecognitionErrorEvent = { error?: string };
type SpeechRecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: RecognitionEvent) => void) | null;
  onerror: ((event: RecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};
type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;
type SpeechWindow = Window & {
  SpeechRecognition?: SpeechRecognitionConstructor;
  webkitSpeechRecognition?: SpeechRecognitionConstructor;
};

function browserSpeechError(code: string | undefined): string {
  switch (code) {
    case "not-allowed":
    case "service-not-allowed":
      return "Permite el micrófono en tu navegador para hablar con DJ Livi.";
    case "audio-capture":
      return "No encontramos un micrófono disponible en este dispositivo.";
    case "network":
      return "Falló la conexión del reconocimiento de voz. Inténtalo otra vez.";
    case "no-speech":
      return "No te escuché. Acércate al micrófono y prueba de nuevo.";
    case "aborted":
      return "";
    default:
      return "No pudimos reconocer tu voz. Inténtalo otra vez o escribe tu petición.";
  }
}

function nativeSpeechError(reason: unknown): string {
  const error = reason && typeof reason === "object" ? reason as { code?: string; message?: string } : {};
  if (error.code === "MICROPHONE_PERMISSION_DENIED") {
    return "Activa el permiso de micrófono para que DJ Livi pueda escucharte.";
  }
  if (error.code === "SPEECH_RECOGNIZER_UNAVAILABLE") {
    return "Este dispositivo no tiene un servicio de reconocimiento de voz disponible.";
  }
  if (error.message?.toLowerCase().includes("permission")) {
    return "Activa el permiso de micrófono para que DJ Livi pueda escucharte.";
  }
  return "No pudimos iniciar el reconocimiento de voz. Inténtalo de nuevo o escribe tu petición.";
}

export default function DjVoiceInputButton({
  onTranscript,
  disabled = false,
  className = "",
}: {
  /** Texto reconocido, listo para pasar al flujo habitual de peticiones de DJ Livi. */
  onTranscript: (transcript: string) => void;
  disabled?: boolean;
  className?: string;
}) {
  const [listening, setListening] = useState(false);
  const [error, setError] = useState("");
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const nativeRequestRef = useRef(false);
  const listeningRef = useRef(false);
  const mountedRef = useRef(false);
  const onTranscriptRef = useRef(onTranscript);
  const errorTimerRef = useRef<number | null>(null);

  useEffect(() => {
    onTranscriptRef.current = onTranscript;
  }, [onTranscript]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      listeningRef.current = false;
      recognitionRef.current?.abort();
      recognitionRef.current = null;
      if (errorTimerRef.current !== null) window.clearTimeout(errorTimerRef.current);
    };
  }, []);

  const showError = useCallback((message: string) => {
    if (!mountedRef.current || !message) return;
    setError(message);
    if (errorTimerRef.current !== null) window.clearTimeout(errorTimerRef.current);
    errorTimerRef.current = window.setTimeout(() => {
      if (mountedRef.current) setError("");
      errorTimerRef.current = null;
    }, 6_000);
  }, []);

  const finishListening = useCallback(() => {
    listeningRef.current = false;
    if (mountedRef.current) setListening(false);
  }, []);

  const deliverTranscript = useCallback((value: string) => {
    const transcript = value.trim();
    finishListening();
    if (!transcript) {
      showError("No te escuché. Acércate al micrófono y vuelve a intentarlo.");
      return;
    }
    if (mountedRef.current) setError("");
    onTranscriptRef.current(transcript);
  }, [finishListening, showError]);

  const startNativeRecognition = useCallback(async () => {
    nativeRequestRef.current = true;
    try {
      const result = await Onda.recognizeSpeech({ language: "es-CO" });
      if (!mountedRef.current) return;
      if (result.cancelled) {
        finishListening();
        return;
      }
      deliverTranscript(result.transcript ?? "");
    } catch (reason) {
      if (mountedRef.current) {
        finishListening();
        showError(nativeSpeechError(reason));
      }
    } finally {
      nativeRequestRef.current = false;
    }
  }, [deliverTranscript, finishListening, showError]);

  const startBrowserRecognition = useCallback((Constructor: SpeechRecognitionConstructor) => {
    let recognition: SpeechRecognitionLike;
    try {
      recognition = new Constructor();
      recognition.lang = "es-CO";
      recognition.continuous = false;
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;
    } catch {
      finishListening();
      showError("Este navegador no permite el reconocimiento de voz. Prueba con el dictado del teclado.");
      return;
    }

    recognitionRef.current = recognition;
    let settled = false;
    recognition.onresult = (event) => {
      if (settled) return;
      const result = event.results[event.resultIndex ?? 0] ?? event.results[0];
      const transcript = result?.[0]?.transcript ?? "";
      if (result?.isFinal === false) return;
      settled = true;
      recognitionRef.current = null;
      deliverTranscript(transcript);
    };
    recognition.onerror = (event) => {
      if (settled) return;
      settled = true;
      recognitionRef.current = null;
      finishListening();
      showError(browserSpeechError(event.error));
    };
    recognition.onend = () => {
      if (settled) return;
      settled = true;
      recognitionRef.current = null;
      finishListening();
      showError("No te escuché. Acércate al micrófono y vuelve a intentarlo.");
    };

    try {
      recognition.start();
    } catch {
      recognitionRef.current = null;
      finishListening();
      showError("No pudimos abrir el micrófono. Revisa el permiso del navegador e inténtalo otra vez.");
    }
  }, [deliverTranscript, finishListening, showError]);

  const beginListening = useCallback(() => {
    if (disabled || listeningRef.current) return;
    if (errorTimerRef.current !== null) window.clearTimeout(errorTimerRef.current);
    errorTimerRef.current = null;
    setError("");
    listeningRef.current = true;
    setListening(true);

    // Android usa el reconocedor nativo, que es más confiable en WebView y
    // presenta su propia confirmación de permiso/escucha. En web usamos Web Speech.
    if (isAndroid()) {
      void startNativeRecognition();
      return;
    }
    const speechWindow = window as SpeechWindow;
    const BrowserRecognition = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
    if (BrowserRecognition) {
      startBrowserRecognition(BrowserRecognition);
      return;
    }
    finishListening();
    showError("Este navegador no permite el reconocimiento de voz. Prueba con el dictado del teclado.");
  }, [disabled, finishListening, showError, startBrowserRecognition, startNativeRecognition]);

  const stopBrowserListening = useCallback(() => {
    if (!listeningRef.current || nativeRequestRef.current) return;
    try {
      recognitionRef.current?.stop();
    } catch {
      finishListening();
    }
  }, [finishListening]);

  const toggleListening = () => {
    if (listening) stopBrowserListening();
    else beginListening();
  };

  const statusText = listening ? "Escuchando en español…" : error;

  return (
    <div className={`relative inline-flex shrink-0 items-center ${className}`}>
      <button
        type="button"
        disabled={disabled}
        onClick={toggleListening}
        aria-label={listening ? "Escuchando tu petición a DJ Livi" : "Hablar con DJ Livi"}
        aria-pressed={listening}
        title={listening ? "Escuchando…" : "Pídele música a DJ Livi con tu voz"}
        className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${listening
          ? "border-rose-300/60 bg-rose-400/20 text-rose-100"
          : "border-cyan-200/25 bg-cyan-300/10 text-cyan-100 hover:border-cyan-200/60 hover:bg-cyan-300/20"
        }`}
      >
        {listening ? <MicOff className="h-4 w-4 animate-pulse" /> : <Mic className="h-4 w-4" />}
      </button>
      {statusText && (
        <span
          role={error ? "alert" : "status"}
          aria-live="polite"
          className={`absolute bottom-full right-0 z-20 mb-2 w-max max-w-[calc(100vw_-_2rem)] rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold shadow-lg ${error
            ? "border-amber-300/25 bg-[#201b12] text-amber-100"
            : "border-cyan-300/25 bg-[#101b22] text-cyan-100"
          }`}
        >
          {statusText}
        </span>
      )}
    </div>
  );
}
