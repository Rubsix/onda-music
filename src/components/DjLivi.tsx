"use client";

import { isBlindPlaybackContext } from "@/lib/playback-context";
import {
  Dices,
  Layers,
  ListMusic,
  Loader2,
  MessageSquare,
  Play,
  Send,
  Shuffle,
  Sparkles,
  Undo2,
  Volume2,
  VolumeX,
  Wand2,
  X,
} from "lucide-react";
import { isDjMixEnabled, readMixConfig, setDjMixEnabled, subscribeMixConfig } from "@/lib/transitions";
import { DjSelectionPreview, type DjPreviewSelection } from "@/components/DjSelectionPreview";
import DjLiveBar from "@/components/DjLiveBar";
import { cleanDjTracks, readRecentDjSongs, refinementMessage, rememberDjSongs, type DjRefinementId } from "@/lib/dj-session";
import { filterOutLiked } from "@/hooks/useLikes";
import { readListeningControls } from "@/lib/listening-controls";
import { getYouTubeMode } from "@/lib/youtube-mode";
import { useEffect, useRef, useState } from "react";
import { usePlayerControls } from "@/hooks/player";
import { useLikes } from "@/hooks/useLikes";
import { getLocalPlaylistById, useLocalPlaylists } from "@/hooks/useLocalPlaylists";
import { tracksRequireLocalOnlyPlaylist } from "@/lib/playlist-sources";
import { toast } from "@/lib/toast";
import { sessionHeaders } from "@/lib/api";
import { DJ_HELP_REPLY, GENRE_MAP, parseDjRequest, type DjIntent } from "@/lib/dj-nlu";
import { keepRequestedArtists, requestedOnlyArtists, trackCreditsArtist } from "@/lib/dj-artist-match";
import { getListeningHistory } from "@/lib/listening-history";
import {
  recordDjPreference,
  seedFromSpotifyTaste,
  useTasteProfile,
} from "@/lib/taste-profile";
import {
  getLearnedVocabulary,
  inferIntentFromText,
  recordUserExpression,
} from "@/lib/dj-language";
import type { SpArtist, SpUser, Track, View } from "@/lib/types";
import { Cover, PlaylistModeBar, TrackTable } from "@/components/ui";
import { apiFetch } from "@/lib/backend";
import { isAndroid, Onda } from "@/lib/native";
import DjVoiceInputButton from "@/components/DjVoiceInputButton";

export interface DjMessage {
  id: string;
  role: "livi" | "user";
  text: string;
  sessionTitle?: string;
  trackCount?: number;
  /** Siguientes pasos que propone Livi («Lo mejor de X», «Sorpréndeme»…): se tocan para pedirlos. */
  suggestions?: string[];
}

/** «🔥 Lo mejor de Feid» → «Lo mejor de Feid»: lo que se envía al tocar una sugerencia. */
export function suggestionPrompt(label: string): string {
  return label.replace(/^[^\p{L}\p{N}¿¡«"]+/u, "").trim();
}

/** Artistas que el usuario pidió no escuchar en esta sesión del DJ («no me pongas a X»). */
const EXCLUDED_KEY = "onda.dj.excluded.v1";
export function readDjExcludedArtists(): string[] {
  try {
    const raw = JSON.parse(sessionStorage.getItem(EXCLUDED_KEY) ?? "[]") as unknown;
    return Array.isArray(raw) ? raw.filter((item): item is string => typeof item === "string").slice(0, 30) : [];
  } catch {
    return [];
  }
}
function saveDjExcludedArtists(names: readonly string[]): void {
  try { sessionStorage.setItem(EXCLUDED_KEY, JSON.stringify([...new Set(names)].slice(-30))); } catch { /* opcional */ }
}
/** Quita de una selección las canciones de artistas excluidos (también como colaboración). */
export function withoutExcludedArtists(tracks: readonly Track[], excluded: readonly string[]): Track[] {
  if (!excluded.length) return [...tracks];
  return tracks.filter((track) => !excluded.some((name) => trackCreditsArtist(track, name)));
}

export const DJ_QUICK_THEMES = [
  { id: "sad", label: "🌧️ Día triste", prompt: "Ponme un grupo de temas para un día triste" },
  { id: "rainy", label: "☔ Día lluvioso", prompt: "Ponme música para un día lluvioso" },
  { id: "night", label: "🚗 Manejo nocturno", prompt: "Música para manejo nocturno" },
  { id: "energy", label: "⚡ Energía al máximo", prompt: "Sube la energía al máximo para entrenar" },
  { id: "focus", label: "☕ Lo-Fi & Estudio", prompt: "Música chill y lo-fi para concentrarme" },
  { id: "heartbreak", label: "💔 Cortavenas", prompt: "Canciones melancólicas y cortavenas" },
  { id: "party", label: "🎉 Fiesta & Vibra", prompt: "Pon ambiente de fiesta para bailar" },
  { id: "sunset", label: "🌅 Atardecer Chill", prompt: "Vibra de atardecer relajado" },
  { id: "top", label: "🏆 Mi top", prompt: "Dame mi top 10" },
  { id: "liked", label: "❤️ Me gusta", prompt: "Ponme mis me gusta" },
  { id: "discover", label: "✨ Descubre", prompt: "Descúbreme algo nuevo" },
  { id: "charts", label: "📈 Éxitos", prompt: "Ponme los éxitos del momento" },
];

/** Vibras para «Cambiar de vibra» (sin las fuentes fijas como top o me gusta). */
const VIBE_THEME_IDS = ["sad", "rainy", "night", "energy", "focus", "heartbreak", "party", "sunset", "discover", "charts"] as const;
const VIBES_BY_HOUR: { from: number; to: number; ids: string[] }[] = [
  { from: 5, to: 11, ids: ["energy", "focus", "charts", "discover"] },
  { from: 11, to: 17, ids: ["focus", "charts", "discover", "energy", "party"] },
  { from: 17, to: 21, ids: ["sunset", "party", "discover", "charts", "rainy"] },
  { from: 21, to: 29, ids: ["night", "sad", "heartbreak", "sunset", "party"] },
];

/**
 * Siguiente vibra al tocar «Cambiar de vibra» (como el botón del DJ de Spotify):
 * prioriza las que encajan con la hora y evita repetir las últimas.
 */
export function pickNextVibe(recent: readonly string[], hour: number, random = Math.random): (typeof DJ_QUICK_THEMES)[number] {
  const h = hour < 5 ? hour + 24 : hour;
  const fitting = VIBES_BY_HOUR.find((slot) => h >= slot.from && h < slot.to)?.ids ?? [];
  const fresh = VIBE_THEME_IDS.filter((id) => !recent.slice(-3).includes(id));
  const pool = fresh.filter((id) => fitting.includes(id));
  const choices = pool.length > 0 ? pool : fresh.length > 0 ? fresh : [...VIBE_THEME_IDS];
  const id = choices[Math.floor(random() * choices.length) % choices.length]!;
  return DJ_QUICK_THEMES.find((theme) => theme.id === id)!;
}

export const DJ_VOICE_OPTIONS = [
  { id: "salome", label: "Salomé · DJ Latina Cálida" },
  { id: "dalia", label: "Dalia · Locutora Radio MX" },
  { id: "jorge", label: "Jorge · DJ Urbano MX" },
  { id: "elena", label: "Elena · Vibra Nocturna AR" },
  { id: "ximena", label: "Ximena · Estudio ES" },
  { id: "ava", label: "Ava · Natural (nueva)" },
  { id: "emma", label: "Emma · Conversacional (nueva)" },
  { id: "andrew", label: "Andrew · Cálido (nueva)" },
  { id: "brian", label: "Brian · Casual (nueva)" },
  { id: "thalita", label: "Thalita · Amigable (nueva)" },
] as const;

export type DjVoiceId = (typeof DJ_VOICE_OPTIONS)[number]["id"];


interface DjQueueSnapshot {
  tracks: Track[];
  index: number;
  contextId: string | null;
  positionMs: number;
  paused: boolean;
}

function captureDjQueue(player: ReturnType<typeof usePlayerControls>): DjQueueSnapshot | null {
  if (player.queue.length === 0) return null;
  return {
    tracks: [...player.queue],
    index: Math.max(0, Math.min(player.queueIndex, player.queue.length - 1)),
    contextId: player.contextId,
    positionMs: player.getPositionMs(),
    paused: player.paused,
  };
}

function restoreDjQueue(
  snapshot: DjQueueSnapshot,
  player: ReturnType<typeof usePlayerControls>,
  getLatestPlayer: () => ReturnType<typeof usePlayerControls>,
): void {
  player.play(snapshot.tracks, snapshot.index, snapshot.contextId);
  window.setTimeout(() => {
    const latest = getLatestPlayer();
    const expected = snapshot.tracks[snapshot.index];
    if (!latest.current || latest.current.key !== expected?.key) return;
    if (snapshot.positionMs > 0) latest.seek(snapshot.positionMs);
    if (snapshot.paused && !latest.paused) latest.toggle();
  }, 700);
}

/** Selección limpia: respeta el modo YouTube, ocultas/explícitas y no repite las últimas sesiones. */
function cleanDjSelection(tracks: readonly Track[], keepRecent = false): Track[] {
  return cleanDjTracks(withoutExcludedArtists(tracks, readDjExcludedArtists()), {
    youtubeMode: getYouTubeMode(),
    controls: readListeningControls(),
    recent: keepRecent ? [] : readRecentDjSongs(),
  });
}

type SpeechHandle = { audio?: HTMLAudioElement; cancel: () => void };

let currentSpeech: SpeechHandle | null = null;
let speechSeq = 0;

/** Ducking y estado del reproductor registrados por LiviAnnouncer. */
interface LiviAudioController {
  get(): number;
  set(v: number): void;
  isPlaying?(): boolean;
}

let duckCtl: LiviAudioController | null = null;
let duckDepth = 0;
let duckPrev = 1;
const DUCK_LEVEL = 0.15;

export function registerLiviDuck(ctl: LiviAudioController | null): void {
  duckCtl = ctl;
}

/** Aviso visible una sola vez por sesión cuando la voz neural falla (diagnóstico para el usuario). */
let liviIssueNotified = false;
let liviIssueNotifier: ((message: string) => void) | null = null;

export function setLiviSpeechIssueNotifier(fn: ((message: string) => void) | null): void {
  liviIssueNotifier = fn;
}

function notifyLiviIssue(message: string): void {
  if (liviIssueNotified) return;
  liviIssueNotified = true;
  try { liviIssueNotifier?.(message); } catch { /* noop */ }
}

function duckOn(): void {
  if (duckDepth === 0) {
    duckPrev = duckCtl?.get() ?? 1;
    try {
      duckCtl?.set(Math.min(duckPrev, DUCK_LEVEL));
    } catch {
      /* noop */
    }
  }
  duckDepth++;
}

function duckOff(): void {
  duckDepth = Math.max(0, duckDepth - 1);
  if (duckDepth > 0 || !duckCtl) return;
  try {
    // Solo restaurar si el usuario no tocó el volumen durante el anuncio.
    if (Math.abs(duckCtl.get() - Math.min(duckPrev, DUCK_LEVEL)) < 0.03) {
      duckCtl.set(duckPrev);
    }
  } catch {
    /* noop */
  }
}

function stopWebSpeech(): void {
  const cur = currentSpeech;
  currentSpeech = null;
  try {
    cur?.cancel();
  } catch {
    /* noop */
  }
  try {
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
  } catch {
    /* noop */
  }
}

async function stopNativeSpeech(): Promise<void> {
  if (!isAndroid()) return;
  try {
    await Onda.stopLiviSpeech();
  } catch {
    /* A live update may temporarily leave an older native plugin without this method. */
  }
}

export function stopLiviSpeech(): void {
  speechSeq++;
  stopWebSpeech();
  void stopNativeSpeech();
}

export function getSavedDjVoice(): DjVoiceId {
  if (typeof window === "undefined") return "salome";
  try {
    const v = localStorage.getItem("onda.dj_voice") as DjVoiceId | null;
    if (v && DJ_VOICE_OPTIONS.some((o) => o.id === v)) return v;
  } catch {
    /* ignore */
  }
  return "salome";
}

export function setSavedDjVoice(voice: DjVoiceId): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem("onda.dj_voice", voice);
  } catch {
    /* ignore */
  }
}

export function getSavedVoiceOn(): boolean {
  if (typeof window === "undefined") return true;
  try {
    return localStorage.getItem("onda.dj_voice_on") !== "0";
  } catch {
    return true;
  }
}

export function setSavedVoiceOn(on: boolean): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem("onda.dj_voice_on", on ? "1" : "0");
  } catch {
    /* ignore */
  }
}

/** Limpia la preferencia nativa de versiones anteriores, que bloqueaba la voz neural en Android. */
function clearLegacyDjEnginePreference(): void {
  try { localStorage.removeItem("onda.dj_engine"); } catch { /* ignore */ }
}

export type LiviEngine = "neural" | "native" | "browser" | "none";

/** Descarga la voz neural (`/api/dj/tts`); conserva el HTTP del fallo para diagnóstico. */
async function fetchLiviNeural(text: string, voice: DjVoiceId): Promise<{ ok: true; blob: Blob } | { ok: false; http: number | null }> {
  try {
    const res = await apiFetch("/api/dj/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, voice }),
    });
    if (!res.ok) return { ok: false, http: res.status };
    const blob = await res.blob();
    if (blob.size <= 256) return { ok: false, http: res.status };
    return { ok: true, blob };
  } catch {
    return { ok: false, http: null };
  }
}

/** Reproduce un blob neural; en Android evitamos competir con el reproductor nativo. */
function playVoiceBlob(blob: Blob): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    let url: string | null = null;
    let audio: HTMLAudioElement | null = null;
    let ducked = false;
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      try {
        if (url) URL.revokeObjectURL(url);
      } catch {
        /* noop */
      }
      if (currentSpeech?.audio === audio) currentSpeech = null;
      if (ducked) {
        ducked = false;
        duckOff();
      }
      resolve(ok);
    };

    try {
      url = URL.createObjectURL(blob);
      audio = new Audio(url);
      audio.volume = 1.0;
      duckOn();
      ducked = true;
      const activeAudio = audio;
      currentSpeech = {
        audio: activeAudio,
        cancel: () => {
          try { activeAudio.pause(); } catch { /* noop */ }
          finish(false);
        },
      };
      activeAudio.onended = () => finish(true);
      activeAudio.onerror = () => finish(false);
      const playAttempt = activeAudio.play();
      if (playAttempt && typeof playAttempt.catch === "function") {
        // WebViews antiguos devuelven undefined; los modernos rechazan si no sonó.
        void playAttempt.catch(() => finish(false));
      }
    } catch {
      finish(false);
    }
  });
}

async function blobToBase64(blob: Blob): Promise<string> {
  let bytes: Uint8Array;
  if (typeof blob.arrayBuffer === "function") {
    bytes = new Uint8Array(await blob.arrayBuffer());
  } else {
    // Algunos WebView/entornos de prueba no exponen Blob.arrayBuffer().
    bytes = await new Promise<Uint8Array>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = typeof reader.result === "string" ? reader.result : "";
        const separator = dataUrl.indexOf(",");
        if (separator < 0) reject(new Error("No se pudo convertir el audio neural."));
        else {
          const binary = atob(dataUrl.slice(separator + 1));
          resolve(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
        }
      };
      reader.onerror = () => reject(new Error("No se pudo leer el audio neural."));
      reader.readAsDataURL(blob);
    });
  }
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

/** Usa MediaPlayer nativo en Android para mezclar la voz sin robarle audio focus a Media3. */
async function playLiviNeuralBlob(blob: Blob, text: string, mySeq: number): Promise<boolean | null> {
  if (mySeq !== speechSeq) return null;
  if (!isAndroid()) return playVoiceBlob(blob);

  const base64 = await withTimeout(blobToBase64(blob), 5_000, "");
  if (mySeq !== speechSeq) return null;
  if (!base64) return false;

  duckOn();
  try {
    const timeoutMs = Math.min(30_000, 6_000 + text.length * 60);
    const spoken = await withTimeout(
      Onda.playLiviNeuralAudio({ base64 }).then(() => true, () => false),
      timeoutMs,
      false,
    );
    if (!spoken && mySeq === speechSeq) await stopNativeSpeech();
    return spoken;
  } catch {
    if (mySeq === speechSeq) await stopNativeSpeech();
    return false;
  } finally {
    duckOff();
  }
}

/** La neural a veces cuelga la respuesta sin error: plazo duro para caer al respaldo a tiempo. */
const NEURAL_FETCH_TIMEOUT_MS = 10_000;

async function playLiviNeural(text: string, voice: DjVoiceId, mySeq: number): Promise<boolean | null> {
  const net = await withTimeout(
    fetchLiviNeural(text, voice),
    NEURAL_FETCH_TIMEOUT_MS,
    { ok: false, http: null } as const,
  );
  if (!net.ok) return false;
  if (mySeq !== speechSeq) return null; // otro anuncio tomó el turno
  return playLiviNeuralBlob(net.blob, text, mySeq);
}

function withTimeout<T>(promise: Promise<T>, ms: number, value: T): Promise<T> {
  return new Promise<T>((resolve) => {
    const timer = setTimeout(() => resolve(value), ms);
    promise.then(
      (result) => { clearTimeout(timer); resolve(result); },
      () => { clearTimeout(timer); resolve(value); },
    );
  });
}

/** Voz del sistema del teléfono (sin red); `true` solo si terminó en el plazo. */
async function speakLiviNative(
  text: string,
  voice: DjVoiceId,
  explicitMs?: number,
  expectedSeq = speechSeq,
): Promise<boolean> {
  const ms = explicitMs ?? Math.min(30_000, 6_000 + text.length * 60);
  duckOn();
  try {
    const spoken = await withTimeout(Onda.speakLivi({ text, voice }).then(() => true, () => false), ms, false);
    // Un timeout no debe dejar un TTS viejo hablando junto al respaldo siguiente.
    if (!spoken && expectedSeq === speechSeq) await stopNativeSpeech();
    return spoken;
  } catch {
    if (expectedSeq === speechSeq) await stopNativeSpeech();
    return false;
  } finally {
    duckOff();
  }
}

const BROWSER_VOICE_HINTS: Record<DjVoiceId, { locales: string[]; male?: boolean }> = {
  salome: { locales: ["es-CO", "es-MX", "es-US", "es-ES", "es"] },
  dalia: { locales: ["es-MX", "es-US", "es-ES", "es"] },
  jorge: { locales: ["es-MX", "es-US", "es-ES", "es"], male: true },
  elena: { locales: ["es-AR", "es-US", "es-MX", "es-ES", "es"] },
  ximena: { locales: ["es-ES", "es-MX", "es"] },
  // Las voces Multilingual hablan español: el respaldo usa una voz española.
  ava: { locales: ["es-MX", "es-US", "es-ES", "es"] },
  emma: { locales: ["es-MX", "es-US", "es-ES", "es"] },
  andrew: { locales: ["es-MX", "es-US", "es-ES", "es"], male: true },
  brian: { locales: ["es-MX", "es-US", "es-ES", "es"], male: true },
  thalita: { locales: ["es-US", "es-MX", "es-ES", "es"] },
};

async function loadBrowserVoices(): Promise<SpeechSynthesisVoice[]> {
  const synth = window.speechSynthesis;
  const voices = synth.getVoices();
  if (voices.length > 0) return voices;
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      synth.removeEventListener("voiceschanged", onChange);
      resolve(synth.getVoices());
    }, 1_000);
    function onChange() {
      window.clearTimeout(timer);
      synth.removeEventListener("voiceschanged", onChange);
      resolve(synth.getVoices());
    }
    synth.addEventListener("voiceschanged", onChange);
  });
}

function pickBrowserVoice(voices: SpeechSynthesisVoice[], voice: DjVoiceId): SpeechSynthesisVoice | null {
  const hint = BROWSER_VOICE_HINTS[voice] ?? BROWSER_VOICE_HINTS.salome;
  const spanish = voices.filter((candidate) => candidate.lang?.toLowerCase().startsWith("es"));
  const pool = spanish.length > 0 ? spanish : voices;
  for (const locale of hint.locales) {
    const candidates = pool.filter((candidate) => candidate.lang?.toLowerCase().startsWith(locale.toLowerCase()));
    if (candidates.length === 0) continue;
    if (hint.male) {
      const masculine = candidates.find((candidate) => /jorge|male|hombre|raul|pablo/i.test(candidate.name));
      if (masculine) return masculine;
    }
    return candidates[0];
  }
  return pool[0] ?? null;
}

async function speakLiviBrowser(text: string, voice: DjVoiceId, expectedSeq = speechSeq): Promise<boolean> {
  if (typeof window === "undefined") return false;
  let ducked = false;
  let settled = false;
  let handle: SpeechHandle | null = null;
  const finish = () => {
    if (settled) return;
    settled = true;
    if (currentSpeech === handle) currentSpeech = null;
    if (ducked) {
      ducked = false;
      duckOff();
    }
  };
  try {
    if (!("speechSynthesis" in window)) return false;
    const synth = window.speechSynthesis;
    const voices = await loadBrowserVoices();
    if (expectedSeq !== speechSeq) return false;
    const selected = pickBrowserVoice(voices, voice);
    const utter = new SpeechSynthesisUtterance(text.slice(0, 520));
    if (selected) utter.voice = selected;
    utter.lang = selected?.lang ?? "es-MX";
    utter.rate = 1.0;
    duckOn();
    ducked = true;
    handle = {
      cancel: () => {
        try { synth.cancel(); } catch { /* noop */ }
        finish();
      },
    };
    currentSpeech = handle;
    utter.onend = finish;
    utter.onerror = finish;
    synth.speak(utter);
    return true;
  } catch {
    finish();
    return false;
  }
}

/**
 * Voz Neural expresiva en Español para DJ Livi (`/api/dj/tts`).
 * Sustituye el robot monótono del navegador (`window.speechSynthesis`) por
 * síntesis neural de estudio (Salomé, Dalia, Jorge, Elena o Ximena) con
 * entonación cálida de locutor/a de radio. Si la neural falla —o el WebView
 * no reproduce el audio—, cae a la voz del sistema del teléfono y luego a la
 * del navegador, avisando una vez por sesión. Un fallo anterior no bloquea nuevos intentos neurales.
 */
export async function speakLiviSpanish(
  text: string,
  enabled = true,
  voiceOverride?: DjVoiceId,
): Promise<LiviEngine> {
  if (!enabled || typeof window === "undefined") return "none";
  const clean = text.replace(/\*\*/g, "").trim();
  if (!clean) return "none";
  const mySeq = ++speechSeq;
  stopWebSpeech();
  const native = isAndroid();
  if (native) clearLegacyDjEnginePreference();
  // Espera a que Android confirme la cancelación antes de enviar una cuña nueva;
  // así no queda una voz antigua hablando encima de la canción siguiente.
  if (native) await stopNativeSpeech();
  if (mySeq !== speechSeq) return "none";

  const voice = voiceOverride ?? getSavedDjVoice();
  // Siempre probar primero la voz seleccionada, aun con música activa.
  // Android mezcla el MP3 neural con MediaPlayer sin ceder el audio focus.
  const neuralOk = await playLiviNeural(clean, voice, mySeq);
  if (mySeq !== speechSeq || neuralOk === null) return "none";
  if (neuralOk === true) {
    if (native) clearLegacyDjEnginePreference();
    return "neural";
  }

  if (native) {
    const nativeSpoken = await speakLiviNative(clean, voice, undefined, mySeq);
    if (mySeq !== speechSeq) return "none";
    if (nativeSpoken) {
      notifyLiviIssue("La voz neural falló; usando la voz del sistema del teléfono.");
      return "native";
    }
  }
  const browserSpoken = await speakLiviBrowser(clean, voice, mySeq);
  if (mySeq !== speechSeq) return "none";
  if (browserSpoken) {
    notifyLiviIssue("La voz neural falló; usando la voz básica del navegador.");
    return "browser";
  }
  notifyLiviIssue("La voz de Livi no está disponible ahora mismo.");
  return "none";
}

/** Tono corto (880 Hz · 0,4 s): confirma si el WebView suena en absoluto. */
async function playTestTone(): Promise<boolean> {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return false;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = 880;
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.2, ctx.currentTime + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.35);
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.4);
    await new Promise((resolve) => setTimeout(resolve, 450));
    void ctx.close().catch(() => undefined);
    return true;
  } catch {
    return false;
  }
}

/** Prueba visible: tono + voz nativa + voz neural (con su HTTP si falla), incluso mientras suena música. */
export async function runLiviVoiceSelfTest(voice: DjVoiceId, notify: (message: string) => void): Promise<void> {
  if (selfTestBusy) {
    notify("🔊 Ya estoy probando la voz, un segundo…");
    return;
  }
  selfTestBusy = true;
  const testSeq = ++speechSeq; // interrumpe cualquier anuncio en curso
  stopWebSpeech();
  await stopNativeSpeech();
  if (testSeq !== speechSeq) { selfTestBusy = false; return; }
  notify("🔊 Probando voz: suena un tono, luego la voz del sistema y por último la neural…");
  try {
    const steps: string[] = [];
    const toneOk = await withTimeout(playTestTone(), 2_000, false);
    if (testSeq !== speechSeq) return;
    steps.push(toneOk ? "tono ✅" : "tono ❌ WebView");
    let nativeOk = false;
    if (isAndroid()) {
      nativeOk = await speakLiviNative("Probando la voz del sistema.", voice, 8_000, testSeq);
      if (testSeq !== speechSeq) return;
      steps.push(nativeOk ? "voz nativa ✅" : "voz nativa ❌");
    }
    let neuralOk = false;
    let neuralHttp: number | null = null;
    const net = await withTimeout(fetchLiviNeural("Probando la voz neural de tu DJ.", voice), 12_000, { ok: false, http: null } as { ok: false; http: number | null });
    if (testSeq !== speechSeq) return;
    if (net.ok) {
      const neuralPlayed = await withTimeout(
        playLiviNeuralBlob(net.blob, "Probando la voz neural de tu DJ.", testSeq),
        10_000,
        false,
      );
      if (testSeq !== speechSeq) return;
      neuralOk = neuralPlayed === true;
    } else {
      neuralHttp = net.http;
    }
    steps.push(neuralOk ? "voz neural ✅" : `voz neural ❌${neuralHttp != null ? ` HTTP ${neuralHttp}` : " (sin red o sin audio)"}`);
    if (neuralOk) {
      if (isAndroid()) clearLegacyDjEnginePreference();
      notify(`🔊 Prueba de voz: ${steps.join(" · ")}. Todo listo.`);
    } else if (nativeOk) {
      notify(`🔊 Prueba de voz: ${steps.join(" · ")}. La neural no responde; usaré la voz del sistema de momento.`);
    } else {
      const toneHint = toneOk ? "" : " Si tampoco oíste el tono, el problema es el audio del WebView.";
      notify(`🔊 Prueba de voz: ${steps.join(" · ")}.${toneHint} Reintenta en un rato.`);
    }
  } finally {
    selfTestBusy = false;
  }
}

let selfTestBusy = false;

/**
 * Tarjeta destacada de DJ Livi para la pantalla de Inicio (HomeView).
 * Al pulsar la esfera de Livi, saluda en español con voz y recomienda una sección del día
 * (ej: "Hola Rubsix, qué bueno tenerte por aquí. Para hoy quiero que escuches un grupo de temas para un día triste...").
 */
export function DjLiviHomeSection({
  me,
  favoriteArtists,
  favoriteTracks,
  onOpenFullDj,
}: {
  me: SpUser;
  favoriteArtists: SpArtist[];
  favoriteTracks: Track[];
  onOpenFullDj: (initialPrompt?: string) => void;
}) {
  const player = usePlayerControls();
  const playerRef = useRef(player);
  useEffect(() => {
    playerRef.current = player;
  }, [player]);
  const taste = useTasteProfile();
  const [busyTheme, setBusyTheme] = useState<string | null>(null);
  const [pendingSelection, setPendingSelection] = useState<DjPreviewSelection | null>(null);
  const [undoQueue, setUndoQueue] = useState<DjQueueSnapshot | null>(null);
  const [chatInput, setChatInput] = useState("");
  const firstName =
    me.display_name && me.display_name !== "Spotify"
      ? me.display_name.split(" ")[0]
      : "amigo";

  const mergedArtists = Array.from(
    new Set([
      ...taste.topArtists.map((a) => a.name),
      ...favoriteArtists.map((a) => a.name),
    ]),
  ).slice(0, 8);

  const mergedTracks = [
    ...taste.favoriteTracks,
    ...favoriteTracks.filter((t) => !taste.favoriteTracks.some((x) => x.key === t.key)),
  ].slice(0, 24);

  const [lastCommentary, setLastCommentary] = useState<string>(
    `¡Hola ${firstName}, qué bueno tenerte por aquí! Para hoy quiero que escuches un grupo de temas para un día triste. Toca la esfera o cualquier tema para armar la sesión en vivo.`,
  );

  /**
   * Saludo interactivo al pulsar la esfera de DJ Livi:
   * Dice con voz en español: "Hola user, qué bueno tenerte por aquí. Para hoy quiero que escuches..."
   * y prepara una selección para previsualizar antes de tocar la cola.
   */
  const handleLiviOrbClick = async () => {
    setBusyTheme("greeting");
    try {
      const res = await apiFetch("/api/dj", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...sessionHeaders(),
        },
        body: JSON.stringify({
          mode: "greeting",
          userName: me.display_name,
          favoriteArtists: mergedArtists,
          favoriteTracks: mergedTracks,
        }),
      });
      const data = (await res.json()) as {
        reply?: string;
        speech?: string;
        sessionTitle?: string;
        tracks?: Track[];
      };

      if (data.reply) setLastCommentary(data.reply.replace(/\*\*/g, ""));
      if (data.speech) void speakLiviSpanish(data.speech, true);

      const greetingTracks = data.tracks ? cleanDjSelection(data.tracks) : [];
      if (greetingTracks.length > 0) {
        setPendingSelection({
          tracks: greetingTracks,
          title: data.sessionTitle ?? "Sesión sugerida por DJ Livi",
          contextId: "djlivi:greeting",
          themeId: "greeting",
        });
        player.flash("🎧 DJ Livi preparó una selección; revisa la vista previa antes de cambiar tu cola.");
      }
    } catch {
      player.flash("DJ Livi tuvo un hipo de red. Inténtalo de nuevo.");
    } finally {
      setBusyTheme(null);
    }
  };

  const launchDjTheme = async (prompt: string, themeId: string, refinement?: { id: DjRefinementId; artist?: string }) => {
    setBusyTheme(themeId);
    try {
      const res = await apiFetch("/api/dj", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...sessionHeaders(),
        },
        body: JSON.stringify({
          prompt,
          userName: me.display_name,
          favoriteArtists: mergedArtists,
          favoriteTracks: mergedTracks,
          ...(refinement ? { refinement: refinement.id, refinementArtist: refinement.artist } : {}),
        }),
      });
      const data = (await res.json()) as {
        reply?: string;
        speech?: string;
        sessionTitle?: string;
        tracks?: Track[];
      };
      if (data.reply) setLastCommentary(data.reply.replace(/\*\*/g, ""));
      if (data.speech) void speakLiviSpanish(data.speech, true);

      let themeTracks = data.tracks ? cleanDjSelection(data.tracks) : [];
      if (refinement?.id === "new") themeTracks = await filterOutLiked(themeTracks);
      if (themeTracks.length > 0) {
        setPendingSelection({
          tracks: themeTracks,
          title: data.sessionTitle ?? `Selección ${themeId} de DJ Livi`,
          contextId: `djlivi:${themeId}`,
          prompt,
          themeId,
        });
        player.flash(`🎧 DJ Livi preparó ${themeTracks.length} canciones para previsualizar.`);
      }
    } catch {
      player.flash("DJ Livi tuvo un hipo de red. Inténtalo de nuevo.");
    } finally {
      setBusyTheme(null);
    }
  };

  const removeHomePreviewTrack = (index: number) => {
    if (!pendingSelection) return;
    setPendingSelection({
      ...pendingSelection,
      tracks: pendingSelection.tracks.filter((_, trackIndex) => trackIndex !== index),
    });
  };

  const applyHomePreview = (replaceQueue: boolean) => {
    if (!pendingSelection || pendingSelection.tracks.length === 0) return;
    rememberDjSongs(pendingSelection.tracks);
    setUndoQueue(captureDjQueue(player));
    if (replaceQueue || !player.current) {
      player.play(pendingSelection.tracks, 0, pendingSelection.contextId);
      player.flash(`DJ Livi puso «${pendingSelection.title}» en reproducción.`);
    } else {
      player.addTracksToQueue(pendingSelection.tracks);
      player.flash(`Agregué ${pendingSelection.tracks.length} canciones de DJ Livi al final de tu cola.`);
    }
    setPendingSelection(null);
  };

  const undoHomeQueueChange = () => {
    if (!undoQueue) return;
    restoreDjQueue(undoQueue, player, () => playerRef.current);
    setUndoQueue(null);
    player.flash("Restauré la cola anterior.");
  };

  const regenerateHomePreview = () => {
    if (pendingSelection?.themeId === "greeting") void handleLiviOrbClick();
    else if (pendingSelection?.prompt && pendingSelection.themeId) {
      void launchDjTheme(pendingSelection.prompt, pendingSelection.themeId);
    }
  };

  return (
    <section className="mb-10 overflow-hidden rounded-2xl border border-cyan-400/25 bg-gradient-to-br from-[#0e2229] via-[#121824] to-[#1a1128] p-5 shadow-[0_20px_60px_rgba(0,0,0,0.6)] md:p-6">
      <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-start gap-4">
          <button
            type="button"
            onClick={() => void handleLiviOrbClick()}
            disabled={Boolean(busyTheme)}
            title="Toca para que DJ Livi te salude en voz y te recomiende una sección del día"
            className="group relative grid h-16 w-16 shrink-0 place-items-center rounded-full sm:h-20 sm:w-20"
          >
            <span className="livi-orb absolute inset-0 rounded-full" />
            <span className="relative grid h-11 w-11 place-items-center rounded-full bg-black/80 text-white transition-transform group-hover:scale-110 sm:h-13 sm:w-13">
              {busyTheme === "greeting" ? (
                <Loader2 className="h-6 w-6 animate-spin text-cyan-300" />
              ) : (
                <Sparkles className="h-6 w-6 text-emerald-300 drop-shadow-[0_0_10px_rgba(52,211,153,0.9)]" />
              )}
            </span>
          </button>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full bg-cyan-400/15 px-2.5 py-0.5 text-[11px] font-extrabold uppercase tracking-widest text-cyan-300 ring-1 ring-cyan-400/30">
                <Sparkles className="h-3 w-3" />
                DJ Livi · Voz en Español & IA
              </span>
              <span className="text-xs text-sub">
                Toca la esfera para que te salude y recomiende la sección de hoy
              </span>
            </div>
            <h2 className="mt-1.5 text-xl font-extrabold tracking-tight text-white sm:text-2xl">
              ¿Qué ambiente ponemos hoy, {firstName}?
            </h2>
            <p className="mt-1 line-clamp-2 max-w-2xl text-xs leading-relaxed text-white/80 sm:text-sm">
              {lastCommentary}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onOpenFullDj()}
            className="inline-flex items-center gap-2 rounded-full bg-white px-4 py-2.5 text-xs font-extrabold text-black transition-transform hover:scale-105"
          >
            <MessageSquare className="h-4 w-4" />
            Abrir Chat con DJ Livi
          </button>
        </div>
      </div>

      {/* Chips de temáticas instantáneas */}
      <div className="mt-5 flex flex-wrap items-center gap-2">
        {DJ_QUICK_THEMES.map((t) => {
          const isLoading = busyTheme === t.id;
          const isActive = player.contextId === `djlivi:${t.id}`;
          return (
            <button
              key={t.id}
              type="button"
              disabled={Boolean(busyTheme)}
              onClick={() => void launchDjTheme(t.prompt, t.id)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-bold transition-all ${
                isActive
                  ? "border-cyan-300 bg-cyan-300 text-black shadow-[0_0_20px_rgba(103,232,249,0.5)]"
                  : "border-white/15 bg-black/35 text-white hover:border-cyan-300/60 hover:bg-white/10"
              }`}
            >
              {isLoading && <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-300" />}
              {t.label}
            </button>
          );
        })}
      </div>

      {pendingSelection && (
        <DjSelectionPreview
          selection={pendingSelection}
          busy={Boolean(busyTheme)}
          undoAvailable={Boolean(undoQueue)}
          onRemove={removeHomePreviewTrack}
          onReplace={() => applyHomePreview(true)}
          onEnqueue={() => applyHomePreview(false)}
          onRegenerate={regenerateHomePreview}
          onDiscard={() => setPendingSelection(null)}
          onUndo={undoHomeQueueChange}
          onRefine={pendingSelection.prompt && pendingSelection.themeId
            ? (refinement, artist) => void launchDjTheme(pendingSelection.prompt!, pendingSelection.themeId!, { id: refinement, artist })
            : undefined}
        />
      )}
      {undoQueue && !pendingSelection && (
        <div className="mt-4 flex justify-end">
          <button
            type="button"
            onClick={undoHomeQueueChange}
            className="inline-flex items-center gap-1.5 rounded-full border border-amber-200/20 bg-amber-200/10 px-3 py-2 text-xs font-bold text-amber-100 hover:bg-amber-200/20"
          >
            <Undo2 className="h-3.5 w-3.5" /> Deshacer cambio de cola
          </button>
        </div>
      )}

      {/* Barra rápida para pedirle algo a DJ Livi desde el Home */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const q = chatInput.trim();
          if (!q) return;
          setChatInput("");
          onOpenFullDj(q);
        }}
        className="mt-4 flex items-center gap-2"
      >
        <input
          value={chatInput}
          onChange={(e) => setChatInput(e.target.value)}
          placeholder="Pídele lo que quieras: «mi top 10», «mis me gusta», «crea una playlist de mis 100 más escuchadas»…"
          aria-label="Pídele algo a Livi"
          className="h-10 min-w-0 flex-1 rounded-full border border-white/15 bg-black/45 px-4 text-xs text-white outline-none transition-colors placeholder:text-sub focus:border-cyan-300 sm:text-sm"
        />
        <DjVoiceInputButton
          disabled={Boolean(busyTheme)}
          onTranscript={(transcript) => {
            setChatInput("");
            onOpenFullDj(transcript);
          }}
        />
        <button
          type="submit"
          className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-gradient-to-r from-emerald-400 to-cyan-400 px-4 text-xs font-extrabold text-black transition-transform hover:scale-105"
        >
          <Send className="h-3.5 w-3.5" />
          Pedir a Livi
        </button>
      </form>
    </section>
  );
}

/**
 * Estudio completo de DJ Livi con Chat interactivo en vivo, voz en español,
 * selector de temáticas y respeto estricto de peticiones de artistas (ej: The Weeknd).
 */
export { DjSelectionPreview };

export default function DjLiviView({
  me,
  favoriteArtists,
  favoriteTracks,
  initialPrompt,
  onClearInitialPrompt,
  navigate,
}: {
  me: SpUser;
  favoriteArtists: SpArtist[];
  favoriteTracks: Track[];
  initialPrompt?: string | null;
  onClearInitialPrompt?: () => void;
  navigate: (v: View) => void;
}) {
  const player = usePlayerControls();
  const playerRef = useRef(player);
  useEffect(() => {
    playerRef.current = player;
  }, [player]);
  const taste = useTasteProfile();
  const likes = useLikes([player.current]);
  const localPlaylists = useLocalPlaylists();
  const firstName =
    me.display_name && me.display_name !== "Spotify"
      ? me.display_name.split(" ")[0]
      : "amigo";

  const { flash } = player;
  useEffect(() => {
    setLiviSpeechIssueNotifier((message) => flash(message));
    return () => setLiviSpeechIssueNotifier(null);
  }, [flash]);

  useEffect(() => {
    if (favoriteArtists.length > 0 || favoriteTracks.length > 0) {
      seedFromSpotifyTaste({
        topArtists: favoriteArtists,
        topTracks: favoriteTracks,
      });
    }
  }, [favoriteArtists, favoriteTracks]);

  const mergedArtists = Array.from(
    new Set([
      ...taste.topArtists.map((a) => a.name),
      ...favoriteArtists.map((a) => a.name),
    ]),
  ).slice(0, 8);

  const mergedTracks = [
    ...taste.favoriteTracks,
    ...favoriteTracks.filter((t) => !taste.favoriteTracks.some((x) => x.key === t.key)),
  ].slice(0, 24);

  const [messages, setMessages] = useState<DjMessage[]>([
    {
      id: "welcome",
      role: "livi",
      text: `¡Hola ${firstName}, qué bueno tenerte por aquí! Pídeme lo que quieras: «dame 10 canciones de bad bunny», «lo nuevo de feid», «mi top 10», «mis me gusta», «descúbreme algo nuevo», «música para esta tarde», «rock de los 80», «parecidas a esta»… también puedo crear una playlist con tus 100 más escuchadas y renovarla cada 10 días. Y obedezco: «pausa», «siguiente», «sube el volumen», «qué suena». Pregúntame «qué puedes hacer» para verlo todo.`,
    },
  ]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [selectedVoice, setSelectedVoice] = useState<DjVoiceId>("salome");
  const [sessionTracks, setSessionTracks] = useState<Track[]>([]);
  const [pendingSelection, setPendingSelection] = useState<DjPreviewSelection | null>(null);
  const [undoQueue, setUndoQueue] = useState<DjQueueSnapshot | null>(null);
  const [lastCreatedPlaylistId, setLastCreatedPlaylistId] = useState<string | null>(null);
  const [savingQueue, setSavingQueue] = useState(false);
  const [vocab, setVocab] = useState(() => getLearnedVocabulary());

  useEffect(() => {
    setSelectedVoice(getSavedDjVoice());
    setVoiceEnabled(getSavedVoiceOn());
    setVocab(getLearnedVocabulary());
  }, []);
  const [sessionArtists, setSessionArtists] = useState<string[]>([]);
  const [lastPrompt, setLastPrompt] = useState<string | null>(null);
  /** Última petición que armó una selección: «algo más movido» ajusta esa, no la última orden. */
  const lastSessionPrompt = useRef<string | null>(null);
  const [sessionTitle, setSessionTitle] = useState<string>("🎧 Sesión en vivo con DJ Livi");
  const chatEndRef = useRef<HTMLDivElement>(null);
  const handledInitRef = useRef<string | null>(null);

  const stripMd = (s: string) => s.replace(/\*\*/g, "");

  const pushLivi = (
    text: string,
    opts?: { sessionTitle?: string; trackCount?: number; speech?: string | null; suggestions?: string[] },
  ) => {
    setMessages((prev) => [
      ...prev,
      {
        suggestions: opts?.suggestions?.filter((item) => suggestionPrompt(item).length > 1).slice(0, 3),
        id: `l-${Date.now()}`,
        role: "livi",
        text,
        sessionTitle: opts?.sessionTitle,
        trackCount: opts?.trackCount,
      },
    ]);
    if (voiceEnabled && opts?.speech !== null) {
      void speakLiviSpanish(opts?.speech ?? text, true, selectedVoice);
    }
  };

  /**
   * Ejecuta intenciones locales al instante, sin pasar por el servidor:
   * control de reproducción, likes, info, guardado de sesión y ayuda.
   * Devuelve el texto de respuesta o null si no es una intención local.
   */
  const executeLocal = async (intent: DjIntent): Promise<string | null> => {
    const cur = player.current;
    const curLabel = cur ? `«${cur.title}» de ${cur.artists[0]?.name ?? "?"}` : null;

    if (intent.kind === "help") return stripMd(DJ_HELP_REPLY);

    if (intent.kind === "control") {
      const needsTrack =
        intent.action === "pause" ||
        intent.action === "resume" ||
        intent.action === "next" ||
        intent.action === "previous" ||
        intent.action === "restart" ||
        intent.action === "repeat";
      if (needsTrack && !cur) {
        return "No hay nada sonando todavía. Pídeme algo primero, por ejemplo «ponme mi top 10».";
      }
      switch (intent.action) {
        case "pause":
          if (!player.paused) player.toggle();
          return "Pausado. Dime «sigue» cuando quieras continuar.";
        case "resume":
          if (player.paused) player.toggle();
          return curLabel ? `¡De una! Sigue sonando ${curLabel}.` : "¡De una! Dale play.";
        case "next":
          player.next();
          return "¡De una, vamos con la siguiente!";
        case "previous":
          player.previous();
          return "¡De una, devolvámonos a la anterior!";
        case "volume_up": {
          const v = Math.min(1, Math.round((player.volume + 0.1) * 100) / 100);
          player.setVolume(v);
          return `Volumen al ${Math.round(v * 100)}%.`;
        }
        case "volume_down": {
          const v = Math.max(0, Math.round((player.volume - 0.1) * 100) / 100);
          player.setVolume(v);
          return `Volumen al ${Math.round(v * 100)}%.`;
        }
        case "volume_set": {
          const v = Math.max(0, Math.min(1, intent.value ?? 0.5));
          player.setVolume(v);
          return v === 0 ? "Volumen en cero, silencio total." : `Volumen al ${Math.round(v * 100)}%.`;
        }
        case "shuffle_on":
          void player.setShuffleMode("shuffle");
          return "Aleatorio activado. ¡Que el desorden nos sorprenda!";
        case "shuffle_smart":
          void player.setShuffleMode("smart");
          return "Aleatorio inteligente activado: mezclo tu cola con descubrimientos a tu medida.";
        case "shuffle_thematic":
          void player.setShuffleMode("thematic");
          return "Modo temático activado: tu cola organizada en bloques por vibra.";
        case "shuffle_fullrandom":
          void player.setShuffleMode("fullrandom");
          return "Full random activado: todo puede pasar.";
        case "shuffle_off":
          void player.setShuffleMode("off");
          return "Aleatorio apagado, volvemos al orden original.";
        case "repeat": {
          // Aterrizar siempre en repetición de pista (modo 2).
          const calls = (2 - player.repeatMode + 3) % 3;
          for (let i = 0; i < calls; i++) player.cycleRepeat();
          return curLabel ? `Repitiendo ${curLabel} en bucle.` : "Repetición activada.";
        }
        case "restart":
          player.seek(0);
          return curLabel ? `Desde el principio: ${curLabel}.` : "Desde el principio.";
        case "autoplay_on":
          player.setAutoplay(true);
          return "Autoplay activado: cuando se acabe la cola sigo yo solo.";
        case "autoplay_off":
          player.setAutoplay(false);
          return "Autoplay apagado: cuando se acabe la cola, silencio.";
        default:
          return null;
      }
    }

    if (intent.kind === "like_current") {
      if (!cur) return "No hay nada sonando para darle like. Pon algo primero.";
      if (likes.likedOf(cur)) return `${curLabel} ya está en tus me gusta. ¡Buen gusto!`;
      await likes.toggle(cur);
      return `¡Guardada! ${curLabel} quedó en tus me gusta.`;
    }

    if (intent.kind === "info") {
      if (intent.about === "queue") {
        const upcoming = player.queue.slice(player.queueIndex + 1, player.queueIndex + 4);
        if (upcoming.length === 0) {
          return player.autoplay
            ? "No hay más canciones en la cola, pero con el autoplay encendido yo sigo poniendo música."
            : "No hay más canciones en la cola. Pídeme algo o enciende el autoplay.";
        }
        const names = upcoming.map((t) => `«${t.title}» de ${t.artists[0]?.name ?? "?"}`);
        return upcoming.length === 1 ? `Sigue: ${names[0]}.` : `Sigue: ${names.join(" · ")}.`;
      }
      if (!cur) return "No hay nada sonando ahora mismo.";
      const album = cur.album?.name ? ` (del álbum ${cur.album.name})` : "";
      return `Suena ${curLabel}${album}.`;
    }

    if (intent.kind === "exclude") {
      if (intent.genres.length) {
        const labels = intent.genres.map((genre) => GENRE_MAP[genre]?.label ?? genre).join(" ni ");
        const options = ["pop", "rock", "salsa", "bachata", "electronica", "indie", "rnb", "cumbia"]
          .filter((genre) => !intent.genres.includes(genre))
          .slice(0, 3)
          .map((genre) => `🎵 Pon ${GENRE_MAP[genre]?.label ?? genre}`);
        pushLivi(`Entendido: nada de ${labels}. ¿Qué te pongo en su lugar? Pídeme un artista, un género o un ánimo.`, { suggestions: options, speech: `Entendido, nada de ${labels}. ¿Qué te pongo?` });
        return "";
      }
      const names = intent.artists;
      saveDjExcludedArtists([...readDjExcludedArtists(), ...names]);
      const credits = (track: Track) => names.some((name) => trackCreditsArtist(track, name));
      const upcoming = player.queue.slice(player.queueIndex + 1).filter(credits);
      const removed = upcoming.length ? await player.removeTracksFromQueue(upcoming.map((track) => track.key)) : 0;
      const playingIt = cur ? credits(cur) : false;
      if (playingIt) player.next();
      const who = names.join(" ni ");
      return removed > 0 || playingIt
        ? `Listo: quité ${removed + (playingIt ? 1 : 0)} ${removed + (playingIt ? 1 : 0) === 1 ? "canción" : "canciones"} de ${who} de tu cola y no te pongo más en esta sesión.`
        : `No hay canciones de ${who} en tu cola. Tampoco te las pondré en lo que me pidas en esta sesión.`;
    }

    if (intent.kind === "history") {
      const day = 86_400_000;
      const now = Date.now();
      const midnight = new Date();
      midnight.setHours(0, 0, 0, 0);
      const today = midnight.getTime();
      const [from, to, label] =
        intent.range === "today" ? [today, now, "hoy"]
          : intent.range === "yesterday" ? [today - day, today, "ayer"]
            : intent.range === "week" ? [now - 7 * day, now, "esta semana"]
              : [now - 2 * day, now, "en los últimos días"];
      const seen = new Set<string>();
      const tracks = getListeningHistory()
        .filter((entry) => entry.playedAt >= from && entry.playedAt < to)
        .sort((a, b) => a.playedAt - b.playedAt)
        .map((entry) => entry.track)
        .filter((track) => (seen.has(track.key) ? false : (seen.add(track.key), true)))
        .slice(0, 80);
      if (!tracks.length) return `No encontré canciones de ${label} en el historial de este dispositivo.`;
      setUndoQueue(captureDjQueue(player));
      player.play(tracks, 0, "djlivi:history");
      return `Te puse ${tracks.length} ${tracks.length === 1 ? "canción" : "canciones"} que escuchaste ${label}, en el orden en que sonaron.`;
    }

    if (intent.kind === "playlist_schedule") {
      const normalizeName = (value: string) =>
        value
          .toLowerCase()
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .trim();
      const targetName = intent.playlistName ? normalizeName(intent.playlistName) : null;
      const byName = targetName
        ? localPlaylists.playlists.find((playlist) => normalizeName(playlist.name) === targetName)
        : undefined;
      const byRecentCreation = [...localPlaylists.playlists]
        .filter((playlist) => Boolean(playlist.autoRefresh?.source))
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
      const playlist =
        byName ??
        (targetName
          ? undefined
          : localPlaylists.playlists.find((item) => item.id === lastCreatedPlaylistId) ?? byRecentCreation);

      if (!playlist) {
        return targetName
          ? `No encontré una playlist llamada «${intent.playlistName}» con un criterio de renovación guardado.`
          : "Todavía no tengo una playlist de DJ preparada para renovar. Pídeme crear una selección personal o por género, y luego puedo programar su actualización.";
      }
      if (
        !playlist.autoRefresh ||
        (playlist.autoRefresh.source === "dj-request" && !playlist.autoRefresh.prompt)
      ) {
        return `«${playlist.name}» no tiene guardada la petición musical que debo repetir. Pídeme crear una nueva selección con DJ Livi antes de programar la renovación.`;
      }
      try {
        localPlaylists.setPlaylistAutoRefresh(playlist.id, intent.intervalDays);
        return `Hecho. Actualizaré «${playlist.name}» cada ${intent.intervalDays} ${intent.intervalDays === 1 ? "día" : "días"}, al abrir ONDA en este navegador. Si ONDA está cerrada, la renovación queda pendiente hasta la próxima vez que la abras.`;
      } catch (error) {
        return `No pude programar esa renovación: ${(error as Error).message}`;
      }
    }

    if (intent.kind === "playlist_save") {
      const tracks = sessionTracks.length > 0 ? sessionTracks : player.queue;
      if (tracks.length === 0) {
        return "No hay sesión para guardar todavía. Pídeme música primero.";
      }
      const name =
        intent.name ??
        `Sesión DJ Livi ${new Date().toLocaleDateString("es", { day: "numeric", month: "short" })}`;
      try {
        // Spotify no admite canciones que solo están en YouTube: con alguna, la playlist vive en ONDA.
        const id = await localPlaylists.createPlaylist(name, `Guardada por DJ Livi · ${sessionTitle}`, null, {
          localOnly: tracksRequireLocalOnlyPlaylist(tracks),
        });
        await localPlaylists.addTracksToPlaylist(id, tracks);
        return `¡Listo! Guardé ${tracks.length} canciones en tu playlist «${name}». La encuentras en tu biblioteca.`;
      } catch (e) {
        return `Guardé la playlist «${name}» en ONDA, pero hubo un problema sincronizando con Spotify: ${(e as Error).message}`;
      }
    }

    return null;
  };

  const removePreviewTrack = (index: number) => {
    if (!pendingSelection) return;
    const tracks = pendingSelection.tracks.filter((_, trackIndex) => trackIndex !== index);
    setPendingSelection({ ...pendingSelection, tracks });
    setSessionTracks(tracks);
  };

  const applyPreview = (replaceQueue: boolean) => {
    if (!pendingSelection || pendingSelection.tracks.length === 0) return;
    rememberDjSongs(pendingSelection.tracks);
    setUndoQueue(captureDjQueue(player));
    setSessionTitle(pendingSelection.title);
    setSessionTracks(pendingSelection.tracks);
    if (replaceQueue || !player.current) {
      player.play(pendingSelection.tracks, 0, pendingSelection.contextId);
      player.flash(`DJ Livi puso ${pendingSelection.tracks.length} canciones en la cola.`);
    } else {
      player.addTracksToQueue(pendingSelection.tracks);
      player.flash(`Agregué ${pendingSelection.tracks.length} canciones de DJ Livi al final de tu cola.`);
    }
    setPendingSelection(null);
  };

  const undoQueueChange = () => {
    if (!undoQueue) return;
    restoreDjQueue(undoQueue, player, () => playerRef.current);
    setUndoQueue(null);
    player.flash("Restauré la cola anterior.");
  };

  const discardPreview = () => {
    setPendingSelection(null);
    setSessionTracks([]);
  };

  const regeneratePreview = () => {
    if (pendingSelection?.prompt) void sendRequest(pendingSelection.prompt);
  };

  /* «Cambiar de vibra»: Livi elige otra vibra y la pone de una, sin vista previa. */
  const recentVibes = useRef<string[]>([]);
  const autoPlayNext = useRef(false);
  const [djMix, setDjMix] = useState(() => isDjMixEnabled(readMixConfig()));
  useEffect(() => subscribeMixConfig((config) => setDjMix(isDjMixEnabled(config))), []);
  const switchVibe = () => {
    if (busy) return;
    const theme = pickNextVibe(recentVibes.current, new Date().getHours());
    recentVibes.current = [...recentVibes.current, theme.id].slice(-6);
    autoPlayNext.current = true;
    setMessages((prev) => [...prev, { id: `u-${Date.now()}`, role: "user", text: `Cambia de vibra: ${theme.label}` }]);
    void sendRequest(theme.prompt).finally(() => { autoPlayNext.current = false; });
  };

  const sendRequest = async (promptText: string, refinement?: { id: DjRefinementId; artist?: string }): Promise<void> => {
    const clean = promptText.trim();
    if (!clean || busy) return;

    // «algo más movido», «otra más tranquila»: ajusta la última selección (como los botones de ajuste).
    if (!refinement && lastSessionPrompt.current) {
      const quick = parseDjRequest(clean);
      if (quick.kind === "refine") return sendRequest(lastSessionPrompt.current, { id: quick.refinement });
    }
    // «agrega 5 de Feid a la cola»: se suma después de lo que suena, no reemplaza ni abre vista previa.
    const wantsQueue = /(?:^|\s)(?:a\s+(?:la|mi)\s+cola|a\s+continuaci[oó]n|despu[eé]s\s+de\s+(?:esta|la\s+que\s+suena))(?:\s|$)/i.test(clean);

    // Aprende la expresión del usuario para reconocer su forma de hablar
    const detectedIntent = inferIntentFromText(clean) ?? "play";
    recordUserExpression(clean, detectedIntent);

    const userMsg: DjMessage = {
      id: `u-${Date.now()}`,
      role: "user",
      text: refinement ? refinementMessage(refinement.id, refinement.artist) : clean,
    };
    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setBusy(true);

    // 1) Pre-parse local: las acciones instantáneas no tocan el servidor.
    let playlistCreateIntent: Extract<DjIntent, { kind: "playlist_create" }> | null = null;
    let promptForServer = clean;
    // «2 horas de Martin Garrix»: artistas a los que se limita la petición (se filtra al volver).
    let onlyArtists: string[] = [];
    try {
      // Un ajuste repite la petición anterior: no es una orden local.
      const pre: DjIntent = refinement ? { kind: "unknown" } as DjIntent : parseDjRequest(clean);
      if (pre.kind === "playlist_create") {
        playlistCreateIntent = pre;
        if (pre.source === "dj_request" && pre.prompt) promptForServer = pre.prompt;
      }
      onlyArtists = requestedOnlyArtists(pre);
      const localReply = await executeLocal(pre);
      if (localReply !== null) {
        if (localReply !== "") pushLivi(localReply, {
          speech: pre.kind === "help" ? "Te mostré todo lo que sé hacer." : undefined,
        });
        setLastPrompt(clean);
        setBusy(false);
        return;
      }
    } catch {
      /* si el pre-parse falla, sigue al servidor */
    }

    // Incluye el vocabulario aprendido en la petición para que el DJ lo use
    const vocabNow = getLearnedVocabulary();

    try {
      const res = await apiFetch("/api/dj", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...sessionHeaders(),
        },
        body: JSON.stringify({
          prompt: promptForServer,
          userName: me.display_name,
          favoriteArtists: mergedArtists,
          favoriteTracks: mergedTracks,
          previousPrompt: lastPrompt,
          previousArtists: sessionArtists,
          learnedTerms: vocabNow.terms.map((t) => t.intent),
          learnedAliases: vocabNow.aliases,
          ...(refinement ? { refinement: refinement.id, refinementArtist: refinement.artist } : {}),
          currentTrack: player.current && !isBlindPlaybackContext(player.contextId)
            ? {
                spotifyId: player.current.spotifyId,
                title: player.current.title,
                artist: player.current.artists[0]?.name,
              }
            : undefined,
        }),
      });
      const data = (await res.json()) as {
        reply?: string;
        speech?: string;
        sessionTitle?: string;
        tracks?: Track[];
        sessionArtists?: string[];
        error?: string;
        action?: "enqueue" | "open_artist" | "create_playlist";
        noTracksOk?: boolean;
        localIntent?: DjIntent;
        suggestedPrompts?: string[];
        playlistName?: string;
        playlistSource?: "top_tracks";
        refreshDays?: number | null;
        artist?: { id: string; name: string; uri?: string; image?: string | null };
      };

      if (!res.ok) {
        pushLivi(data.error || "Tuvimos un hipo de red preparando tu sesión. ¡Vuelve a intentarlo!");
        return;
      }
      if (data.tracks?.length) {
        // Tu top personal se guarda tal cual; el resto no repite lo de las últimas sesiones.
        const personalTop = data.playlistSource === "top_tracks" || playlistCreateIntent?.source === "top_tracks";
        data.tracks = cleanDjSelection(data.tracks, personalTop);
        if (refinement?.id === "new") data.tracks = await filterOutLiked(data.tracks);
      }
      // Pediste solo a un artista: fuera lo que no es suyo, aunque el servidor lo haya colado
      // (recopilatorios, nombres parecidos). Antes «2 horas de Martin Garrix» traía a Maluma.
      if (onlyArtists.length && data.tracks?.length && !data.localIntent) {
        const before = data.tracks.length;
        data.tracks = keepRequestedArtists(data.tracks, onlyArtists, data.sessionArtists);
        const dropped = before - data.tracks.length;
        const who = (data.sessionArtists?.length ? data.sessionArtists : onlyArtists).join(", ");
        if (!data.tracks.length) {
          pushLivi(`No encontré canciones de ${who} en lo que me devolvió el catálogo. Revisa el nombre del artista y lo intento otra vez.`);
          setLastPrompt(clean);
          return;
        }
        if (dropped > 0) {
          const reply = stripMd(data.reply ?? "");
          data.reply = `${reply} Dejé solo canciones de ${who} (y colaboraciones): quité ${dropped} que no eran suyas, así que quedaron ${data.tracks.length}.`.trim();
          data.sessionTitle = data.sessionTitle?.replace(/·\s*\d+\s+canciones/, `· ${data.tracks.length} canciones`);
        }
      }

      // Eco de intención local desde el servidor: ejecutar aquí con contexto real.
      if (data.localIntent) {
        const echoReply = await executeLocal(data.localIntent);
        pushLivi(echoReply ?? stripMd(data.reply ?? "Hecho."), {
          speech: data.localIntent.kind === "help" ? "Te mostré todo lo que sé hacer." : data.speech,
        });
        setLastPrompt(clean);
        return;
      }

      if (data.action === "create_playlist" || playlistCreateIntent !== null) {
        const tracks = data.tracks ?? [];
        if (tracks.length === 0) {
          pushLivi(stripMd(data.reply ?? "No pude preparar las canciones para esa playlist."), {
            speech: data.speech,
          });
          setLastPrompt(clean);
          return;
        }

        const isPersonalTop =
          data.playlistSource === "top_tracks" || playlistCreateIntent?.source === "top_tracks";
        const refreshPrompt =
          playlistCreateIntent?.source === "dj_request" ? playlistCreateIntent.prompt : undefined;
        const refreshSource = isPersonalTop ? "spotify-top-tracks" : "dj-request";
        const refreshDays = data.refreshDays ?? playlistCreateIntent?.refreshDays ?? null;
        const generatedPlaylistName = data.sessionTitle
          ?.replace(/^[^a-z0-9áéíóúüñ]+/i, "")
          .trim()
          .slice(0, 80);
        const playlistName =
          data.playlistName ??
          playlistCreateIntent?.name ??
          (isPersonalTop
            ? `Mis ${tracks.length} más escuchadas`
            : generatedPlaylistName || `Selección de ${refreshPrompt ?? "DJ Livi"}`);
        const description = isPersonalTop
          ? "Creada por DJ Livi a partir de tu top personal de Spotify."
          : `Selección de DJ Livi a partir de: ${refreshPrompt ?? "tu petición"}.`;
        try {
          // Con una sola canción solo de YouTube, Spotify rechazaba todas y la playlist quedaba vacía.
          const id = await localPlaylists.createPlaylist(playlistName, description, null, {
            localOnly: tracksRequireLocalOnlyPlaylist(tracks),
          });
          let syncError: string | null = null;
          try {
            await localPlaylists.addTracksToPlaylist(id, tracks);
          } catch (error) {
            syncError = (error as Error).message;
          }
          localPlaylists.setPlaylistAutoRefresh(id, refreshDays, tracks.length, {
            source: refreshSource,
            prompt: refreshPrompt,
          });
          setLastCreatedPlaylistId(id);
          const saved = getLocalPlaylistById(id);
          const location = saved?.spotifyId ? "en tu Spotify y en ONDA" : "solo en ONDA, en este navegador";
          const refreshCopy = refreshDays
            ? ` La actualizaré cada ${refreshDays} ${refreshDays === 1 ? "día" : "días"} cuando abras ONDA en este navegador.`
            : "";
          const syncCopy = syncError
            ? ` La copia de ONDA quedó guardada, pero Spotify no terminó de sincronizar: ${syncError}`
            : "";
          const basis = isPersonalTop
            ? stripMd(data.reply ?? "Preparé tu top personal.")
            : `Selección de ${stripMd(data.sessionTitle ?? "DJ Livi")}.`;
          const confirmation = `${basis} Guardé «${playlistName}» con ${tracks.length} canciones ${location}.${refreshCopy}${syncCopy}`;
          pushLivi(confirmation, {
            sessionTitle: `📀 ${playlistName}`,
            trackCount: tracks.length,
            speech: `Guardé ${playlistName} con ${tracks.length} canciones.${refreshDays ? ` La actualizaré cada ${refreshDays} días al abrir ONDA.` : ""}`,
          });
        } catch (error) {
          pushLivi(`No pude crear la playlist: ${(error as Error).message}`);
        }
        setLastPrompt(clean);
        return;
      }

      // Agregar a la cola sin interrumpir lo que suena.
      if ((data.action === "enqueue" || (wantsQueue && !data.action)) && data.tracks && data.tracks.length > 0) {
        player.addTracksToQueue(data.tracks);
        setLastPrompt(clean);
        const reply = data.action === "enqueue"
          ? stripMd(data.reply ?? "¡Agregado a tu cola!")
          : `Listo: agregué ${data.tracks.length} ${data.tracks.length === 1 ? "canción" : "canciones"} a tu cola, después de lo que suena.`;
        pushLivi(reply, {
          sessionTitle: data.sessionTitle,
          trackCount: data.tracks.length,
          speech: data.action === "enqueue" ? data.speech : reply,
          suggestions: data.suggestedPrompts,
        });
        return;
      }

      // Ficha de artista: mostrar su perfil.
      if (data.action === "open_artist" && data.artist?.id) {
        setLastPrompt(clean);
        pushLivi(stripMd(data.reply ?? `Te abrí el perfil de ${data.artist.name}.`), {
          sessionTitle: data.sessionTitle,
          speech: data.speech,
        });
        navigate({ type: "artist", id: data.artist.id });
        return;
      }

      // Respuestas sin canciones (info, errores amables): solo chatear.
      if (data.noTracksOk || !data.tracks?.length) {
        pushLivi(
          stripMd(
            data.reply ??
              "No encontré canciones para esa búsqueda exacta en Spotify, ¿probamos con otro artista o género?",
          ),
          { sessionTitle: data.sessionTitle, speech: data.speech, suggestions: data.suggestedPrompts },
        );
        setLastPrompt(clean);
        return;
      }

      const tracks = data.tracks;
      if (!refinement) lastSessionPrompt.current = clean;
      const replyText = stripMd(data.reply ?? "¡Aquí tienes tu sesión en vivo!");
      const title = data.sessionTitle ?? "🎧 Selección de DJ Livi";

      setSessionTitle(title);
      setSessionTracks(tracks);
      if (autoPlayNext.current) {
        // Cambio de vibra: entra directo a la cola, como el DJ de Spotify.
        autoPlayNext.current = false;
        setUndoQueue(captureDjQueue(player));
        rememberDjSongs(tracks);
        player.play(tracks, 0, "djlivi:session");
        setSessionArtists(data.sessionArtists ?? []);
        setLastPrompt(clean);
        pushLivi(`${replyText} Si no te convence, toca «Cambiar de vibra» otra vez o «Deshacer».`, {
          sessionTitle: title,
          trackCount: tracks.length,
          speech: data.speech || replyText,
          suggestions: data.suggestedPrompts,
        });
        return;
      }
      setPendingSelection({ tracks, title, contextId: "djlivi:session", prompt: clean });
      setSessionArtists(data.sessionArtists ?? []);
      setLastPrompt(clean);
      if (data.sessionArtists && data.sessionArtists.length > 0) {
        recordDjPreference(data.sessionArtists, title);
      }
      // Refuerza el aprendizaje si el DJ resolvió bien la petición
      if (data.sessionArtists && data.sessionArtists.length > 0) {
        recordUserExpression(
          clean,
          detectedIntent,
          data.sessionArtists.join(", "),
        );
        setVocab(getLearnedVocabulary());
      }
      pushLivi(`${replyText} Tu cola actual sigue intacta; revisa la vista previa para reproducir o agregar la selección.`, {
        sessionTitle: title,
        trackCount: tracks.length,
        speech: data.speech || replyText,
        suggestions: data.suggestedPrompts,
      });
    } catch {
      pushLivi("Tuvimos un hipo de red preparando tu sesión. ¡Vuelve a intentarlo!");
    } finally {
      setBusy(false);
    }
  };

  /** Al abrir el estudio, Livi puede hablar y presentarse con voz en español si se pulsa el botón */
  const triggerGreetingSpeech = () => {
    const text = `Hola ${firstName}, qué bueno tenerte por aquí. Para hoy quiero que escuches un grupo de temas para un día triste. Pídeme lo que quieras en el chat.`;
    void speakLiviSpanish(text, true);
  };

  useEffect(() => {
    if (initialPrompt && handledInitRef.current !== initialPrompt) {
      handledInitRef.current = initialPrompt;
      void sendRequest(initialPrompt);
      onClearInitialPrompt?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialPrompt]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, busy]);

  const saveCurrentQueueAsPlaylist = async () => {
    const tracks = [...player.queue];
    if (tracks.length === 0 || savingQueue) return;
    setSavingQueue(true);
    const dateLabel = new Intl.DateTimeFormat("es-CO", {
      day: "numeric",
      month: "short",
      year: "numeric",
    }).format(new Date());
    const playlistName = `Cola DJ · ${dateLabel}`;
    try {
      const localOnly = tracksRequireLocalOnlyPlaylist(tracks);
      let playlistId: string;
      let spotifyWarning = "";
      try {
        playlistId = await localPlaylists.createPlaylist(
          playlistName,
          `Cola actual guardada desde DJ Livi · ${sessionTitle}`,
          null,
          localOnly ? { localOnly: true } : undefined,
        );
      } catch (error) {
        if (localOnly) throw error;
        spotifyWarning = (error as Error).message || "Spotify no aceptó crear la playlist.";
        playlistId = await localPlaylists.createPlaylist(
          playlistName,
          `Cola actual guardada desde DJ Livi · ${sessionTitle}. Guardada solo en ONDA.`,
          null,
          { localOnly: true },
        );
      }

      let syncWarning = "";
      try {
        await localPlaylists.addTracksToPlaylist(playlistId, tracks);
      } catch (error) {
        const savedAfterFailure = getLocalPlaylistById(playlistId);
        const allTracksSaved = tracks.every((track) =>
          savedAfterFailure?.tracks.some((savedTrack) => savedTrack.key === track.key),
        );
        if (!allTracksSaved) throw error;
        syncWarning = (error as Error).message || "Spotify no terminó de sincronizar la cola.";
      }

      const saved = getLocalPlaylistById(playlistId);
      const destination = saved?.spotifyId && !syncWarning ? "en Spotify y ONDA" : "en ONDA";
      const warning = spotifyWarning
        ? ` Spotify no permitió crear la copia remota; la cola quedó en ONDA. (${spotifyWarning})`
        : syncWarning
          ? ` La cola quedó en ONDA, pero Spotify no terminó de sincronizarla. (${syncWarning})`
          : "";
      toast(`Guardé ${tracks.length} canciones de la cola ${destination} como «${playlistName}».${warning}`);
    } catch (error) {
      toast((error as Error).message || "No se pudo guardar la cola actual.");
    } finally {
      setSavingQueue(false);
    }
  };

  const activeQueue = pendingSelection
    ? pendingSelection.tracks
    : player.queue.length > 0
      ? player.queue
      : sessionTracks;

  return (
    <div data-tour="dj-view" className="px-4 pt-3 md:px-6">
      {/* Cabecera de DJ Livi */}
      <div className="relative overflow-hidden rounded-3xl border border-cyan-400/25 bg-gradient-to-br from-[#0b252e] via-[#101827] to-[#1d112b] p-6 shadow-2xl md:p-8">
        <div className="flex flex-col items-center gap-6 md:flex-row md:items-center">
          <button
            type="button"
            onClick={triggerGreetingSpeech}
            title="Toca para escuchar la voz de DJ Livi en español"
            className="group relative grid h-28 w-28 shrink-0 place-items-center rounded-full md:h-32 md:w-32"
          >
            <span className="livi-orb absolute inset-0 rounded-full" />
            <span className="relative grid h-20 w-20 place-items-center rounded-full bg-black/85 text-center shadow-inner transition-transform group-hover:scale-105 md:h-22 md:w-22">
              <Sparkles className="h-8 w-8 text-cyan-300" />
            </span>
          </button>

          <div className="min-w-0 flex-1 text-center md:text-left">
            <div className="flex flex-wrap items-center justify-center gap-2 md:justify-start">
              <span className="rounded-full bg-cyan-400/15 px-3 py-1 text-[11px] font-extrabold uppercase tracking-widest text-cyan-300 ring-1 ring-cyan-400/30">
                DJ Livi · Voz Neural HD
              </span>
              <button
                type="button"
                onClick={() =>
                  setVoiceEnabled((v) => {
                    const next = !v;
                    setSavedVoiceOn(next);
                    if (!next) stopLiviSpeech();
                    return next;
                  })
                }
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold transition-colors ${
                  voiceEnabled
                    ? "border-green bg-green/20 text-green"
                    : "border-white/15 bg-black/30 text-sub hover:text-white"
                }`}
              >
                {voiceEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
                {voiceEnabled ? "Voz Neural activa" : "Voz desactivada"}
              </button>
              <select
                value={selectedVoice}
                aria-label="Seleccionar voz neural de DJ Livi"
                onChange={(e) => {
                  const v = e.target.value as DjVoiceId;
                  setSelectedVoice(v);
                  setSavedDjVoice(v);
                  void speakLiviSpanish(
                    `¡Hola ${firstName}! Así suena mi voz neural en vivo.`,
                    true,
                    v,
                  ).then((engine) => {
                    if (engine === "none") {
                      player.flash("La voz no sonó aquí: pulsa «Probar voz» para el diagnóstico exacto.");
                    }
                  });
                }}
                className="rounded-full border border-white/20 bg-black/60 px-3 py-1 text-xs font-bold text-cyan-200 outline-none hover:border-cyan-300"
              >
                {DJ_VOICE_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id} className="bg-[#121212] text-white">
                    🎙️ {opt.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                aria-label="Probar la voz de DJ Livi"
                onClick={() => void runLiviVoiceSelfTest(selectedVoice, (m) => player.flash(m))}
                className="inline-flex items-center gap-1.5 rounded-full border border-cyan-300/40 bg-cyan-500/15 px-3 py-1 text-xs font-bold text-cyan-200 transition-colors hover:bg-cyan-500/25 hover:text-white"
              >
                <Volume2 className="h-3.5 w-3.5" />
                Probar voz
              </button>
            </div>

            <h1 className="mt-2 text-3xl font-black tracking-tight text-white md:text-5xl">
              Tu DJ Personal en Vivo
            </h1>
            <p className="mt-2 max-w-2xl text-sm text-white/80">
              Pídele un artista en específico (ej. <b className="text-cyan-200">«canciones de the weekend»</b> y solo pondrá temas suyos) o una vibra como <b className="text-cyan-200">«día triste»</b> o <b className="text-cyan-200">«día lluvioso»</b>.
            </p>

            <div className="mt-4 flex flex-wrap items-center justify-center gap-2 md:justify-start">
              <button
                type="button"
                onClick={switchVibe}
                disabled={busy}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-gradient-to-r from-cyan-300 to-fuchsia-400 px-5 text-sm font-black text-black shadow-lg transition-transform hover:scale-[1.03] disabled:opacity-60"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />} Cambiar de vibra
              </button>
              <button
                type="button"
                role="switch"
                aria-checked={djMix}
                onClick={() => setDjMixEnabled(!djMix)}
                title="Livi enlaza las canciones a tempo, en el compás, como un set de DJ (Android)"
                className={`inline-flex min-h-[44px] items-center gap-2 rounded-full border px-4 text-xs font-bold transition-colors ${
                  djMix ? "border-cyan-300/60 bg-cyan-400/15 text-cyan-100" : "border-white/15 bg-black/30 text-sub hover:text-white"
                }`}
              >
                <span className={`relative h-4 w-7 rounded-full transition-colors ${djMix ? "bg-cyan-300" : "bg-white/25"}`}>
                  <span className={`absolute top-0.5 h-3 w-3 rounded-full bg-white transition-all ${djMix ? "left-3.5" : "left-0.5"}`} />
                </span>
                Mezcla DJ {djMix ? "activa" : "apagada"}
              </button>
            </div>

            {/* Indicador del vocabulario aprendido */}
            {vocab.terms.length > 0 && (
              <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5 md:justify-start">
                <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-300">
                  🧠 Aprendido ({vocab.terms.length} expresiones):
                </span>
                {vocab.terms.slice(0, 5).map((t) => (
                  <span
                    key={t.phrase}
                    title={`Intención: ${t.intent} · usada ${t.count} veces`}
                    className="rounded-full border border-emerald-400/25 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-bold text-emerald-200"
                  >
                    {t.phrase.slice(0, 18)}
                  </span>
                ))}
              </div>
            )}

            {/* Botones rápidos de temáticas */}
            <div className="mt-4 flex flex-wrap justify-center gap-2 md:justify-start">
              {DJ_QUICK_THEMES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  disabled={busy}
                  onClick={() => void sendRequest(t.prompt)}
                  className="rounded-full border border-white/15 bg-black/40 px-3.5 py-1.5 text-xs font-bold text-white transition-all hover:border-cyan-300 hover:bg-white/10 disabled:opacity-50"
                >
                  {t.label}
                </button>
              ))}
            </div>

            {/* ADN Musical en vivo (Spotify + aprendizaje en ONDA) */}
            {mergedArtists.length > 0 && (
              <div className="mt-4 flex flex-wrap items-center justify-center gap-1.5 md:justify-start">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-300">
                  🧬 Tu ADN Musical:
                </span>
                {mergedArtists.slice(0, 6).map((artistName) => (
                  <button
                    key={artistName}
                    type="button"
                    disabled={busy}
                    onClick={() => void sendRequest(`dame música de ${artistName}`)}
                    title={`Pedir sesión exclusiva de ${artistName}`}
                    className="rounded-full border border-emerald-400/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-bold text-emerald-200 transition-colors hover:border-emerald-300 hover:bg-emerald-500/20"
                  >
                    {artistName}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Ventana de Chat interactivo con DJ Livi */}
        <div className="mt-6 rounded-2xl border border-white/10 bg-black/50 p-4 backdrop-blur-md">
          <div className="max-h-64 space-y-3 overflow-y-auto pr-1">
            {messages.map((m) => (
              <div
                key={m.id}
                className={`flex animate-fade-up ${m.role === "user" ? "justify-end" : "justify-start"}`}
              >
                <div
                  className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                    m.role === "user"
                      ? "bg-green font-semibold text-black"
                      : "border border-cyan-400/25 bg-[#16222f] text-white"
                  }`}
                >
                  {m.role === "livi" && (
                    <p className="mb-1 flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-cyan-300">
                      <Sparkles className="h-3 w-3" />
                      DJ Livi
                      {m.sessionTitle && (
                        <span className="rounded-full bg-cyan-400/15 px-2 py-0.5 text-[11px] text-cyan-200">
                          {m.sessionTitle}
                        </span>
                      )}
                    </p>
                  )}
                  <p>{m.text}</p>
                  {m.role === "livi" && m.suggestions?.length && m.id === messages[messages.length - 1]?.id && !busy ? (
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {m.suggestions.map((suggestion) => (
                        <button key={suggestion} type="button" onClick={() => void sendRequest(suggestionPrompt(suggestion))}
                          className="rounded-full border border-cyan-300/30 bg-cyan-400/10 px-3 py-1.5 text-xs font-bold text-cyan-100 hover:bg-cyan-400/20 active:scale-95">
                          {suggestion}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              </div>
            ))}
            {busy && (
              <div className="flex animate-fade-in justify-start">
                <div className="inline-flex items-center gap-2 rounded-2xl border border-cyan-400/25 bg-[#16222f] px-4 py-2.5 text-xs font-bold text-cyan-200">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  DJ Livi está preparando tu sesión exclusiva en español…
                </div>
              </div>
            )}
            <div ref={chatEndRef} />
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendRequest(input);
            }}
            className="mt-3 flex items-center gap-2 border-t border-white/10 pt-3"
          >
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Escríbele a Livi: «mi top 10», «pausa»…"
              aria-label="Escríbele a Livi"
              className="h-11 min-w-0 flex-1 rounded-full border border-white/15 bg-black/70 px-4 text-sm text-white outline-none focus:border-cyan-300"
            />
            <DjVoiceInputButton
              disabled={busy}
              onTranscript={(transcript) => void sendRequest(transcript)}
            />
            <button
              type="submit"
              disabled={busy || !input.trim()}
              aria-label="Enviar"
              // En teléfonos estrechos (o con letra grande) solo el icono: el campo necesita el espacio.
              className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-full bg-gradient-to-r from-emerald-400 to-cyan-400 px-3.5 text-sm font-extrabold text-black transition-transform hover:scale-105 active:scale-95 disabled:opacity-50 min-[420px]:px-5"
            >
              <Send className="h-4 w-4" />
              <span className="hidden min-[420px]:inline">Enviar</span>
            </button>
          </form>
        </div>
      </div>

      {/* Livi en vivo: reacciones mientras suena la sesión */}
      {!pendingSelection && (
        <div className="mt-7">
          <DjLiveBar
            speak={(text) => {
              // Con la voz apagada, Livi responde por escrito.
              if (voiceEnabled) void speakLiviSpanish(text, true, selectedVoice);
              else player.flash(text);
            }}
          />
        </div>
      )}

      {/* Modos rápidos de cola + Lista en vivo */}
      <div className="mt-7">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 px-2">
          <div>
            <h2 className="text-xl font-extrabold text-white">{pendingSelection?.title ?? sessionTitle}</h2>
            <p className="text-xs text-sub">
              {pendingSelection
                ? "Vista previa: la cola no cambia hasta que reproduzcas la selección o la agregues."
                : "La música va a tu cola; también puedo crear y renovar playlists cuando me lo pidas."}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {!pendingSelection && activeQueue.length > 0 && (
              <PlaylistModeBar tracks={activeQueue} contextId={player.contextId ?? "djlivi:session"} />
            )}
            {player.queue.length > 0 && (
              <button
                type="button"
                disabled={savingQueue}
                onClick={() => void saveCurrentQueueAsPlaylist()}
                title="Guardar toda la cola actual en una playlist"
                className="inline-flex items-center gap-2 rounded-full border border-cyan-300/25 bg-cyan-300/10 px-3.5 py-2 text-xs font-extrabold text-cyan-100 transition-colors hover:bg-cyan-300/20 disabled:cursor-wait disabled:opacity-55"
              >
                {savingQueue ? <Loader2 className="h-4 w-4 animate-spin" /> : <ListMusic className="h-4 w-4" />}
                {savingQueue ? "Guardando…" : "Guardar cola"}
              </button>
            )}
          </div>
        </div>

        {pendingSelection ? (
          <DjSelectionPreview
            selection={pendingSelection}
            busy={busy}
            undoAvailable={Boolean(undoQueue)}
            onRemove={removePreviewTrack}
            onReplace={() => applyPreview(true)}
            onEnqueue={() => applyPreview(false)}
            onRegenerate={regeneratePreview}
            onDiscard={discardPreview}
            onUndo={undoQueueChange}
            onRefine={pendingSelection.prompt
              ? (refinement, artist) => void sendRequest(pendingSelection.prompt!, { id: refinement, artist })
              : undefined}
          />
        ) : activeQueue.length === 0 ? (
          <div className="my-8 flex flex-col items-center gap-3 rounded-2xl border border-dashed border-white/10 p-10 text-center">
            <p className="text-base font-bold text-white">
              Toca «🌧️ Día triste», «☔ Día lluvioso» o pide canciones de tu artista favorito
            </p>
            <div className="mt-2 flex flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={() => void sendRequest("Ponme un grupo de temas para un día triste")}
                className="inline-flex items-center gap-1.5 rounded-full bg-green px-4 py-2 text-xs font-extrabold text-black hover:bg-green-hi"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Probar «Día triste»
              </button>
              <button
                type="button"
                onClick={() => void sendRequest("canciones de the weekend")}
                className="inline-flex items-center gap-1.5 rounded-full border border-cyan-400/40 bg-cyan-500/15 px-4 py-2 text-xs font-extrabold text-cyan-200 hover:bg-cyan-500/25"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Probar «Canciones de The Weeknd»
              </button>
            </div>
          </div>
        ) : (
          <TrackTable
            tracks={activeQueue}
            showDate={false}
            onPlayRow={(i) => {
              if (player.queue.length > 0) player.playAt(i);
              else player.play(activeQueue, i, "djlivi:session");
            }}
            onOpenAlbum={(id) => navigate({ type: "album", id })}
            onOpenArtist={(id) => navigate({ type: "artist", id })}
          />
        )}
        {undoQueue && !pendingSelection && (
          <div className="mt-3 flex justify-end">
            <button
              type="button"
              onClick={undoQueueChange}
              className="inline-flex items-center gap-1.5 rounded-full border border-amber-200/20 bg-amber-200/10 px-3 py-2 text-xs font-bold text-amber-100 hover:bg-amber-200/20"
            >
              <Undo2 className="h-3.5 w-3.5" /> Deshacer cambio de cola
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
