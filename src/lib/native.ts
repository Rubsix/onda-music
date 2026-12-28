"use client";

import type { MixConfig, TrackAnalysis, TransitionProgram } from "@/lib/transitions";
import type { ListeningControls } from "@/lib/listening-controls";
import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import type { DownloadPlaylistRef } from "@/lib/download-collections";
import type { Track } from "@/lib/types";
import type { DownloadQuality } from "@/lib/download-quality";

export const isAndroid = () => Capacitor.getPlatform() === "android";

export type DownloadStatus = "queued" | "resolving" | "downloading" | "completed" | "failed" | "cancelled";
export interface NativeDownload {
  key: string;
  track: Track;
  status: DownloadStatus;
  progress: number;
  bytes: number;
  totalBytes: number;
  at: number;
  videoId?: string;
  url?: string;
  mime?: string;
  quality?: DownloadQuality;
  /** Los archivos sin marca (antes de este campo) se consideran manuales. */
  origin?: "manual" | "automatic";
  /** Las descargas de álbumes/playlists se encolan antes que las pistas sueltas. */
  priority?: "normal" | "collection" | "automatic";
  error?: string;
  errorCode?: string;
  errorStage?: string;
  playlists?: DownloadPlaylistRef[];
}
export interface NativeNotificationAction {
  id: number;
  action: "like";
  track: Track;
  liked: boolean;
}
export interface NativePlayerState {
  queue: Track[];
  queueIndex: number;
  paused: boolean;
  /** Actual Media3 output; optional for older installed APKs. */
  playing?: boolean;
  buffering: boolean;
  positionMs: number;
  durationMs: number;
  volume: number;
  repeatMode: number;
  shuffleEnabled: boolean;
  /** Secuencia que solo avanza cuando el aleatorio se alterna desde la notificación; no en cada snapshot. */
  shuffleSeq?: number;
  liked: boolean;
  sleepAt: number | null;
  crossfadeSec: number;
  crossfading: boolean;
  playbackSpeed: number;
  pitchSemitones: number;
  /** Efecto 8D (audio envolvente): ajustes aplicados al procesador nativo. */
  spatial8dEnabled?: boolean;
  spatial8dDepth?: number;
  spatial8dCycle?: number;
  spatial8dRoom?: number;
  /** Sesión del Mezclador DJ en curso (A fundiendo hacia B). */
  mixing?: boolean;
  /** La transición entre canciones está sonando ahora (A y B a la vez). */
  mixLive?: boolean;
  /** Índice en la cola de la canción que entra durante la transición (-1 si no hay). */
  mixIncomingIndex?: number;
  error: string | null;
  /** Código del error (AUDIO_PROVIDER_BLOCKED = YouTube rechaza esta red por un rato). */
  errorCode?: string | null;
  /** Aviso breve del servicio (p. ej. «X no está en YouTube: sigue la siguiente») y cuándo ocurrió. */
  notice?: string | null;
  noticeAt?: number;
  contextId: string | null;
}
export interface NativeEqualizer {
  gains: number[];
  preamp: number;
  enabled: boolean;
  /** Normalización de volumen: refuerzo fijo (+3 dB) para canciones bajas. */
  normalize?: boolean;
}
export interface AudioEvent {
  at: number;
  /** refused: YouTube rechazó · retried: el reintento sirvió · blocked: la red quedó frenada. */
  kind: "refused" | "retried" | "blocked";
  network: string;
  detail: string;
}

export interface AudioDiagnostic {
  ok: boolean; cacheHit?: boolean; warmupJoin?: boolean; stage: string; code?: string; httpStatus?: number;
  provider?: string; mime?: string; videoId?: string;
  resolutionPath?: string; searchPath?: string; timing?: Record<string, number>;
  lastPlayback?: {
    hasTrack?: boolean; startupTrackKey?: string | null; currentTrackKey?: string | null; lastPlaybackMatchesCurrent?: boolean;
    startupMs?: number | null; startupCallbackMs?: number | null; resolutionMs?: number | null;
    resolutionPath?: string | null; searchPath?: string | null; resolution?: Record<string, number>; cacheHit?: boolean; warmupJoin?: boolean;
    preloadedBeforePlayback?: boolean; preloadLeadMs?: number | null;
    bufferingMs?: number | null; bufferingToReadyMs?: number | null; rebufferingMs?: number | null; rebufferToReadyMs?: number | null;
    httpOpenStartedMs?: number | null; mediaOpenMs?: number | null; httpOpenLatencyMs?: number | null;
    firstByteMs?: number | null; firstByteAfterOpenMs?: number | null; readyMs?: number | null; readyToPlayingMs?: number | null;
    playingMs?: number | null; sourceRetries?: number; failedOpenMs?: number | null;
    failedResolutionMs?: number | null; failedResolutionPath?: string | null; failedResolution?: Record<string, number>;
    failedErrorCode?: string | null;
    networkTransfers?: number; bytesReceived?: number; sinceLastDataMs?: number;
  };
  message: string; elapsedMs: number; androidSdk: number; device: string; appVersion: string; test: string;
}
export interface OndaPlugin {
  checkAudio(options: { backend: string }): Promise<AudioDiagnostic>;
  /** Historial de rechazos de YouTube guardado en el teléfono. `clear` lo borra. */
  audioEvents(options: { clear?: boolean }): Promise<{ events: AudioEvent[] }>;
  /** matchOnly: solo busca la coincidencia en YouTube (sin extraer audio), hasta 5 pistas. */
  /** visible: filas en pantalla ahora; pasan al frente de la cola del teléfono. */
  /** visible: filas en pantalla (solo se busca cuál es el video, sin pedir su enlace de audio). */
  prefetch(options: { tracks: Track[]; backend: string; matchOnly?: boolean; visible?: boolean }): Promise<void>;
  /** De estas canciones, las que suenan sin red ni YouTube: descargadas o enteras en la caché. */
  offlineKeys(options: { keys: string[] }): Promise<{ keys: string[] }>;
  getState(): Promise<NativePlayerState>;
  getPendingNotificationActions(): Promise<{ actions: NativeNotificationAction[] }>;
  ackNotificationAction(options: { id: number }): Promise<void>;
  setQueue(options: { tracks: Track[]; index: number; positionMs?: number; play: boolean; backend: string; contextId: string | null }): Promise<void>;
  updateQueue(options: { tracks: Track[]; index: number; contextId: string | null }): Promise<void>;
  startJamHost(options: { code: string; hostToken: string; backend: string }): Promise<void>;
  stopJamHost(options: { code: string; hostToken: string }): Promise<void>;
  startJamGuest(options: { code: string; guestToken: string; backend: string; name: string }): Promise<void>;
  stopJamGuest(options: { code: string; guestToken: string }): Promise<void>;
  /** Jam del invitado: velocidad de ajuste (0.96 a 1.04) y retraso manual en ms. */
  setJamTuning(options: { nudge?: number; latencyMs?: number }): Promise<void>;
  /** Clip para estados (Laboratorio): la canción está entera en el teléfono. */
  clipAvailable(options: { key: string }): Promise<{ available: boolean }>;
  /** Clip para estados: video de 5–30 s con la tarjeta y el audio; abre el menú de compartir. */
  makeClip(options: { key: string; imageBase64: string; startMs: number; durationMs: number; songMs: number; text?: string }): Promise<void>;
  /** Letras traducidas (Laboratorio): el teléfono traduce línea a línea al español. */
  translateLyrics(options: { lines: string[] }): Promise<{ lines: string[]; source: string }>;
  /** Avisos de mensajes del chat (WorkManager). Pide el permiso de notificaciones si hace falta. */
  setChatAlerts(options: { enabled: boolean; backend?: string; id?: string; token?: string }): Promise<{ granted?: boolean }>;
  control(options: { action: "play" | "pause" | "next" | "previous" | "seek" | "volume" | "repeat" | "shuffle" | "setLiked" | "sleep" | "crossfade" | "retry" | "autoplay" | "crossfadeCurve" | "clearQueue"; value?: number; key?: string }): Promise<void>;
  getRadio(options: { track: Track; backend: string }): Promise<{ tracks: Track[] }>;
  /** Videos similares al video dado (mix RD de YouTube, cliente WEB), para la sección Videos. */
  getVideoRadio(options: { videoId: string }): Promise<{ tracks: Track[] }>;
  setEqualizer(options: NativeEqualizer): Promise<{ supported: boolean }>;
  /** Comparte texto/URL con el menú nativo de Android. */
  share(options: { title?: string; text: string; url?: string }): Promise<void>;
  /** Comparte una imagen PNG (base64 sin prefijo data:) con el selector de Android. */
  shareImage(options: { base64: string; text?: string; title?: string }): Promise<void>;
  /** Guarda un PNG en la galería (Imágenes/ONDA). unsupported en Android 9 o anterior. */
  saveImage(options: { base64: string; fileName: string }): Promise<{ saved: boolean; unsupported?: boolean }>;
  setPlaybackParameters(options: { speed: number; pitchSemitones: number }): Promise<void>;
  /** Gain temporal del reproductor, no persistido como volumen del usuario. */
  setTransientGain(options: { gain: number }): Promise<void>;
  /** Efecto 8D: paneo circular estéreo nativo (no HRTF). depth 0..1, cycleSeconds 6..30. */
  setSpatial8D(options: { enabled: boolean; depth: number; cycleSeconds: number; roominess?: number; realism?: boolean; mode?: number }): Promise<void>;
  /** Reverb estéreo: 0 apagado; 1 sala, 2 hall, 3 plate, 4 iglesia, 5 estudio. */
  setReverb(options: { type: number; amount: number; decay: number; preDelayMs: number; brightness: number }): Promise<void>;
  /** Efectos creativos estéreo PCM: 0 apagado, 1 Submarine, 2 Radio, 3 Vinilo. */
  setCreativeFx(options: { type: number; amount: number }): Promise<void>;
  /** Mezclador DJ: transición en vivo A→B (la app suena la mezcla; no genera archivo). */
  /** Vista previa de una transición de Mix: A suena desde poco antes del punto de salida. */
  startMix(options: {
    a: Track;
    b: Track;
    outPointMs: number;
    inPointMsB: number;
    durationMs?: number;
    speedB: number;
    bpmA?: number;
    preRollMs?: number;
    preview?: boolean;
    program?: TransitionProgram;
    /** Velocidad de cada canción entera en el Mix (−30..30 %); B la conserva al terminar. */
    songSpeedPctA?: number;
    songSpeedPctB?: number;
    backend: string;
  }): Promise<void>;
  stopMixPreview(): Promise<void>;
  /** Cambia la transición de la vista previa en curso (capas y duración) sin reiniciarla. */
  updateMixPreview(options: { program: TransitionProgram; durationMs?: number }): Promise<void>;
  setListeningControls(options: { controls: ListeningControls }): Promise<void>;
  setMixConfig(options: { config: MixConfig }): Promise<void>;
  analyzeTrack(options: { track: Track; region: "start" | "end"; backend: string }): Promise<TrackAnalysis>;
  /** BPM y tonalidad ya analizados (solo caché: no pide nada a YouTube). */
  cachedAnalyses(options: { keys: string[] }): Promise<{ items: { key: string; bpm: number; camelot: string; tone: string }[] }>;
  enqueueDownload(options: { track: Track; backend: string; wifiOnly: boolean; chargingOnly?: boolean; quality: DownloadQuality; origin?: "manual" | "automatic"; priority?: "normal" | "collection" | "automatic"; playlist?: DownloadPlaylistRef }): Promise<void>;
  listDownloads(): Promise<{ downloads: NativeDownload[] }>;
  getDownloadStorage(): Promise<{ availableBytes: number; totalBytes: number; low: boolean }>;
  cancelDownload(options: { key: string }): Promise<void>;
  removeDownload(options: { key: string }): Promise<void>;
  removeDownloadFromPlaylist(options: { key: string; playlistId: string }): Promise<void>;
  exportDownload(options: { key: string }): Promise<{ cancelled: boolean }>;
  beginSpotifyLogin(): Promise<{ cancelled: boolean; spDc?: string }>;
  getSession(options: { backend: string }): Promise<{ value: string | null }>;
  getBatteryOptimizationIgnored(): Promise<{ ignored: boolean }>;
  speakLivi(options: { text: string; voice?: string }): Promise<void>;
  /** Reproduce MP3 neural de Livi mezclado con la música nativa, sin ceder el audio focus. */
  playLiviNeuralAudio(options: { base64: string }): Promise<void>;
  stopLiviSpeech(): Promise<void>;
  /** Reconocimiento nativo de una petición hablada, sin grabar una canción para identificarla. */
  recognizeSpeech(options: { language?: string }): Promise<{ transcript: string; cancelled: boolean }>;
  requestIgnoreBatteryOptimizations(): Promise<{ ignored: boolean }>;
  setSession(options: { value: string | null; backend: string }): Promise<void>;
  /** Fuentes del autoplay nativo: con el Modo YouTube apagado solo Spotify. */
  setYouTubeMode(options: { enabled: boolean }): Promise<void>;
  setDataSaver(options: { mode: "off" | "cellular" | "always" }): Promise<void>;
  getAudioCacheInfo(): Promise<{ usedBytes: number; limitBytes: number; songs: number }>;
  setAudioCacheLimit(options: { mb: number }): Promise<void>;
  clearAudioCache(): Promise<void>;
  setToneShaping(options: { bassDb: number; presenceDb: number; width: number; balance: number; leveler: boolean; trebleDb?: number; vocalCut?: number }): Promise<void>;
  downloadUpdate(options: { url: string; versionCode: number; versionName: string; sha256: string }): Promise<{ alreadyDownloaded: boolean }>;
  /** classic: salta la sesión de PackageInstaller y abre el instalador del sistema. */
  installUpdate(options: { versionCode: number; versionName: string; sha256: string; classic?: boolean }): Promise<{ permissionRequired: boolean }>;
  updateCapabilities(): Promise<{ silent: boolean }>;
  /** Resultado de la sesión de instalación: confirm, success, cancelled, conflict, storage, incompatible o failed. */
  addListener(event: "updateInstallStatus", listener: (result: { status: string; message: string }) => void): Promise<PluginListenerHandle>;
  addListener(event: "updateDownloadProgress", listener: (progress: { downloadedBytes: number; totalBytes: number; progress: number }) => void): Promise<PluginListenerHandle>;
  addListener(event: "playerState", listener: (state: Partial<NativePlayerState>) => void): Promise<PluginListenerHandle>;
  addListener(event: "downloadsChanged", listener: (data: { downloads: NativeDownload[] }) => void): Promise<PluginListenerHandle>;
  addListener(event: "notificationActionsChanged", listener: (data: { actions: NativeNotificationAction[] }) => void): Promise<PluginListenerHandle>;
  /* Laboratorio (solo ONDA Test). */
  labAmbient(options: { action: "get" | "start" | "volume" | "stop"; kind?: string; volume?: number; fadeInMs?: number; durationMin?: number; fadeOutMs?: number; rampMs?: number }): Promise<{ running: boolean; kind: string }>;
  labMotion(options: { shake?: boolean; flip?: boolean; running?: boolean; shakeBack?: boolean; wave?: boolean }): Promise<{ shake: boolean; flip: boolean; running: boolean; shakeBack?: boolean; wave?: boolean; hasProximity?: boolean }>;
  labAlarm(options: { action: "get" | "set" | "cancel" | "test"; hour?: number; minute?: number; repeat?: boolean; tracks?: Track[]; backend?: string; greeting?: string; at?: number; label?: string }): Promise<{ enabled: boolean; at: number; hour: number; minute: number; repeat: boolean; label?: string }>;
  labDevices(options: { enabled?: boolean; cars?: string[]; driveTracks?: Track[]; backend?: string }): Promise<{ enabled: boolean; cars: string[]; connected: { name: string; bluetooth: boolean }[]; hasDriveMix: boolean }>;
  addListener(event: "labCadence", listener: (data: { spm: number }) => void): Promise<PluginListenerHandle>;
  addListener(event: "labGesture", listener: (data: { name: string }) => void): Promise<PluginListenerHandle>;
}

// Implementación Android propia: Media3, WorkManager y Android Keystore.
export const Onda = registerPlugin<OndaPlugin>("Onda");
