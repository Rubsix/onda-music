"use client";

import { CalendarClock, Check, Heart, Loader2, LockKeyhole, Mic, Music2, Pause, Play, RefreshCw, Sparkles } from "lucide-react";
import ExternalScript from "@/components/ExternalScript";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MailLyrics, MailLyricsLine } from "@/lib/mail-lyrics";
import type { MailTheme } from "@/lib/mail-repo";
import { getMailPlaybackWindow, MAIL_PREVIEW_LIMIT_SECONDS } from "@/lib/mail-playback";
import { apiFetch } from "@/lib/backend";

type Excerpt = { startMs: number; endMs: number } | null;
type AudioMode = "youtube" | "upload" | "url";
type AudioSource = "audius-preview" | "direct" | null;
type ReadyAudioSource = Exclude<AudioSource, null>;

type RecipientTrack = {
  spTrackId: string | null;
  videoId: string | null;
  title: string;
  artist: string;
  message: string | null;
  durationMs: number | null;
  coverUrl: string | null;
  excerptStartMs: number | null;
  excerptEndMs: number | null;
  audiusPreviewAvailable: boolean;
  lyrics: MailLyrics | null;
  available: boolean;
};

type Phase =
  | { k: "opening" }
  | { k: "scheduled"; availableAt: number; theme: MailTheme }
  | { k: "guess"; clue: string; theme: MailTheme }
  | { k: "failed"; reason: string }
  | {
      k: "ready";
      audioMode: AudioMode;
      videoId: string | null;
      audiusPreviewAvailable: boolean;
      message: string | null;
      excerpt: Excerpt;
      lyrics: MailLyrics | null;
      coverUrl: string | null;
      voiceNoteAvailable: boolean;
      voiceNoteDurationMs: number | null;
      theme: MailTheme;
      tracks: RecipientTrack[] | null;
      collectionTitle: string | null;
      activeTrackIndex: number;
    };

type PlayState = "idle" | "loading" | "paused" | "playing" | "error";
type StreamPreparation = "preparing" | "ready" | "unavailable";

interface YouTubePlayerHandle {
  getCurrentTime?: () => number;
  getDuration?: () => number;
  pauseVideo?: () => void;
  playVideo?: () => void;
  seekTo?: (seconds: number, allowSeekAhead: boolean) => void;
  destroy?: () => void;
}

interface YouTubePlayerStateEvent {
  data: number;
}

/** El enlace se abre como una breve secuencia y el audio se prepara en paralelo. */
const MIN_OPEN_ANIMATION_MS = 3_300;
const PREVIEW_STALL_TIMEOUT_MS = 12_000;
const DIRECT_AUDIO_STALL_TIMEOUT_MS = 20_000;
const YOUTUBE_CLOCK_POLL_MS = 400;

function formatGiftDate(timestamp: number): string {
  return new Intl.DateTimeFormat("es-CO", { dateStyle: "full", timeStyle: "short" }).format(timestamp);
}

export default function BuzonPlayer({ code }: { code: string }) {
  const [phase, setPhase] = useState<Phase>({ k: "opening" });
  const [activeTheme, setActiveTheme] = useState<MailTheme>("classic");
  const [openingSequence, setOpeningSequence] = useState(0);
  const [play, setPlay] = useState<PlayState>("idle");
  const [streamPreparation, setStreamPreparation] = useState<StreamPreparation>("preparing");
  const [resolvingTrackIndex, setResolvingTrackIndex] = useState<number | null>(null);
  const [trackResolutionFailedIndex, setTrackResolutionFailedIndex] = useState<number | null>(null);
  const [autoplayTrackIndex, setAutoplayTrackIndex] = useState<number | null>(null);
  const [audioSource, setAudioSource] = useState<AudioSource>(null);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [now, setNow] = useState(0);
  const [guessInput, setGuessInput] = useState("");
  const [guessError, setGuessError] = useState("");
  const [guessBusy, setGuessBusy] = useState(false);
  /** Video cuyo arranque bloqueó el navegador: solo entonces se deja ver el reproductor para tocarlo. */
  const [youtubeTapVideoId, setYoutubeTapVideoId] = useState<string | null>(null);
  const youtubeStartTimerRef = useRef<number | null>(null);
  const youtubeOrigin = typeof window === "undefined" ? "" : window.location.origin;

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const voiceNoteRef = useRef<HTMLAudioElement | null>(null);
  const youtubeIframeRef = useRef<HTMLIFrameElement | null>(null);
  const youtubePlayerRef = useRef<YouTubePlayerHandle | null>(null);
  const audioSourceRef = useRef<AudioSource>(null);
  const playRef = useRef<PlayState>("idle");
  const openTokenRef = useRef(0);
  const trackResolutionAttemptsRef = useRef(new Set<number>());
  const youtubeFailedTrackIndexesRef = useRef(new Set<number>());
  const lyricLookupAttemptsRef = useRef(new Set<number>());
  const startTokenRef = useRef(0);
  const directFallbackTokenRef = useRef<number | null>(null);
  const directRetryCountRef = useRef(0);
  const previewStallTimerRef = useRef<number | null>(null);
  const previewStallTokenRef = useRef<number | null>(null);
  const previewStallSourceRef = useRef<ReadyAudioSource | null>(null);
  const watchdogActionRef = useRef<(token: number, source: ReadyAudioSource) => void>(() => undefined);
  const youtubeErrorActionRef = useRef<() => void>(() => undefined);
  const youtubeFallbackInProgressRef = useRef(false);
  const openedCodeRef = useRef<string | null>(null);
  const scheduleOpenRef = useRef<number | null>(null);

  useEffect(() => {
    playRef.current = play;
  }, [play]);

  const clearPreviewStallTimer = useCallback(() => {
    if (previewStallTimerRef.current !== null) {
      window.clearTimeout(previewStallTimerRef.current);
      previewStallTimerRef.current = null;
    }
    previewStallTokenRef.current = null;
    previewStallSourceRef.current = null;
  }, []);

  useEffect(() => () => clearPreviewStallTimer(), [clearPreviewStallTimer]);

  const scheduleAudioWatchdog = useCallback((token: number, source: ReadyAudioSource, refresh = false) => {
    if (
      !refresh &&
      previewStallTimerRef.current !== null &&
      previewStallTokenRef.current === token &&
      previewStallSourceRef.current === source
    ) return;

    clearPreviewStallTimer();
    const audio = audioRef.current;
    const startTime = audio && Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
    previewStallTokenRef.current = token;
    previewStallSourceRef.current = source;
    previewStallTimerRef.current = window.setTimeout(() => {
      previewStallTimerRef.current = null;
      previewStallTokenRef.current = null;
      previewStallSourceRef.current = null;
      if (
        startTokenRef.current !== token ||
        audioSourceRef.current !== source ||
        playRef.current === "paused" ||
        playRef.current === "error"
      ) return;

      const currentTime = audioRef.current?.currentTime ?? Number.NaN;
      if (!Number.isFinite(currentTime) || currentTime <= startTime + 0.25) {
        watchdogActionRef.current(token, source);
      }
    }, source === "audius-preview" ? PREVIEW_STALL_TIMEOUT_MS : DIRECT_AUDIO_STALL_TIMEOUT_MS);
  }, [clearPreviewStallTimer]);

  const openDedication = useCallback(async (options?: { guess?: string; skipGuess?: boolean }) => {
    const initialOpen = options === undefined;
    const token = ++openTokenRef.current;
    trackResolutionAttemptsRef.current.clear();
    youtubeFailedTrackIndexesRef.current.clear();
    lyricLookupAttemptsRef.current.clear();
    setResolvingTrackIndex(null);
    setTrackResolutionFailedIndex(null);
    setAutoplayTrackIndex(null);
    youtubeFallbackInProgressRef.current = false;
    ++startTokenRef.current;
    directRetryCountRef.current = 0;
    clearPreviewStallTimer();
    const introStartedAt = Date.now();
    const waitForOpeningAnimation = async () => {
      if (!initialOpen || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      const remaining = Math.max(0, MIN_OPEN_ANIMATION_MS - (Date.now() - introStartedAt));
      if (remaining > 0) await new Promise<void>((resolve) => window.setTimeout(resolve, remaining));
    };
    if (initialOpen) {
      if (phase.k !== "scheduled") setActiveTheme("classic");
      setPhase({ k: "opening" });
      // The server-rendered opening may animate before hydration. Remount this
      // keyed scene when the client actually begins opening the dedication.
      setOpeningSequence((sequence) => sequence + 1);
      setGuessError("");
      setGuessInput("");
    }
    setGuessBusy(!initialOpen);
    setPlay("idle");
    setStreamPreparation("preparing");
    setAudioSource(null);
    audioSourceRef.current = null;
    setPreviewFailed(false);
    setTime(0);
    setDuration(0);
    try {
      const res = await apiFetch("/api/mail", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "open", code, ...options }),
      });
      const d = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        gate?: "guess";
        clue?: string;
        theme?: MailTheme;
        availableAt?: number;
        audioMode?: AudioMode;
        videoId?: string | null;
        audiusPreviewAvailable?: boolean;
        message?: string | null;
        excerpt?: Excerpt;
        lyrics?: MailLyrics | null;
        coverUrl?: string | null;
        voiceNoteAvailable?: boolean;
        voiceNoteDurationMs?: number | null;
        tracks?: RecipientTrack[];
        collectionTitle?: string;
        activeTrackIndex?: number;
        reason?: string;
      };
      if (token !== openTokenRef.current) return;
      const theme = d.theme ?? activeTheme;
      if (d.theme) setActiveTheme(d.theme);

      if (d.reason === "scheduled" && Number.isFinite(d.availableAt)) {
        setGuessBusy(false);
        setPhase({ k: "scheduled", availableAt: Number(d.availableAt), theme });
        setStreamPreparation("ready");
        return;
      }
      if (d.ok && d.gate === "guess") {
        await waitForOpeningAnimation();
        if (token !== openTokenRef.current) return;
        setGuessBusy(false);
        setStreamPreparation("ready");
        setPhase({ k: "guess", clue: d.clue ?? "Piensa en una canción especial.", theme });
        return;
      }
      if (!d.ok) {
        if (d.reason === "wrong_guess") {
          setGuessBusy(false);
          setGuessError("Todavía no es esa. Prueba con el título o el artista de la primera canción.");
          return;
        }
        await waitForOpeningAnimation();
        if (token !== openTokenRef.current) return;
        setGuessBusy(false);
        setPhase({ k: "failed", reason: d.reason ?? "unknown" });
        return;
      }

      const audioMode = d.audioMode === "upload" || d.audioMode === "url" ? d.audioMode : "youtube";
      const tracks = Array.isArray(d.tracks) && d.tracks.length > 1 ? d.tracks : null;
      const activeTrackIndex = tracks
        ? Number.isInteger(d.activeTrackIndex) && Number(d.activeTrackIndex) >= 0 && Number(d.activeTrackIndex) < tracks.length
          ? Number(d.activeTrackIndex)
          : Math.max(0, tracks.findIndex((track) => track.available))
        : 0;
      const firstTrack = tracks?.[activeTrackIndex];
      setStreamPreparation("ready");
      setPlay("idle");

      await waitForOpeningAnimation();
      if (token !== openTokenRef.current) return;
      setGuessBusy(false);
      setTrackResolutionFailedIndex(
        tracks && !firstTrack?.videoId && !firstTrack?.audiusPreviewAvailable ? activeTrackIndex : null,
      );
      setPhase({
        k: "ready",
        audioMode,
        videoId: firstTrack?.videoId ?? d.videoId ?? null,
        audiusPreviewAvailable: audioMode === "youtube" && Boolean(firstTrack?.audiusPreviewAvailable ?? d.audiusPreviewAvailable),
        message: d.message ?? null,
        excerpt: firstTrack
          ? firstTrack.excerptStartMs !== null && firstTrack.excerptEndMs !== null
            ? { startMs: firstTrack.excerptStartMs, endMs: firstTrack.excerptEndMs }
            : null
          : d.excerpt ?? null,
        lyrics: firstTrack?.lyrics ?? d.lyrics ?? null,
        coverUrl: firstTrack?.coverUrl ?? d.coverUrl ?? null,
        voiceNoteAvailable: Boolean(d.voiceNoteAvailable),
        voiceNoteDurationMs: d.voiceNoteDurationMs ?? null,
        theme,
        tracks,
        collectionTitle: tracks ? d.collectionTitle ?? "Nuestra mini-mixtape" : null,
        activeTrackIndex,
      });
    } catch {
      if (token === openTokenRef.current) {
        if (initialOpen) {
          await waitForOpeningAnimation();
          if (token === openTokenRef.current) setPhase({ k: "failed", reason: "network" });
        } else {
          setGuessError("No se pudo conectar. Inténtalo de nuevo.");
        }
        setGuessBusy(false);
      }
    }
  }, [activeTheme, code, clearPreviewStallTimer, phase]);

  useEffect(() => {
    if (openedCodeRef.current === code) return;
    openedCodeRef.current = code;
    scheduleOpenRef.current = null;
    void openDedication();
  }, [code, openDedication]);

  useEffect(() => {
    if (phase.k !== "scheduled") return;
    const availableAt = phase.availableAt;
    const timer = window.setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= availableAt && scheduleOpenRef.current !== availableAt) {
        scheduleOpenRef.current = availableAt;
        window.clearInterval(timer);
        void openDedication();
      }
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [openDedication, phase]);

  const youtubeVideoId =
    phase.k === "ready" && phase.audioMode === "youtube" ? phase.videoId : null;
  const youtubeActiveTrackIndex =
    phase.k === "ready" && phase.audioMode === "youtube" ? phase.activeTrackIndex : null;
  const youtubeExcerpt =
    phase.k === "ready" && phase.audioMode === "youtube" ? phase.excerpt : null;
  const hasYoutubeExcerpt = youtubeExcerpt !== null;
  const youtubeExcerptStartMs = youtubeExcerpt?.startMs ?? 0;
  const youtubeExcerptEndMs = youtubeExcerpt?.endMs ?? 0;

  useEffect(() => {
    if (!youtubeVideoId || !youtubeIframeRef.current) return;

    let player: YouTubePlayerHandle | null = null;
    let attachTimer: number | null = null;
    let pollTimer: number | null = null;
    let attachAttempts = 0;
    let active = true;
    const excerptStart = youtubeExcerptStartMs / 1_000;
    const excerptEnd = youtubeExcerptEndMs / 1_000;
    let excerptCompleted = false;
    const stopAtExcerptEnd = () => {
      if (excerptCompleted || !hasYoutubeExcerpt) return;
      excerptCompleted = true;
      try {
        player?.pauseVideo?.();
        player?.seekTo?.(excerptEnd, false);
      } catch {
        // YouTube puede rechazar el seek mientras cambia de estado.
      }
      setTime(excerptEnd);
      setPlay("paused");
    };
    const enforceExcerptWindow = () => {
      if (!hasYoutubeExcerpt || excerptCompleted || !player) return;
      try {
        const current = Number(player.getCurrentTime?.());
        if (!Number.isFinite(current)) return;
        if (current >= excerptEnd - 0.12) {
          stopAtExcerptEnd();
        } else if (current > 0.25 && current < excerptStart - 0.4) {
          player.seekTo?.(excerptStart, true);
        }
      } catch {
        // El iframe puede no estar listo durante un cambio de fuente.
      }
    };
    const stopTimers = () => {
      if (attachTimer !== null) window.clearTimeout(attachTimer);
      if (pollTimer !== null) window.clearInterval(pollTimer);
      attachTimer = null;
      pollTimer = null;
    };
    const syncClock = () => {
      if (!active || !player) return;
      try {
        const current = Number(player.getCurrentTime?.());
        if (Number.isFinite(current) && current >= 0) {
          setTime((previous) => (Math.abs(previous - current) > 0.08 ? current : previous));
        }
        const total = Number(player.getDuration?.());
        if (Number.isFinite(total) && total > 0) {
          setDuration((previous) => (Math.abs(previous - total) > 0.5 ? total : previous));
        }
      } catch {
        // El player puede estar cambiando de vídeo o inicializándose.
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") return;
      enforceExcerptWindow();
      syncClock();
    };

    const attachPlayer = () => {
      if (!active || attachAttempts >= 300) return;
      attachAttempts += 1;
      const deferAttach = () => {
        if (active) attachTimer = window.setTimeout(attachPlayer, 100);
      };
      const YT = window.YT;
      if (typeof YT?.Player !== "function") {
        // La API carga su widget interno de forma asíncrona; no basta con que
        // el script externo haya disparado su evento load.
        deferAttach();
        return;
      }
      const iframe = youtubeIframeRef.current;
      if (!iframe) return;

      const playerStates = YT.PlayerState ?? { PLAYING: 1, PAUSED: 2, BUFFERING: 3, ENDED: 0 };
      try {
        player = new YT.Player(iframe, {
          events: {
            onReady: () => {
              if (hasYoutubeExcerpt) {
                try {
                  player?.seekTo?.(excerptStart, true);
                } catch {
                  // La posición se volverá a fijar al empezar la reproducción.
                }
              }
              if (autoplayTrackIndex === youtubeActiveTrackIndex) {
                try {
                  player?.playVideo?.();
                } catch {
                  // Los controles del iframe siguen disponibles si el navegador bloquea el autoplay.
                }
              }
              syncClock();
            },
            onError: () => {
              if (active) youtubeErrorActionRef.current();
            },
            onStateChange: (event: YouTubePlayerStateEvent) => {
              if (!active) return;
              if (event.data === playerStates.PLAYING) {
                if (hasYoutubeExcerpt && excerptCompleted) {
                  excerptCompleted = false;
                  try {
                    player?.seekTo?.(excerptStart, true);
                  } catch {
                    // El siguiente sondeo vuelve a encarrilar el fragmento.
                  }
                  setTime(excerptStart);
                } else {
                  enforceExcerptWindow();
                }
                syncClock();
                voiceNoteRef.current?.pause();
                setStreamPreparation("ready");
                setPlay("playing");
              } else if (event.data === playerStates.BUFFERING) {
                syncClock();
                setPlay("loading");
              } else if (event.data === playerStates.PAUSED) {
                syncClock();
                setPlay("paused");
              } else if (event.data === playerStates.ENDED) {
                if (hasYoutubeExcerpt) excerptCompleted = true;
                syncClock();
                setPlay("idle");
              } else {
                syncClock();
                setPlay("idle");
              }
            },
          },
        });
      } catch {
        deferAttach();
        return;
      }
      youtubePlayerRef.current = player;

      // YouTube no emite un evento por cada cambio de segundo. Sondeamos a
      // una frecuencia suficiente para las letras y suspendemos el trabajo en
      // pestañas en segundo plano.
      syncClock();
      pollTimer = window.setInterval(() => {
        if (document.visibilityState === "hidden") return;
        enforceExcerptWindow();
        syncClock();
      }, YOUTUBE_CLOCK_POLL_MS);
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    attachPlayer();
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      stopTimers();
      try {
        player?.destroy?.();
      } catch {
        // Ignore teardown races while the iframe is being removed.
      }
      if (youtubePlayerRef.current === player) youtubePlayerRef.current = null;
    };
  }, [autoplayTrackIndex, hasYoutubeExcerpt, youtubeActiveTrackIndex, youtubeExcerptEndMs, youtubeExcerptStartMs, youtubeVideoId]);

  /** Start audio in the click task whenever its URL is already available. */
  const playUrl = useCallback(async (url: string, startMs: number, source: Exclude<AudioSource, null>) => {
    const audio = audioRef.current;
    if (!audio) throw new Error("no-audio");

    clearPreviewStallTimer();
    audio.pause();
    audioSourceRef.current = source;
    setAudioSource(source);
    const seekToExcerpt = () => {
      const maximum = Number.isFinite(audio.duration) ? Math.max(0, audio.duration - 0.25) : startMs / 1_000;
      const target = Math.min(Math.max(0, startMs / 1_000), maximum);
      try {
        audio.currentTime = target;
      } catch {
        /* Retry once metadata is available. */
      }
      setTime(target);
    };
    audio.addEventListener("loadedmetadata", seekToExcerpt, { once: true });
    audio.src = url;
    audio.load();
    seekToExcerpt();
    await audio.play();
  }, [clearPreviewStallTimer]);

  const showingAudiusPreview =
    phase.k === "ready" &&
    phase.audioMode === "youtube" &&
    !previewFailed &&
    (audioSource === "audius-preview" || (audioSource === null && phase.audiusPreviewAvailable));
  const showingShortPreview =
    phase.k === "ready" &&
    phase.audioMode === "youtube" &&
    (showingAudiusPreview || phase.excerpt === null);
  const bounds = useMemo(
    () => {
      if (phase.k !== "ready") return { start: 0, end: duration };
      if (phase.audioMode !== "youtube") return { start: 0, end: duration };
      return getMailPlaybackWindow(duration, phase.excerpt, showingAudiusPreview);
    },
    [duration, phase, showingAudiusPreview],
  );
  const showYoutubePlayer = phase.k === "ready" && phase.audioMode === "youtube" && Boolean(phase.videoId);
  const showCustomAudio = phase.k === "ready" && phase.audioMode !== "youtube";
  const trackQuery = phase.k === "ready" && phase.tracks ? `&track=${phase.activeTrackIndex}` : "";

  const startDirectFallback = useCallback(async (token: number, retrySource = false) => {
    if (phase.k !== "ready") return;
    if (directFallbackTokenRef.current === token) return;
    directFallbackTokenRef.current = token;
    clearPreviewStallTimer();
    setPreviewFailed(true);
    setPlay("loading");
    setStreamPreparation("preparing");

    try {
      const retryQuery = retrySource ? "&retry=1" : "";
      const audioUrl = `/api/mail/audio?code=${encodeURIComponent(code)}${trackQuery}${retryQuery}`;
      const directPlayback = playUrl(audioUrl, phase.excerpt?.startMs ?? 0, "direct");
      scheduleAudioWatchdog(token, "direct");
      await directPlayback;
      if (startTokenRef.current === token) {
        setStreamPreparation("ready");
        setPlay("playing");
      }
    } catch (error) {
      if (startTokenRef.current !== token) return;
      if (error instanceof DOMException && error.name === "NotAllowedError") {
        clearPreviewStallTimer();
        setStreamPreparation("ready");
        setPlay("idle");
        return;
      }
      watchdogActionRef.current(token, "direct");
    } finally {
      if (directFallbackTokenRef.current === token) directFallbackTokenRef.current = null;
    }
  }, [clearPreviewStallTimer, code, phase, playUrl, scheduleAudioWatchdog, trackQuery]);

  useEffect(() => {
    youtubeErrorActionRef.current = () => {
      if (phase.k !== "ready" || youtubeFallbackInProgressRef.current) return;
      youtubeFallbackInProgressRef.current = true;
      const trackIndex = phase.activeTrackIndex;
      trackResolutionAttemptsRef.current.delete(trackIndex);
      youtubeFailedTrackIndexesRef.current.add(trackIndex);
      setResolvingTrackIndex(null);
      setPhase((current) => {
        if (current.k !== "ready") return current;
        let tracks = current.tracks;
        if (tracks) {
          tracks = [...tracks];
          const track = tracks[trackIndex];
          if (track) tracks[trackIndex] = { ...track, videoId: null, audiusPreviewAvailable: false };
        }
        return { ...current, videoId: null, audiusPreviewAvailable: false, tracks };
      });
      const token = ++startTokenRef.current;
      directRetryCountRef.current = 0;
      void startDirectFallback(token, true).finally(() => {
        youtubeFallbackInProgressRef.current = false;
      });
    };
  }, [phase, startDirectFallback]);

  const recoverAudioSource = useCallback((token: number, source: ReadyAudioSource) => {
    if (startTokenRef.current !== token || phase.k !== "ready") return;
    clearPreviewStallTimer();

    if (source === "audius-preview") {
      void startDirectFallback(++startTokenRef.current);
      return;
    }

    if (directRetryCountRef.current === 0) {
      directRetryCountRef.current = 1;
      void startDirectFallback(++startTokenRef.current, true);
      return;
    }

    setStreamPreparation("unavailable");
    setPlay("error");
    if (phase.tracks) setTrackResolutionFailedIndex(phase.activeTrackIndex);
  }, [clearPreviewStallTimer, phase, startDirectFallback]);

  useEffect(() => {
    watchdogActionRef.current = recoverAudioSource;
  }, [recoverAudioSource]);

  const startPlay = useCallback(async (retryPreview = false) => {
    if (phase.k !== "ready") return;
    const token = ++startTokenRef.current;
    directRetryCountRef.current = 0;
    if (retryPreview) setPreviewFailed(false);
    setPlay("loading");

    if (phase.audiusPreviewAvailable && (!previewFailed || retryPreview)) {
      try {
        // Arm the watchdog before awaiting play(): on mobile, that promise can
        // remain pending indefinitely when the stream never produces bytes.
        const previewPlayback = playUrl(`/api/mail/preview?code=${encodeURIComponent(code)}${trackQuery}`, 0, "audius-preview");
        scheduleAudioWatchdog(token, "audius-preview");
        await previewPlayback;
        if (startTokenRef.current === token) {
          setStreamPreparation("ready");
          setPlay("playing");
        }
        return;
      } catch (error) {
        if (startTokenRef.current !== token) return;
        if (error instanceof DOMException && error.name === "NotAllowedError") {
          clearPreviewStallTimer();
          setPlay("idle");
          return;
        }
      }
    }

    await startDirectFallback(token);
  }, [clearPreviewStallTimer, code, phase, playUrl, previewFailed, scheduleAudioWatchdog, startDirectFallback, trackQuery]);

  const toggle = useCallback(() => {
    if (phase.k !== "ready" || streamPreparation === "preparing") return;
    const audio = audioRef.current;
    if (!audio) return;
    if (playRef.current === "playing") {
      clearPreviewStallTimer();
      audio.pause();
      setPlay("paused");
      return;
    }
    if (playRef.current === "paused") {
      if (audio.currentTime >= bounds.end) audio.currentTime = bounds.start;
      setPlay("loading");
      const token = startTokenRef.current;
      const source = audioSourceRef.current;
      const resumedPlayback = audio.play();
      if (source) scheduleAudioWatchdog(token, source);
      void resumedPlayback.catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "NotAllowedError") {
          clearPreviewStallTimer();
          setPlay("paused");
          return;
        }
        if (source) {
          watchdogActionRef.current(token, source);
          return;
        }
        setStreamPreparation("unavailable");
        setPlay("error");
      });
      return;
    }
    void startPlay(playRef.current === "error");
  }, [bounds, clearPreviewStallTimer, phase, scheduleAudioWatchdog, startPlay, streamPreparation]);

  const onAudioWaiting = useCallback(() => {
    const source = audioSourceRef.current;
    if (phase.k !== "ready" || !source) return;
    scheduleAudioWatchdog(startTokenRef.current, source);
  }, [phase, scheduleAudioWatchdog]);

  const onAudioError = useCallback((event: React.SyntheticEvent<HTMLAudioElement>) => {
    // Loading a replacement URL can abort the previous request; that is not
    // a failure of the newly selected source.
    if (event.currentTarget.error?.code === 1 || phase.k !== "ready") return;
    const source = audioSourceRef.current;
    if (source) {
      watchdogActionRef.current(startTokenRef.current, source);
      return;
    }
    setStreamPreparation("unavailable");
    setPlay("error");
  }, [phase]);

  const seek = (e: React.MouseEvent<HTMLDivElement>) => {
    if (bounds.end <= bounds.start) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const progress = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const target = bounds.start + progress * (bounds.end - bounds.start);
    if (audioRef.current) audioRef.current.currentTime = target;
    setTime(target);
  };

  const youtubeBounds = useMemo(() => {
    if (phase.k !== "ready" || phase.audioMode !== "youtube") return { start: 0, end: duration };
    return phase.excerpt
      ? { start: phase.excerpt.startMs / 1_000, end: phase.excerpt.endMs / 1_000 }
      : { start: 0, end: duration };
  }, [duration, phase]);

  useEffect(() => () => {
    if (youtubeStartTimerRef.current !== null) window.clearTimeout(youtubeStartTimerRef.current);
  }, []);

  /** Controles propios sobre el reproductor oculto: se oye la canción, no se ve el video. */
  const toggleYoutube = () => {
    if (phase.k !== "ready" || !phase.videoId) return;
    const player = youtubePlayerRef.current;
    if (youtubeStartTimerRef.current !== null) {
      window.clearTimeout(youtubeStartTimerRef.current);
      youtubeStartTimerRef.current = null;
    }
    if (play === "playing") {
      try {
        player?.pauseVideo?.();
      } catch {
        // El reproductor puede estar cambiando de canción.
      }
      setPlay("paused");
      return;
    }
    const videoId = phase.videoId;
    voiceNoteRef.current?.pause();
    audioRef.current?.pause();
    if (!player?.playVideo) {
      setYoutubeTapVideoId(videoId);
      return;
    }
    try {
      if (youtubeBounds.end > youtubeBounds.start && time >= youtubeBounds.end - 0.2) {
        player.seekTo?.(youtubeBounds.start, true);
        setTime(youtubeBounds.start);
      }
      player.playVideo();
      setPlay("loading");
    } catch {
      setYoutubeTapVideoId(videoId);
      return;
    }
    if (youtubeStartTimerRef.current !== null) window.clearTimeout(youtubeStartTimerRef.current);
    youtubeStartTimerRef.current = window.setTimeout(() => {
      youtubeStartTimerRef.current = null;
      // Solo si nunca llegó a sonar (no tras una pausa o un final normales).
      if (playRef.current !== "loading" && playRef.current !== "idle") return;
      // Algunos navegadores (sobre todo iOS) exigen tocar el propio reproductor.
      setPlay((current) => (current === "loading" ? "idle" : current));
      setYoutubeTapVideoId(videoId);
    }, 4_000);
  };

  const seekYoutubeTo = (target: number) => {
    const next = Math.max(youtubeBounds.start, Math.min(youtubeBounds.end, target));
    try {
      youtubePlayerRef.current?.seekTo?.(next, true);
    } catch {
      return;
    }
    setTime(next);
  };

  const fmt = (seconds: number) => {
    if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
    const minutes = Math.floor(seconds / 60);
    const remaining = Math.floor(seconds % 60);
    return `${minutes}:${remaining.toString().padStart(2, "0")}`;
  };

  const selectMixtapeTrack = (index: number) => {
    if (phase.k !== "ready" || !phase.tracks) return;
    const selected = phase.tracks[index];
    if (!selected?.available) return;
    const isActiveTrack = index === phase.activeTrackIndex;
    const needsMediaResolution = !selected.videoId && !selected.audiusPreviewAvailable;
    const canRetryActive = isActiveTrack && needsMediaResolution && trackResolutionFailedIndex === index;
    if (isActiveTrack && !needsMediaResolution) {
      if (play === "playing" || play === "loading") return;
      if (phase.videoId) {
        const startMs = phase.excerpt?.startMs ?? 0;
        try {
          youtubePlayerRef.current?.seekTo?.(startMs / 1_000, true);
          youtubePlayerRef.current?.playVideo?.();
          setTime(startMs / 1_000);
          setStreamPreparation("ready");
          setPlay("loading");
        } catch {
          setPlay("error");
        }
      } else {
        void startPlay(true);
      }
      return;
    }
    if (isActiveTrack && !canRetryActive) return;

    ++startTokenRef.current;
    clearPreviewStallTimer();
    audioRef.current?.pause();
    voiceNoteRef.current?.pause();
    try {
      youtubePlayerRef.current?.pauseVideo?.();
    } catch {
      // Ignore player switches during a teardown.
    }
    youtubeFallbackInProgressRef.current = false;
    audioSourceRef.current = null;
    setAudioSource(null);
    setPreviewFailed(false);
    setPlay("idle");
    setStreamPreparation("ready");
    setTime(0);
    setDuration(0);
    setTrackResolutionFailedIndex(null);
    if (!isActiveTrack) setAutoplayTrackIndex(index);
    if (!isActiveTrack) {
      setPhase((current) => {
        if (current.k !== "ready" || !current.tracks) return current;
        const track = current.tracks[index];
        if (!track?.available) return current;
        return {
          ...current,
          activeTrackIndex: index,
          audioMode: "youtube",
          videoId: track.videoId,
          audiusPreviewAvailable: track.audiusPreviewAvailable,
          excerpt: track.excerptStartMs !== null && track.excerptEndMs !== null
            ? { startMs: track.excerptStartMs, endMs: track.excerptEndMs }
            : null,
          lyrics: track.lyrics,
          coverUrl: track.coverUrl,
        };
      });
    }

    const openToken = openTokenRef.current;
    if (needsMediaResolution && !trackResolutionAttemptsRef.current.has(index)) {
      const retry = trackResolutionFailedIndex === index || youtubeFailedTrackIndexesRef.current.has(index);
      trackResolutionAttemptsRef.current.add(index);
      setResolvingTrackIndex(index);
      void apiFetch("/api/mail", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "resolve-track", code, trackIndex: index, retry }),
      }).then(async (response) => {
        if (!response.ok) throw new Error("track-unavailable");
        const result = (await response.json()) as { ok?: boolean; track?: RecipientTrack };
        if (!result.ok || !result.track) throw new Error("track-unavailable");
        if (openToken !== openTokenRef.current) return;
        const resolvedTrack = result.track;
        const hasSource = Boolean(resolvedTrack.videoId || resolvedTrack.audiusPreviewAvailable);
        setPhase((current) => {
          if (current.k !== "ready" || !current.tracks) return current;
          const tracks = [...current.tracks];
          const track = tracks[index];
          if (!track) return current;
          tracks[index] = { ...track, ...resolvedTrack, lyrics: track.lyrics ?? resolvedTrack.lyrics };
          return current.activeTrackIndex === index
            ? {
                ...current,
                tracks,
                videoId: resolvedTrack.videoId,
                audiusPreviewAvailable: resolvedTrack.audiusPreviewAvailable,
                excerpt: resolvedTrack.excerptStartMs !== null && resolvedTrack.excerptEndMs !== null
                  ? { startMs: resolvedTrack.excerptStartMs, endMs: resolvedTrack.excerptEndMs }
                  : null,
                lyrics: track.lyrics ?? resolvedTrack.lyrics,
                coverUrl: resolvedTrack.coverUrl,
              }
            : { ...current, tracks };
        });
        if (hasSource) {
          youtubeFailedTrackIndexesRef.current.delete(index);
          setTrackResolutionFailedIndex((current) => current === index ? null : current);
        } else {
          trackResolutionAttemptsRef.current.delete(index);
          setTrackResolutionFailedIndex(index);
        }
        setResolvingTrackIndex((current) => current === index ? null : current);
      }).catch(() => {
        if (openToken === openTokenRef.current) {
          trackResolutionAttemptsRef.current.delete(index);
          setResolvingTrackIndex((current) => current === index ? null : current);
          setTrackResolutionFailedIndex(index);
        }
      });
    }

    if (selected.lyrics === null && !lyricLookupAttemptsRef.current.has(index)) {
      lyricLookupAttemptsRef.current.add(index);
      void apiFetch("/api/mail", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "lyrics", code, trackIndex: index }),
      }).then(async (response) => {
        if (!response.ok) throw new Error("lyrics-unavailable");
        const result = (await response.json()) as { ok?: boolean; lyrics?: MailLyrics | null };
        if (!result.ok) throw new Error("lyrics-unavailable");
        if (openToken !== openTokenRef.current) return;
        const lyrics = result.lyrics ?? null;
        setPhase((current) => {
          if (current.k !== "ready" || !current.tracks) return current;
          const tracks = [...current.tracks];
          const track = tracks[index];
          if (!track) return current;
          tracks[index] = { ...track, lyrics };
          return {
            ...current,
            tracks,
            ...(current.activeTrackIndex === index ? { lyrics } : {}),
          };
        });
      }).catch(() => {
        if (openToken === openTokenRef.current) lyricLookupAttemptsRef.current.delete(index);
      });
    }
  };

  const theme = activeTheme;
  const scheduledRemaining = phase.k === "scheduled" && now > 0
    ? Math.max(0, phase.availableAt - now)
    : null;
  const scheduledCountdown = scheduledRemaining === null
    ? "Calculando…"
    : `${Math.floor(scheduledRemaining / 86_400_000)}d ${String(Math.floor((scheduledRemaining % 86_400_000) / 3_600_000)).padStart(2, "0")}h ${String(Math.floor((scheduledRemaining % 3_600_000) / 60_000)).padStart(2, "0")}m ${String(Math.floor((scheduledRemaining % 60_000) / 1_000)).padStart(2, "0")}s`;

  const failedText: Record<string, string> = {
    not_found: "Este enlace no existe (o se copió incompleto).",
    expired: "Esta dedicatoria ya caducó (los enlaces duran 6 meses).",
    resolve_failed: "Todavía no se pudo preparar la canción. Inténtalo de nuevo en unos minutos.",
    network: "No se pudo conectar con el servidor.",
    unknown: "Algo salió mal al abrir la dedicatoria.",
  };

  const controlBounds = showYoutubePlayer ? youtubeBounds : bounds;
  const progress = controlBounds.end > controlBounds.start
    ? Math.max(0, Math.min(100, ((time - controlBounds.start) / (controlBounds.end - controlBounds.start)) * 100))
    : 0;
  const youtubeNeedsTap = showYoutubePlayer && youtubeTapVideoId !== null && phase.k === "ready"
    && youtubeTapVideoId === phase.videoId && play !== "playing";
  const activeTrackIsResolving = phase.k === "ready" && resolvingTrackIndex === phase.activeTrackIndex;

  return (
    <main data-mail-theme={theme} className="buzon-player-shell relative isolate flex min-h-dvh flex-col items-center justify-center overflow-hidden bg-[#050706] px-5 py-10 text-white">
      {phase.k === "opening" && <CinemaBackdrop />}
      <div className="buzon-theme-overlay pointer-events-none absolute inset-0 z-[2]" />
      {phase.k === "ready" && (phase.lyrics || phase.tracks) && (
        <LyricsBackdrop
          lyrics={phase.lyrics}
          time={time}
          duration={duration}
          excerpt={phase.excerpt}
        />
      )}
      {phase.k === "opening" && (
        <div key={openingSequence} className="relative z-10 flex w-full max-w-lg flex-col items-center text-center">
          <p className="buzon-cinema-copy flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-[0.32em] text-green-hi">
            <Sparkles className="h-3.5 w-3.5" /> Una canción para ti
          </p>

          <div aria-hidden="true" className="buzon-envelope-scene relative my-8 h-[230px] w-[280px] max-w-full">
            <span className="absolute inset-0 m-auto h-56 w-56 rounded-full border border-white/[0.08] shadow-[0_0_90px_rgba(29,185,84,0.12)]" />
            <span className="absolute inset-3 m-auto h-48 w-48 animate-[spin_24s_linear_infinite] rounded-full border border-dashed border-white/15" />
            <div className="buzon-vinyl-disc">
              <span className="buzon-vinyl-label"><span className="text-lg">♫</span></span>
            </div>
            <div className="buzon-mailpiece">
              <div className="buzon-envelope" />
              <div className="buzon-letter grid place-items-center p-4">
                <div className="flex items-center gap-2 text-green">
                  <Heart className="h-5 w-5 fill-current" />
                  <span className="text-[11px] font-extrabold uppercase tracking-[0.18em]">solo para ti</span>
                </div>
                <span className="mt-2 block h-1 w-24 rounded-full bg-green/20" />
                <span className="mt-2 block h-1 w-16 rounded-full bg-green/15" />
              </div>
              <div className="buzon-envelope-front" />
              <div className="buzon-envelope-flap" />
              <span className="buzon-seal"><Heart className="h-5 w-5 fill-current" /></span>
            </div>
          </div>

          <div className="buzon-cinema-copy">
            <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">Hay algo que quieren decirte</h1>
            <p className="mx-auto mt-3 max-w-sm text-sm leading-relaxed text-white/60">
              Una canción guarda el mensaje. Quédate un instante.
            </p>
          </div>

          <div className="buzon-opening-progress mt-8 h-[3px] w-52 overflow-hidden rounded-full bg-white/10">
            <span />
          </div>
          <p className="buzon-opening-status mt-3 text-[11px] font-semibold uppercase tracking-[0.2em] text-white/40" aria-live="polite">
            <span>Abriendo el sobre</span>
            <span aria-hidden="true">Afinando la canción</span>
            <span aria-hidden="true">Preparando tu sorpresa</span>
          </p>
        </div>
      )}

      {phase.k === "scheduled" && (
        <div className="relative z-10 w-full max-w-sm animate-fade-up text-center">
          <span className="buzon-theme-icon mx-auto mb-5 grid h-16 w-16 place-items-center rounded-full border border-white/10 bg-white/5">
            <CalendarClock className="h-7 w-7" />
          </span>
          <p className="mb-2 flex items-center justify-center gap-2 text-[11px] font-extrabold uppercase tracking-[0.24em] buzon-theme-text">
            <LockKeyhole className="h-3.5 w-3.5" /> Guardado para más adelante
          </p>
          <h1 className="text-2xl font-extrabold">Tu regalo aún está cerrado</h1>
          <p className="mx-auto mt-3 max-w-xs text-sm leading-relaxed text-white/65">Podrás abrirlo el {formatGiftDate(phase.availableAt)}.</p>
          <div className="mt-6 rounded-2xl border border-white/10 bg-white/[0.055] px-5 py-4">
            <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-white/40">Cuenta regresiva</p>
            <p className="mt-2 font-mono text-2xl font-extrabold tabular-nums text-white" aria-label={scheduledRemaining === null ? "Calculando tiempo restante" : `Faltan ${scheduledCountdown}`}>
              {scheduledCountdown}
            </p>
          </div>
          <p className="mt-4 text-xs leading-relaxed text-white/45">Esta página se actualizará sola cuando llegue el momento. No se ha revelado ninguna canción.</p>
        </div>
      )}

      {phase.k === "guess" && (
        <div className="relative z-10 w-full max-w-sm animate-fade-up">
          <div className="rounded-[2rem] border border-white/[0.12] bg-[#070a08]/80 p-6 text-center shadow-[0_28px_100px_rgba(0,0,0,0.65)] backdrop-blur-2xl sm:p-8">
            <span className="buzon-theme-icon mx-auto mb-5 grid h-16 w-16 place-items-center rounded-2xl border border-white/10 bg-white/[0.05]">
              <Sparkles className="h-7 w-7" />
            </span>
            <p className="mb-2 text-[11px] font-extrabold uppercase tracking-[0.24em] buzon-theme-text">Una pista para ti</p>
            <h1 className="text-2xl font-extrabold">¿Adivinas qué canción es?</h1>
            <p className="mx-auto mt-3 max-w-xs rounded-2xl border border-white/10 bg-white/[0.055] px-4 py-3 text-sm italic leading-relaxed text-white/85">“{phase.clue}”</p>
            <form
              className="mt-5 text-left"
              onSubmit={(event) => {
                event.preventDefault();
                if (!guessInput.trim() || guessBusy) return;
                setGuessError("");
                void openDedication({ guess: guessInput.trim() });
              }}
            >
              <label htmlFor="mail-guess" className="mb-2 block text-xs font-bold text-white/70">Título o artista de la primera canción</label>
              <input
                id="mail-guess"
                type="text"
                value={guessInput}
                onChange={(event) => setGuessInput(event.target.value)}
                disabled={guessBusy}
                autoComplete="off"
                className="w-full rounded-xl border border-white/15 bg-black/25 px-4 py-3 text-sm outline-none placeholder:text-white/30 focus:border-white/40 disabled:opacity-60"
                placeholder="Tu respuesta…"
              />
              {guessError && <p role="alert" className="mt-2 text-xs leading-relaxed text-amber-200">{guessError}</p>}
              <button
                type="submit"
                disabled={guessBusy || !guessInput.trim()}
                className="buzon-theme-cta mt-4 flex w-full items-center justify-center gap-2 rounded-full px-5 py-3 text-sm font-extrabold transition-transform hover:scale-[1.02] active:scale-95 disabled:opacity-55"
              >
                {guessBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                {guessBusy ? "Comprobando…" : "Comprobar y abrir"}
              </button>
            </form>
            <button
              type="button"
              onClick={() => {
                setGuessError("");
                void openDedication({ skipGuess: true });
              }}
              disabled={guessBusy}
              className="mt-3 rounded-full px-4 py-2 text-xs font-bold text-white/55 transition-colors hover:text-white disabled:opacity-40"
            >
              No lo sé, revelar de todas formas
            </button>
            <p className="mt-3 text-[11px] text-white/35">La respuesta se verifica sin mostrar la canción antes de abrirla.</p>
          </div>
        </div>
      )}

      {phase.k === "failed" && (
        <div className="relative z-10 w-full max-w-sm animate-fade-up text-center">
          <span className="mx-auto mb-5 grid h-16 w-16 place-items-center rounded-full border border-white/10 bg-white/5">
            <Heart className="h-7 w-7 text-white/45" />
          </span>
          <h1 className="mb-2 text-2xl font-extrabold">Ups</h1>
          <p className="mb-6 text-sm leading-relaxed text-white/65">
            {failedText[phase.reason] ?? failedText.unknown}
          </p>
          <button
            type="button"
            onClick={() => void openDedication()}
            className="inline-flex items-center gap-2 rounded-full bg-white px-5 py-2.5 text-sm font-bold text-black transition-transform hover:scale-105 active:scale-95"
          >
            <RefreshCw className="h-4 w-4" />
            Reintentar
          </button>
        </div>
      )}

      {phase.k === "ready" && (
        <div className="buzon-card-reveal relative z-10 w-full max-w-md">
          <RevealBurst theme={theme} />
          <div className="buzon-gift-card relative rounded-[2rem] border border-white/[0.12] bg-[#070a08]/75 p-6 text-center shadow-[0_28px_100px_rgba(0,0,0,0.65)] backdrop-blur-2xl sm:p-8">
            <RecordHero coverUrl={phase.coverUrl} playing={play === "playing"} loading={play === "loading"} />

            <p className="mb-1 text-[11px] font-extrabold uppercase tracking-[0.22em] buzon-theme-text">
              {phase.tracks ? "Una mini-mixtape para ti" : "Una canción para ti"}
            </p>
            <h1 className="text-2xl font-extrabold tracking-tight">Alguien pensó en ti</h1>
            {phase.tracks && <p className="mt-1 text-sm font-bold buzon-theme-text">{phase.collectionTitle}</p>}
            <p className="mt-2 text-sm text-white/60">
              {phase.tracks
                ? `${phase.tracks.length} canciones, elegidas para escucharlas a tu ritmo.`
                : showCustomAudio
                  ? "Escucha el audio que te compartieron."
                  : showYoutubePlayer
                    ? phase.excerpt
                      ? "Te dejaron escuchar un fragmento especial."
                      : "Dale play y escúchala con calma."
                    : showingShortPreview
                      ? "Escucha una muestra de audio de hasta 30 segundos."
                      : phase.excerpt
                        ? "Te dejaron escuchar un fragmento especial."
                        : "Te dedicó una canción. Sin más pistas…"}
            </p>

            {phase.tracks && (
              <section className="mt-5 rounded-2xl border border-white/10 bg-white/[0.045] p-3 text-left">
                <div className="mb-2 flex items-center gap-2 px-1">
                  <Music2 className="h-4 w-4 buzon-theme-text" />
                  <p className="flex-1 text-[11px] font-extrabold uppercase tracking-[0.17em] text-white/45">Tu lista</p>
                  <span className="text-[11px] font-bold text-white/40">{phase.tracks.length} pistas</span>
                </div>
                <ol className="space-y-1">
                  {phase.tracks.map((track, index) => {
                    const active = index === phase.activeTrackIndex;
                    return (
                      <li key={`${track.spTrackId ?? track.videoId ?? track.title}-${index}`}>
                        <button
                          type="button"
                          onClick={() => selectMixtapeTrack(index)}
                          disabled={!track.available}
                          aria-current={active ? "true" : undefined}
                          className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${active ? "bg-white/[0.09]" : "hover:bg-white/[0.06]"}`}
                        >
                          <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full text-[11px] font-extrabold ${active ? "buzon-theme-cta" : "bg-white/10 text-white/55"}`}>
                            {active && play === "playing" ? <Pause className="h-3.5 w-3.5 fill-current" /> : index + 1}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className={`block truncate text-xs font-bold ${active ? "text-white" : "text-white/75"}`}>{track.title}</span>
                            <span className="block truncate text-[11px] text-white/45">{track.artist}</span>
                          </span>
                          <span className={`shrink-0 text-[11px] font-extrabold uppercase tracking-wider ${active ? "buzon-theme-text" : "text-white/35"}`}>
                            {!track.available ? "No disponible" : resolvingTrackIndex === index ? "Cargando…" : trackResolutionFailedIndex === index ? "Reintentar" : active ? play === "playing" ? "Reproduciendo" : "Seleccionada" : "Escuchar"}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ol>
              </section>
            )}

            {phase.tracks?.[phase.activeTrackIndex]?.message && (
              <p className="mx-auto mt-4 max-w-xs rounded-2xl border border-white/10 bg-white/[0.045] px-4 py-3 text-sm italic leading-relaxed text-white/75">
                {phase.tracks[phase.activeTrackIndex].message}
              </p>
            )}

            {phase.message && <LetterMessage text={phase.message} />}

            {phase.voiceNoteAvailable && (
              <section className="mt-6 rounded-2xl border border-green/20 bg-green/[0.055] p-4 text-left">
                <div className="mb-3 flex items-center gap-2.5">
                  <span className="grid h-9 w-9 place-items-center rounded-full bg-green/15 text-green-hi">
                    <Mic className="h-4 w-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs font-extrabold text-white">Una nota de voz para ti</span>
                    <span className="block text-[11px] text-white/50">Puedes escucharla junto a la dedicatoria.</span>
                  </span>
                  {phase.voiceNoteDurationMs !== null && (
                    <span className="text-[11px] tabular-nums text-white/45">{fmt(phase.voiceNoteDurationMs / 1_000)}</span>
                  )}
                </div>
                <audio
                  ref={voiceNoteRef}
                  src={`/api/mail/voice-note?code=${encodeURIComponent(code)}`}
                  controls
                  preload="none"
                  aria-label="Nota de voz de la dedicatoria"
                  onPlay={() => {
                    audioRef.current?.pause();
                    try {
                      youtubePlayerRef.current?.pauseVideo?.();
                    } catch {
                      // Ignore player teardown races.
                    }
                  }}
                  className="w-full"
                />
              </section>
            )}

            <audio
              ref={audioRef}
              src={showCustomAudio ? `/api/mail/audio?code=${encodeURIComponent(code)}` : undefined}
              controls={showCustomAudio}
              aria-label="Reproductor de audio"
              preload={showCustomAudio ? "metadata" : "none"}
              onTimeUpdate={(e) => {
                const current = e.currentTarget.currentTime;
                setTime(current);
                if (phase.k === "ready" && bounds.end > bounds.start && current >= bounds.end) {
                  clearPreviewStallTimer();
                  e.currentTarget.pause();
                  setTime(bounds.end);
                  setPlay("paused");
                } else if (
                  phase.k === "ready" &&
                  !e.currentTarget.paused &&
                  (playRef.current === "loading" || playRef.current === "playing")
                ) {
                  const source = audioSourceRef.current;
                  if (source) scheduleAudioWatchdog(startTokenRef.current, source, true);
                }
              }}
              onLoadedMetadata={(e) => setDuration(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0)}
              onPlay={() => {
                voiceNoteRef.current?.pause();
                setPlay("playing");
              }}
              onPause={() => setPlay((current) => (current === "playing" ? "paused" : current))}
              onWaiting={onAudioWaiting}
              onEnded={() => {
                clearPreviewStallTimer();
                setPlay("idle");
              }}
              onError={onAudioError}
              className={showCustomAudio ? "mx-auto mt-7 w-full" : "hidden"}
            />
            {showCustomAudio && play === "error" && (
              <p className="mt-3 text-xs leading-relaxed text-amber-200" role="alert">
                No se pudo reproducir este archivo. Comprueba que el enlace sea público y directo, o que el audio esté en un formato compatible.
              </p>
            )}

            {showingShortPreview && !showYoutubePlayer && (
              <p className="mt-4 text-[11px] font-semibold text-green-hi">
                Vista previa · máximo {fmt(MAIL_PREVIEW_LIMIT_SECONDS)}
              </p>
            )}

            {phase.excerpt && !showingShortPreview && (
              <p className="mt-4 text-[11px] font-semibold text-green-hi">
                Fragmento {fmt(phase.excerpt.startMs / 1_000)} – {fmt(phase.excerpt.endMs / 1_000)}
              </p>
            )}

            {showYoutubePlayer && phase.k === "ready" && phase.videoId && (
              <>
                <ExternalScript src="https://www.youtube.com/iframe_api" />
                {youtubeNeedsTap && (
                  <p className="mt-6 text-xs leading-relaxed text-white/60" role="status">
                    Tu navegador pide un toque directo: pulsa play en el reproductor para empezar.
                  </p>
                )}
                <div className="buzon-yt-engine" data-visible={youtubeNeedsTap ? "true" : "false"} aria-hidden={youtubeNeedsTap ? undefined : true}>
                  <iframe
                    key={`${phase.activeTrackIndex}:${phase.videoId}`}
                    ref={youtubeIframeRef}
                    title="Reproductor de YouTube"
                    tabIndex={youtubeNeedsTap ? 0 : -1}
                    src={`https://www.youtube.com/embed/${phase.videoId}?controls=1&rel=0&playsinline=1&enablejsapi=1&autoplay=${autoplayTrackIndex === phase.activeTrackIndex ? "1" : "0"}&origin=${encodeURIComponent(youtubeOrigin)}${phase.excerpt ? `&start=${Math.floor(phase.excerpt.startMs / 1_000)}` : ""}`}
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                    referrerPolicy="strict-origin-when-cross-origin"
                    allowFullScreen
                    className="h-full w-full"
                  />
                </div>
              </>
            )}

            {phase.k === "ready" && phase.audioMode === "youtube" && !phase.lyrics && (
              <p className="mt-4 text-center text-xs text-white/45">
                No encontramos letra para esta canción.
              </p>
            )}
            {phase.k === "ready" && phase.lyrics && !phase.lyrics.synced && (
              <p className="mt-3 text-center text-[11px] text-white/35">
                Letra sin marcas de tiempo · avance aproximado
              </p>
            )}

            {!showCustomAudio && (
            <div className="mt-7">
              <div className="mb-3 flex items-center justify-center gap-4">
                <span className="w-10 text-right text-xs tabular-nums text-white/55">{fmt(time)}</span>
                <button
                  type="button"
                  onClick={showYoutubePlayer ? toggleYoutube : toggle}
                  disabled={showYoutubePlayer
                    ? activeTrackIsResolving
                    : play === "loading" || streamPreparation === "preparing" || activeTrackIsResolving}
                  aria-label={play === "playing" ? "Pausar" : "Reproducir"}
                  className="buzon-theme-cta grid h-16 w-16 place-items-center rounded-full text-black shadow-[0_8px_35px_rgba(29,185,84,0.25)] transition-transform hover:scale-105 active:scale-95 disabled:opacity-60"
                >
                  {play === "loading" || streamPreparation === "preparing" || activeTrackIsResolving ? (
                    <Loader2 className="h-7 w-7 animate-spin" />
                  ) : play === "playing" ? (
                    <Pause className="h-7 w-7 fill-current" />
                  ) : (
                    <Play className="ml-1 h-7 w-7 fill-current" />
                  )}
                </button>
                <span className="w-10 text-xs tabular-nums text-white/55">{fmt(controlBounds.end)}</span>
              </div>
              {streamPreparation === "preparing" && (
                <p className="mb-3 text-xs text-white/45" role="status">Preparando el audio…</p>
              )}

              <div
                className="buzon-progress group relative h-1.5 w-full cursor-pointer rounded-full bg-white/15"
                onClick={(e) => {
                  if (!showYoutubePlayer) {
                    seek(e);
                    return;
                  }
                  if (youtubeBounds.end <= youtubeBounds.start) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                  seekYoutubeTo(youtubeBounds.start + ratio * (youtubeBounds.end - youtubeBounds.start));
                }}
                role="slider"
                aria-label="Progreso"
                aria-valuemin={Math.floor(controlBounds.start)}
                aria-valuemax={Math.floor(controlBounds.end)}
                aria-valuenow={Math.floor(time)}
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
                  if (showYoutubePlayer) {
                    e.preventDefault();
                    seekYoutubeTo(time + (e.key === "ArrowRight" ? 5 : -5));
                    return;
                  }
                  const audio = audioRef.current;
                  const current = Number(audio?.currentTime);
                  if (!Number.isFinite(current) || !audio) return;
                  e.preventDefault();
                  const step = e.key === "ArrowRight" ? 5 : -5;
                  const next = Math.max(bounds.start, Math.min(bounds.end, current + step));
                  audio.currentTime = next;
                  setTime(next);
                }}
              >
                <div
                  className="buzon-progress-fill h-full rounded-full transition-[width] duration-200"
                  style={{ width: `${progress}%` }}
                />
              </div>
              {play === "error" && (
                <div className="mt-4 space-y-3" role="alert">
                  <p className="text-xs leading-relaxed text-amber-200">
                    No se pudo cargar el audio. Revisa tu conexión e inténtalo otra vez.
                  </p>
                  <button
                    type="button"
                    onClick={() => void startPlay(true)}
                    className="inline-flex items-center gap-2 rounded-full border border-white/15 px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-white/10"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Reintentar audio
                  </button>
                </div>
              )}
            </div>
            )}
          </div>

          <p className="mt-6 text-center text-xs text-white/45">
            Enviada de forma anónima con{" "}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- en el shell Android (Vite) no existe next/link */}
            <a href="/" className="font-bold text-white/80 hover:underline">
              ONDA
            </a>
            . Nadie ve quién fue.
          </p>
        </div>
      )}
    </main>
  );
}

const BURST_PIECES = Array.from({ length: 18 }, (_, index) => ({
  x: Math.round(Math.cos((index / 18) * Math.PI * 2) * (120 + (index % 3) * 34)),
  y: Math.round(Math.sin((index / 18) * Math.PI * 2) * (90 + (index % 4) * 22) - 40),
  delay: (index % 6) * 45,
  rotate: (index * 47) % 360,
}));

function burstGlyph(theme: MailTheme, index: number): string {
  if (theme === "love") return index % 3 === 0 ? "✦" : "♥";
  if (theme === "birthday" || theme === "celebration") return index % 2 === 0 ? "■" : "●";
  if (theme === "friendship") return index % 2 === 0 ? "✿" : "✦";
  if (theme === "nostalgia") return index % 2 === 0 ? "✧" : "♪";
  return index % 2 === 0 ? "♪" : "✦";
}

/** Estallido breve al abrir la tarjeta, con la forma del tema elegido. */
function RevealBurst({ theme }: { theme: MailTheme }) {
  return (
    <div aria-hidden="true" className="buzon-burst pointer-events-none absolute left-1/2 top-24 z-20">
      {BURST_PIECES.map((piece, index) => (
        <span
          key={index}
          className="buzon-burst-piece"
          style={{
            "--burst-x": `${piece.x}px`,
            "--burst-y": `${piece.y}px`,
            "--burst-rotate": `${piece.rotate}deg`,
            animationDelay: `${piece.delay}ms`,
          } as React.CSSProperties}
        >
          {burstGlyph(theme, index)}
        </span>
      ))}
    </div>
  );
}

/** Vinilo con la portada como etiqueta: gira solo mientras suena. */
function RecordHero({ coverUrl, playing, loading }: { coverUrl: string | null; playing: boolean; loading: boolean }) {
  return (
    <div aria-hidden="true" className="buzon-record-stage relative mx-auto mb-6 h-44 w-52 sm:w-56" data-playing={playing ? "true" : "false"}>
      <span className="buzon-record-glow" />
      <span className="buzon-record-sleeve">
        {coverUrl ? <img src={coverUrl} alt="" className="h-full w-full object-cover" /> : <Heart className="h-10 w-10" />}
      </span>
      <span className={`buzon-record ${loading ? "buzon-record-loading" : ""}`}>
        <span className="buzon-record-label">
          {coverUrl ? <img src={coverUrl} alt="" className="h-full w-full object-cover" /> : <Heart className="h-6 w-6 fill-current" />}
        </span>
      </span>
      <span className="buzon-tonearm" />
      <span className="buzon-eq">
        <i /><i /><i /><i /><i />
      </span>
    </div>
  );
}

/** El mensaje aparece palabra a palabra, como una carta que se escribe sola. */
function LetterMessage({ text }: { text: string }) {
  const words = text.split(/\s+/).filter(Boolean);
  const step = Math.max(18, Math.min(70, 1_800 / Math.max(1, words.length)));
  return (
    <figure className="buzon-letter-note mx-auto mt-6 max-w-sm text-left">
      <span className="buzon-letter-note-pin" aria-hidden="true"><Heart className="h-3.5 w-3.5 fill-current" /></span>
      <blockquote className="text-[15px] leading-relaxed" aria-label={text}>
        <span aria-hidden="true">
          {words.map((word, index) => (
            <span key={index} className="buzon-letter-word" style={{ animationDelay: `${600 + index * step}ms` }}>
              {word}{" "}
            </span>
          ))}
        </span>
      </blockquote>
      <figcaption className="mt-3 text-right text-[11px] font-bold uppercase tracking-[0.2em] opacity-60">— alguien que pensó en ti</figcaption>
    </figure>
  );
}

function CinemaBackdrop() {
  const particles = [
    { left: "12%", top: "74%", delay: "0s" },
    { left: "23%", top: "38%", delay: "1.2s" },
    { left: "38%", top: "81%", delay: "2.1s" },
    { left: "67%", top: "70%", delay: "0.7s" },
    { left: "78%", top: "44%", delay: "1.7s" },
    { left: "89%", top: "79%", delay: "2.6s" },
  ];

  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-[1] overflow-hidden">
      <div className="buzon-cinema-aurora absolute inset-[-10%]" />
      <div className="buzon-cinema-beam" />
      <div className="buzon-cinema-grain absolute inset-0 opacity-30" />
      <div className="absolute inset-x-0 bottom-0 h-[38vh] bg-gradient-to-t from-black/70 to-transparent" />
      {particles.map((particle) => (
        <span
          key={`${particle.left}-${particle.top}`}
          className="buzon-particle"
          style={{ left: particle.left, top: particle.top, animationDelay: particle.delay }}
        />
      ))}
    </div>
  );
}

function selectLyricsForExcerpt(lyrics: MailLyrics | null, excerpt: Excerpt): MailLyricsLine[] {
  const lines = lyrics?.lines ?? [];
  if (!lyrics?.synced || !excerpt) return lines;
  const selected = lines.filter(
    (line) => line.startMs !== null && line.startMs >= excerpt.startMs && line.startMs < excerpt.endMs,
  );
  return selected.length > 0 ? selected : lines;
}

function getCurrentLyricIndex(
  lines: MailLyricsLine[],
  synced: boolean,
  time: number,
  duration: number,
  excerpt: Excerpt,
): number {
  if (lines.length === 0) return -1;
  if (synced) {
    const currentMs = Math.max(0, time * 1_000);
    let active = -1;
    for (let index = 0; index < lines.length; index += 1) {
      const startMs = lines[index].startMs;
      if (startMs !== null && startMs <= currentMs) active = index;
      else if (startMs !== null && startMs > currentMs) break;
    }
    return Math.max(0, active);
  }

  const startMs = excerpt?.startMs ?? 0;
  const endMs = excerpt?.endMs ?? duration * 1_000;
  const rangeMs = endMs - startMs;
  if (!(rangeMs > 0)) return 0;
  const progress = Math.max(0, Math.min(0.999, (time * 1_000 - startMs) / rangeMs));
  return Math.floor(progress * lines.length);
}

function LyricsBackdrop({
  lyrics,
  time,
  duration,
  excerpt,
}: {
  lyrics: MailLyrics | null;
  time: number;
  duration: number;
  excerpt: Excerpt;
}) {
  const lines = useMemo(() => selectLyricsForExcerpt(lyrics, excerpt), [lyrics, excerpt]);
  const focus = getCurrentLyricIndex(lines, Boolean(lyrics?.synced), time, duration, excerpt);

  const backdropRows = [-1, 0, 1].map((offset) => {
    const index = focus + offset;
    const line = lines[index];
    const opacity = offset === 0
      ? "text-white/[0.18] drop-shadow-[0_0_28px_rgba(29,185,84,0.2)]"
      : "text-white/[0.075]";
    const size = offset === 0 ? "scale-100" : "scale-[0.97]";
    return (
      <p
        key={`${offset}:${index}:${line?.startMs ?? "plain"}:${line?.words ?? "empty"}`}
        data-lyric-index={line ? index : undefined}
        data-lyric-slot={offset}
        className={`buzon-lyric-line line-clamp-2 min-h-[1.15em] max-w-6xl px-5 text-center text-3xl font-bold leading-[1.12] tracking-tight sm:text-5xl md:text-6xl lg:text-7xl ${opacity} ${size}`}
        style={{ animationDelay: `${Math.abs(offset) * 90}ms` }}
      >
        {line?.words ?? ""}
      </p>
    );
  });

  return (
    <div aria-hidden="true" data-active-lyric-index={focus} className="buzon-lyrics-stage pointer-events-none absolute inset-0 z-[3] overflow-hidden">
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_50%_55%,rgba(29,185,84,0.055),transparent_48%)]" />
      <div className="buzon-lyrics-drift absolute inset-0 flex flex-col items-center justify-center gap-3 overflow-hidden py-10 blur-[0.8px]">
        {lines.length > 0 ? (
          backdropRows
        ) : (
          <div className="animate-pulse text-8xl font-black text-white/[0.08] sm:text-[12rem]">♪</div>
        )}
      </div>
      <div className="absolute inset-x-0 top-0 h-1/4 bg-gradient-to-b from-[#050706]/70 to-transparent" />
      <div className="absolute inset-x-0 bottom-0 h-1/4 bg-gradient-to-t from-[#050706]/80 to-transparent" />
    </div>
  );
}
