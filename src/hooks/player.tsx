"use client";

import { jamQueueBridge } from "@/lib/jam-queue-bridge";
import Script from "@/components/ExternalScript"; // shell Vite: sin runtime Next
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  buildSmartShuffleQueue,
  fetchFullRandomTracks,
  fetchSmartRecommendations,
  hasPlaybackMarkers,
  organizeByThemes,
  stripTransientTrackFlags,
  perceivedShuffle,
  resolveModeBase,
  stripPlaybackMarkers,
  type ThematicSectionSummary,
} from "@/lib/shuffle-modes";
import { liveInstancesFast, pickPipedAudio } from "@/lib/piped";
import { getModeSource, resolveModeSource } from "@/lib/mode-sources";
import {
  buildRadioContinuation,
  capturePlaybackCursor,
  getQueueEndPolicy,
  isFixedOrderContext,
  isPlaybackCursorCurrent,
  isVideoRadioContext,
  isUntrackedPlaybackContext,
  blindPlaybackLabels,
  isBlindPlaybackContext,
} from "@/lib/playback-context";
import { fisherYatesShuffle, randomInt } from "@/lib/random";
import { attachEQElement } from "@/lib/equalizer";
// innertube directo desde el navegador: eliminado (CORS impide leer youtubei).
import {
  recordEarlySkip,
  recordTrackCompleted,
  recordTrackPlay,
} from "@/lib/taste-profile";
import { removeTrackOffline, saveTrackOffline } from "@/lib/offline";
import { removeKeysFromQueue } from "@/lib/queue-removal";
import { sp } from "@/lib/api";
import { apiFetch } from "@/lib/backend";
import { PlayerContext, PlayerControlsContext, type PlayerApi, type RestoredSession } from "@/hooks/player-context";
import { isAndroid } from "@/lib/native";
import { crossfadeGains } from "@/lib/crossfade";
import { NativePlayerProvider } from "@/hooks/native-player";
import { artistLine, toTrack, type SearchResults, type ShuffleMode, type SpTrack, type Track } from "@/lib/types";
import { fallbackSeeds, mergeRadioSources } from "@/lib/radio-sources";
import { getYouTubeMode } from "@/lib/youtube-mode";
import { isYouTubeOnlyTrack } from "@/lib/youtube-search";

 
declare global {
  interface Window {
    YT?: any;
    onYouTubeIframeAPIReady?: () => void;
  }
}




/** Sesión guardada (cola + modos) para restaurar tras recargar o cerrar la app. */
const SESSION_KEY = "onda.session_v1";
const SESSION_MAX_QUEUE = 200;
const SESSION_MAX_AGE_MS = 24 * 3600 * 1000;

/** Preferencias guardadas en localStorage (lectura inicial en cliente). */
const CROSSFADE_KEY = "onda.crossfade";
const CROSSFADE_CURVE_KEY = "onda.crossfade.curve";

/** Curva del fundido automático: 0 lineal, 2 en "S", 3 potencia constante (def.). */
export function loadCrossfadeCurvePref(): number {
  if (typeof window === "undefined") return 3;
  try {
    const v = Number(localStorage.getItem(CROSSFADE_CURVE_KEY));
    return v === 0 || v === 2 || v === 3 ? v : 3;
  } catch {
    return 3;
  }
}
export function setCrossfadeCurvePref(kind: number): void {
  try { localStorage.setItem(CROSSFADE_CURVE_KEY, String(kind)); } catch { /* noop */ }
}
const VOLUME_KEY = "onda.volume";
const AUTOPLAY_KEY = "onda.autoplay";
const MAX_CROSSFADE = 12;

function loadCrossfadePref(): number {
  if (typeof window === "undefined") return 0;
  try {
    const raw = localStorage.getItem(CROSSFADE_KEY);
    if (raw === null) return 0;
    const v = Number(raw);
    if (!Number.isFinite(v)) return 0;
    return Math.max(0, Math.min(MAX_CROSSFADE, v));
  } catch {
    return 0;
  }
}

function loadVolumePref(): number {
  if (typeof window === "undefined") return 0.7;
  try {
    const raw = localStorage.getItem(VOLUME_KEY);
    if (raw === null) return 0.7;
    const v = Number(raw);
    if (!Number.isFinite(v)) return 0.7;
    return Math.max(0, Math.min(1, v));
  } catch {
    return 0.7;
  }
}

function loadAutoplayPref(): boolean {
  if (typeof window === "undefined") return true;
  try {
    return localStorage.getItem(AUTOPLAY_KEY) !== "0";
  } catch {
    return true;
  }
}

/** Sesión persistida (si sigue vigente al montar). */
interface SavedSession {
  q: Track[];
  idx: number;
  ctx: string | null;
  shuf: ShuffleMode | null;
  rep: number | null;
  sleep: number | null;
  cur: Track;
}

function loadSavedSession(): SavedSession | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw) as {
      v?: number;
      at?: number;
      queue?: Track[];
      queueIndex?: number;
      contextId?: string | null;
      shuffleMode?: ShuffleMode;
      repeatMode?: number;
      sleepAt?: number | null;
    };
    if (saved.v !== 1 || !Array.isArray(saved.queue) || saved.queue.length === 0) return null;
    if (Date.now() - (saved.at ?? 0) > SESSION_MAX_AGE_MS) return null;
    const q = saved.queue.slice(0, SESSION_MAX_QUEUE);
    const idx = Math.max(0, Math.min(Math.floor(saved.queueIndex ?? 0), q.length - 1));
    const cur = q[idx];
    if (!cur?.key) return null;
    return {
      q,
      idx,
      ctx: saved.contextId ?? null,
      shuf: saved.shuffleMode ?? null,
      rep: typeof saved.repeatMode === "number" ? saved.repeatMode : null,
      sleep: saved.sleepAt === -1 ? -1 : saved.sleepAt && saved.sleepAt > Date.now() ? saved.sleepAt : null,
      cur,
    };
  } catch {
    /* sesión corrupta: se ignora */
    return null;
  }
}

export { usePlayer, usePlayerClock, usePlayerControls } from "@/hooks/player-context";

function useWebPlayer(): PlayerApi {
  const c = useContext(PlayerContext);
  if (!c) throw new Error("useWebPlayer fuera de <PlayerProvider>");
  return c;
}

/* ------------------------- caché de resoluciones ------------------------- */

const memCache = new Map<string, string>();

function cachedVideo(t: Track): string | null {
  // A retry may have resolved a replacement ID for a direct YouTube result;
  // prefer that successful override over the original videoId in the track.
  const m = memCache.get(t.key);
  if (m) return m;
  try {
    const v = localStorage.getItem(`onda.v2.${t.key}`);
    if (v) {
      memCache.set(t.key, v);
      return v;
    }
  } catch {
    /* use the ID embedded in the search result */
  }
  return t.videoId ?? null;
}

function forgetVideo(t: Track) {
  memCache.delete(t.key);
  try {
    localStorage.removeItem(`onda.v2.${t.key}`);
  } catch {
    /* noop */
  }
}

const inflight = new Map<string, Promise<string | null>>();

function resolveVideo(t: Track, retry = false, excludeVideoId?: string | null): Promise<string | null> {
  const hit = retry ? null : cachedVideo(t);
  const excludedId = retry ? excludeVideoId ?? cachedVideo(t) : null;
  if (hit) return Promise.resolve(hit);
  const running = inflight.get(t.key);
  if (running && !retry) return running;
  const params = new URLSearchParams({
    t: t.title,
    a: t.artists[0]?.name ?? "",
    al: t.album?.name ?? "",
    d: String(t.durationMs),
    ...(retry ? { retry: "1" } : {}),
    ...(excludedId ? { exclude: excludedId } : {}),
  });
  const timeoutSignal =
    typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(15000) : undefined;
  const p = apiFetch(`/api/yt/resolve?${params}`, timeoutSignal ? { signal: timeoutSignal } : undefined)
    .then((r) => (r.ok ? (r.json() as Promise<{ videoId?: string }>) : {}))
    .then((d: { videoId?: string }) => {
      if (d.videoId) {
        memCache.set(t.key, d.videoId);
        try {
          localStorage.setItem(`onda.v2.${t.key}`, d.videoId);
        } catch {
          /* noop */
        }
        return d.videoId;
      }
      return null;
    })
    .catch(() => null)
    .finally(() => inflight.delete(t.key));
  inflight.set(t.key, p);
  return p;
}

/** Precarga videoIds en fondo con concurrencia acotada (no saturar /api/yt/resolve). */
const primeQueue: Track[] = [];
const primeSeen = new Set<string>();
let primeRunning = 0;
const PRIME_MAX = 3;

function pumpPrime(): void {
  while (primeRunning < PRIME_MAX && primeQueue.length > 0) {
    const t = primeQueue.shift();
    if (!t) break;
    if (cachedVideo(t)) continue;
    primeRunning++;
    void resolveVideo(t).finally(() => {
      primeRunning--;
      pumpPrime();
    });
  }
}

/** Siembra videoIds para una lista (taps primados = arranque síncrono con gesto). */
export function primeVideoIds(tracks: Track[], limit = 12): void {
  if (primeSeen.size > 2000) primeSeen.clear();
  let n = 0;
  for (const t of tracks) {
    if (n >= limit) break;
    if (!t || !t.key || cachedVideo(t) || primeSeen.has(t.key) || inflight.has(t.key)) continue;
    primeSeen.add(t.key);
    primeQueue.push(t);
    n++;
  }
  if (n > 0) pumpPrime();
}

function effectiveOutputVolume(userVolume: number, transientGain: number): number {
  return Math.max(0, Math.min(1, userVolume * transientGain));
}

/** Si el iframe quedó muteado pero la app tiene volumen, desmutear (desync = silencio). */
function unmuteIfDesync(ap: unknown, volume: number): void {
  try {
    const p = ap as {
      isMuted?: () => boolean;
      unMute?: () => void;
      setVolume?: (v: number) => void;
    } | null;
    if (p?.isMuted?.() && volume > 0.01) {
      p.unMute?.();
      p.setVolume?.(Math.round(volume * 100));
    }
  } catch {
    /* noop */
  }
}

/* ------------------------- streams directos (fondo) ------------------------ */

/** Streams de audio directos (Piped) por videoId. Las URLs caducan (~6h). */
const STREAM_TTL_MS = 4 * 3600_000;
const streamMem = new Map<string, { url: string; at: number }>();
const streamNeg = new Map<string, number>();
const streamInflight = new Map<string, Promise<string | null>>();

/** Siembra un stream en caché con fecha fresca (reproducción sin conexión). */
export function primeOfflineStream(videoId: string, url: string): void {
  const rec = { url, at: Date.now() };
  streamMem.set(videoId, rec);
  streamNeg.delete(videoId);
  try {
    localStorage.setItem(`onda.st.${videoId}`, JSON.stringify(rec));
  } catch {
    /* noop */
  }
}

/** Fija el veredicto CORS de un host (evita el reintento al oír offline). */
export function primeOfflineCors(url: string, noCors: boolean): void {
  try {
    const h = hostOf(url);
    if (!h) return;
    if (noCors) noCorsHosts.add(h);
    else noCorsHosts.delete(h);
  } catch {
    /* noop */
  }
}

function getStreamSync(videoId: string): string | null {
  const m = streamMem.get(videoId);
  if (m && Date.now() - m.at < STREAM_TTL_MS) return m.url;
  try {
    const raw = localStorage.getItem(`onda.st.${videoId}`);
    if (raw) {
      const d = JSON.parse(raw) as { url: string; at: number };
      if (d?.url && Date.now() - d.at < STREAM_TTL_MS) {
        streamMem.set(videoId, d);
        return d.url;
      }
    }
  } catch {
    /* noop */
  }
  return null;
}

/** Resuelve (y cachea) el audio directo de un video. Null = usar el iframe. */
/** Piped caído: tras 3 fallos seguidos se omiten sus patas 30 min. */
let pipedFails = 0;
let pipedCoolUntil = 0;

function ensureStream(videoId: string): Promise<string | null> {
  const hit = getStreamSync(videoId);
  if (hit) return Promise.resolve(hit);
  const neg = streamNeg.get(videoId);
  if (neg && Date.now() - neg < 5 * 60_000) return Promise.resolve(null);
  const running = streamInflight.get(videoId);
  if (running) return running;
  const q = raceStream(videoId)
    .then((streamUrl) => {
      if (streamUrl) {
        pipedFails = 0;
        const rec = { url: streamUrl, at: Date.now() };
        streamMem.set(videoId, rec);
        try {
          localStorage.setItem(`onda.st.${videoId}`, JSON.stringify(rec));
        } catch {
          /* noop */
        }
        return streamUrl;
      }
      if (streamNeg.size > 500) streamNeg.clear();
      streamNeg.set(videoId, Date.now());
      pipedFails += 1;
      if (pipedFails >= 3) pipedCoolUntil = Date.now() + 30 * 60_000;
      return null;
    })
    .catch(() => {
      if (streamNeg.size > 500) streamNeg.clear();
      streamNeg.set(videoId, Date.now());
      pipedFails += 1;
      if (pipedFails >= 3) pipedCoolUntil = Date.now() + 30 * 60_000;
      return null;
    })
    .finally(() => streamInflight.delete(videoId));
  streamInflight.set(videoId, q);
  return q;
}

/** Diagnóstico de la última carrera de streams (se lee en la hoja). */
let streamDiagLine = "";
let streamDiagFull = "";
let srvFull = "";

export function lastStreamDiagFull(): string {
  return streamDiagFull;
}
export function lastStreamDiag(): string {
  return streamDiagLine;
}

interface LegWin {
  url: string | null;
  note: string;
}

const shortFmt = (mime: string) =>
  /mp4|m4a|aac/.test(mime) ? "m4a" : /webm|opus|ogg/.test(mime) ? "opus" : "?";

const legErr = (e: unknown) =>
  (e as { name?: string } | null)?.name === "AbortError" ? "timeout" : "net";

/** Nuestra ruta (caché CDN) + instancias Piped directas: gana la primera URL. */
function routeStream(videoId: string): Promise<LegWin> {
  const signal = typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(5000) : undefined;
  return apiFetch(`/api/yt/stream?videoId=${encodeURIComponent(videoId)}`, signal ? { signal } : undefined)
    .then((r) => {
      if (!r.ok) return { url: null, note: `http${r.status}` } as LegWin;
      return (r.json() as Promise<{ url?: string; mime?: string }>).then((d) =>
        typeof d?.url === "string" && d.url.startsWith("https://")
          ? { url: d.url, note: `ok/${shortFmt(d.mime ?? "")}` }
          : { url: null, note: "no-url" },
      );
    })
    .catch((e: unknown) => ({ url: null, note: legErr(e) }));
}

function directStream(base: string, videoId: string): Promise<LegWin> {
  const signal = typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(5000) : undefined;
  return fetch(`${base}/streams/${videoId}`, { signal, cache: "no-store" })
    .then((r) => {
      if (!r.ok) return { url: null, note: `http${r.status}` } as LegWin;
      return (r.json() as Promise<unknown>).then((d) => {
        const best = pickPipedAudio(d);
        return best
          ? { url: best.url, note: `ok/${shortFmt(best.mime)}` }
          : { url: null, note: "no-audio" };
      });
    })
    .catch((e: unknown) => ({ url: null, note: legErr(e) }));
}

/** Innertube directo desde el teléfono (IP residencial): ANDROID → REMIX. */

/** Compacta el diag del servidor: [{client,error}] → "and403/remX/webX". */
function srvDiagShort(d: unknown): string {
  const root = d as { error?: string; diag?: Array<{ client?: string; status?: string; error?: string }> };
  if (!Array.isArray(root?.diag) || root.diag.length === 0) {
    return typeof root?.error === "string" ? root.error.slice(0, 16) : "…";
  }
  return root.diag
    .map((e) => {
      const c = (e.client ?? "?").slice(0, 3).toLowerCase();
      const m = /(?:http|verify)(\d{3})/.exec(e.error ?? "");
      if (m) return `${c}${m[1]}`;
      if (e.status) return `${c}:${e.status.toLowerCase().slice(0, 6)}`;
      return `${c}:${(e.error ?? "?").split(" ")[0].slice(0, 6)}`;
    })
    .join("/");
}

/** Extracción Innertube en nuestro servidor (respaldo del directo). */
function serverAudio(videoId: string): Promise<LegWin> {
  const signal = typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(11000) : undefined;
  return apiFetch(`/api/yt/audio?videoId=${encodeURIComponent(videoId)}`, signal ? { signal } : undefined)
    .then((r) => {
      if (!r.ok) {
        return (r.json() as Promise<unknown>).then(
          (d) => {
            srvFull = JSON.stringify(d).slice(0, 2000);
            return { url: null, note: `http${r.status}:${srvDiagShort(d)}`.slice(0, 64) } as LegWin;
          },
          () => ({ url: null, note: `http${r.status}` } as LegWin),
        );
      }
      return (r.json() as Promise<{ url?: string; mime?: string; via?: string }>).then((d) => {
        srvFull = JSON.stringify({ ok: true, mime: d?.mime ?? null, via: d?.via ?? null }).slice(0, 200);
        return typeof d?.url === "string" && d.url.startsWith("https://")
          ? { url: d.url, note: `ok/${shortFmt(d.mime ?? "")}${d.via === "dec" ? "*" : ""}` }
          : { url: null, note: "no-url" };
      });
    })
    .catch((e: unknown) => ({ url: null, note: legErr(e) }));
}

function raceStream(videoId: string): Promise<string | null> {
  const pipedCool = Date.now() < pipedCoolUntil;
  const pipedBases = pipedCool ? [] : liveInstancesFast().slice(0, 3);
  type Leg = [string, () => Promise<LegWin>];
  const legs: Leg[] = [
    ["srv", () => serverAudio(videoId)],
    ...(pipedCool
      ? []
      : ([
          ["r", () => routeStream(videoId)],
          ...pipedBases.map((b, k): Leg => [`d${k + 1}`, () => directStream(b, videoId)]),
        ] as Leg[])),
  ];
  return new Promise<string | null>((resolve) => {
    const notes: string[] = new Array<string>(legs.length).fill("…");
    let settled = false;
    let pending = legs.length;
    const paint = (win: number) => {
      const parts = notes.map((n, i) => `${legs[i][0]}:${n}`);
      const cool = pipedCool ? " piped:cool" : "";
      streamDiagLine = `${parts.join(" ")}${cool} → ${win < 0 ? "—" : legs[win][0]}`;
      streamDiagFull = srvFull ? `${streamDiagLine}\n${srvFull}` : streamDiagLine;
    };
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      paint(-1);
      resolve(null);
    }, 12000);
    const onLeg = (i: number, w: LegWin) => {
      if (settled) return;
      notes[i] = w.note;
      if (w.url) {
        settled = true;
        window.clearTimeout(timer);
        paint(i);
        resolve(w.url);
        return;
      }
      pending -= 1;
      if (pending <= 0) {
        settled = true;
        window.clearTimeout(timer);
        paint(-1);
        resolve(null);
      }
    };
    legs.forEach(([, run], i) => run().then((w) => onLeg(i, w)));
  });
}

function forgetStream(videoId: string) {
  streamMem.delete(videoId);
  if (streamNeg.size > 500) streamNeg.clear();
  streamNeg.set(videoId, Date.now());
  try {
    localStorage.removeItem(`onda.st.${videoId}`);
  } catch {
    /* noop */
  }
}

/** Kill-switch: ?engine=yt o localStorage onda.engine=yt fuerza el iframe. */
function engineAllowed(): boolean {
  try {
    if (typeof window === "undefined") return true;
    if (new URLSearchParams(window.location.search).get("engine") === "yt") return false;
    if (localStorage.getItem("onda.engine") === "yt") return false;
  } catch {
    /* noop */
  }
  return typeof Audio !== "undefined";
}

/**
 * Adaptador <audio> con la misma API que usamos del YT.Player: los call sites
 * (ticker, fundidos, watchdogs, MediaSession) funcionan sin cambios.
 */
/** Hosts cuyo audio falla con CORS: se cargan sin crossOrigin y sin EQ. */
const noCorsHosts = new Set<string>();

function hostOf(u: string): string | null {
  try {
    return new URL(u).hostname;
  } catch {
    return null;
  }
}

/** Fija crossOrigin según el veredicto del host, antes de asignar src. */
function prepareAudioSrc(el: HTMLAudioElement, url: string) {
  try {
    const h = hostOf(url);
    if (h && noCorsHosts.has(h)) el.removeAttribute("crossorigin");
    else el.setAttribute("crossorigin", "anonymous");
  } catch {
    /* noop */
  }
}

function makeAudioShim(audio: HTMLAudioElement) {
  let videoId: string | null = null;
  let url: string | null = null;
  let errored = false;
  const PS = () =>
    window.YT?.PlayerState ?? { PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5, ENDED: 0, UNSTARTED: -1 };
  const tryPlay = () => {
    try {
      const r = audio.play() as unknown as Promise<void> | undefined;
      if (r && typeof r.catch === "function") r.catch(() => {});
    } catch {
      /* autoplay bloqueado: lo gestiona el banner manual */
    }
  };
  const streamFor = (id: string): string => {
    if (id === videoId && url) return url;
    const hit = getStreamSync(id);
    if (!hit) throw new Error("no stream");
    videoId = id;
    url = hit;
    return hit;
  };
  return {
    isHtmlShim: true,
    setStream(id: string, streamUrl: string) {
      videoId = id;
      url = streamUrl;
      errored = false;
    },
    loadVideoById(v: string | { videoId: string; startSeconds?: number }) {
      const id = typeof v === "string" ? v : v.videoId;
      const start = typeof v === "string" ? 0 : (v.startSeconds ?? 0);
      const u = streamFor(id);
      errored = false;
      if (audio.src !== u) {
        prepareAudioSrc(audio, u);
        audio.src = u;
      }
      try {
        audio.currentTime = Math.max(0, start);
      } catch {
        /* noop */
      }
      tryPlay();
    },
    cueVideoById(v: string | { videoId: string }) {
      const id = typeof v === "string" ? v : v.videoId;
      const hit = id === videoId && url ? url : getStreamSync(id);
      if (!hit) return;
      videoId = id;
      url = hit;
      errored = false;
      if (audio.src !== hit) {
        prepareAudioSrc(audio, hit);
        audio.src = hit;
        try {
          audio.load();
        } catch {
          /* noop */
        }
      }
    },
    playVideo() {
      errored = false;
      tryPlay();
    },
    pauseVideo() {
      try {
        audio.pause();
      } catch {
        /* noop */
      }
    },
    stopVideo() {
      try {
        audio.pause();
        audio.removeAttribute("src");
        audio.load();
      } catch {
        /* noop */
      }
      videoId = null;
      url = null;
      errored = false;
    },
    /** Solo el motor de audio directo: el de YouTube no admite velocidades finas. */
    setSyncRate(rate: number) {
      try {
        audio.preservesPitch = true;
        audio.playbackRate = rate;
      } catch {
        /* noop */
      }
    },
    seekTo(sec: number) {
      try {
        audio.currentTime = Math.max(0, sec);
      } catch {
        /* noop */
      }
    },
    setVolume(v: number) {
      try {
        audio.volume = Math.min(1, Math.max(0, v / 100));
      } catch {
        /* noop */
      }
    },
    getVolume() {
      try {
        return Math.round(audio.volume * 100);
      } catch {
        return 0;
      }
    },
    getCurrentTime() {
      try {
        return audio.currentTime || 0;
      } catch {
        return 0;
      }
    },
    getDuration() {
      try {
        const d = audio.duration;
        return Number.isFinite(d) ? d : 0;
      } catch {
        return 0;
      }
    },
    getPlayerState() {
      const ps = PS();
      try {
        if (errored) return ps.PAUSED;
        if (!audio.src) return ps.CUED;
        if (audio.ended) return ps.ENDED;
        if (!audio.paused) return audio.readyState < 2 ? ps.BUFFERING : ps.PLAYING;
        return audio.currentTime > 0 ? ps.PAUSED : ps.CUED;
      } catch {
        return ps.PAUSED;
      }
    },
    getIframe() {
      return undefined;
    },
    destroy() {
      try {
        audio.pause();
        audio.removeAttribute("src");
      } catch {
        /* noop */
      }
    },
  };
}

/* -------------------------------- provider -------------------------------- */

function WebPlayerProvider({ children }: { children: React.ReactNode }) {
  /** Sesión persistida (lectura única, en el primer render en cliente). */
  const [savedSession] = useState(loadSavedSession);
  const [ready, setReady] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [manualPlaybackRequired, setManualPlaybackRequired] = useState(false);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [current, setCurrent] = useState<Track | null>(() => savedSession?.cur ?? null);
  const [paused, setPaused] = useState(true);
  const [positionMs, setPositionMs] = useState(0);
  const [durationMs, setDurationMs] = useState(0);
  const [volume, setVolumeState] = useState(() => loadVolumePref());
  const [sleepAt, setSleepAt] = useState<number | null>(() => savedSession?.sleep ?? null);
  const [shuffleMode, setShuffleModeState] = useState<ShuffleMode>(() => savedSession?.shuf ?? "off");
  const [shuffleBusy, setShuffleBusy] = useState(false);
  const [thematicSections, setThematicSections] = useState<ThematicSectionSummary[]>([]);
  const [repeatMode, setRepeatMode] = useState(() => savedSession?.rep ?? 0);
  const [autoplay, setAutoplayState] = useState(() => loadAutoplayPref());
  const [crossfadeSec, setCrossfadeSec] = useState<number>(() => loadCrossfadePref());
  const [crossfading, setCrossfading] = useState(false);
  const [engineNow, setEngineNow] = useState<"yt" | "html">("yt");
  /** Índice del reproductor activo (0 = principal, 1 = secundario). Solo para la UI. */
  const [activeIdx, setActiveIdxState] = useState<0 | 1>(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [queue, setQueue] = useState<Track[]>(() => savedSession?.q ?? []);
  const [queueIndex, setQueueIndex] = useState(() => savedSession?.idx ?? 0);
  const [contextId, setContextId] = useState<string | null>(() => savedSession?.ctx ?? null);
  const [restoredSession, setRestoredSession] = useState<RestoredSession | null>(
    () =>
      savedSession
        ? {
            title: savedSession.cur.title,
            artist: artistLine(savedSession.cur),
            image: savedSession.cur.image ?? null,
            index: savedSession.idx,
            total: savedSession.q.length,
          }
        : null,
  );
  const restoredRef = useRef<{ queue: Track[]; index: number; ctx: string | null } | null>(
    savedSession ? { queue: savedSession.q, index: savedSession.idx, ctx: savedSession.ctx } : null,
  );


  /* Sesión persistente (guardado): debounce corto para no escribir en cada
     cambio de estado. */
  useEffect(() => {
    if (!current || queue.length === 0) return;
    const t = setTimeout(() => {
      try {
        localStorage.setItem(
          SESSION_KEY,
          JSON.stringify({
            v: 1,
            at: Date.now(),
            queue: queue.slice(0, SESSION_MAX_QUEUE),
            queueIndex,
            contextId,
            shuffleMode,
            repeatMode,
            sleepAt,
          }),
        );
      } catch {
        /* sin espacio: no hay sesión persistente */
      }
    }, 1500);
    return () => clearTimeout(t);
  }, [queue, queueIndex, contextId, current, shuffleMode, repeatMode, sleepAt]);

  const shuffle = shuffleMode !== "off";
  /** Lista base original (sin recomendaciones inyectadas) para poder alternar modos en vivo. */
  const baseQueueRef = useRef<Track[]>([]);
  // La base no es global: nunca hay que reutilizar la playlist anterior si el
  // reproductor ya cambió a otro contexto (radio, álbum, otra playlist, etc.).
  const baseQueueContextRef = useRef<string | null>(null);
  const modeTokenRef = useRef(0);

  const holderRef = useRef<HTMLDivElement | null>(null);
  const ytRef = useRef<any>(null);
  const ytReady = useRef(false);
  // Segundo reproductor para hacer crossfade real entre dos iframes.
  const cfHolderRef = useRef<HTMLDivElement | null>(null);
  const cfRef = useRef<any>(null);
  const cfReady = useRef(false);
  // YT.Player reales (ytRef/cfRef guardan el backend EN USO: iframe o shim).
  const ytPlayerRef = useRef<any>(null);
  const cfPlayerRef = useRef<any>(null);
  // El iframe listo de verdad (ytReady/cfReady son readiness EFECTIVA: true
  // también cuando el slot va por <audio>, así los checks existentes valen).
  const ytOkRef = useRef(false);
  const cfOkRef = useRef(false);
  // Motor por slot: "yt" (iframe) o "html" (<audio> nativo, sigue en fondo).
  const slotEngineRef = useRef<["yt" | "html", "yt" | "html"]>(["yt", "yt"]);
  // Video degradado al iframe tras fallar su stream (con TTL de 30 min).
  const engineFallbackRef = useRef<{ id: string; at: number } | null>(null);
  const auRef = useRef<HTMLAudioElement | null>(null);
  const auFadeRef = useRef<HTMLAudioElement | null>(null);
  const shim0Ref = useRef<any>(null);
  const shim1Ref = useRef<any>(null);
  const fadeTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // Reproductor activo real (0 = ytRef, 1 = cfRef). El crossfade intercambia el
  // activo para un fundido gapless: el nuevo sigue sonando donde empezó, sin
  // recargar ni repetir sus primeros segundos.
  const activeRef = useRef<0 | 1>(0);
  // Espejo inmediato de `crossfading` para los timers (el state llega tarde).
  const crossfadingRef = useRef(false);
  // True mientras hay un fundido en vuelo (resolve async, espera de arranque o
  // rampa de volumen): evita disparos duplicados que reiniciarían al secundario.
  const fadeArmedRef = useRef(false);
  const fadeStateRef = useRef<{
    oldTrack: Track | null;
    oldIdx: number;
    newTrack: Track;
    newIdx: number;
    /** True cuando la UI y el activo ya pasaron al tema nuevo. */
    flipped: boolean;
  } | null>(null);
  // Cada fundido (o su cancelación) incrementa la sesión: los timers capturan
  // la suya y no hacen nada si ya es obsoleta. Así ningún timer tardío puede
  // tocar volúmenes ni recargar nada fuera de su fundido.
  const fadeSessionRef = useRef(0);
  // Fundidos de pausa/reanudar (independientes del fundido cruzado entre temas).
  const pauseFadeRef = useRef(0);
  const rampPauseVolume = (
    be: () => {
      setVolume?: (v: number) => void;
    } | null,
    from: number,
    to: number,
    ms: number,
    my: number,
    alive: () => boolean,
    done: () => void,
  ) => {
    const steps = Math.max(1, Math.round(ms / 30));
    let i = 0;
    const timer = window.setInterval(() => {
      i += 1;
      const dead = my !== pauseFadeRef.current || !alive();
      const t = Math.min(1, i / steps);
      if (!dead) {
        // ease-out: cae rapido al principio y se asienta al final.
        const eased = 1 - (1 - t) * (1 - t);
        try {
          be()?.setVolume?.(Math.round(from + (to - from) * eased));
        } catch {
          /* noop */
        }
      }
      if (dead || t >= 1) {
        window.clearInterval(timer);
        if (!dead && t >= 1) done();
      }
    }, 30);
  };
  // Video precargado (cue) en el reproductor inactivo para que el fundido
  // arranque al instante, sin silencios de buffering.
  const fadeCueRef = useRef<{ key: string; videoId: string } | null>(null);
  const cueInflightRef = useRef<string | null>(null);
  // Clave del tema desde el que se bloqueó el fundido (el nuevo falló al
  // arrancar): evita un bucle flip/revert hasta que cambie de canción. La vía
  // normal (ENDED → siguiente con reintento) se encarga de ese relevo.
  const fadeBlockedRef = useRef<string | null>(null);
  // Declarado pronto porque los helpers del fundido lo usan para revertir.
  const stepRef = useRef<(dir: 1 | -1, auto?: boolean) => void>(() => {});
  // Refs espejo para que el monitor y los fundidos lean siempre el valor actual
  // sin depender del ciclo de render (evitan reinicios del intervalo).
  const volumeRef = useRef(0.7);
  const transientGainRef = useRef(1);
  const crossfadeRef = useRef(0);
  const durationRef = useRef(0);
  const loadToken = useRef(0);
  const pendingTrack = useRef<Track | null>(null);
  // Último video cargado en el reproductor activo (para recargarlo en-gesto).
  const lastVideoIdRef = useRef<{ key: string; videoId: string } | null>(null);
  // Última pista que llegó a sonar (evita falsos rescates tras pausa real).
  const playedRef = useRef<string | null>(null);
  // Recreación del iframe (ref porque retryCurrent se define antes).
  const recreateRef = useRef<() => void>(() => {});
  // Toques manuales seguidos por pista (para detectar iframe wedged).
  const manualAttemptsRef = useRef<{ key: string; count: number }>({ key: "", count: 0 });
  // Pausa provocada por nosotros (toggle / notificación / BT): no pelearla.
  const userPauseRef = useRef(false);
  // Sonaba al ocultar la página (para reanudar al volver / en fondo).
  const wasPlayingRef = useRef(false);
  const hiddenResumesRef = useRef(0);
  // Última posición conocida (para retomar tras recargas en fondo).
  const positionSecRef = useRef(0);
  /** Último positionMs PUBLICADO en el estado React por el reloj (throttle 1 Hz). */
  const lastPublishedPosRef = useRef(0);
  /** Posición exacta sin re-render; la UI fluida usa usePlayerClock(). */
  const getPositionMs = useCallback(() => positionSecRef.current * 1000, []);
  /** Eventos puntuales (seek, cambio de pista, flip): publicar al instante. */
  const publishPositionMs = useCallback((ms: number) => {
    positionSecRef.current = ms / 1000;
    lastPublishedPosRef.current = ms;
    setPositionMs(ms);
  }, []);
  // Espejos para el sondeo de respaldo (el intervalo no ve renders nuevos).
  const bufferingRef = useRef(false);
  const manualRef = useRef(false);
  useEffect(() => {
    bufferingRef.current = buffering;
    manualRef.current = manualPlaybackRequired;
  });
  const retryTrack = useRef<string | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const failures = useRef(0);

  const S = useRef({ queue, queueIndex, shuffle, shuffleMode, repeatMode, paused, autoplay, current, contextId, sleepAt });
  S.current = { queue, queueIndex, shuffle, shuffleMode, repeatMode, paused, autoplay, current, contextId, sleepAt };
  // Espejo de valores para los timers (los timers no ven los renders nuevos).
  volumeRef.current = volume;
  crossfadeRef.current = crossfadeSec;
  durationRef.current = durationMs;
  // NOTA: crossfadingRef NO se sincroniza aquí a propósito: cada sitio que
  // llama a setCrossfading actualiza el ref en el mismo tick para que los
  // timers vean el valor inmediato sin esperar al render.

  const flash = useCallback((msg: string) => {
    setNotice(msg);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(null), 4500);
  }, []);

  const setActive = useCallback((i: 0 | 1) => {
    activeRef.current = i;
    setActiveIdxState(i);
    setEngineNow(slotEngineRef.current[i]);
  }, []);

  const clearFadeTimer = useCallback(() => {
    if (fadeTimerRef.current) {
      clearInterval(fadeTimerRef.current);
      fadeTimerRef.current = null;
    }
  }, []);

  /**
   * Completa un fundido en curso sin recargar nada. Si el flip ya ocurrió, el
   * viejo se detiene y el nuevo queda a volumen completo exactamente donde iba
   * sonando; si aún estaba en espera de arranque, simplemente se descarta el
   * entrante (el viejo nunca dejó de sonar a su volumen). Se usa cuando el
   * usuario pide otra acción (pausa, salto, seek, desactivar crossfade).
   */
  const completeFadeNow = useCallback(() => {
    clearFadeTimer();
    fadeSessionRef.current++;
    fadeCueRef.current = null;
    cueInflightRef.current = null;
    if (!crossfadingRef.current && !fadeArmedRef.current) return;
    const st = fadeStateRef.current;
    const inactive = activeRef.current === 0 ? cfRef.current : ytRef.current;
    const active = activeRef.current === 0 ? ytRef.current : cfRef.current;
    try {
      inactive?.stopVideo?.();
    } catch {
      /* reproductor aún no listo */
    }
    try {
      inactive?.setVolume?.(0);
    } catch {
      /* noop */
    }
    if (st?.flipped) {
      try {
        active?.setVolume?.(Math.round(effectiveOutputVolume(volumeRef.current, transientGainRef.current) * 100));
      } catch {
        /* noop */
      }
    }
    fadeStateRef.current = null;
    fadeArmedRef.current = false;
    crossfadingRef.current = false;
    setCrossfading(false);
  }, [clearFadeTimer]);

  /**
   * Revierte un fundido cuando el tema nuevo falla al arrancar: el viejo sigue
   * (o vuelve) como activo a su volumen y el fundido queda bloqueado para ese
   * tema, de modo que el relevo lo hace la vía normal (ENDED → siguiente con
   * reintento de otra versión) en vez de entrar en un bucle.
   */
  const revertFade = useCallback(() => {
    clearFadeTimer();
    fadeSessionRef.current++;
    fadeCueRef.current = null;
    cueInflightRef.current = null;
    const st = fadeStateRef.current;
    fadeStateRef.current = null;
    fadeArmedRef.current = false;
    crossfadingRef.current = false;
    setCrossfading(false);
    if (!st) return;
    if (st.oldTrack) fadeBlockedRef.current = st.oldTrack.key;
    if (!st.flipped) {
      // El entrante nunca llegó a sonar: basta con detenerlo en silencio.
      const incoming = activeRef.current === 0 ? cfRef.current : ytRef.current;
      try {
        incoming?.stopVideo?.();
      } catch {
        /* noop */
      }
      try {
        incoming?.setVolume?.(0);
      } catch {
        /* noop */
      }
      return;
    }
    const failedIdx = activeRef.current;
    const backTo = (failedIdx === 0 ? 1 : 0) as 0 | 1;
    const failed = failedIdx === 0 ? ytRef.current : cfRef.current;
    try {
      failed?.stopVideo?.();
    } catch {
      /* noop */
    }
    try {
      failed?.setVolume?.(0);
    } catch {
      /* noop */
    }
    setActive(backTo);
    const oldPlayer = backTo === 0 ? ytRef.current : cfRef.current;
    try {
      oldPlayer?.setVolume?.(Math.round(effectiveOutputVolume(volumeRef.current, transientGainRef.current) * 100));
    } catch {
      /* noop */
    }
    if (st.oldTrack) {
      setCurrent(st.oldTrack);
      // La cola pudo reordenarse a mitad del fundido: localizar por clave.
      const idx = S.current.queue.findIndex((t) => t.key === st.oldTrack?.key);
      setQueueIndex(idx >= 0 ? idx : st.oldIdx);
      setDurationMs(st.oldTrack.durationMs);
      try {
        const t = oldPlayer?.getCurrentTime?.() ?? 0;
        publishPositionMs(t * 1000);
      } catch {
        publishPositionMs(0);
      }
      // Si el viejo ya terminó mientras el nuevo fallaba, no quedarse parado.
      try {
        const state = oldPlayer?.getPlayerState?.();
        if (state === window.YT?.PlayerState?.ENDED) {
          stepRef.current(1, true);
        }
      } catch {
        /* el monitor y ENDED gestionan el avance */
      }
    }
  }, [clearFadeTimer, publishPositionMs, setActive]);

  /* Temporizador de apagado: pausa al llegar la hora (persiste entre pistas). */
  useEffect(() => {
    if (!sleepAt || sleepAt === -1) return;
    const fire = () => {
      S.current.sleepAt = null;
      setSleepAt(null);
      if (!S.current.paused) {
        // Detener también la deck secundaria y el rampa del crossfade. Pausar
        // solo la deck visible dejaba audio sonando desde la otra.
        completeFadeNow();
        userPauseRef.current = true;
        try {
          (activeRef.current === 0 ? ytRef.current : cfRef.current)?.pauseVideo();
        } catch {
          /* noop */
        }
        setPaused(true);
        setBuffering(false);
        flash("Temporizador: en pausa");
      }
    };
    const ms = sleepAt - Date.now();
    if (ms <= 0) {
      fire();
      return;
    }
    const id = window.setTimeout(fire, ms);
    // Como en Android: los últimos 8 s baja el volumen poco a poco (sin corte
    // seco) y, al pausar, lo deja como estaba para la próxima vez.
    const SLEEP_FADE_MS = 8_000;
    const fullVolume = () => Math.round(effectiveOutputVolume(volumeRef.current, transientGainRef.current) * 100);
    const activeDeck = () => (activeRef.current === 0 ? ytRef.current : cfRef.current);
    let fadeTick: number | null = null;
    let faded = false;
    const fadeStart = window.setTimeout(() => {
      if (S.current.paused) return;
      faded = true;
      const started = Date.now();
      fadeTick = window.setInterval(() => {
        const left = Math.max(0, 1 - (Date.now() - started) / SLEEP_FADE_MS);
        try { activeDeck()?.setVolume?.(Math.round(fullVolume() * left)); } catch { /* noop */ }
      }, 400);
    }, Math.max(0, ms - SLEEP_FADE_MS));
    // Respaldo: el WebView puede atrasar setTimeout largos con la pantalla
    // apagada; un intervalo corto revisa la hora y dispara aunque el
    // timeout principal llegue tarde.
    const guard = window.setInterval(() => {
      const at = S.current.sleepAt;
      if (at && at > 0 && Date.now() >= at) fire();
    }, 5_000);
    return () => {
      window.clearTimeout(id);
      window.clearTimeout(fadeStart);
      window.clearInterval(guard);
      if (fadeTick !== null) window.clearInterval(fadeTick);
      // Al pausar o cancelar el temporizador, el volumen vuelve a su nivel.
      if (faded) {
        try { activeDeck()?.setVolume?.(fullVolume()); } catch { /* noop */ }
      }
    };
  }, [sleepAt, flash, completeFadeNow]);

  const prefetch = useCallback((track: Track) => {
    const v = cachedVideo(track);
    if (v) void ensureStream(v);
    else
      void resolveVideo(track).then((id) => {
        if (id) void ensureStream(id);
      });
  }, []);

  /** Precarga el audio de los siguientes N temas para saltos instantáneos. */
  const prefetchAhead = useCallback((fromIndex: number, count = 2) => {
    const s = S.current;
    for (let off = 1; off <= count; off++) {
      const nxt = s.queue[fromIndex + off];
      if (!nxt) continue;
      const v = cachedVideo(nxt);
      if (v) void ensureStream(v);
      else
        void resolveVideo(nxt).then((id) => {
          if (id) void ensureStream(id);
        });
    }
  }, []);

  /**
   * Segunda muestra anti-rueda-infinita (Android/Chrome móvil): si el estado
   * sigue en BUFFERING sin avanzar la posición, se pide gesto explícito
   * (banner manual) en vez de girar eternamente. Si el vídeo arranca tarde,
   * onStateChange lo refleja y limpia la bandera automáticamente.
   */
  const escalateIfStillBuffering = useCallback(
    (token: number, trackKey: string, delayMs: number) => {
      const ap = activeRef.current === 0 ? ytRef.current : cfRef.current;
      const t0 = ap?.getCurrentTime?.() ?? 0;
      window.setTimeout(() => {
        if (token !== loadToken.current || S.current.current?.key !== trackKey) return;
        const p2 = activeRef.current === 0 ? ytRef.current : cfRef.current;
        const st2 = p2?.getPlayerState?.();
        const t1 = p2?.getCurrentTime?.() ?? 0;
        if (st2 === (window.YT?.PlayerState?.PLAYING ?? 1) || t1 > t0 + 0.25) return;
        try {
          console.warn("[player] buffering atascado, escalando a manual", { key: trackKey, state: st2, pos: t1 });
        } catch {
          /* noop */
        }
        setBuffering(false);
        setPaused(true);
        setManualPlaybackRequired(true);
        flash("El navegador bloqueó el inicio automático. Pulsa ▶ Play para escuchar.");
      }, delayMs);
    },
    [flash],
  );

  /* ------------------------------ cargar pista ----------------------------- */
  /** Fuerza el slot al iframe clásico (degradación tras error de stream). */
  const forceYtSlot = useCallback((slot: 0 | 1) => {
    slotEngineRef.current[slot] = "yt";
    const backend = slot === 0 ? ytRef : cfRef;
    backend.current = slot === 0 ? ytPlayerRef.current : cfPlayerRef.current;
    const ok = slot === 0 ? ytOkRef.current : cfOkRef.current;
    (slot === 0 ? ytReady : cfReady).current = ok;
    if (slot === activeRef.current) setEngineNow("yt");
    return ok ? backend.current : null;
  }, []);

  /**
   * Backend por slot: <audio> nativo si hay stream directo cacheado (funciona
   * en fondo en móvil), si no el iframe de YouTube. Fija motor + readiness
   * efectiva. Llamar DESPUÉS de ensureStream en los paths async.
   */
  const pickPlayer = useCallback(
    (slot: 0 | 1, videoId: string) => {
      const fb = engineFallbackRef.current;
      const degraded = !!fb && fb.id === videoId && Date.now() - fb.at < 30 * 60_000;
      const el = slot === 0 ? auRef.current : auFadeRef.current;
      const stream = !degraded && el && engineAllowed() ? getStreamSync(videoId) : null;
      if (stream && el) {
        let shim = slot === 0 ? shim0Ref.current : shim1Ref.current;
        if (!shim) {
          shim = makeAudioShim(el);
          if (slot === 0) shim0Ref.current = shim;
          else shim1Ref.current = shim;
        }
        shim.setStream(videoId, stream);
        try {
          el.volume = effectiveOutputVolume(volumeRef.current, transientGainRef.current);
        } catch {
          /* noop */
        }
        slotEngineRef.current[slot] = "html";
        (slot === 0 ? ytRef : cfRef).current = shim;
        (slot === 0 ? ytReady : cfReady).current = true;
        if (slot === activeRef.current) setEngineNow("html");
        return shim;
      }
      return forceYtSlot(slot);
    },
    [forceYtSlot],
  );

  const loadTrack = useCallback(
    async (track: Track) => {
      // Una carga explícita cancela cualquier fundido: manda la petición nueva.
      completeFadeNow();
      const token = ++loadToken.current;
      setCurrent(track);
      setPlaybackError(null);
      setBuffering(true);
      setPaused(true);
      publishPositionMs(0);
      setDurationMs(track.durationMs);
      pendingTrack.current = track;
      // Vigilancia GLOBAL de la carga (incluye la resolución de red): si en
      // 20s la pista no suena, escalar al banner manual con diagnóstico en
      // vez de dejar la rueda eterna. Si arranca tarde, PLAYING lo limpia.
      window.setTimeout(() => {
        if (token !== loadToken.current || S.current.current?.key !== track.key) return;
        if (crossfadingRef.current || fadeArmedRef.current) return;
        if (playedRef.current === track.key) return;
        const gp = activeRef.current === 0 ? ytRef.current : cfRef.current;
        let gst: number | null = null;
        let gpos = 0;
        try {
          gst = gp?.getPlayerState?.() ?? null;
          gpos = gp?.getCurrentTime?.() ?? 0;
        } catch {
          /* iframe ilegible: también es diagnóstico */
        }
        if (gst === (window.YT?.PlayerState?.PLAYING ?? 1) || gpos > 1) return;
        setBuffering(false);
        setPaused(true);
        setManualPlaybackRequired(true);
        const hasId = lastVideoIdRef.current?.key === track.key || Boolean(cachedVideo(track));
        try {
          console.warn("[player] carga atascada", { track: track.key, state: gst, pos: gpos, hasId });
        } catch {
          /* noop */
        }
        flash(
          `No pudimos iniciar «${track.title}». Toca ▶ Play para intentarlo (st:${String(gst)} pos:${gpos.toFixed(1)} id:${hasId ? "ok" : "no"}).`,
        );
      }, 20000);
      const activeIsMain = () => activeRef.current === 0;
      const getActive = () => (activeIsMain() ? ytRef.current : cfRef.current);
      const isActiveReady = () => (activeIsMain() ? ytReady.current : cfReady.current);
      // El inactivo queda detenido y en silencio para el próximo fundido.
      try {
        const inactive = activeIsMain() ? cfRef.current : ytRef.current;
        inactive?.stopVideo?.();
        inactive?.setVolume?.(0);
      } catch {
        /* noop */
      }
      try {
        getActive()?.setVolume?.(Math.round(effectiveOutputVolume(volumeRef.current, transientGainRef.current) * 100));
      } catch {
        /* noop */
      }

      // Si se precargó al mostrar la lista, inicia el iframe sin esperar red.
      // Es importante para Edge, que no concede autoplay tras una resolución async.
      const primedId = cachedVideo(track);
      if (primedId) pickPlayer(activeRef.current === 0 ? 0 : 1, primedId);
      const primedPlayer = getActive();
      if (primedId && primedPlayer && isActiveReady()) {
        pendingTrack.current = null;
        try {
          primedPlayer.loadVideoById(primedId);
          lastVideoIdRef.current = { key: track.key, videoId: primedId };
          primedPlayer.playVideo?.();
        } catch {
          /* onStateChange / onError gestionan el resultado */
        }
        setTimeout(() => {
          if (token !== loadToken.current || S.current.current?.key !== track.key) return;
          unmuteIfDesync(getActive(), effectiveOutputVolume(volumeRef.current, transientGainRef.current));
          const st = getActive()?.getPlayerState?.();
          if (st === window.YT?.PlayerState?.CUED) {
            setBuffering(false);
            setPaused(true);
            setManualPlaybackRequired(true);
            flash("El navegador bloqueó el inicio automático. Pulsa Play para escuchar.");
            return;
          }
          if (st === (window.YT?.PlayerState?.BUFFERING ?? 3)) {
            escalateIfStillBuffering(token, track.key, 3000);
          }
        }, 2200);
        prefetchAhead(S.current.queueIndex, 2);
        return;
      }

      const tRes0 = Date.now();
      const videoId = await resolveVideo(track);
      const resolveMs = Date.now() - tRes0;
      if (token !== loadToken.current) return; // otra pista pedida mientras tanto
      if (videoId) {
        // En clásico forzado el iframe no usa streams: saltar la carrera (~12s).
        if (engineAllowed()) await ensureStream(videoId);
        if (token !== loadToken.current) return;
        pickPlayer(activeRef.current === 0 ? 0 : 1, videoId);
        if (!engineAllowed()) {
          streamDiagLine = `cls:res${resolveMs}/ready${isActiveReady() ? 1 : 0}`;
          streamDiagFull = streamDiagLine;
        }
      }
      const p = getActive();
      if (!videoId) {
        // Antes de avanzar, pedir al servidor una coincidencia distinta.
        if (retryTrack.current !== track.key && failures.current < 2) {
          retryTrack.current = track.key;
          const alternate = await resolveVideo(track, true);
          if (token !== loadToken.current) return;
          if (alternate) {
            if (engineAllowed()) await ensureStream(alternate);
            if (token !== loadToken.current) return;
            const ap0 = pickPlayer(activeRef.current === 0 ? 0 : 1, alternate);
            if (ap0 && isActiveReady()) {
              pendingTrack.current = null;
              ap0.loadVideoById(alternate);
              lastVideoIdRef.current = { key: track.key, videoId: alternate };
              ap0.playVideo?.();
              return;
            }
          }
        }
        setBuffering(false);
        failures.current++;
        setPaused(true);
        setPlaybackError(`No encontramos audio de YouTube para «${track.title}».`);
        flash("La canción no se ha cambiado. Pulsa Reintentar o selecciona otra pista.");
        return;
      }
      if (!p || !isActiveReady()) {
        // La canción sí resolvió, pero el iframe todavía no está listo.
        // No la marcamos como fallida ni avanzamos: queda pendiente y onReady la carga.
        // Si YouTube nunca termina de iniciar (red lenta, bloqueador, API caída),
        // no dejar la rueda eterna: error recuperable con Reintentar.
        pendingTrack.current = track;
        window.setTimeout(() => {
          if (token !== loadToken.current || S.current.current?.key !== track.key) return;
          if (pendingTrack.current?.key !== track.key) return;
          const stillNotReady = !(activeRef.current === 0 ? ytReady.current : cfReady.current);
          if (stillNotReady) {
            pendingTrack.current = null;
            setBuffering(false);
            setPaused(true);
            setPlaybackError(
              `No pudimos iniciar el reproductor de YouTube. Revisa tu conexión y pulsa Reintentar.`,
            );
          }
        }, 9000);
        return;
      }
      pendingTrack.current = null;
      lastVideoIdRef.current = { key: track.key, videoId };
      try {
        p.loadVideoById(videoId);
      } catch {
        // El iframe rechazó la carga (p. ej. renderer muerto en móvil):
        // banner manual en vez de rueda eterna; el tap reintenta en-gesto.
        setBuffering(false);
        setPaused(true);
        setManualPlaybackRequired(true);
        flash("El reproductor no respondió. Toca ▶ Play para reintentarlo.");
        return;
      }
      // Algunos navegadores no inician loadVideoById si el iframe acaba de despertar.
      window.setTimeout(() => {
        if (token === loadToken.current && getActive() && isActiveReady()) {
          try {
            getActive().playVideo();
          } catch {
            /* El botón Play permite repetir la acción con gesto de usuario. */
          }
        }
      }, 120);

      // Edge puede bloquear autoplay tras una resolución de red asíncrona.
      // No avanzamos la cola: indicamos usar Play, que vuelve a invocar playVideo
      // directamente desde un gesto explícito del usuario.
      window.setTimeout(() => {
        if (token !== loadToken.current || S.current.current?.key !== track.key) return;
        unmuteIfDesync(getActive(), effectiveOutputVolume(volumeRef.current, transientGainRef.current));
        const state = getActive()?.getPlayerState?.();
        const playing = window.YT?.PlayerState?.PLAYING ?? 1;
        const buffering = window.YT?.PlayerState?.BUFFERING ?? 3;
        if (state !== playing && state !== buffering) {
          setBuffering(false);
          setPaused(true);
          setManualPlaybackRequired(true);
          flash("Edge bloqueó el inicio automático. Pulsa el reproductor o ▶ Play para habilitar el sonido.");
          return;
        }
        // Android: BUFFERING eterno con autoplay bloqueado y sin error.
        if (state === buffering) {
          escalateIfStillBuffering(token, track.key, 3000);
        }
      }, 3200);

      // Precarga la resolución de la siguiente pista
      const s = S.current;
      const nxt = s.queue[s.queueIndex + 1];
      if (nxt) void resolveVideo(nxt);
    },
    [completeFadeNow, escalateIfStillBuffering, flash, pickPlayer, prefetchAhead, publishPositionMs],
  );

  const retryCurrent = useCallback(async () => {
    const track = S.current.current;
    if (!track) return;
    completeFadeNow();
    // Dos fallos seguidos: el iframe puede estar wedged; recrearlo antes
    // de insistir con más IDs.
    if (failures.current >= 2) {
      failures.current = 0;
      retryTrack.current = null;
      forgetVideo(track);
      setPlaybackError(null);
      setBuffering(true);
      setPaused(true);
      flash("Reiniciando el reproductor…");
      recreateRef.current();
      return;
    }
    const previousVideoId = cachedVideo(track);
    forgetVideo(track);
    setPlaybackError(null);
    setBuffering(true);
    setPaused(true);
    const token = ++loadToken.current;
    const videoId = await resolveVideo(track, true, previousVideoId);
    if (token !== loadToken.current || S.current.current?.key !== track.key) return;
    if (videoId) {
      if (engineAllowed()) await ensureStream(videoId);
      if (token !== loadToken.current || S.current.current?.key !== track.key) return;
      pickPlayer(activeRef.current === 0 ? 0 : 1, videoId);
    }
    const ap = activeRef.current === 0 ? ytRef.current : cfRef.current;
    const apReady = activeRef.current === 0 ? ytReady.current : cfReady.current;
    if (!videoId || !ap || !apReady) {
      setBuffering(false);
      setPlaybackError(`No encontramos otra versión reproducible de «${track.title}».`);
      return;
    }
    retryTrack.current = track.key;
    lastVideoIdRef.current = { key: track.key, videoId };
    // Invocado desde el botón del usuario, así Edge recibe un nuevo user gesture.
    try {
      ap.loadVideoById(videoId);
      ap.playVideo?.();
    } catch {
      setBuffering(false);
      setPlaybackError(`No pudimos reproducir «${track.title}». Pulsa Reintentar.`);
    }
  }, [completeFadeNow, flash, pickPlayer]);

  /* ------------------------------ radio / autoplay ------------------------- */
  const fetchRadio = useCallback(async (seed: Track): Promise<Track[]> => {
    const youtubeMode = getYouTubeMode();
    // 1. Radio real de Spotify (spclient inspiredby-mix / internalLinkRecommenderTrack, como en Spotui)
    const radioFor = async (spotifyId: string): Promise<Track[]> => {
      try {
        const spRes = await apiFetch(`/api/spotify/track-radio/${encodeURIComponent(spotifyId)}`);
        if (!spRes.ok) return [];
        const spData = (await spRes.json()) as { tracks?: SpTrack[] };
        return (spData.tracks ?? []).filter((t) => t?.id).map((t) => toTrack(t));
      } catch {
        return [];
      }
    };
    const spotify = async (): Promise<Track[]> => {
      const first = seed.spotifyId ? await radioFor(seed.spotifyId) : [];
      if (first.length) return first;
      // Sin radio para esta canción: probar con las anteriores de la cola.
      for (const fallback of fallbackSeeds(S.current.queue, seed)) {
        const tracks = await radioFor(fallback.spotifyId!);
        if (tracks.length) return tracks;
      }
      return [];
    };
    // 2. YouTube Music Radio: SOLO con el Modo YouTube encendido (o si la semilla
    //    es un resultado de YouTube que el usuario eligió en ese modo).
    const youtube = async (): Promise<Track[]> => {
      if (!youtubeMode) return [];
      try {
        const vid = await resolveVideo(seed);
        if (!vid) return [];
        const r = await apiFetch(`/api/yt/radio?v=${vid}`);
        if (!r.ok) return [];
        return ((await r.json()) as { tracks?: Track[] }).tracks ?? [];
      } catch {
        return [];
      }
    };
    const [spotifyTracks, youtubeTracks] = await Promise.all([spotify(), youtube()]);
    // Semilla de YouTube (búsqueda en Modo YouTube): su continuación es de YouTube.
    if (youtubeMode && isYouTubeOnlyTrack(seed)) return mergeRadioSources([], youtubeTracks, true);
    return mergeRadioSources(spotifyTracks, youtubeTracks, youtubeMode);
  }, []);

  /** Radio de la sección Videos: videos similares al que suena (no la radio musical). */
  const fetchVideoRadio = useCallback(async (seed: Track): Promise<Track[]> => {
    const vid = seed.videoId ?? (await resolveVideo(seed));
    if (!vid) return [];
    const r = await apiFetch(`/api/yt/radio?v=${encodeURIComponent(vid)}&kind=videos`);
    if (!r.ok) return [];
    const d = (await r.json()) as { tracks?: Track[] };
    return d.tracks ?? [];
  }, []);

  const continueYouTubeSearchWithRadio = useCallback(
    async (seed: Track) => {
      const before = S.current;
      const sourceCursor = capturePlaybackCursor(before);
      if (sourceCursor.trackKey !== seed.key) return;
      // En la sección Videos la continuación encola videos similares al que
      // suena; en canciones sigue siendo la radio musical de YouTube Music.
      const videoContext = isVideoRadioContext(before.contextId);
      const tracks = await (videoContext ? fetchVideoRadio(seed) : fetchRadio(seed)).catch(() => [] as Track[]);
      const now = S.current;
      // Si el usuario cambió de canción mientras se pedía la radio, no tocar
      // la cola nueva ni iniciar recomendaciones de la selección anterior.
      if (!isPlaybackCursorCurrent(now, sourceCursor)) return;

      const radio = tracks.filter((track) => track.videoId && track.source === "youtube");
      const continuation = buildRadioContinuation(now.queue, now.queueIndex, radio, seed.key, videoContext ? "videoradio" : "radio");
      if (!continuation) {
        setPaused(true);
        flash(videoContext ? "No pudimos encontrar videos similares para continuar." : "No pudimos crear una radio de YouTube para esta canción.");
        return;
      }

      setQueue(continuation.queue);
      setQueueIndex(continuation.queueIndex);
      setContextId(continuation.contextId);
      void loadTrack(continuation.queue[continuation.queueIndex]);
    },
    [fetchRadio, fetchVideoRadio, flash, loadTrack],
  );

  const startRadio = useCallback(async (expectedContextId?: string) => {
    const before = S.current;
    if (expectedContextId && before.contextId !== expectedContextId) return;
    const seed = before.current;
    if (!seed) return;
    const sourceCursor = capturePlaybackCursor(before);
    const videoContext = isVideoRadioContext(before.contextId);
    flash(videoContext ? "Buscando videos similares…" : "Creando una radio con canciones parecidas…");
    const tracks = await (videoContext ? fetchVideoRadio(seed) : fetchRadio(seed)).catch(() => [] as Track[]);
    const now = S.current;
    // Una radio solicitada por una pista/contexto anterior no debe sustituir
    // la selección nueva si la respuesta de YouTube/Spotify llegó tarde.
    if (!isPlaybackCursorCurrent(now, sourceCursor)) return;
    if (!tracks.length) {
      flash("No pudimos crear la radio ahora mismo");
      return;
    }
    const head = now.queue.slice(0, now.queueIndex + 1);
    setQueue([...head, ...tracks]);
    setContextId(`${videoContext ? "videoradio" : "radio"}:${seed.key}`);
    flash(videoContext ? `Videos similares a «${seed.title}» en cola · ${tracks.length}` : `Radio de «${seed.title}» lista · ${tracks.length} canciones`);
  }, [fetchRadio, fetchVideoRadio, flash]);

  /**
   * Continuación inteligente al terminar una canción encontrada en el buscador:
   * en lugar de saltar al siguiente resultado de búsqueda, genera una nueva cola
   * basada en el artista de la canción, canciones similares (radio de Spotify) y
   * el perfil de gustos del usuario.
   */
  const buildSmartContinuation = useCallback(
    async (seed: Track): Promise<Track[]> => {
      const out: Track[] = [];
      const seen = new Set<string>([seed.key, ...(seed.spotifyId ? [seed.spotifyId] : [])]);
      const artistName = seed.artists[0]?.name ?? "";

      // 1) Radio oficial de Spotify de la canción (canciones similares)
      const radio = await fetchRadio(seed).catch(() => [] as Track[]);
      for (const t of radio) {
        if (!seen.has(t.key) && !seen.has(t.title.toLowerCase())) {
          seen.add(t.key);
          out.push({ ...t, isRecommended: true, recommendBadge: "Continuación" });
        }
      }

      // 2) Resto del catálogo del mismo artista
      if (artistName) {
        try {
          const res = await sp<SearchResults>(
            `search?q=${encodeURIComponent(`artist:"${artistName}"`)}&type=track&limit=20`,
          );
          for (const st of res.tracks?.items ?? []) {
            const t = toTrack(st);
            if (t.key === seed.key || seen.has(t.title.toLowerCase())) continue;
            seen.add(t.key);
            out.push({
              ...t,
              isRecommended: true,
              recommendBadge: artistName,
            });
          }
        } catch {
          /* sin catálogo disponible */
        }
      }

      return fisherYatesShuffle(out).slice(0, 24);
    },
    [fetchRadio],
  );

  /**
   * Inserta la continuación inteligente justo después de la canción actual y reproduce.
   */
  const continueAfterCurrent = useCallback(
    async (seed: Track) => {
      const before = S.current;
      const sourceCursor = capturePlaybackCursor(before);
      if (sourceCursor.trackKey !== seed.key) return;
      const tracks = await buildSmartContinuation(seed);
      const cur = S.current;
      if (!isPlaybackCursorCurrent(cur, sourceCursor) || !tracks.length) return;
      const nextQueue = [...cur.queue.slice(0, cur.queueIndex + 1), ...tracks];
      setQueue(nextQueue);
      setQueueIndex(cur.queueIndex + 1);
      setContextId(`smart:${seed.key}`);
      void loadTrack(tracks[0]);
    },
    [buildSmartContinuation, loadTrack],
  );

  const continueRef = useRef<(seed: Track) => Promise<void>>(async () => {});
  continueRef.current = continueAfterCurrent;

  /* -------------------------------- navegación ----------------------------- */
  const step = useCallback(
    (dir: 1 | -1, auto = false) => {
      const s = S.current;
      if (s.queue.length === 0) return;
      const ap = activeRef.current === 0 ? ytRef.current : cfRef.current;
      if (dir === -1 && (ap?.getCurrentTime?.() ?? 0) > 3) {
        completeFadeNow();
        ap?.seekTo(0, true);
        publishPositionMs(0);
        return;
      }
      completeFadeNow();
      // La cola ya está genuinamente permutada / intercalada / organizada por temáticas,
      // de modo que avanzamos secuencialmente sobre `s.queue` sin repetir canciones.
      let idx = -1;
      const t = s.queueIndex + dir;
      if (t >= 0 && t < s.queue.length) {
        idx = t;
      } else if (s.repeatMode === 1 && !isFixedOrderContext(s.contextId)) {
        if (
          dir === 1 &&
          s.shuffleMode === "shuffle" &&
          baseQueueContextRef.current === s.contextId &&
          baseQueueRef.current.length > 1
        ) {
          // Cada nuevo ciclo recibe otra mezcla y evita repetir artista/álbum al empezar cuando hay alternativas.
          const reshuffled = perceivedShuffle(baseQueueRef.current, undefined, s.current ?? undefined);
          setQueue(reshuffled);
          setQueueIndex(0);
          void loadTrack(reshuffled[0]);
          return;
        }
        idx = dir === 1 ? 0 : s.queue.length - 1;
      }

      if (idx >= 0) {
        setQueueIndex(idx);
        void loadTrack(s.queue[idx]);
        // Si estamos en Full Random y quedan pocas canciones, recargar más de Spotify
        if (
          s.shuffleMode === "fullrandom" &&
          getQueueEndPolicy(s.contextId) !== "finite-list" &&
          idx >= s.queue.length - 3
        ) {
          const seen = new Set(s.queue.map((x) => x.key));
          const sourceCursor = capturePlaybackCursor({
            contextId: s.contextId,
            queueIndex: idx,
            current: s.queue[idx] ?? null,
          });
          const sourceModeToken = modeTokenRef.current;
          void fetchFullRandomTracks(seen, 16).then((more) => {
            const now = S.current;
            if (
              more.length > 0 &&
              now.shuffleMode === "fullrandom" &&
              modeTokenRef.current === sourceModeToken &&
              isPlaybackCursorCurrent(now, sourceCursor)
            ) {
              setQueue((prev) => {
                const latest = S.current;
                if (
                  modeTokenRef.current !== sourceModeToken ||
                  !isPlaybackCursorCurrent(latest, sourceCursor)
                ) return prev;
                return [...prev, ...more];
              });
            }
          });
        }
        return;
      }

      // La política propia del contexto tiene prioridad frente a Full Random y
      // Autoplay: una búsqueda continúa con su radio/mezcla, y la lista de un
      // artista termina en su última canción sin saltar a recomendaciones.
      const endPolicy = getQueueEndPolicy(s.contextId);
      if (dir === 1 && endPolicy === "youtube-radio" && s.current) {
        void continueYouTubeSearchWithRadio(s.current);
        return;
      }
      if (dir === 1 && endPolicy === "spotify-continuation" && s.current) {
        void continueRef.current(s.current);
        return;
      }
      if (dir === 1 && endPolicy === "finite-list") {
        setPaused(true);
        return;
      }

      // Fin de la cola: si estamos en Full Random, traer otro lote aleatorio de Spotify
      if (dir === 1 && s.shuffleMode === "fullrandom") {
        const seen = new Set(s.queue.map((x) => x.key));
        const sourceCursor = capturePlaybackCursor(s);
        const sourceModeToken = modeTokenRef.current;
        void fetchFullRandomTracks(seen, 20).then((more) => {
          const cur = S.current;
          if (
            cur.shuffleMode !== "fullrandom" ||
            modeTokenRef.current !== sourceModeToken ||
            !isPlaybackCursorCurrent(cur, sourceCursor)
          ) return;
          if (!more.length) {
            setPaused(true);
            return;
          }
          setQueue([...cur.queue, ...more]);
          setQueueIndex(cur.queue.length);
          void loadTrack(more[0]);
        });
        return;
      }

      // Fin de la cola normal: autoplay con canciones parecidas (marcadas con brillo)
      if (dir === 1 && auto && s.autoplay && s.current) {
        const seed = s.current;
        const sourceCursor = capturePlaybackCursor(s);
        void fetchRadio(seed).catch(() => [] as Track[]).then((tracks) => {
          const cur = S.current;
          if (!isPlaybackCursorCurrent(cur, sourceCursor)) return;
          if (!tracks.length) {
            // Último recurso: continuación por artista + afinidad
            void continueRef.current(seed);
            return;
          }
          const glowing = tracks.map((tr) => ({
            ...tr,
            isRecommended: true,
            recommendBadge: "Autoplay",
          }));
          const nextQueue = [...cur.queue, ...glowing];
          setQueue(nextQueue);
          setQueueIndex(cur.queue.length);
          setContextId(`radio:${seed.key}`);
          void loadTrack(glowing[0]);
        });
      } else if (dir === 1) {
        setPaused(true);
      }
    },
    [completeFadeNow, continueYouTubeSearchWithRadio, fetchRadio, loadTrack, publishPositionMs],
  );
  stepRef.current = step;

  /* -------- manejadores compartidos por ambos reproductores YT -------- */
  const handleActivePlaying = useCallback(() => {
    failures.current = 0;
    playedRef.current = S.current.current?.key ?? null;
    manualAttemptsRef.current = { key: "", count: 0 };
    userPauseRef.current = false;
    retryTrack.current = null;
    setManualPlaybackRequired(false);
    setPaused(false);
    setBuffering(false);
    const ap = activeRef.current === 0 ? ytRef.current : cfRef.current;
    const d = ap?.getDuration?.() ?? 0;
    if (d > 0) setDurationMs(d * 1000);
    if (S.current.current && !isUntrackedPlaybackContext(S.current.contextId)) {
      recordTrackPlay(S.current.current, S.current.contextId);
    }
  }, []);

  const handleActiveEnded = useCallback(() => {
    if (S.current.sleepAt === -1) {
      setSleepAt(null);
      setPaused(true);
      userPauseRef.current = true;
      flash("Temporizador: terminó la canción");
      return;
    }
    if (S.current.current && !isUntrackedPlaybackContext(S.current.contextId)) {
      recordTrackCompleted(S.current.current);
    }
    if (S.current.repeatMode === 2 && !isFixedOrderContext(S.current.contextId)) {
      const ap = activeRef.current === 0 ? ytRef.current : cfRef.current;
      ap?.seekTo(0, true);
      ap?.playVideo();
    } else stepRef.current(1, true);
  }, [flash]);

  /**
   * Reproducción desde un gesto explícito (tap en Play o en el banner manual).
   * Recarga el video DENTRO del gesto: en Android, un loadVideoById fuera del
   * gesto puede dejar el iframe sin ni siquiera buferar, y playVideo() solo
   * no lo rescata. Solo se usa en recuperación inicial, nunca para reanudar
   * a mitad de canción (eso sigue siendo playVideo() puro).
   */
  const playInGesture = useCallback(() => {
    completeFadeNow();
    const cur = S.current.current;
    const pl = activeRef.current === 0 ? ytRef.current : cfRef.current;
    const rdy = activeRef.current === 0 ? ytReady.current : cfReady.current;
    if (!cur || !pl || !rdy) return;
    if (pl.getPlayerState?.() === (window.YT?.PlayerState?.PLAYING ?? 1)) {
      handleActivePlaying();
      return;
    }
    // Tres toques manuales sin arrancar = iframe wedged: recrearlo.
    const att = manualAttemptsRef.current;
    if (att.key === cur.key && att.count >= 2) {
      manualAttemptsRef.current = { key: cur.key, count: 0 };
      setBuffering(true);
      flash("Reiniciando el reproductor…");
      recreateRef.current();
      return;
    }
    manualAttemptsRef.current = { key: cur.key, count: att.key === cur.key ? att.count + 1 : 1 };
    const known = lastVideoIdRef.current;
    try {
      pl.setVolume?.(Math.round(effectiveOutputVolume(volumeRef.current, transientGainRef.current) * 100));
      if (known && known.key === cur.key) {
        pl.loadVideoById(known.videoId);
      }
      pl.playVideo?.();
    } catch {
      /* watchdogs/UI gestionan el resultado */
    }
    // Re-armar vigilancia: si tampoco arranca ahora, se re-escala al banner.
    escalateIfStillBuffering(loadToken.current, cur.key, 3500);
  }, [completeFadeNow, escalateIfStillBuffering, flash, handleActivePlaying]);

  /**
   * Pausa notificada por YouTube. Si fue espontánea con la página oculta
   * (el reproductor pausa al irse a fondo en móvil) y estaba sonando,
   * reanudar con tope de intentos: si YouTube solo pausa en la transición,
   * esto da reproducción continua en fondo; si se niega, al volver se reanuda.
   */
  const handleActivePaused = useCallback(() => {
    const ours = userPauseRef.current;
    userPauseRef.current = false;
    setPaused(true);
    if (ours) return;
    if (typeof document === "undefined" || !document.hidden) return;
    if (!wasPlayingRef.current || !S.current.current) return;
    if (hiddenResumesRef.current >= 2) return;
    hiddenResumesRef.current += 1;
    const key = S.current.current.key;
    window.setTimeout(() => {
      if (typeof document !== "undefined" && !document.hidden) return;
      if (S.current.current?.key !== key || !S.current.paused) return;
      try {
        (activeRef.current === 0 ? ytRef.current : cfRef.current)?.playVideo?.();
      } catch {
        /* noop */
      }
    }, 1500);
  }, []);

  const handleActiveState = useCallback(
    (data: number) => {
      const YT = window.YT;
      if (!YT) return;
      if (data === YT.PlayerState.PLAYING) handleActivePlaying();
      else if (data === YT.PlayerState.PAUSED) handleActivePaused();
      else if (data === YT.PlayerState.BUFFERING) setBuffering(true);
      else if (data === YT.PlayerState.ENDED) handleActiveEnded();
    },
    [handleActiveEnded, handleActivePaused, handleActivePlaying],
  );

  const handleActiveError = useCallback(
    (code: number) => {
      // Solo se llama desde el reproductor ACTIVO (los errores del inactivo se
      // ignoran en los handlers). Si el tema nuevo falla durante un fundido,
      // revertir al anterior en vez de dejar la UI colgada en un tema mudo.
      const st = fadeStateRef.current;
      const cur0 = S.current.current;
      if (st && cur0 && cur0.key === st.newTrack.key) {
        forgetVideo(cur0);
        failures.current++;
        flash(`Buscando otra versión de «${cur0.title}»…`);
        revertFade();
        return;
      }
      if (st) {
        // Fundido obsoleto (la cola cambió a mitad): limpiarlo y seguir normal.
        clearFadeTimer();
        fadeSessionRef.current++;
        fadeCueRef.current = null;
        cueInflightRef.current = null;
        fadeStateRef.current = null;
        fadeArmedRef.current = false;
        crossfadingRef.current = false;
        setCrossfading(false);
      }
      setBuffering(false);
      const cur = S.current.current;
      if (!cur) return;
      // 2 = id inválido, 5 = HTML5, 100 = eliminado, 101/150 = no embebible.
      // Antes de saltar, intentamos resolver otra versión del mismo tema.
      const previousVideoId = cachedVideo(cur);
      forgetVideo(cur);
      failures.current++;
      if (retryTrack.current !== cur.key && failures.current < 3) {
        retryTrack.current = cur.key;
        flash(`Buscando otra versión de «${cur.title}»…`);
        void resolveVideo(cur, true, previousVideoId).then(async (vid) => {
          if (S.current.current?.key !== cur.key) return;
          if (vid && engineAllowed()) await ensureStream(vid);
          if (S.current.current?.key !== cur.key) return;
          const ap = vid ? pickPlayer(activeRef.current === 0 ? 0 : 1, vid) : null;
          const apReady = activeRef.current === 0 ? ytReady.current : cfReady.current;
          if (vid && ap && apReady) {
            setPlaybackError(null);
            try {
              ap.loadVideoById(vid);
              lastVideoIdRef.current = { key: cur.key, videoId: vid };
              ap.playVideo?.();
            } catch {
              setPaused(true);
              setPlaybackError(`No se pudo reproducir «${cur.title}». Pulsa Reintentar.`);
            }
          } else {
            setPlaybackError(
              `YouTube rechazó este video (${code ?? "error"}). La canción sigue seleccionada; pulsa reintentar.`,
            );
            setPaused(true);
          }
        });
        return;
      }
      // No cambiar de pista automáticamente: mostrar un error recuperable
      // evita que la primera canción de una lista desaparezca sin explicación.
      setPlaybackError(`No se pudo reproducir «${cur.title}» (${code ?? "error"}).`);
      setPaused(true);
      flash("La pista sigue seleccionada. Pulsa Reintentar o elige otra versión.");
    },
    [clearFadeTimer, flash, pickPlayer, revertFade],
  );

  /* ------------------------------ reproductor YT --------------------------- */
  const createPlayer = useCallback(() => {
    if (ytPlayerRef.current || !window.YT?.Player || !holderRef.current) return;
    const player = new window.YT.Player(holderRef.current, {
      height: "180",
      width: "320",
      host: "https://www.youtube.com",
      playerVars: {
        autoplay: 0,
        controls: 0,
        playsinline: 1,
        disablekb: 1,
        enablejsapi: 1,
        origin: window.location.origin,
        widget_referrer: window.location.href,
        fs: 1,
      },
      events: {
        onReady: () => {
          const ytReReady = ytReady.current;
          ytReady.current = true;
          ytOkRef.current = true;
          setReady(true);
          try {
            const frame = ytRef.current?.getIframe?.() as HTMLIFrameElement | undefined;
            frame?.setAttribute("allow", "autoplay; encrypted-media; picture-in-picture; fullscreen");
          } catch {
            /* algunos navegadores no exponen el iframe durante el primer frame */
          }
          try {
            const frame = ytRef.current?.getIframe?.() as HTMLIFrameElement | undefined;
            if (frame) {
              frame.setAttribute("allow", "autoplay; encrypted-media; picture-in-picture; fullscreen");
              frame.setAttribute("referrerpolicy", "strict-origin-when-cross-origin");
            }
          } catch {
            /* browsers can expose the iframe differently */
          }
          let v = 0.7;
          try {
            const raw = localStorage.getItem(VOLUME_KEY);
            if (raw !== null) v = Number(raw);
          } catch {
            /* noop */
          }
          // Solo el activo suena; el inactivo queda en silencio para fundidos.
          ytRef.current?.setVolume?.(activeRef.current === 0
            ? Math.round(effectiveOutputVolume(v, transientGainRef.current) * 100)
            : 0);
          if (activeRef.current !== 0) return;
          // Si el slot va por <audio> nativo, YouTube no pinta nada aquí.
          if (slotEngineRef.current[0] !== "yt") return;
          const cur = pendingTrack.current ?? S.current.current;
          // Re-ready (el iframe se recargó en fondo en móvil): retomar donde
          // iba con seek en vez de reiniciar desde 0. Solo si ya había sonado.
          if (ytReReady && cur && playedRef.current === cur.key) {
            const vid =
              lastVideoIdRef.current?.key === cur.key ? lastVideoIdRef.current.videoId : cachedVideo(cur);
            const pos = positionSecRef.current;
            if (vid) {
              pendingTrack.current = null;
              lastVideoIdRef.current = { key: cur.key, videoId: vid };
              setBuffering(true);
              try {
                if (pos > 3) {
                  try {
                    ytRef.current?.loadVideoById({ videoId: vid, startSeconds: Math.floor(pos) });
                  } catch {
                    ytRef.current?.loadVideoById(vid);
                  }
                } else ytRef.current?.loadVideoById(vid);
                ytRef.current?.playVideo?.();
              } catch {
                /* el tap/manual lo reintenta */
              }
              escalateIfStillBuffering(loadToken.current, cur.key, 5000);
              return;
            }
          }
          // Si el usuario pulsó play antes de que YouTube estuviera listo,
          // retomamos exactamente esa pista en vez de saltarla.
          if (cur) void loadTrack(cur);
        },
        onAutoplayBlocked: () => {
          if (activeRef.current !== 0) return;
          // Edge/Safari pueden bloquear el inicio porque la resolución remota
          // tarda más que la activación transitoria del clic. Mantenemos la
          // canción seleccionada y exponemos el player para un clic explícito.
          setBuffering(false);
          setPaused(true);
          setManualPlaybackRequired(true);
          flash("Edge bloqueó el audio automático. Pulsa Play o el reproductor visible para iniciar.");
        },
        onStateChange: (e: { data: number }) => {
          // El reproductor inactivo (p. ej. el viejo durante un fundido) no
          // toca la UI: su ENDED natural debe ignorarse porque el relevo ya
          // está en marcha.
          if (activeRef.current !== 0) return;
          handleActiveState(e.data);
        },
        onError: (e: { data: number }) => {
          // Errores del reproductor inactivo (el viejo desvaneciéndose): ignorar,
          // el nuevo ya toma el relevo.
          if (activeRef.current !== 0) return;
          handleActiveError(e?.data ?? -1);
        },
      },
    });
    ytPlayerRef.current = player;
    // Si el slot sigue en modo YT, el iframe toma el mando.
    if (slotEngineRef.current[0] === "yt") {
      ytRef.current = player;
      ytReady.current = ytOkRef.current;
    }
  }, [escalateIfStillBuffering, flash, handleActiveError, handleActiveState, loadTrack]);

  useEffect(() => {
    window.onYouTubeIframeAPIReady = createPlayer;
    createPlayer();
    const id = setInterval(() => {
      if (!ytPlayerRef.current && window.YT?.Player) createPlayer();
    }, 500);
    return () => clearInterval(id);
  }, [createPlayer]);

  /* Segundo reproductor: alterna con el principal para el crossfade gapless. */
  const createFadePlayer = useCallback(() => {
    if (cfPlayerRef.current || !window.YT?.Player || !cfHolderRef.current) return;
    const player = new window.YT.Player(cfHolderRef.current, {
      height: "180",
      width: "320",
      host: "https://www.youtube.com",
      playerVars: {
        autoplay: 0,
        controls: 0,
        playsinline: 1,
        disablekb: 1,
        enablejsapi: 1,
        origin: window.location.origin,
        widget_referrer: window.location.href,
        fs: 1,
      },
      events: {
        onReady: () => {
          const cfReReady = cfReady.current;
          cfReady.current = true;
          cfOkRef.current = true;
          try {
            const frame = cfRef.current?.getIframe?.() as HTMLIFrameElement | undefined;
            if (frame) {
              frame.setAttribute("allow", "autoplay; encrypted-media; picture-in-picture; fullscreen");
              frame.setAttribute("referrerpolicy", "strict-origin-when-cross-origin");
            }
          } catch {
            /* browsers can expose the iframe differently */
          }
          cfRef.current?.setVolume?.(activeRef.current === 1 ? Math.round(effectiveOutputVolume(volumeRef.current, transientGainRef.current) * 100) : 0);
          if (activeRef.current !== 1) return;
          // Si el slot va por <audio> nativo, YouTube no pinta nada aquí.
          if (slotEngineRef.current[1] !== "yt") return;
          const cur = pendingTrack.current ?? S.current.current;
          // Re-ready en fondo: retomar con seek igual que el principal.
          if (cfReReady && cur && playedRef.current === cur.key) {
            const vid =
              lastVideoIdRef.current?.key === cur.key ? lastVideoIdRef.current.videoId : cachedVideo(cur);
            const pos = positionSecRef.current;
            if (vid) {
              pendingTrack.current = null;
              lastVideoIdRef.current = { key: cur.key, videoId: vid };
              setBuffering(true);
              try {
                if (pos > 3) {
                  try {
                    cfRef.current?.loadVideoById({ videoId: vid, startSeconds: Math.floor(pos) });
                  } catch {
                    cfRef.current?.loadVideoById(vid);
                  }
                } else cfRef.current?.loadVideoById(vid);
                cfRef.current?.playVideo?.();
              } catch {
                /* el tap/manual lo reintenta */
              }
              escalateIfStillBuffering(loadToken.current, cur.key, 5000);
              return;
            }
          }
          if (cur) void loadTrack(cur);
        },
        onAutoplayBlocked: () => {
          if (activeRef.current !== 1) return;
          setBuffering(false);
          setPaused(true);
          setManualPlaybackRequired(true);
          flash("Edge bloqueó el audio automático. Pulsa Play o el reproductor visible para iniciar.");
        },
        onStateChange: (e: { data: number }) => {
          if (activeRef.current !== 1) return;
          handleActiveState(e.data);
        },
        onError: (e: { data: number }) => {
          if (activeRef.current !== 1) return;
          handleActiveError(e?.data ?? -1);
        },
      },
    });
    cfPlayerRef.current = player;
    // Si el slot sigue en modo YT, el iframe toma el mando.
    if (slotEngineRef.current[1] === "yt") {
      cfRef.current = player;
      cfReady.current = cfOkRef.current;
    }
  }, [escalateIfStillBuffering, flash, handleActiveError, handleActiveState, loadTrack]);

  /**
   * El <audio> nativo falló (stream caído, formato, red): degradar la pista al
   * iframe clásico una vez; si ya estaba degradada, error normal con Reintentar.
   */
  const handleAudioError = useCallback(() => {
    const cur = S.current.current;
    if (!cur) return;
    setBuffering(false);
    setPlaybackError(null);
    const vid = lastVideoIdRef.current?.key === cur.key ? lastVideoIdRef.current.videoId : cachedVideo(cur);
    const fb = engineFallbackRef.current;
    if ((vid && fb && fb.id === vid && Date.now() - fb.at < 30 * 60_000) || !vid) {
      failures.current++;
      setPaused(true);
      setPlaybackError(`No se pudo reproducir «${cur.title}». Pulsa Reintentar.`);
      return;
    }
    if (vid) {
      engineFallbackRef.current = { id: vid, at: Date.now() };
      forgetStream(vid);
    }
    flash("Probando con el reproductor clásico…");
    const slot = (activeRef.current === 0 ? 0 : 1) as 0 | 1;
    const backend = forceYtSlot(slot);
    if (!backend) {
      // YT aún no existe: crearlo y dejar la pista pendiente (onReady la toma,
      // y pickPlayer la mantiene en YT por la degradación).
      pendingTrack.current = cur;
      setBuffering(true);
      setPaused(true);
      if (slot === 0) createPlayer();
      else createFadePlayer();
      return;
    }
    try {
      backend.loadVideoById(vid);
      lastVideoIdRef.current = { key: cur.key, videoId: vid as string };
      backend.playVideo?.();
    } catch {
      setPaused(true);
      setPlaybackError(`No se pudo reproducir «${cur.title}». Pulsa Reintentar.`);
    }
  }, [createFadePlayer, createPlayer, flash, forceYtSlot]);

  /* <audio> nativo: mismos eventos que el iframe (solo si manda ese slot). */
  useEffect(() => {
    const au = auRef.current;
    const auf = auFadeRef.current;
    if (!au || !auf) return;
    const guard = (slot: 0 | 1) => slotEngineRef.current[slot] === "html" && activeRef.current === slot;
    const subs: Array<[HTMLAudioElement, string, () => void]> = [];
    (
      [
        [au, 0],
        [auf, 1],
      ] as Array<[HTMLAudioElement, 0 | 1]>
    ).forEach(([el, slot]) => {
      const onPlay = () => {
        if (guard(slot)) handleActivePlaying();
      };
      const onPause = () => {
        if (!guard(slot)) return;
        if (el.ended) return; // 'ended' manda
        handleActivePaused();
      };
      const onEnded = () => {
        if (guard(slot)) handleActiveEnded();
      };
      const onWaiting = () => {
        if (guard(slot)) setBuffering(true);
      };
      const onError = () => {
        if (!guard(slot)) return;
        // CORS: primer fallo con crossOrigin → reintentar sin él una vez por host.
        try {
          const src = el.currentSrc || el.src;
          const h = hostOf(src);
          if (h && !noCorsHosts.has(h) && el.getAttribute("crossorigin") !== null) {
            noCorsHosts.add(h);
            el.removeAttribute("crossorigin");
            el.load();
            try {
              void el.play().catch(() => {});
            } catch {
              /* lo gestiona el banner manual */
            }
            return;
          }
        } catch {
          /* sigue a degradación */
        }
        handleAudioError();
      };
      const onCanPlay = () => {
        if (slotEngineRef.current[slot] !== "html") return;
        const h = hostOf(el.currentSrc || el.src);
        if (h && noCorsHosts.has(h)) return; // sin CORS no hay EQ posible
        attachEQElement(el);
      };
      const handlers: Array<[string, () => void]> = [
        ["play", onPlay],
        ["playing", onPlay],
        ["pause", onPause],
        ["ended", onEnded],
        ["waiting", onWaiting],
        ["error", onError],
        ["canplay", onCanPlay],
      ];
      handlers.forEach(([ev, fn]) => {
        el.addEventListener(ev, fn);
        subs.push([el, ev, fn]);
      });
    });
    return () => {
      subs.forEach(([el, ev, fn]) => {
        try {
          el.removeEventListener(ev, fn);
        } catch {
          /* noop */
        }
      });
    };
  }, [handleActiveEnded, handleActivePaused, handleActivePlaying, handleAudioError]);

  /**
   * Recrea el reproductor activo desde cero (destroy + new YT.Player).
   * Último recurso cuando el iframe queda wedged (renderer muerto, muro de
   * consentimiento, estado ilegible): onReady retoma la pista pendiente.
   */
  const recreateActivePlayer = useCallback(() => {
    const isMain = activeRef.current === 0;
    const side = isMain ? ytPlayerRef : cfPlayerRef;
    const backend = isMain ? ytRef : cfRef;
    const rdy = isMain ? ytReady : cfReady;
    const ok = isMain ? ytOkRef : cfOkRef;
    try {
      side.current?.destroy?.();
    } catch {
      /* noop */
    }
    try {
      (isMain ? shim0Ref.current : shim1Ref.current)?.stopVideo?.();
    } catch {
      /* noop */
    }
    side.current = null;
    backend.current = null;
    rdy.current = false;
    ok.current = false;
    slotEngineRef.current[isMain ? 0 : 1] = "yt";
    const cur = S.current.current;
    if (cur) pendingTrack.current = cur;
    if (isMain) createPlayer();
    else createFadePlayer();
  }, [createFadePlayer, createPlayer]);

  useEffect(() => {
    recreateRef.current = recreateActivePlayer;
  });

  useEffect(() => {
    createFadePlayer();
    const id = setInterval(() => {
      if (!cfPlayerRef.current && window.YT?.Player) createFadePlayer();
    }, 500);
    return () => clearInterval(id);
  }, [createFadePlayer]);

  /**
   * Ejecuta el fundido real entre el reproductor activo y el inactivo, en dos fases:
   *
   * 1) ESPERA: el entrante arranca en silencio (mientras el viejo sigue sonando
   *    a su volumen y la UI aún muestra el viejo) y solo cuando YouTube confirma
   *    que está en PLAYING se hace el flip. Así la transición siempre se escucha
   *    y jamás se muestra un tema que aún no suena.
   * 2) RAMPA: flip (UI/cola/reloj/activo pasan al nuevo) y rampa de volumen de
   *    100ms/paso. El nuevo SIGUE donde iba: nunca se recarga, así que sus
   *    primeros segundos no se repiten ni hay silencios.
   *
   * Si el entrante no arranca a tiempo, se revierte sin que se note (el viejo
   * nunca dejó de sonar) y el relevo lo hace la vía normal.
   */
  const runCrossfade = useCallback(
    (nextTrack: Track, nextVideoId: string, durationSec: number) => {
      const fromIdx = activeRef.current;
      const from = fromIdx === 0 ? ytRef.current : cfRef.current;
      const toIdx = (fromIdx === 0 ? 1 : 0) as 0 | 1;
      if (!from) {
        fadeArmedRef.current = false;
        return;
      }
      const s = S.current;
      const oldTrack = s.current;
      const oldIdx = s.queueIndex;
      const newIdx = oldIdx + 1;
      // El siguiente puede haber cambiado mientras se resolvía el video.
      if (!oldTrack || s.queue[newIdx]?.key !== nextTrack.key) {
        fadeArmedRef.current = false;
        return;
      }
      if (fadeTimerRef.current) clearInterval(fadeTimerRef.current);

      const session = ++fadeSessionRef.current;
      const alive = () => session === fadeSessionRef.current;
      fadeStateRef.current = {
        oldTrack,
        oldIdx,
        newTrack: nextTrack,
        newIdx,
        flipped: false,
      };
      fadeArmedRef.current = true;
      crossfadingRef.current = true;
      setCrossfading(true);

      // Si el tema quedó precargado (cue), arranca al instante con play().
      const cue = fadeCueRef.current;
      const useCue = !!cue && cue.key === nextTrack.key && !!cue.videoId;
      const idToUse = useCue ? (cue as { videoId: string }).videoId : nextVideoId;
      fadeCueRef.current = null;
      cueInflightRef.current = null;
      // Backend del entrante (html si hay stream): fija motor + readiness.
      const to = pickPlayer(toIdx, idToUse);
      const toReady = toIdx === 0 ? ytReady.current : cfReady.current;
      if (!to || !toReady) {
        fadeStateRef.current = null;
        fadeArmedRef.current = false;
        crossfadingRef.current = false;
        setCrossfading(false);
        return;
      }

      try {
        to.setVolume(0);
        if (useCue) to.playVideo?.();
        else {
          to.loadVideoById(idToUse);
          to.playVideo?.();
        }
      } catch {
        revertFade();
        return;
      }

      const YTST = window.YT?.PlayerState;
      const PLAYING = YTST?.PLAYING ?? 1;

      /** Vigilancia post-fundido: si el entrante se quedó colgado (ni suena ni
       *  bufferiza), recargar ese mismo tema por la vía normal con reintento. */
      const scheduleHealCheck = () => {
        const tk = loadToken.current;
        const qk = nextTrack.key;
        const qi = newIdx;
        window.setTimeout(() => {
          if (loadToken.current !== tk) return;
          if (fadeArmedRef.current || crossfadingRef.current) return;
          const now = S.current;
          if (now.current?.key !== qk || now.queueIndex !== qi || now.paused) return;
          const ap = activeRef.current === 0 ? ytRef.current : cfRef.current;
          let st: number | undefined;
          try {
            st = ap?.getPlayerState?.();
          } catch {
            st = undefined;
          }
          const PST = window.YT?.PlayerState;
          if (st === (PST?.PLAYING ?? 1) || st === (PST?.BUFFERING ?? 3)) return;
          if (now.current) void loadTrack(now.current);
        }, 3500);
      };

      /** Fase 2: el entrante ya suena → flip + rampa de volumen. */
      const startRamp = () => {
        if (!alive()) return;
        const fst = fadeStateRef.current;
        if (!fst || fst.newTrack.key !== nextTrack.key) return;
        fst.flipped = true;
        if (!isUntrackedPlaybackContext(S.current.contextId)) recordTrackCompleted(oldTrack);

        // Flip: la UI y el reloj pasan al tema nuevo, como en Spotify.
        setCurrent(nextTrack);
        setQueueIndex(newIdx);
        publishPositionMs(0);
        try {
          // El PLAYING del entrante ya ocurrió (inactivo): leer duración directa.
          const d = to.getDuration?.() ?? 0;
          setDurationMs(d > 0 ? d * 1000 : nextTrack.durationMs);
        } catch {
          setDurationMs(nextTrack.durationMs);
        }
        if (!isUntrackedPlaybackContext(S.current.contextId)) recordTrackPlay(nextTrack, S.current.contextId);
        const toIdx = (fromIdx === 0 ? 1 : 0) as 0 | 1;
        setActive(toIdx);

        const steps = Math.max(2, Math.round(durationSec * 10)); // paso cada 100ms
        let stepN = 0;
        let ramp: ReturnType<typeof setInterval> | null = null;
        ramp = setInterval(() => {
          if (!alive()) {
            if (ramp) clearInterval(ramp);
            return;
          }
          stepN += 1;
          const ratio = Math.min(1, stepN / steps);
          // Se relee el volumen en cada paso para respetar cambios en vivo.
          const target = Math.round(effectiveOutputVolume(volumeRef.current, transientGainRef.current) * 100);
          const curveKind = loadCrossfadeCurvePref();
          const gains = crossfadeGains(curveKind, ratio);
          try {
            to.setVolume(Math.round(target * gains.incoming));
          } catch {
            /* noop */
          }
          try {
            from.setVolume(Math.round(target * gains.outgoing));
          } catch {
            /* noop */
          }

          if (ratio >= 1) {
            if (ramp) clearInterval(ramp);
            if (fadeTimerRef.current === ramp) fadeTimerRef.current = null;
            if (!alive()) return;
            try {
              from.stopVideo?.();
            } catch {
              /* ya había terminado solo */
            }
            try {
              from.setVolume(0);
            } catch {
              /* noop */
            }
            try {
              to.setVolume(target);
            } catch {
              /* noop */
            }
            fadeStateRef.current = null;
            fadeArmedRef.current = false;
            crossfadingRef.current = false;
            setCrossfading(false);
            prefetchAhead(newIdx, 2);
            scheduleHealCheck();
          }
        }, 100);
        fadeTimerRef.current = ramp;
      };

      // Fase 1: esperar a que el entrante esté sonando de verdad. El viejo
      // sigue activo a su volumen; si termina antes, su ENDED avanza por la
      // vía normal (el complete cancela esta espera por sesión). Si el
      // entrante no arranca, revertir es inaudible: nada cambió aún.
      const WAIT_MS = 3000;
      const t0 = Date.now();
      let wait: ReturnType<typeof setInterval> | null = null;
      wait = setInterval(() => {
        if (!alive()) {
          if (wait) clearInterval(wait);
          return;
        }
        let st: number | undefined;
        try {
          st = to.getPlayerState?.();
        } catch {
          st = undefined;
        }
        if (st === PLAYING) {
          if (wait) clearInterval(wait);
          if (fadeTimerRef.current === wait) fadeTimerRef.current = null;
          startRamp();
          return;
        }
        if (Date.now() - t0 > WAIT_MS) {
          if (wait) clearInterval(wait);
          if (fadeTimerRef.current === wait) fadeTimerRef.current = null;
          if (!alive()) return;
          revertFade();
        }
      }, 100);
      fadeTimerRef.current = wait;
    },
    [loadTrack, pickPlayer, prefetchAhead, publishPositionMs, revertFade, setActive],
  );

  /**
   * Precarga el siguiente tema en el reproductor inactivo unos segundos antes
   * de la zona de fundido (`cueVideoById`: queda listo sin sonar), para que el
   * fundido arranque al instante y la transición sí se escuche, sin silencios
   * de buffering ni arranques tardíos que luego suenen a "reinicio".
   */
  const maybeCueCrossfade = useCallback(async (posMs: number) => {
    const CUE_HEADROOM_MS = 10000;
    const fadeSec = crossfadeRef.current;
    if (fadeSec <= 0) return;
    if (crossfadingRef.current || fadeArmedRef.current) return;
    const s = S.current;
    if (s.paused || userPauseRef.current || s.sleepAt === -1 || s.repeatMode === 2) return;
    if (fadeBlockedRef.current) {
      if (s.current?.key === fadeBlockedRef.current) return;
      fadeBlockedRef.current = null;
    }
    const nextTrack = s.queue[s.queueIndex + 1];
    const inactive = activeRef.current === 0 ? cfRef.current : ytRef.current;
    const inactiveReady = activeRef.current === 0 ? cfReady.current : ytReady.current;
    if (!nextTrack || !inactive || !inactiveReady) {
      if (!nextTrack && fadeCueRef.current) {
        fadeCueRef.current = null;
        cueInflightRef.current = null;
        try {
          inactive?.stopVideo?.();
          inactive?.setVolume?.(0);
        } catch {
          /* noop */
        }
      }
      return;
    }
    const durMs = durationRef.current;
    if (durMs <= 0) return;
    const remainingMs = durMs - posMs;
    // Fuera de la ventana de precarga (p. ej. el usuario rebobinó): soltar el cue.
    if (remainingMs > fadeSec * 1000 + CUE_HEADROOM_MS) {
      if (fadeCueRef.current) {
        fadeCueRef.current = null;
        cueInflightRef.current = null;
        try {
          inactive?.stopVideo?.();
          inactive?.setVolume?.(0);
        } catch {
          /* noop */
        }
      }
      return;
    }
    // La zona de disparo la gestiona maybeStartCrossfade.
    if (remainingMs <= fadeSec * 1000) return;
    if (fadeCueRef.current?.key === nextTrack.key) return;
    if (cueInflightRef.current === nextTrack.key) return;

    cueInflightRef.current = nextTrack.key;
    const curKey = s.current?.key;
    const curIdx = s.queueIndex;
    const actIdx = activeRef.current;
    const vid = await resolveVideo(nextTrack);
    if (cueInflightRef.current !== nextTrack.key) return; // superado o limpiado
    cueInflightRef.current = null;
    const now = S.current;
    if (
      !vid ||
      crossfadeRef.current <= 0 ||
      crossfadingRef.current ||
      fadeArmedRef.current ||
      now.paused ||
      userPauseRef.current ||
      now.sleepAt === -1 ||
      now.repeatMode === 2 ||
      now.current?.key !== curKey ||
      now.queueIndex !== curIdx ||
      activeRef.current !== actIdx ||
      now.queue[now.queueIndex + 1]?.key !== nextTrack.key
    ) {
      return;
    }
    // El usuario pudo buscar durante el resolve: revalidar la ventana.
    try {
      const ap = activeRef.current === 0 ? ytRef.current : cfRef.current;
      const pos2 = (ap?.getCurrentTime?.() ?? 0) * 1000;
      const rem2 = durationRef.current - pos2;
      const fs = crossfadeRef.current * 1000;
      if (rem2 <= fs || rem2 > fs + CUE_HEADROOM_MS) return;
    } catch {
      /* si no hay posición, no precargar */
      return;
    }
    const inact = activeRef.current === 0 ? cfRef.current : ytRef.current;
    try {
      inact?.setVolume?.(0);
      inact?.cueVideoById?.(vid);
      fadeCueRef.current = { key: nextTrack.key, videoId: vid };
    } catch {
      fadeCueRef.current = null;
    }
  }, []);

  /** Comprueba si hay que iniciar el crossfade y lo lanza si toca. */
  const maybeStartCrossfade = useCallback(
    async (posMs: number) => {
      if (crossfadingRef.current || fadeArmedRef.current) return;
      const fadeSec = crossfadeRef.current;
      if (fadeSec <= 0) return;
      const s = S.current;
      if (s.paused || userPauseRef.current || s.sleepAt === -1 || s.repeatMode === 2) return;
      if (fadeBlockedRef.current) {
        if (s.current?.key === fadeBlockedRef.current) return;
        fadeBlockedRef.current = null;
      }

      const nextTrack = s.queue[s.queueIndex + 1];
      if (!nextTrack) return;

      // Fundido real solo si ambos reproductores están listos.
      const fromReady = activeRef.current === 0 ? ytReady.current : cfReady.current;
      const toReady = activeRef.current === 0 ? cfReady.current : ytReady.current;
      if (!fromReady || !toReady) return;

      const durMs = durationRef.current;
      if (durMs <= 0) return;
      const remainingMs = durMs - posMs;
      if (remainingMs > fadeSec * 1000) return;
      // Si ya casi terminó, dejar que ENDED avance por la vía normal.
      if (remainingMs <= 200) return;

      // Vía rápida: el tema ya quedó precargado (cue) en el inactivo.
      const cue = fadeCueRef.current;
      if (cue && cue.key === nextTrack.key && cue.videoId) {
        fadeArmedRef.current = true;
        await ensureStream(cue.videoId);
        if (
          !fadeArmedRef.current ||
          S.current.paused ||
          userPauseRef.current ||
          S.current.sleepAt === -1
        ) {
          fadeArmedRef.current = false;
          return;
        }
        runCrossfade(nextTrack, cue.videoId, fadeSec);
        return;
      }

      // Armar ANTES del await para que los ticks de 250ms no disparen otro.
      fadeArmedRef.current = true;
      const curKey = s.current?.key;
      const curIdx = s.queueIndex;
      const nextVideoId = await resolveVideo(nextTrack);
      if (nextVideoId) await ensureStream(nextVideoId);
      if (nextVideoId) pickPlayer(activeRef.current === 0 ? 1 : 0, nextVideoId);
      const now = S.current;
      const stillToReady = activeRef.current === 0 ? cfReady.current : ytReady.current;
      if (
        !nextVideoId ||
        !stillToReady ||
        crossfadeRef.current <= 0 ||
        now.paused ||
        userPauseRef.current ||
        now.sleepAt === -1 ||
        now.repeatMode === 2 ||
        now.current?.key !== curKey ||
        now.queueIndex !== curIdx
      ) {
        fadeArmedRef.current = false;
        return;
      }
      // El usuario pudo buscar hacia atrás durante el resolve: revalidar.
      try {
        const ap = activeRef.current === 0 ? ytRef.current : cfRef.current;
        const pos2 = (ap?.getCurrentTime?.() ?? 0) * 1000;
        if (durationRef.current - pos2 > crossfadeRef.current * 1000) {
          fadeArmedRef.current = false;
          return;
        }
      } catch {
        /* si no hay posición, seguir con el fundido */
      }

      runCrossfade(nextTrack, nextVideoId, fadeSec);
    },
    [pickPlayer, runCrossfade],
  );

  /* reloj + monitor de crossfade (siempre sobre el reproductor activo) */
  useEffect(() => {
    const id = setInterval(() => {
      const p = activeRef.current === 0 ? ytRef.current : cfRef.current;
      const rdy = activeRef.current === 0 ? ytReady.current : cfReady.current;
      if (!p || !rdy || typeof p.getCurrentTime !== "function") return;
      const posMs = (p.getCurrentTime() ?? 0) * 1000;
      positionSecRef.current = posMs / 1000;
      // El estado global se publica ~1 Hz: evita re-renderizar toda la app
      // cada 250 ms (la UI fluida lee la posición vía usePlayerClock).
      if (Math.abs(posMs - lastPublishedPosRef.current) >= 900) {
        lastPublishedPosRef.current = posMs;
        publishPositionMs(posMs);
      }
      void maybeCueCrossfade(posMs);
      void maybeStartCrossfade(posMs);
      // Respaldo anti-eventos-perdidos (móviles): si el iframe suena pero la
      // UI quedó colgada en buffering/pausa, sincronizar por sondeo. Y si el
      // iframe se pausó solo (bloqueo, otra app), reflejarlo en la UI.
      try {
        const st = typeof p.getPlayerState === "function" ? p.getPlayerState() : null;
        if (st === (window.YT?.PlayerState?.PLAYING ?? 1)) {
          if (S.current.paused || bufferingRef.current || manualRef.current) handleActivePlaying();
        } else if (
          st === (window.YT?.PlayerState?.PAUSED ?? 2) &&
          !S.current.paused &&
          !crossfadingRef.current &&
          !fadeArmedRef.current
        ) {
          setPaused(true);
        }
      } catch {
        /* el siguiente tick reintenta */
      }
    }, 250);
    return () => clearInterval(id);
  }, [handleActivePlaying, maybeCueCrossfade, maybeStartCrossfade, publishPositionMs]);

  /* pantalla de bloqueo / teclas multimedia */
  useEffect(() => {
    if (!current || typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    const blindDuel = isBlindPlaybackContext(contextId);
    const blindLabels = blindPlaybackLabels(contextId);
    navigator.mediaSession.metadata = new MediaMetadata({
      title: blindDuel ? blindLabels.title : current.title,
      artist: blindDuel ? blindLabels.subtitle : artistLine(current),
      album: blindDuel ? "ONDA" : current.album?.name ?? "",
      artwork: !blindDuel && current.image ? [{ src: current.image, sizes: "300x300" }] : [],
    });
    navigator.mediaSession.setActionHandler("play", () =>
      (activeRef.current === 0 ? ytRef.current : cfRef.current)?.playVideo(),
    );
    navigator.mediaSession.setActionHandler("pause", () => {
      userPauseRef.current = true;
      (activeRef.current === 0 ? ytRef.current : cfRef.current)?.pauseVideo();
    });
    navigator.mediaSession.setActionHandler("nexttrack", () => stepRef.current(1));
    navigator.mediaSession.setActionHandler("previoustrack", () => stepRef.current(-1));
  }, [current, contextId]);

  /* Fondo en móvil: recordar si sonaba al ocultar; reanudar al volver. */
  useEffect(() => {
    if (typeof document === "undefined") return;
    const onVis = () => {
      if (document.hidden) {
        wasPlayingRef.current = !S.current.paused && S.current.current !== null;
        hiddenResumesRef.current = 0;
      } else {
        const should = wasPlayingRef.current;
        wasPlayingRef.current = false;
        hiddenResumesRef.current = 0;
        if (should && S.current.current && S.current.paused) {
          const ap = activeRef.current === 0 ? ytRef.current : cfRef.current;
          try {
            // Si el iframe perdió la posición en fondo (recarga silenciosa o
            // reseteo de YouTube), volver a donde iba antes de reanudar.
            const nowPos = ap?.getCurrentTime?.() ?? 0;
            const wasPos = positionSecRef.current;
            if (wasPos > 5 && nowPos < wasPos - 3) {
              try {
                ap?.seekTo?.(Math.floor(wasPos), true);
              } catch {
                /* suena desde donde pueda */
              }
            }
            ap?.playVideo?.();
          } catch {
            /* El botón Play queda disponible. */
          }
        }
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  /**
   * Entrada sincrónica desde un clic del usuario. Si la resolución ya está
   * cacheada, llamamos loadVideoById/playVideo dentro del mismo gesto: Edge
   * exige esta activación y bloquea el play que llega tras un await de red.
   */
  const playFromGesture = useCallback(
    (tracks: Track[], index = 0, ctx: string | null = null) => {
      if (!tracks.length) return;
      completeFadeNow();
      const i = Math.max(0, Math.min(index, tracks.length - 1));
      const track = tracks[i];
      setQueue(tracks);
      setQueueIndex(i);
      setContextId(ctx);
      failures.current = 0;
      retryTrack.current = null;
      const cachedId = cachedVideo(track);
      if (cachedId) pickPlayer(activeRef.current === 0 ? 0 : 1, cachedId);
      const yt = activeRef.current === 0 ? ytRef.current : cfRef.current;
      const ready = activeRef.current === 0 ? ytReady.current : cfReady.current;
      const getActive = () => (activeRef.current === 0 ? ytRef.current : cfRef.current);
      if (cachedId && yt && ready) {
        const token = ++loadToken.current;
        pendingTrack.current = null;
        setCurrent(track);
        setBuffering(true);
        setPaused(true);
        publishPositionMs(0);
        setDurationMs(track.durationMs);
        try {
          const inactive = activeRef.current === 0 ? cfRef.current : ytRef.current;
          inactive?.stopVideo?.();
          inactive?.setVolume?.(0);
          yt.setVolume?.(Math.round(effectiveOutputVolume(volumeRef.current, transientGainRef.current) * 100));
        } catch {
          /* noop */
        }
        try {
          yt.loadVideoById({ videoId: cachedId, startSeconds: 0 });
          lastVideoIdRef.current = { key: track.key, videoId: cachedId };
          // Synchronous: preserve transient user activation for Edge/Chromium.
          yt.playVideo();
        } catch {
          try {
            yt.loadVideoById(cachedId);
            yt.playVideo();
          } catch {
            /* Fallback resolves/retries below. */
          }
        }
        window.setTimeout(() => {
          if (token !== loadToken.current || S.current.current?.key !== track.key) return;
          const state = getActive()?.getPlayerState?.();
          const playing = window.YT?.PlayerState?.PLAYING ?? 1;
          const buffering = window.YT?.PlayerState?.BUFFERING ?? 3;
          // Android: el play() del gesto también puede quedar en BUFFERING
          // eterno sin error; segunda muestra antes de pedir gesto manual.
          if (state === buffering) {
            escalateIfStillBuffering(token, track.key, 3000);
            return;
          }
          if (state !== playing) {
            setBuffering(false);
            setPaused(true);
            setManualPlaybackRequired(true);
            flash("El navegador bloqueó el audio automático. Pulsa Play para habilitarlo.");
          }
        }, 1800);
        for (let off = 1; off <= 2; off++) {
          const nx = tracks[i + off];
          if (!nx) continue;
          const nxId = cachedVideo(nx);
          if (nxId) void ensureStream(nxId);
          else
            void resolveVideo(nx).then((v) => {
              if (v) void ensureStream(v);
            });
        }
        return;
      }
      // Si la canción aún no está precargada, comenzar la resolución y conservar
      // la pista. No saltar automáticamente; Edge puede necesitar un segundo clic.
      void loadTrack(track);
    },
    [completeFadeNow, escalateIfStillBuffering, flash, loadTrack, pickPlayer, publishPositionMs],
  );

  /* Retoma la sesión restaurada: reproduce la cola guardada tal cual (sin
     re-aplicar aleatoriedad: la cola ya vino en su orden final). */
  const resumeRestored = useCallback(() => {
    const r = restoredRef.current;
    restoredRef.current = null;
    setRestoredSession(null);
    if (!r || r.queue.length === 0) return;
    const i = Math.max(0, Math.min(r.index, r.queue.length - 1));
    primeVideoIds(r.queue.slice(i + 1, i + 7), 6);
    playFromGesture(r.queue, i, r.ctx);
  }, [playFromGesture]);

  /**
   * Cambia el modo de reproducción / aleatorio en vivo sobre la cola actual
   * (o sobre `seedTracks` si se invoca desde una playlist), sin crear playlists aparte.
   */
  const setShuffleMode = useCallback(
    async (
      mode: ShuffleMode,
      seedTracks?: Track[],
      targetContextId?: string | null,
      startPlayback = false,
    ) => {
      const opToken = ++modeTokenRef.current;
      let s = S.current;
      const ctx = targetContextId !== undefined ? targetContextId : s.contextId;
      const currentBase = baseQueueContextRef.current === ctx ? baseQueueRef.current : [];

      /* La base es por contexto, no una única cola global. La semilla de la
         vista gana; el control global consulta la fuente registrada y, tras
         recargar, reconstruye playlist/álbum/likes antes de usar la cola viva. */
      let source: Track[] | null = seedTracks && seedTracks.length > 0 ? seedTracks : getModeSource(ctx);
      if (!source) {
        try {
          source = await resolveModeSource(ctx);
        } catch {
          source = null;
        }
        // Mientras la fuente se cargaba el usuario pudo cambiar de contexto.
        if (
          opToken !== modeTokenRef.current ||
          (targetContextId === undefined && S.current.contextId !== ctx)
        ) return;
        s = S.current;
      }
      if (source && hasPlaybackMarkers(source)) source = null;
      const hasCleanContextBase = currentBase.length > 0 && !hasPlaybackMarkers(currentBase);
      const canReloadOriginal = Boolean(
        ctx &&
          (ctx === "liked" ||
            ctx.startsWith("local_pl_") ||
            ctx.startsWith("artist:") ||
            /^[A-Za-z0-9]{15,30}$/.test(ctx)),
      );
      if (mode === "off" && canReloadOriginal && !source && !hasCleanContextBase) {
        flash("No pudimos recuperar el orden original desde Spotify. Abre la playlist y vuelve a intentarlo.");
        return;
      }

      const resolvedBase = resolveModeBase(currentBase, s.queue, source);
      if (resolvedBase.length > 0) {
        baseQueueRef.current = resolvedBase;
        baseQueueContextRef.current = ctx;
      }
      const base = resolvedBase.length > 0 ? resolvedBase : stripPlaybackMarkers(s.queue);
      /* Validar ANTES de declarar el modo: si no hay base que transformar,
         salir con el modo anterior intacto. De lo contrario la UI afirmaría
         un modo que nunca se aplicó a la cola (suena en orden normal con la
         insignia puesta). */
      const needsBase = mode === "shuffle" || mode === "smart" || mode === "thematic";
      if (needsBase && base.length === 0) {
        flash(
          mode === "smart"
            ? "Reproduce o abre una lista primero para activar el Aleatorio Inteligente"
            : mode === "thematic"
              ? "Abre o reproduce una playlist para organizarla por temáticas"
              : "Reproduce o abre una lista primero para barajar",
        );
        return;
      }

      setShuffleModeState(mode);
      if (mode !== "thematic") setThematicSections([]);

      // 1) Modo normal (orden original de la playlist)
      if (mode === "off") {
        setShuffleBusy(false);
        if (base.length > 0) {
          // `base` ya viene limpia (sin brillo ni bloques temáticos).
          const cleanBase = base;
          if (startPlayback) {
            playFromGesture(cleanBase, 0, ctx);
          } else {
            const curKey = s.current?.key;
            const foundIdx = curKey ? cleanBase.findIndex((t) => t.key === curKey) : 0;
            setQueue(cleanBase);
            setQueueIndex(foundIdx >= 0 ? foundIdx : 0);
            if (targetContextId !== undefined) setContextId(ctx);
          }
        }
        flash("Orden original de la lista activado");
        return;
      }

      // 2) Aleatorio Variado: mezcla al azar con enfriamiento corto de artista/álbum.
      if (mode === "shuffle") {
        setShuffleBusy(false);
        if (base.length > 0) {
          if (startPlayback || !s.current) {
            const randomStart = randomInt(base.length);
            const permuted = perceivedShuffle(base, randomStart);
            playFromGesture(permuted, 0, ctx);
          } else {
            const curIdx = base.findIndex((t) => t.key === s.current?.key);
            const permuted =
              curIdx >= 0 ? perceivedShuffle(base, curIdx) : [s.current, ...perceivedShuffle(base, undefined, s.current)];
            setQueue(permuted);
            setQueueIndex(0);
            if (targetContextId !== undefined) setContextId(ctx);
          }
        }
        flash("🔀 Aleatorio Variado activo · lista completa mezclada, sin repetir pistas y espaciando artistas cuando se puede");
        return;
      }

      // 3) Modo Aleatorio Inteligente (cada 2 canciones de la lista añade 1 recomendación con brillo)
      if (mode === "smart") {
        setShuffleBusy(true);
        const startIdx =
          startPlayback || !s.current
            ? randomInt(base.length)
            : base.findIndex((t) => t.key === s.current?.key);
        const initialShuffled = perceivedShuffle(base, startIdx >= 0 ? startIdx : 0);

        if (startPlayback || !s.current) {
          playFromGesture(initialShuffled, 0, ctx);
        } else {
          setQueue(initialShuffled);
          setQueueIndex(0);
          if (targetContextId !== undefined) setContextId(ctx);
        }
        flash("✨ Aleatorio Inteligente · Buscando recomendaciones para intercalar cada 2 canciones…");

        const needed = Math.max(10, Math.ceil(initialShuffled.length / 2));
        let recs: Track[] = [];
        let recsFailed = false;
        try {
          recs = await fetchSmartRecommendations(initialShuffled, needed);
        } catch {
          // Sin recomendaciones la cola barajada sigue siendo válida: no trabar
          // el indicador ni dejar el modo a medias.
          recs = [];
          recsFailed = true;
        }
        if (opToken !== modeTokenRef.current) return;
        setShuffleBusy(false);

        const activeCur = S.current.current;
        const keepIdx = activeCur
          ? initialShuffled.findIndex((t) => t.key === activeCur.key)
          : 0;
        const interleaved = buildSmartShuffleQueue(
          initialShuffled,
          recs,
          keepIdx >= 0 ? keepIdx : 0,
        );
        setQueue(interleaved);
        setQueueIndex(0);
        flash(
          recs.length > 0
            ? `✨ Aleatorio Inteligente listo · 1 recomendación con brillo cada 2 canciones (${recs.length} añadidas)`
            : recsFailed
              ? "✨ Aleatorio Inteligente activo (sin recomendaciones por ahora)"
              : "✨ Aleatorio Inteligente activo",
        );
        return;
      }

      // 4) Modo Full Random (cualquier canción de Spotify al azar)
      if (mode === "fullrandom") {
        setShuffleBusy(true);
        flash("🎲 Modo Full Random · Sacando canciones al azar de todo Spotify…");
        const existing = new Set(s.queue.map((t) => t.key));
        let randomTracks: Track[] = [];
        try {
          randomTracks = await fetchFullRandomTracks(existing, 24);
        } catch {
          randomTracks = [];
        }
        if (opToken !== modeTokenRef.current) return;
        setShuffleBusy(false);
        if (randomTracks.length === 0) {
          // Revertir al modo anterior: sin canciones nuevas, la cola vieja
          // seguiría sonando con la insignia Full Random puesta.
          setShuffleModeState(s.shuffleMode);
          flash("No pudimos obtener canciones aleatorias en este momento");
          return;
        }
        if (startPlayback || !S.current.current || S.current.paused) {
          playFromGesture(randomTracks, 0, "fullrandom");
        } else {
          const cur = S.current.current;
          setQueue([cur, ...randomTracks]);
          setQueueIndex(0);
          setContextId("fullrandom");
        }
        flash(`🎲 Full Random activo · ${randomTracks.length} canciones de Spotify con brillo en cola`);
        return;
      }

      // 5) Modo Temática (organiza la playlist en bloques temáticos en la cola)
      if (mode === "thematic") {
        setShuffleBusy(false);
        const { tracks: themed, sections } = organizeByThemes(base);
        if (themed.length === 0) {
          // organizeByThemes filtra recomendadas: con una cola de solo
          // descubrimientos quedaría vacía y playFromGesture no haría nada.
          setShuffleModeState(s.shuffleMode);
          flash("No hay canciones de la lista para organizar por temáticas");
          return;
        }
        setThematicSections(sections);
        if (startPlayback || !s.current) {
          playFromGesture(themed, 0, ctx);
        } else {
          const curKey = s.current.key;
          const idx = themed.findIndex((t) => t.key === curKey);
          setQueue(themed);
          setQueueIndex(idx >= 0 ? idx : 0);
          if (targetContextId !== undefined) setContextId(ctx);
        }
        flash(
          `🎭 Modo Temática activo · Lista organizada en ${sections.length} bloques (${sections
            .map((sec) => sec.label.split(" ")[0])
            .join(" ")})`,
        );
      }
    },
    [flash, playFromGesture],
  );

  const cycleShuffleMode = useCallback(async () => {
    const order: ShuffleMode[] = ["off", "shuffle", "smart", "thematic", "fullrandom"];
    const nextIdx = (order.indexOf(S.current.shuffleMode) + 1) % order.length;
    await setShuffleMode(order[nextIdx]);
  }, [setShuffleMode]);

  /** Sincronización remota idempotente (Jam): no usa el toggle con fundido. */
  const setPlaybackPaused = useCallback((shouldPause: boolean) => {
    if (shouldPause) {
      // An explicit lifecycle pause (e.g. Wrapped going into the background)
      // must cancel the generic visibility handler's automatic resume.
      wasPlayingRef.current = false;
    }
    let backend = activeRef.current === 0 ? ytRef.current : cfRef.current;
    let ready = activeRef.current === 0 ? ytReady.current : cfReady.current;
    if (!backend || !ready) return;

    const state = backend.getPlayerState?.();
    const playing = window.YT?.PlayerState?.PLAYING ?? 1;
    const bufferingState = window.YT?.PlayerState?.BUFFERING ?? 3;
    const pausedState = window.YT?.PlayerState?.PAUSED ?? 2;
    const cued = window.YT?.PlayerState?.CUED ?? 5;

    if (shouldPause) {
      if ((state === pausedState || state === cued) && S.current.paused) return;
      completeFadeNow();
      backend = activeRef.current === 0 ? ytRef.current : cfRef.current;
      ready = activeRef.current === 0 ? ytReady.current : cfReady.current;
      if (!backend || !ready) return;
      userPauseRef.current = true;
      try { backend.pauseVideo?.(); } catch { /* el siguiente latido corregirá */ }
      setPaused(true);
      setBuffering(false);
      return;
    }

    // Un sondeo de Jam no puede suplir el gesto requerido por autoplay bloqueado.
    if (manualPlaybackRequired) return;
    if ((state === playing || state === bufferingState) && !S.current.paused) return;
    completeFadeNow();
    backend = activeRef.current === 0 ? ytRef.current : cfRef.current;
    ready = activeRef.current === 0 ? ytReady.current : cfReady.current;
    if (!backend || !ready) return;
    userPauseRef.current = false;
    try { backend.playVideo?.(); } catch { /* el evento de estado confirmará */ }
  }, [completeFadeNow, manualPlaybackRequired]);

  const removeTracksFromQueue = useCallback(async (keys: readonly string[]): Promise<number> => {
    const s = S.current;
    const gone = new Set(keys);
    const result = removeKeysFromQueue(s.queue, s.queueIndex, gone, s.repeatMode === 1);
    if (!result.removed) return 0;
    // Al apagar el aleatorio tampoco deben volver.
    baseQueueRef.current = baseQueueRef.current.filter((track) => !gone.has(track.key));
    setQueue(result.queue);
    setQueueIndex(result.index);
    if (!result.currentRemoved) return result.removed;
    if (result.queue.length && !result.ended) {
      void loadTrack(result.queue[result.index]);
      return result.removed;
    }
    // No queda nada por delante: parar sin volver a cargar la que se borró.
    completeFadeNow();
    userPauseRef.current = true;
    try {
      (activeRef.current === 0 ? ytRef.current : cfRef.current)?.pauseVideo();
    } catch {
      /* noop */
    }
    setPaused(true);
    setBuffering(false);
    setCurrent(null);
    return result.removed;
  }, [completeFadeNow, loadTrack]);

  const controlsValue = useMemo<Omit<PlayerApi, "positionMs">>(
    () => ({
      ready,
      buffering,
      manualPlaybackRequired,
      playbackError,
      current,
      paused,
      getPositionMs,
      durationMs,
      volume,
      shuffle,
      shuffleMode,
      shuffleBusy,
      thematicSections,
      repeatMode,
      autoplay,
      crossfadeSec,
      crossfading,
      engineNow,
      // El tono/velocidad solo existen en el reproductor nativo; en la web no aplican.
      pitchSemitones: 0,
      playbackSpeed: 1,
      setPlaybackTuning: () => {},
      setSyncRate: (rate) => {
        const safe = Number.isFinite(rate) ? Math.max(0.96, Math.min(1.04, rate)) : 1;
        (activeRef.current === 0 ? ytRef.current : cfRef.current)?.setSyncRate?.(safe);
      },
      notice,
      queue,
      queueIndex,
      contextId,
      prefetch,
      syncQueue: (tracks, index, ctx = null) => {
        // Sustituye la cola e índice SIN interrumpir la reproducción: lo usa el
        // Jam para alinear la cola de la sesión (igual que updateQueue nativa).
        baseQueueRef.current = tracks;
        setQueue(tracks);
        setQueueIndex(index);
        setContextId(ctx);
      },
      play: (tracks, index = 0, ctx = null) => {
        // Una acción explícita cancela cualquier cambio de modo que aún espera
        // la fuente original de una playlist recargada.
        modeTokenRef.current += 1;
        // Una elección nueva descarta la sesión restaurada pendiente.
        if (restoredRef.current) {
          restoredRef.current = null;
          setRestoredSession(null);
        }
        // Búsquedas: reproducir SOLO la canción elegida, no toda la página de
        // resultados. Spotify prepara su continuación inteligente; YouTube
        // consulta su propia radio al terminar la pista seleccionada.
        const endPolicy = getQueueEndPolicy(ctx);
        if (endPolicy === "spotify-continuation" || endPolicy === "youtube-radio") {
          const track = tracks[index];
          if (!track) return;
          baseQueueRef.current = stripPlaybackMarkers([track]);
          baseQueueContextRef.current = ctx;
          playFromGesture([track], 0, ctx);
          return;
        }
        // Si la tabla muestra una cola transformada, conservar como base la lista
        // original registrada para este contexto. Si no existe, limpiar las marcas.
        const source = hasPlaybackMarkers(tracks) ? getModeSource(ctx) ?? tracks : tracks;
        const cleanOriginal = stripTransientTrackFlags(source).filter((t) => !t.isRecommended);
        baseQueueRef.current = cleanOriginal.length > 0
          ? cleanOriginal
          : stripTransientTrackFlags(source);
        baseQueueContextRef.current = ctx;
        // Si todas las canciones ya vienen preparadas (ej. DJ Livi o Full Random),
        // reproducirlas tal cual respetando sus insignias de brillo y temática.
        const prebuilt = tracks.some((t) => t.isRecommended || t.themeTag);
        if (prebuilt) {
          playFromGesture(tracks, index, ctx);
          return;
        }
        const mode = S.current.shuffleMode;
        if (mode === "shuffle" && tracks.length > 1) {
          const permuted = perceivedShuffle(tracks, index);
          playFromGesture(permuted, 0, ctx);
          return;
        }
        if (mode === "smart" && tracks.length > 1) {
          const permuted = perceivedShuffle(tracks, index);
          playFromGesture(permuted, 0, ctx);
          // El Wrapped ya entrega una selección cerrada (su TOP 30); conserva
          // el orden inteligente, pero no intercala recomendaciones ajenas.
          if (ctx?.startsWith("wrapped:")) return;
          const opToken = ++modeTokenRef.current;
          setShuffleBusy(true);
          void fetchSmartRecommendations(permuted, Math.max(10, Math.ceil(permuted.length / 2))).then(
            (recs) => {
              if (opToken !== modeTokenRef.current) return;
              setShuffleBusy(false);
              const curKey = S.current.current?.key;
              const keepIdx = curKey ? permuted.findIndex((t) => t.key === curKey) : 0;
              const interleaved = buildSmartShuffleQueue(
                permuted,
                recs,
                keepIdx >= 0 ? keepIdx : 0,
              );
              setQueue(interleaved);
              setQueueIndex(0);
            },
            () => {
              // La cola barajada ya está sonando: solo liberar el indicador.
              if (opToken !== modeTokenRef.current) return;
              setShuffleBusy(false);
            },
          );
          return;
        }
        if (mode === "fullrandom" && tracks.length > 1) {
          // Con Full Random activo, una lista nueva entra barajada (no en orden
          // normal con la insignia puesta); el modo se conserva para que el
          // refill del final siga aportando descubrimientos.
          const permuted = perceivedShuffle(tracks, index);
          playFromGesture(permuted, 0, ctx);
          return;
        }
        if (mode === "thematic" && tracks.length > 1) {
          const { tracks: themed, sections } = organizeByThemes(tracks);
          setThematicSections(sections);
          const chosen = tracks[index];
          const newIdx = chosen ? Math.max(0, themed.findIndex((t) => t.key === chosen.key)) : 0;
          playFromGesture(themed, newIdx, ctx);
          return;
        }
        playFromGesture(tracks, index, ctx);
      },

      playAt: (index) => {
        const s = S.current;
        if (index >= 0 && index < s.queue.length) {
          playFromGesture(s.queue, index, contextId);
        }
      },
      moveInQueue: (from, to) => {
        if (from === to || from < 0 || to < 0) return;
        setQueue((prev) => {
          if (from >= prev.length || to >= prev.length) return prev;
          const next = [...prev];
          const [t] = next.splice(from, 1);
          next.splice(to, 0, t);
          return next;
        });
        // `to` es el índice final: ajustar el puntero de la actual.
        setQueueIndex((qi) => {
          if (from === qi) return to;
          if (from < qi && to >= qi) return qi - 1;
          if (from > qi && to <= qi) return qi + 1;
          return qi;
        });
      },
      saveOfflineCurrent: async () => {
        const t = S.current.current;
        if (!t) {
          flash("Nada que guardar todavía.");
          return;
        }
        const vid =
          lastVideoIdRef.current?.key === t.key ? lastVideoIdRef.current.videoId : cachedVideo(t);
        if (!vid) {
          flash("Aún no resolvemos el audio de esta canción.");
          return;
        }
        const el = activeRef.current === 0 ? auRef.current : auFadeRef.current;
        const elSrc = el?.currentSrc || el?.src || "";
        const url = getStreamSync(vid) ?? (elSrc.startsWith("http") ? elSrc : "");
        if (!url) {
          flash("Solo se puede guardar con audio nativo.");
          return;
        }
        flash("Guardando para oír sin conexión…");
        const r = await saveTrackOffline(t, vid, url);
        flash(r.msg);
      },
      removeOfflineCurrent: async () => {
        const t = S.current.current;
        if (!t) return;
        // Primero sale de la cola (pasa a la siguiente) y luego se borra el archivo.
        await removeTracksFromQueue([t.key]);
        await removeTrackOffline(t.key);
        flash("Quitada de sin conexión y de la cola.");
      },
      removeTracksFromQueue,
      addToQueue: (t) => {
        if (jamQueueBridge()?.add(t)) return;
        const s = S.current;
        const q = [...s.queue];
        q.splice(s.queueIndex + 1, 0, t);
        setQueue(q);
        flash(`«${t.title}» se reproducirá a continuación`);
      },
      addTracksToQueue: (tracks) => {
        if (tracks.length === 0) return;
        const s = S.current;
        const q = [...s.queue];
        const insertAt = Math.max(0, Math.min(q.length, s.queueIndex + 1));
        q.splice(insertAt, 0, ...tracks);
        setQueue(q);
        flash(`Agregué ${tracks.length} canciones a continuación`);
      },
      dedupeQueue: () => {
        const s = S.current;
        const seen = new Set<string>();
        for (let i = 0; i <= s.queueIndex && i < s.queue.length; i++) seen.add(s.queue[i].key);
        const kept = s.queue.slice(0, s.queueIndex + 1);
        let removed = 0;
        for (let i = s.queueIndex + 1; i < s.queue.length; i++) {
          const t = s.queue[i];
          if (seen.has(t.key)) removed++;
          else {
            seen.add(t.key);
            kept.push(t);
          }
        }
        if (removed === 0) {
          flash("La cola no tiene duplicados");
          return;
        }
        setQueue(kept);
        flash(`Se quitaron ${removed} ${removed === 1 ? "duplicado" : "duplicados"}`);
      },
      removeFromQueue: (index) => {
        const s = S.current;
        if (index < 0 || index >= s.queue.length) return;
        if (index === s.queueIndex) {
          flash("No se puede quitar la canción que suena");
          return;
        }
        if (jamQueueBridge()?.remove(s.queue[index])) return;
        setQueue((prev) => prev.filter((_, i) => i !== index));
        setQueueIndex((qi) => (index < qi ? qi - 1 : qi));
      },
      clearUpcoming: () => {
        const s = S.current;
        const upcoming = s.queue.length - (s.queueIndex + 1);
        if (upcoming <= 0) {
          flash("No hay más canciones en la cola");
          return;
        }
        setQueue(s.queue.slice(0, s.queueIndex + 1));
        flash(`Se quitaron ${upcoming} ${upcoming === 1 ? "canción" : "canciones"} de la cola`);
      },
      sleepAt,
      setSleepTimer: (min) => {
        if (min === -1) {
          // Al elegir fin de canción, deja que termine la pista actual sin
          // que una deck entrante anticipe el cambio por crossfade.
          completeFadeNow();
          S.current.sleepAt = -1;
          setSleepAt(-1);
          flash("Temporizador: al terminar la canción");
          return;
        }
        if (!min || min <= 0) {
          S.current.sleepAt = null;
          setSleepAt(null);
          return;
        }
        const deadline = Date.now() + min * 60_000;
        S.current.sleepAt = deadline;
        setSleepAt(deadline);
        flash(`Temporizador: pausa en ${min} min`);
      },
      toggle: () => {
        // Pausar a mitad de un fundido lo completa: el nuevo queda pausado
        // donde iba, sin recargas ni repeticiones.
        completeFadeNow();
        const p = activeRef.current === 0 ? ytRef.current : cfRef.current;
        const rdy = activeRef.current === 0 ? ytReady.current : cfReady.current;
        if (!p || !rdy) return;
        // Recuperación manual pendiente (autoplay bloqueado): recargar en-gesto.
        if (manualPlaybackRequired) {
          playInGesture();
          return;
        }
        // Fundido progresivo al pausar / reanudar (350 ms salida, 250 ms entrada).
        // Si cambia de tema a mitad del fundido, la rampa se aborta sola.
        pauseFadeRef.current += 1;
        const myFade = pauseFadeRef.current;
        const fadeTrack = S.current.current;
        const fadeAlive = () => S.current.current === fadeTrack;
        const fadeBackend = () =>
          (activeRef.current === 0 ? ytRef.current : cfRef.current) as unknown as {
            setVolume?: (v: number) => void;
          } | null;
        if (S.current.paused) {
          const target = Math.round(effectiveOutputVolume(volumeRef.current, transientGainRef.current) * 100);
          try {
            p.setVolume(0);
          } catch {
            /* noop */
          }
          p.playVideo();
          rampPauseVolume(fadeBackend, 0, target, 250, myFade, fadeAlive, () => {
            try {
              fadeBackend()?.setVolume?.(Math.round(effectiveOutputVolume(volumeRef.current, transientGainRef.current) * 100));
            } catch {
              /* noop */
            }
          });
        } else {
          userPauseRef.current = true;
          let from = Math.round(effectiveOutputVolume(volumeRef.current, transientGainRef.current) * 100);
          try {
            from = p.getVolume?.() ?? from;
          } catch {
            /* noop */
          }
          rampPauseVolume(fadeBackend, from, 0, 350, myFade, fadeAlive, () => {
            try {
              p.pauseVideo();
            } catch {
              /* noop */
            }
            try {
              p.setVolume(Math.round(effectiveOutputVolume(volumeRef.current, transientGainRef.current) * 100));
            } catch {
              /* noop */
            }
          });
        }
      },
      setPlaybackPaused,
      next: () => {
        const curSec =
          (activeRef.current === 0 ? ytRef.current : cfRef.current)?.getCurrentTime?.() ?? 0;
        if (S.current.current && curSec > 1 && curSec < 12 && !isUntrackedPlaybackContext(S.current.contextId)) {
          recordEarlySkip(S.current.current);
        }
        step(1, true);
      },
      previous: () => step(-1),
      seek: (ms) => {
        // Buscar a mitad de un fundido completa la transición y busca en el tema nuevo.
        completeFadeNow();
        publishPositionMs(ms);
        (activeRef.current === 0 ? ytRef.current : cfRef.current)?.seekTo(ms / 1000, true);
      },
      setVolume: (v) => {
        setVolumeState(v);
        volumeRef.current = v;
        try {
          localStorage.setItem(VOLUME_KEY, String(v));
        } catch {
          /* noop */
        }
        // Durante un fundido la rampa relee volumeRef en cada paso.
        if (crossfadingRef.current) return;
        (activeRef.current === 0 ? ytRef.current : cfRef.current)?.setVolume?.(Math.round(effectiveOutputVolume(v, transientGainRef.current) * 100));
      },
      setTransientGain: (gain) => {
        transientGainRef.current = Number.isFinite(gain) ? Math.max(0, Math.min(1, gain)) : 1;
        if (crossfadingRef.current) return;
        try {
          (activeRef.current === 0 ? ytRef.current : cfRef.current)?.setVolume?.(
            Math.round(effectiveOutputVolume(volumeRef.current, transientGainRef.current) * 100),
          );
        } catch {
          /* Si el backend aún no está listo, la próxima carga aplicará la ganancia. */
        }
      },
      setShuffle: (on) => {
        void setShuffleMode(on ? "shuffle" : "off");
      },
      setShuffleMode,
      cycleShuffleMode,
      cycleRepeat: () => setRepeatMode((m) => (m + 1) % 3),
      setAutoplay: (on) => {
        setAutoplayState(on);
        try {
          localStorage.setItem(AUTOPLAY_KEY, on ? "1" : "0");
        } catch {
          /* noop */
        }
      },
      setCrossfade: (seconds: number) => {
        const v = Math.max(0, Math.min(MAX_CROSSFADE, seconds));
        setCrossfadeSec(v);
        try {
          localStorage.setItem(CROSSFADE_KEY, String(v));
        } catch {
          /* noop */
        }
        // Al cambiar el ajuste se levanta cualquier bloqueo previo de fundido.
        fadeBlockedRef.current = null;
        if (v === 0) {
          // Si se desactiva a mitad de un fundido, completar la transición:
          // el tema nuevo queda a volumen completo donde iba sonando.
          completeFadeNow();
        }
      },
      startRadio,
      retryCurrent,
      flash,
      restoredSession,
      resumeRestored,
    }),
    [
      ready, buffering, manualPlaybackRequired, playbackError, current, paused, getPositionMs, durationMs, volume, sleepAt,
      shuffle, shuffleMode, shuffleBusy, thematicSections,
      repeatMode, autoplay, crossfadeSec, crossfading, engineNow,
      notice, queue, queueIndex, contextId, step, publishPositionMs,
      startRadio, retryCurrent, prefetch, playFromGesture, setShuffleMode, cycleShuffleMode, flash,
      completeFadeNow,
      setPlaybackPaused,
      playInGesture,
      restoredSession,
      resumeRestored,
      removeTracksFromQueue,
    ],
  );
  const value = useMemo<PlayerApi>(() => ({ ...controlsValue, positionMs }), [controlsValue, positionMs]);

  return (
    <PlayerContext.Provider value={value}>
      <Script src="https://www.youtube.com/iframe_api" strategy="afterInteractive" />
      {/* Audios nativos (motor de fondo en móvil). display:none sí reproduce. */}
      <audio ref={auRef} preload="none" crossOrigin="anonymous" className="hidden" />
      <audio ref={auFadeRef} preload="none" crossOrigin="anonymous" className="hidden" />
      {/* Reproductores ocultos (solo audio). Deben seguir dentro del viewport y con
          tamaño real: fuera de pantalla o con display:none YouTube bloquea el
          autoplay en producción y el vídeo nunca arranca. Ambos alternan como
          activo para el crossfade gapless. */}
      <div
        className={`fixed z-[65] overflow-hidden rounded-xl border border-white/10 bg-black shadow-2xl transition-all duration-200 ${
          manualPlaybackRequired && activeIdx === 1
            ? "pointer-events-auto bottom-24 left-4 h-[180px] w-[320px] opacity-100"
            : "pointer-events-none bottom-0 left-0 h-[180px] w-[320px] overflow-hidden opacity-[0.01]"
        }`}
        aria-hidden={!(manualPlaybackRequired && activeIdx === 1)}
      >
        <div ref={cfHolderRef} />
        {manualPlaybackRequired && activeIdx === 1 && (
          <button
            type="button"
            onClick={() => playInGesture()}
            className="absolute inset-x-2 bottom-2 rounded-full bg-black/80 px-3 py-2 text-xs font-bold text-white"
          >
            Toca aquí para permitir el audio ▶
          </button>
        )}
      </div>
      <div
        className={`fixed z-[70] overflow-hidden rounded-xl border border-white/10 bg-black shadow-2xl transition-all duration-200 ${
          manualPlaybackRequired && activeIdx === 0
            ? "pointer-events-auto bottom-24 right-4 h-[180px] w-[320px] opacity-100"
            : "pointer-events-none bottom-0 right-0 h-[180px] w-[320px] opacity-[0.02]"
        }`}
      >
        <div ref={holderRef} />
        {manualPlaybackRequired && activeIdx === 0 && (
          <button
            type="button"
            onClick={() => playInGesture()}
            className="absolute inset-x-2 bottom-2 rounded-full bg-black/80 px-3 py-2 text-xs font-bold text-white"
          >
            Toca aquí para permitir el audio ▶
          </button>
        )}
      </div>
      <PlayerControlsContext.Provider value={controlsValue}>
        {children}
      </PlayerControlsContext.Provider>
    </PlayerContext.Provider>
  );
}

// En el shell Android el reproductor es nativo (ExoPlayer en segundo plano);
// en la web se usa el proveedor de reproducción en página anterior.
export function PlayerProvider({ children }: { children: React.ReactNode }) {
  return isAndroid()
    ? <NativePlayerProvider>{children}</NativePlayerProvider>
    : <WebPlayerProvider>{children}</WebPlayerProvider>;
}
