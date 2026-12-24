"use client";

import { jamQueueBridge } from "@/lib/jam-queue-bridge";
import { getToneShaping } from "@/lib/tone-shaping";
import { useDataSaver } from "@/lib/data-saver";
import { registerMixConfigSink } from "@/lib/transitions";
import { registerListeningControlsSink } from "@/lib/listening-controls";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { App } from "@capacitor/app";
import { PlayerContext, PlayerControlsContext, type PlayerApi } from "@/hooks/player-context";
import { Onda, type NativeNotificationAction, type NativePlayerState, type OndaPlugin } from "@/lib/native";
import { isUntrackedPlaybackContext } from "@/lib/playback-context";
import { apiFetch, getBackendUrl } from "@/lib/backend";
import { sp } from "@/lib/api";
import { queueDownloads } from "@/lib/downloads";
import { removeTrackOffline } from "@/lib/offline";
import { removeKeysFromQueue } from "@/lib/queue-removal";
import { buildSmartContinuation as buildSmartContinuationTracks } from "@/lib/smart-continuation";
import { toTrack, type ShuffleMode, type SpTrack, type Track } from "@/lib/types";
import { fallbackSeeds, mergeRadioSources } from "@/lib/radio-sources";
import { getYouTubeMode, useYouTubeMode } from "@/lib/youtube-mode";
import { isYouTubeOnlyTrack } from "@/lib/youtube-search";
import { buildSmartShuffleQueue, fetchFullRandomTracks, fetchSmartRecommendations, organizeByThemes, stripTransientTrackFlags, trueShuffle, type ThematicSectionSummary } from "@/lib/shuffle-modes";
import { recordEarlySkip, recordTrackPlay } from "@/lib/taste-profile";
import { isVideoRadioContext } from "@/lib/playback-context";
import { createPrefetchBatcher } from "@/lib/prefetch-batcher";
import { syncNativeEqualizer } from "@/lib/equalizer";
import { syncNativeSpatial8D } from "@/lib/spatial-audio";
import { syncNativeReverb } from "@/lib/reverb";
import { syncNativeCreativeFx } from "@/lib/creative-fx";
import { useLikes } from "@/hooks/useLikes";

const INITIAL: NativePlayerState = {
  queue: [], queueIndex: 0, paused: true, buffering: false, positionMs: 0, durationMs: 0,
  volume: 0.8, repeatMode: 0, shuffleEnabled: false, liked: false, sleepAt: null, crossfadeSec: 0, crossfading: false,
  playbackSpeed: 1, pitchSemitones: 0, error: null, contextId: null,
};
// El ciclo incluye Full Random (Todo Random): consulta Spotify y tarda un poco
// más que los demás modos, pero el indicador de carga lo muestra y el usuario
// pasa al siguiente modo si no quiere esperar.
const MODES: ShuffleMode[] = ["off", "shuffle", "smart", "thematic", "fullrandom"];

/** Igualdad estructural sin depender del orden de claves (org.json no lo conserva). */
function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (const key of ka) {
    if (!Object.prototype.hasOwnProperty.call(b, key)) return false;
    if (!deepEqual((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key])) return false;
  }
  return true;
}

/** Misma cola si coincide pista a pista (clave primero: descarta rápido las distintas). */
function sameQueue(next: Track[], previous: Track[]): boolean {
  if (next.length !== previous.length) return false;
  for (let i = 0; i < next.length; i++) if (next[i]?.key !== previous[i]?.key) return false;
  for (let i = 0; i < next.length; i++) if (!deepEqual(next[i], previous[i])) return false;
  return true;
}

export function NativePlayerProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState(INITIAL);
  const [ready, setReady] = useState(false);
  const [shuffleMode, setMode] = useState<ShuffleMode>("off");
  const shuffleModeRef = useRef<ShuffleMode>("off");
  const [shuffleBusy, setBusy] = useState(false);
  const [sections, setSections] = useState<ThematicSectionSummary[]>([]);
  const [notificationShuffleRevision, scheduleNotificationShuffle] = useState(0);
  const notificationShuffleRequest = useRef<"shuffle" | "off" | null>(null);
  // Solo el botón de la notificación incrementa shuffleSeq. Los snapshots periódicos con un
  // shuffleEnabled viejo (enviados mientras viaja el comando contrario) NO deben revocar la
  // elección del usuario: antes lo hacían y el modo volvía a Aleatorio reordenando la cola
  // en bucle, con pistas saltando sin llegar a sonar.
  const shuffleSeqRef = useRef(-1);
  // Marcado cuando la app adopta un shuffle que quedó prendido en el servicio (lock
  // screen): hay que convertirlo UNA vez a aleatorio JS (ver efecto pos-ready).
  const adoptedNativeShuffle = useRef(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [autoplay, setAutoplay] = useState(() => localStorage.getItem("onda.autoplay") !== "0");
  const stateRef = useRef(state);
  /** Cola enviada al nativo que aún no confirma (ver `play`). */
  const pendingQueueRef = useRef<symbol | null>(null);
  /** Reloj vivo sin re-render: última posición reportada + cuándo llegó. */
  const livePosRef = useRef({ ms: 0, at: Date.now(), frozen: true });
  /** Última posición PUBLICADA en el estado React (throttle ~1 Hz). */
  const lastPosPublishRef = useRef(0);
  const original = useRef<Track[]>([]);
  const modeToken = useRef(0);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const commandChain = useRef(Promise.resolve());
  const lastPlayed = useRef<string | null>(null);
  const smartContinuationPending = useRef(new Set<string>());
  const warmup = useMemo(() => createPrefetchBatcher((tracks) => Onda.prefetch({ tracks, backend: getBackendUrl() })), []);
  const prefetch = useCallback((track: Track) => { if (getBackendUrl()) warmup.add(track); }, [warmup]);
  const matchWarmup = useMemo(() => createPrefetchBatcher((tracks) => Onda.prefetch({ tracks, backend: getBackendUrl(), matchOnly: true }), 300, 5), []);
  const prefetchMatch = useCallback((track: Track) => {
    // Pistas con videoId ya tienen su coincidencia; no hay búsqueda que adelantar.
    if (getBackendUrl() && !track.videoId) matchWarmup.add(track);
  }, [matchWarmup]);
  const current = state.queue[state.queueIndex] ?? null;
  const currentKey = current?.key ?? "";
  const { likedOf, setLiked } = useLikes([current]);
  const currentLiked = current ? likedOf(current) : false;
  const processedNotificationActions = useRef(new Set<number>());

  const flash = useCallback((message: string) => {
    setNotice(message);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setNotice(null), 4500);
  }, []);
  // El servicio salta solo las canciones que no están en YouTube; aquí se avisa una vez.
  // Un aviso viejo (de antes de abrir la app) no se repite.
  const lastNoticeAt = useRef(0);
  useEffect(() => {
    const at = state.noticeAt ?? 0;
    if (!state.notice || at <= lastNoticeAt.current) return;
    lastNoticeAt.current = at;
    if (Date.now() - at < 15_000) flash(state.notice);
  }, [state.notice, state.noticeAt, flash]);
  const run = useCallback((command: () => Promise<unknown>): Promise<void> => {
    const next = commandChain.current.catch(() => undefined).then(command).then(() => undefined);
    commandChain.current = next;
    void next.catch((error: unknown) => flash(error instanceof Error ? error.message : "No se pudo controlar el audio nativo."));
    return next;
  }, [flash]);
  const receive = useCallback((patch: Partial<NativePlayerState>) => {
    const previous = stateRef.current;
    // Mientras el nativo procesa una cola nueva, sus avisos periódicos aún traen la canción
    // anterior: no deben deshacer la que la pantalla ya muestra.
    if (pendingQueueRef.current && (patch.queue !== undefined || patch.queueIndex !== undefined || patch.contextId !== undefined)) {
      const { queue: _queue, queueIndex: _index, contextId: _context, positionMs: _position, ...rest } = patch;
      void _queue; void _index; void _context; void _position;
      patch = rest;
    }
    // El nativo re-envía la cola completa tras cada cambio de revisión, casi siempre
    // idéntica a la que la interfaz acaba de aplicar de forma optimista. Conservar el
    // array anterior evita re-renderizar todas las listas de la cola por un eco.
    if (patch.queue && patch.queue !== previous.queue && sameQueue(patch.queue, previous.queue)) {
      patch = { ...patch, queue: previous.queue };
    }
    const snapshot: NativePlayerState = { ...previous, ...patch };
    stateRef.current = snapshot;
    // Reloj vivo (usePlayerClock): siempre al día, sin re-render global.
    livePosRef.current = { ms: snapshot.positionMs, at: Date.now(), frozen: snapshot.paused || snapshot.buffering };
    // Los snapshots periódicos (cada 500 ms) solo mueven el reloj: publicarlos
    // todos re-renderizaba la app entera dos veces por segundo (lag). El
    // estado React solo cambia si hay novedades reales o ~1 s de reloj.
    const changedBeyondClock = (Object.keys(patch) as (keyof NativePlayerState)[])
      .some((key) => key !== "positionMs" && !Object.is(snapshot[key], previous[key]));
    if (changedBeyondClock || Math.abs(snapshot.positionMs - lastPosPublishRef.current) >= 900) {
      lastPosPublishRef.current = snapshot.positionMs;
      setState(snapshot);
    }
    if (typeof patch.shuffleSeq === "number" && patch.shuffleSeq !== shuffleSeqRef.current) {
      const firstSeen = shuffleSeqRef.current < 0;
      shuffleSeqRef.current = patch.shuffleSeq;
      if (firstSeen) {
        // Adoptar el estado real sin tocar la cola: si el servicio seguía vivo con el
        // aleatorio encendido, que la interfaz al menos muestre el modo correcto.
        if (snapshot.shuffleEnabled && shuffleModeRef.current !== "shuffle") {
          shuffleModeRef.current = "shuffle";
          setMode("shuffle");
          adoptedNativeShuffle.current = true;
        }
      } else {
        // El aleatorio se alternó FUERA de la app (botón de la notificación): reflejarlo.
        const requestedMode: ShuffleMode = snapshot.shuffleEnabled ? "shuffle" : "off";
        if (shuffleModeRef.current !== requestedMode) {
          notificationShuffleRequest.current = requestedMode;
          scheduleNotificationShuffle((revision) => revision + 1);
        }
      }
    }
    const track = snapshot.queue[snapshot.queueIndex];
    if (track && !snapshot.paused && lastPlayed.current !== track.key && !isUntrackedPlaybackContext(snapshot.contextId)) {
      lastPlayed.current = track.key;
      recordTrackPlay(track, snapshot.contextId);
    }
  }, []);

  const fetchRadio = useCallback(async (seed: Track): Promise<Track[]> => {
    const youtubeMode = getYouTubeMode();
    const radioFor = async (spotifyId: string): Promise<Track[]> => {
      try {
        const response = await sp<{ tracks?: SpTrack[] }>(`track-radio/${encodeURIComponent(spotifyId)}`);
        return response?.tracks?.filter((track) => track?.id).map((track) => toTrack(track)) ?? [];
      } catch {
        return [];
      }
    };
    const spotify = async (): Promise<Track[]> => {
      const first = seed.spotifyId ? await radioFor(seed.spotifyId) : [];
      if (first.length) return first;
      // Sin radio para esta canción: probar con las anteriores de la cola.
      for (const fallback of fallbackSeeds(stateRef.current.queue, seed)) {
        const tracks = await radioFor(fallback.spotifyId!);
        if (tracks.length) return tracks;
      }
      return [];
    };
    // YouTube solo con el Modo YouTube encendido: con él apagado todo lo
    // recomendado es de Spotify y se puede guardar en la biblioteca.
    const youtube = async (): Promise<Track[]> => {
      if (!youtubeMode) return [];
      try {
        const params = new URLSearchParams({ t: seed.title, a: seed.artists[0]?.name || "", al: seed.album?.name || "", d: String(seed.durationMs) });
        const resolved = seed.videoId
          ? { videoId: seed.videoId }
          : await (await apiFetch(`/api/yt/resolve?${params}`)).json() as { videoId?: string };
        if (resolved.videoId) {
          const response = await apiFetch(`/api/yt/radio?v=${encodeURIComponent(resolved.videoId)}`);
          if (response.ok) {
            const tracks = ((await response.json()) as { tracks?: Track[] }).tracks ?? [];
            if (tracks.length) return tracks;
          }
        }
      } catch { /* resolver desde el teléfono a continuación */ }
      try { return (await Onda.getRadio({ track: seed, backend: getBackendUrl() })).tracks; }
      catch { return []; }
    };
    const [spotifyTracks, youtubeTracks] = await Promise.all([spotify(), youtube()]);
    if (youtubeMode && isYouTubeOnlyTrack(seed)) return mergeRadioSources([], youtubeTracks, true);
    return mergeRadioSources(spotifyTracks, youtubeTracks, youtubeMode);
  }, []);

  // El autoplay del servicio (también en segundo plano) solo usa YouTube con el modo encendido.
  const youtubeMode = useYouTubeMode();
  useEffect(() => {
    // Plugin anterior (o simulado) sin el método: el autoplay nativo queda en solo Spotify.
    if (ready) void Promise.resolve().then(() => Onda.setYouTubeMode({ enabled: youtubeMode })).catch(() => undefined);
  }, [ready, youtubeMode]);
  // Ahorro de datos: el resolvedor nativo baja el bitrate según la red.
  const dataSaver = useDataSaver();
  useEffect(() => {
    if (ready) void Promise.resolve().then(() => Onda.setDataSaver({ mode: dataSaver })).catch(() => undefined);
  }, [ready, dataSaver]);

  /** Radio de la sección Videos: videos similares al que suena (mix RD de YouTube). */
  const fetchVideoRadio = useCallback(async (seed: Track): Promise<Track[]> => {
    if (!seed.videoId) return [];
    // Primero el dispositivo (funciona aunque el backend aún no conozca kind=videos).
    try {
      const native = (await Onda.getVideoRadio({ videoId: seed.videoId })).tracks ?? [];
      if (native.length) return native.map((track) => ({ ...track, source: "youtube" as const }));
    } catch { /* probar con el backend */ }
    try {
      const response = await apiFetch(`/api/yt/radio?v=${encodeURIComponent(seed.videoId)}&kind=videos`);
      if (response.ok) {
        const tracks = ((await response.json()) as { tracks?: Track[] }).tracks ?? [];
        return tracks.filter((track) => track.videoId && track.source === "youtube");
      }
    } catch { /* sin radio disponible */ }
    return [];
  }, []);

  useEffect(() => {
    let disposed = false;
    const listener = Onda.addListener("playerState", (snapshot) => { if (!disposed) receive(snapshot); });
    const resume = App.addListener("appStateChange", ({ isActive }) => {
      if (isActive) void Onda.getState().then((snapshot) => { if (!disposed) receive(snapshot); }).catch(() => undefined);
    });
    void Onda.getState().then((snapshot) => {
      if (disposed) return;
      receive(snapshot);
      original.current = stripTransientTrackFlags(snapshot.queue);
      setReady(true);
      void Onda.control({ action: "autoplay", value: localStorage.getItem("onda.autoplay") !== "0" ? 1 : 0 });
      syncNativeEqualizer();
      // Carácter del sonido: el servicio lo guarda, pero la app es la fuente de verdad.
      void Promise.resolve().then(() => Onda.setToneShaping(getToneShaping())).catch(() => undefined);
      // Playlists con Mix: el servicio aplica sus transiciones al reproducirlas.
      registerMixConfigSink((config) => { void Onda.setMixConfig({ config }).catch(() => undefined); });
      // Ocultas y pospuestas: el servicio las salta también en segundo plano.
      registerListeningControlsSink((controls) => { void Onda.setListeningControls({ controls }).catch(() => undefined); });
      void syncNativeSpatial8D();
      void syncNativeReverb();
      void syncNativeCreativeFx();
    }).catch((error: unknown) => flash(error instanceof Error ? error.message : "No se pudo iniciar Media3."));
    return () => {
      disposed = true;
      void listener.then((handle) => handle.remove());
      void resume.then((handle) => handle.remove());
      if (flashTimer.current) clearTimeout(flashTimer.current);
      warmup.cancel();
      matchWarmup.cancel();
      // No detener el servicio al desmontar React: los controles de bloqueo siguen funcionando.
    };
  }, [receive, flash, warmup, matchWarmup]);

  const updateQueue = useCallback((tracks: Track[], index: number, contextId = stateRef.current.contextId) => {
    const safeIndex = Math.max(0, Math.min(tracks.length - 1, index));
    // Reflejar arrastres consecutivos antes de recibir el siguiente tick nativo.
    receive({ queue: tracks, queueIndex: safeIndex, contextId });
    // Media3 mueve elementos sin recargar la canción que está sonando.
    void run(() => Onda.updateQueue({ tracks, index: safeIndex, contextId }));
  }, [run, receive]);

  const queueSmartContinuation = useCallback(async (seed: Track, searchContextId: string) => {
    const requestKey = `${searchContextId}::${seed.key}`;
    if (smartContinuationPending.current.has(requestKey)) return;
    smartContinuationPending.current.add(requestKey);
    try {
      const recommendations = await buildSmartContinuationTracks(seed, fetchRadio);
      const nativeState = await Onda.getState().catch(() => null);
      if (nativeState) receive(nativeState);
      const snapshot = stateRef.current;
      if (snapshot.contextId !== searchContextId || snapshot.queue[snapshot.queueIndex]?.key !== seed.key) return;

      const seen = new Set<string>([seed.key]);
      const unique = recommendations.filter((track) => {
        if (!track.key || seen.has(track.key)) return false;
        seen.add(track.key);
        return true;
      });
      updateQueue([seed, ...unique], 0, unique.length ? `smart:${seed.key}` : `radio:${seed.key}`);
    } catch {
      const snapshot = stateRef.current;
      if (snapshot.contextId === searchContextId && snapshot.queue[snapshot.queueIndex]?.key === seed.key) {
        updateQueue([seed], 0, `radio:${seed.key}`);
      }
    } finally {
      smartContinuationPending.current.delete(requestKey);
    }
  }, [fetchRadio, receive, updateQueue]);

  /** Al reproducir un video, la cola se llena con videos similares (no con la búsqueda). */
  const queueVideoRadio = useCallback(async (seed: Track, searchContextId: string) => {
    const requestKey = `${searchContextId}::${seed.key}`;
    if (smartContinuationPending.current.has(requestKey)) return;
    smartContinuationPending.current.add(requestKey);
    try {
      const similar = await fetchVideoRadio(seed);
      const nativeState = await Onda.getState().catch(() => null);
      if (nativeState) receive(nativeState);
      const snapshot = stateRef.current;
      if (snapshot.contextId !== searchContextId || snapshot.queue[snapshot.queueIndex]?.key !== seed.key) return;
      if (!similar.length) return; // conservar el video solo; la radio nativa reintenta al final
      const seen = new Set<string>([seed.key, ...(seed.videoId ? [`v:${seed.videoId}`] : [])]);
      const unique = similar.filter((track) => {
        const videoKey = track.videoId ? `v:${track.videoId}` : track.key;
        if (!track.key || seen.has(track.key) || seen.has(videoKey)) return false;
        seen.add(track.key);
        seen.add(videoKey);
        return true;
      });
      if (!unique.length) return;
      updateQueue([seed, ...unique], 0, `videoradio:${seed.key}`);
    } finally {
      smartContinuationPending.current.delete(requestKey);
    }
  }, [fetchVideoRadio, receive, updateQueue]);

  const setShuffleModeRef = useRef<(mode: ShuffleMode, seed?: Track[], context?: string | null, start?: boolean, startIndex?: number) => Promise<void>>(async () => undefined);
  const play = useCallback((tracks: Track[], index = 0, contextId: string | null = null, preserveOriginal = false) => {
    if (!tracks.length) return;
    const safeIndex = Math.max(0, Math.min(tracks.length - 1, index));
    const selected = tracks[safeIndex];
    const isSearch = Boolean(contextId?.startsWith("search:"));
    // Videos: reproducir el elegido y encolar videos similares, no la búsqueda.
    const isVideoSearch = Boolean(contextId?.startsWith("youtube-search:") && isVideoRadioContext(contextId));
    // Una búsqueda identifica la canción elegida, no es una cola de homónimos.
    // Con un aleatorio activo, una lista nueva entra con ese modo aplicado
    // (empezando por la canción elegida), igual que en la web. Antes sonaba
    // en orden normal con el botón de aleatorio encendido.
    const mode = shuffleModeRef.current;
    const prebuilt = tracks.some((track) => track.isRecommended || track.themeTag);
    if (!preserveOriginal && mode !== "off" && !isSearch && !isVideoSearch && !prebuilt && tracks.length > 1) {
      void setShuffleModeRef.current(mode, tracks, contextId, true, safeIndex);
      return;
    }
    const nextQueue = isSearch || isVideoSearch ? [selected] : tracks;
    const nextIndex = isSearch || isVideoSearch ? 0 : safeIndex;
    // La base se guarda siempre limpia: tocar una canción con el Modo
    // Temática activo siembra la lista transformada; las etiquetas no son
    // parte del orden original y reinfectaban la cola en cada restauración.
    if (!preserveOriginal) original.current = stripTransientTrackFlags(nextQueue);
    // La canción elegida aparece al instante (antes esperaba ~0,5 s a que el nativo
    // procesara la cola entera y la devolviera).
    receive({ queue: nextQueue, queueIndex: nextIndex, contextId, positionMs: 0, durationMs: 0, paused: false, playing: false, buffering: true, error: null });
    const token = Symbol("setQueue");
    pendingQueueRef.current = token;
    const release = () => { if (pendingQueueRef.current === token) pendingQueueRef.current = null; };
    void run(() => Onda.setQueue({ tracks: nextQueue, index: nextIndex, play: true, backend: getBackendUrl(), contextId }).finally(release))
      .then(() => {
        if (!contextId) return undefined;
        if (isSearch) return queueSmartContinuation(selected, contextId);
        if (isVideoSearch) return queueVideoRadio(selected, contextId);
        return undefined;
      })
      .catch(() => undefined);
  }, [run, receive, queueSmartContinuation, queueVideoRadio]);

  useEffect(() => {
    if (!ready) return;
    const contextId = state.contextId;
    const seed = state.queue[state.queueIndex];
    if (contextId?.startsWith("search:") && seed) void queueSmartContinuation(seed, contextId);
  }, [ready, state.contextId, state.queue, state.queueIndex, queueSmartContinuation]);

  const setShuffleMode = useCallback(async (mode: ShuffleMode, seed?: Track[], context?: string | null, start = false, startIndex?: number) => {
    const token = ++modeToken.current;
    notificationShuffleRequest.current = null;
    adoptedNativeShuffle.current = false; // cualquier decisión explícita cancela la adopción pendiente
    const snapshot = stateRef.current;
    const current = snapshot.queue[snapshot.queueIndex];
    const base = seed?.length ? seed : original.current.length ? original.current : snapshot.queue;
    if (!base.length) return;
    const contextId = context === undefined ? snapshot.contextId : context;
    const previousMode = shuffleModeRef.current;
    shuffleModeRef.current = mode;
    setMode(mode);
    setSections([]);
    setBusy(mode === "smart" || mode === "fullrandom");
    try {
      let queue = base;
      let index = Math.max(0, base.findIndex((track) => track.key === current?.key));
      // Canción elegida al abrir una lista nueva con el aleatorio activo.
      const chosen = start && startIndex !== undefined ? base[startIndex] : undefined;
      const keep = chosen ? startIndex : start ? undefined : index;
      if (mode === "off") {
        // Al volver al orden original ninguna marca transitoria puede sobrevivir:
        // sin esta limpieza un themeTag heredado dejaba divisores temáticos y
        // brillos dibujados sobre la cola restaurada (igual que cleanBase web).
        queue = stripTransientTrackFlags(base);
      }
      if (mode === "shuffle") { queue = trueShuffle(base, keep); index = 0; }
      if (mode === "thematic") {
        const themed = organizeByThemes(base);
        queue = themed.tracks;
        setSections(themed.sections);
        const anchor = chosen ?? current;
        index = Math.max(0, queue.findIndex((track) => track.key === anchor?.key));
      }
      if (mode === "smart") {
        const recommendations = await fetchSmartRecommendations(base, Math.max(10, Math.ceil(base.length / 2))).catch(() => []);
        if (token !== modeToken.current) return;
        queue = buildSmartShuffleQueue(base, recommendations, keep);
        index = 0;
        if (!recommendations.length) flash("Aleatorio activo; no hay recomendaciones disponibles ahora.");
      }
      if (mode === "fullrandom" && chosen) {
        // Full Random con una lista nueva: se baraja la lista elegida y el
        // modo se conserva para que el final siga trayendo descubrimientos.
        queue = trueShuffle(base, keep);
        index = 0;
      } else if (mode === "fullrandom") {
        queue = await fetchFullRandomTracks(new Set(snapshot.queue.map((track) => track.key)), 24);
        if (token !== modeToken.current) return;
        if (!queue.length) throw new Error("No hay canciones aleatorias disponibles ahora.");
        if (!start && current) queue = [current, ...queue];
        index = 0;
      }
      if (!queue.length) throw new Error("No hay canciones para este modo.");
      // La cola JS ya viene permutada por trueShuffle/smart/thematic: si además se
      // enciende el aleatorio de ExoPlayer, el motor salta a índices arbitrarios y la
      // cola VISIBLE parece reordenarse en cada canción. El puente nativo siempre va
      // a 0; el botón de la notificación usa su propio camino (shuffleSeq).
      void run(() => Onda.control({ action: "shuffle", value: 0 }));
      if (seed?.length || !original.current.length) original.current = stripTransientTrackFlags(base);
      if (start || !current) play(queue, mode === "off" || (mode === "thematic" && chosen) ? index : 0, contextId, true);
      else updateQueue(queue, index, contextId);
    } catch (error) {
      if (token === modeToken.current) {
        shuffleModeRef.current = previousMode;
        setMode(previousMode);
        void run(() => Onda.control({ action: "shuffle", value: 0 }));
        flash(error instanceof Error ? error.message : "No se pudo cambiar el modo.");
      }
    } finally { if (token === modeToken.current) setBusy(false); }
  }, [play, updateQueue, flash, run]);
  setShuffleModeRef.current = setShuffleMode;

  useEffect(() => {
    if (!ready || !adoptedNativeShuffle.current) return;
    adoptedNativeShuffle.current = false;
    void setShuffleMode("shuffle");
  }, [ready, setShuffleMode]);

  useEffect(() => {
    const requestedMode = notificationShuffleRequest.current;
    notificationShuffleRequest.current = null;
    if (requestedMode && shuffleModeRef.current !== requestedMode) void setShuffleMode(requestedMode);
  }, [notificationShuffleRevision, setShuffleMode]);

  const startRadio = useCallback(async () => {
    const snapshot = stateRef.current;
    const seed = snapshot.queue[snapshot.queueIndex];
    if (!seed) return;
    flash("Creando radio de canción…");
    const tracks = await fetchRadio(seed);
    if (stateRef.current.queue[stateRef.current.queueIndex]?.key !== seed.key) return;
    if (!tracks.length) { flash("No se pudo crear la radio. Inténtalo más tarde."); return; }
    const keys = new Set(snapshot.queue.slice(0, snapshot.queueIndex + 1).map((track) => track.key));
    const additions = tracks.filter((track) => !keys.has(track.key));
    updateQueue(
      [...snapshot.queue.slice(0, snapshot.queueIndex + 1), ...additions],
      snapshot.queueIndex,
      `radio:${seed.key}`,
    );
    flash("Radio añadida a la cola.");
  }, [fetchRadio, updateQueue, flash]);
  const control = useCallback((action: Parameters<OndaPlugin["control"]>[0]["action"], value?: number, key?: string) => {
    void run(() => Onda.control({ action, value, key }));
  }, [run]);

  useEffect(() => {
    if (!ready || !currentKey) return;
    control("setLiked", currentLiked ? 1 : 0, currentKey);
  }, [ready, currentKey, currentLiked, control]);

  const processNotificationActions = useCallback(async (actions: NativeNotificationAction[]) => {
    for (const action of actions) {
      if (!action || !Number.isFinite(action.id) || processedNotificationActions.current.has(action.id)) continue;
      processedNotificationActions.current.add(action.id);
      try {
        if (action.action === "like" && action.track?.key) await setLiked(action.track, action.liked);
        await Onda.ackNotificationAction({ id: action.id });
      } catch {
        // Mantener la acción durable para reintentarla al siguiente evento/reanudación.
        processedNotificationActions.current.delete(action.id);
      }
    }
  }, [setLiked]);

  useEffect(() => {
    let disposed = false;
    const consume = (actions: NativeNotificationAction[]) => {
      if (!disposed) void processNotificationActions(actions).catch(() => undefined);
    };
    const listener = Onda.addListener("notificationActionsChanged", ({ actions }) => consume(actions));
    void Onda.getPendingNotificationActions().then(({ actions }) => consume(actions)).catch(() => undefined);
    return () => {
      disposed = true;
      void listener.then((handle) => handle.remove());
    };
  }, [processNotificationActions]);

  /** Posición exacta al instante: extrapola desde el último snapshot. */
  const getPositionMs = useCallback(() => {
    const { ms, at, frozen } = livePosRef.current;
    return Math.max(0, frozen ? ms : ms + (Date.now() - at));
  }, []);

  const removeTracksFromQueue = useCallback((keys: readonly string[]): Promise<number> => {
    const snapshot = stateRef.current;
    const gone = new Set(keys);
    const result = removeKeysFromQueue(snapshot.queue, snapshot.queueIndex, gone, snapshot.repeatMode === 1);
    if (!result.removed) return Promise.resolve(0);
    // Al apagar el aleatorio tampoco deben volver.
    original.current = original.current.filter((track) => !gone.has(track.key));
    // Las órdenes al nativo van en fila: cuando se cumple la última, ya las soltó.
    const settled = () => commandChain.current.catch(() => undefined).then(() => result.removed);
    if (!result.currentRemoved) {
      // La que suena sigue: Media3 la conserva sin cortar el audio.
      updateQueue(result.queue, result.index);
      return settled();
    }
    // Como al elegir una canción: la pantalla cambia ya y los avisos del nativo
    // que aún traen la cola vieja no la deshacen mientras procesa la nueva.
    const play = !snapshot.paused && !result.ended && result.queue.length > 0;
    receive({ queue: result.queue, queueIndex: result.index, positionMs: 0, durationMs: 0, paused: !play, playing: false, buffering: play, error: null });
    const token = Symbol("removeTracks");
    pendingQueueRef.current = token;
    const release = () => { if (pendingQueueRef.current === token) pendingQueueRef.current = null; };
    // Si no queda nada, la cola se vacía; si no, sigue con la próxima (en pausa si
    // estaba en pausa o si ya no queda nada por delante).
    void run(() => (result.queue.length
      ? Onda.setQueue({ tracks: result.queue, index: result.index, play, backend: getBackendUrl(), contextId: snapshot.contextId })
      : Onda.control({ action: "clearQueue" })).finally(release));
    return settled();
  }, [receive, run, updateQueue]);

  const controlsValue = useMemo<Omit<PlayerApi, "positionMs">>(() => ({
    ready,
    queue: state.queue,
    queueIndex: state.queueIndex,
    paused: state.paused,
    buffering: state.buffering,
    durationMs: state.durationMs,
    volume: state.volume,
    repeatMode: state.repeatMode,
    sleepAt: state.sleepAt,
    crossfadeSec: state.crossfadeSec,
    crossfading: state.crossfading,
    playbackSpeed: state.playbackSpeed,
    pitchSemitones: state.pitchSemitones,
    mixing: state.mixing,
    mixIncoming: state.mixLive && (state.mixIncomingIndex ?? -1) >= 0
      ? state.queue[state.mixIncomingIndex ?? -1] ?? null
      : null,
    contextId: state.contextId,
    manualPlaybackRequired: false,
    playbackError: state.error,
    playbackErrorCode: state.errorCode ?? null,
    getPositionMs,
    current: state.queue[state.queueIndex] || null,
    engineNow: "native",
    notice,
    shuffle: shuffleMode !== "off", shuffleMode, shuffleBusy, thematicSections: sections, autoplay,
    play, syncQueue: (tracks, index, contextId) => { original.current = tracks; updateQueue(tracks, index, contextId); }, prefetch, prefetchMatch,
    playAt: (index) => { if (state.queue[index]) void run(() => Onda.setQueue({ tracks: state.queue, index, play: true, backend: getBackendUrl(), contextId: state.contextId })); },
    toggle: () => {
      const snapshot = stateRef.current;
      // Media3 may still have playWhenReady=true after audio focus/output stalls.
      // In that state the UI says «playing», but toggling once should recover
      // audio instead of forcing the user through pause → play.
      if (!snapshot.paused && !snapshot.buffering && snapshot.playing === false) {
        control("play");
        return;
      }
      control(snapshot.paused ? "play" : "pause");
    },
    setPlaybackPaused: (shouldPause) => {
      if (stateRef.current.paused === shouldPause) return;
      control(shouldPause ? "pause" : "play");
    },
    next: () => {
      const snapshot = stateRef.current;
      const track = snapshot.queue[snapshot.queueIndex];
      if (track && snapshot.positionMs > 1000 && snapshot.positionMs < 12000 && !isUntrackedPlaybackContext(snapshot.contextId)) recordEarlySkip(track);
      control("next");
    },
    previous: () => control("previous"),
    seek: (ms) => {
      const target = Math.max(0, ms);
      // Optimista: el reloj vivo salta ya; el snapshot nativo confirmará.
      livePosRef.current = { ms: target, at: Date.now(), frozen: stateRef.current.paused || stateRef.current.buffering };
      control("seek", target);
    },
    setVolume: (volume) => control("volume", Math.max(0, Math.min(1, volume))),
    setTransientGain: (gain) => {
      const bounded = Number.isFinite(gain) ? Math.max(0, Math.min(1, gain)) : 1;
      // Temporary fades must not overwrite the user's persisted volume slider.
      void Onda.setTransientGain({ gain: bounded }).catch(() => undefined);
    },
    cycleRepeat: () => control("repeat", (stateRef.current.repeatMode + 1) % 3),
    setSleepTimer: (minutes) => {
      if (minutes === -1) { control("sleep", -1); flash("Pausará al terminar la canción actual."); return; }
      control("sleep", minutes ? Date.now() + minutes * 60_000 : 0);
      if (minutes) flash(`Pausa automática en ${minutes} min, con fundido, incluso con pantalla apagada.`);
    },
    setCrossfade: (seconds) => control("crossfade", Math.max(0, Math.min(12, seconds))),
    setPlaybackTuning: (speed, pitchSemitones) => {
      void run(() => Onda.setPlaybackParameters({
        speed: Math.max(0.5, Math.min(2, speed)),
        pitchSemitones: Math.max(-12, Math.min(12, pitchSemitones)),
      }));
    },
    setSyncRate: (rate) => {
      const nudge = Number.isFinite(rate) ? Math.max(0.96, Math.min(1.04, rate)) : 1;
      void Onda.setJamTuning({ nudge }).catch(() => undefined);
    },
    setAutoplay: (enabled) => {
      setAutoplay(enabled);
      localStorage.setItem("onda.autoplay", enabled ? "1" : "0");
      control("autoplay", enabled ? 1 : 0);
    },
    setShuffle: (enabled) => { void setShuffleMode(enabled ? "shuffle" : "off"); },
    setShuffleMode,
    cycleShuffleMode: () => setShuffleMode(MODES[(MODES.indexOf(shuffleModeRef.current) + 1) % MODES.length]),
    addToQueue: (track) => {
      if (jamQueueBridge()?.add(track)) return;
      const snapshot = stateRef.current;
      const queue = [...snapshot.queue];
      queue.splice(snapshot.queueIndex + 1, 0, track);
      updateQueue(queue, snapshot.queueIndex);
      flash(`«${track.title}» se reproducirá a continuación`);
    },
    addTracksToQueue: (tracks) => {
      if (tracks.length === 0) return;
      const snapshot = stateRef.current;
      const queue = [...snapshot.queue];
      const insertAt = Math.max(0, Math.min(queue.length, snapshot.queueIndex + 1));
      queue.splice(insertAt, 0, ...tracks);
      updateQueue(queue, snapshot.queueIndex);
      flash(`Agregué ${tracks.length} canciones a continuación`);
    },
    removeFromQueue: (index) => {
      const snapshot = stateRef.current;
      if (index <= snapshot.queueIndex || index >= snapshot.queue.length) return;
      if (jamQueueBridge()?.remove(snapshot.queue[index])) return;
      const removed = snapshot.queue[index];
      const queue = snapshot.queue.filter((_, i) => i !== index);
      updateQueue(queue, snapshot.queueIndex);
      flash(`«${removed.title}» se quitó de la cola.`);
    },
    removeTracksFromQueue,
    clearUpcoming: () => {
      const snapshot = stateRef.current;
      if (snapshot.queue.length <= snapshot.queueIndex + 1) return;
      updateQueue(snapshot.queue.slice(0, snapshot.queueIndex + 1), snapshot.queueIndex);
      flash("Se limpió lo que seguía en la cola.");
    },
    moveInQueue: (from, to) => {
      const snapshot = stateRef.current;
      if (from === to || from < 0 || to < 0 || from >= snapshot.queue.length || to >= snapshot.queue.length) return;
      const queue = [...snapshot.queue];
      const [track] = queue.splice(from, 1);
      queue.splice(to, 0, track);
      const index = from === snapshot.queueIndex ? to : from < snapshot.queueIndex && to >= snapshot.queueIndex ? snapshot.queueIndex - 1 : from > snapshot.queueIndex && to <= snapshot.queueIndex ? snapshot.queueIndex + 1 : snapshot.queueIndex;
      updateQueue(queue, index);
    },
    dedupeQueue: () => {
      const snapshot = stateRef.current;
      const queue = snapshot.queue.slice(0, snapshot.queueIndex + 1);
      const keys = new Set(queue.map((track) => track.key));
      for (const track of snapshot.queue.slice(snapshot.queueIndex + 1)) if (!keys.has(track.key)) { keys.add(track.key); queue.push(track); }
      updateQueue(queue, snapshot.queueIndex);
      flash("Duplicados de la cola eliminados.");
    },
    saveOfflineCurrent: async () => {
      const track = stateRef.current.queue[stateRef.current.queueIndex];
      if (!track) return;
      try { const count = await queueDownloads([track]); flash(count ? "Descarga añadida. Consulta Descargas." : "Ya está descargada o en la cola."); }
      catch (error) { flash(error instanceof Error ? error.message : "No se pudo descargar."); }
    },
    removeOfflineCurrent: async () => {
      const track = stateRef.current.queue[stateRef.current.queueIndex];
      if (!track) return;
      // Primero sale de la cola (pasa a la siguiente) y luego se borra el archivo.
      await removeTracksFromQueue([track.key]);
      await removeTrackOffline(track.key);
      flash("Descarga eliminada de este dispositivo y de la cola.");
    },
    retryCurrent: async () => { control("retry"); },
    startRadio: async () => { try { await startRadio(); } catch { flash("No pudimos conectar con el servicio de radio."); } },
    flash,
    // La sesión del shell se restaura sola vía snapshot nativo; el botón "continuar" es solo web.
    restoredSession: null, resumeRestored: () => {},
  }), [
    ready,
    getPositionMs,
    state.queue,
    state.queueIndex,
    state.paused,
    state.buffering,
    state.durationMs,
    state.volume,
    state.repeatMode,
    state.sleepAt,
    state.crossfadeSec,
    state.crossfading,
    state.playbackSpeed,
    state.pitchSemitones,
    state.mixing,
    state.mixLive,
    state.mixIncomingIndex,
    state.contextId,
    state.error,
    state.errorCode,
    notice,
    shuffleMode,
    shuffleBusy,
    sections,
    autoplay,
    play,
    prefetch,
    prefetchMatch,
    run,
    control,
    setShuffleMode,
    updateQueue,
    removeTracksFromQueue,
    startRadio,
    flash,
  ]);
  const value = useMemo<PlayerApi>(() => ({ ...controlsValue, positionMs: state.positionMs }), [controlsValue, state.positionMs]);

  return (
    <PlayerContext.Provider value={value}>
      <PlayerControlsContext.Provider value={controlsValue}>{children}</PlayerControlsContext.Provider>
    </PlayerContext.Provider>
  );
}
