"use client";

import { useDismiss } from "@/hooks/useDismiss";
import { isAndroid, Onda } from "@/lib/native";
import { App } from "@capacitor/app";
import { Share } from "@capacitor/share";
import { shareToFriend } from "@/lib/social-client";
import { createPortal } from "react-dom";
import type { PluginListenerHandle } from "@capacitor/core";
import { apiFetch, getBackendUrl } from "@/lib/backend";
import {
  JAM_BACKGROUND_SYNC_INTERVAL_MS,
  JAM_VISIBLE_SYNC_INTERVAL_MS,
  JAM_LATENCY_MAX_MS,
  JAM_LATENCY_MIN_MS,
  JAM_LATENCY_STEP_MS,
  JAM_SYNCED_MS,
  clampJamLatency,
  createJamClock,
  isJamResumeSettling,
  jamTargetPositionMs,
  loadJamLatency,
  planJamCorrection,
  saveJamLatency,
} from "@/lib/jam-playback-sync";
import { ensureUnrestrictedBackground } from "@/lib/download-background";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import useSWR from "swr";
import { ArrowUp, Check, Copy, Link2, ListMusic, LogOut, MessageCircle, Mic2, Music, Radio, Repeat2, Send, Users, X } from "lucide-react";
import JamDuelPanel from "@/components/lab/JamDuelPanel";
import type { JamDuelLite, JamQueueMode, JamQueueOp } from "@/lib/jam-store";
import { setJamQueueBridge } from "@/lib/jam-queue-bridge";
import { applyJamQueueOps, JAM_QUEUE_MODE_LABELS } from "@/lib/jam-queue-modes";
import { duelCandidates, queueWithNext } from "@/lib/lab/jam-duel";
import { useLabFeature } from "@/lib/lab/flags";
import { usePlayer, usePlayerClock } from "@/hooks/player";
import { useLiveLyric } from "@/lib/live-lyrics";
import { nextTurnRequest, turnStillPending } from "@/lib/jam-turns";
import {
  buildJamAppIntentUri,
  isAndroidBrowser,
  jamAppOpenAlreadyFellBack,
  JAM_APP_OPEN_FALLBACK_PARAM,
} from "@/lib/jam-app-open";
import {
  buildJamInviteUrl,
  getPersistedJamGuestServerSnapshot,
  getPersistedJamGuestSnapshot,
  getPersistedJamHostServerSnapshot,
  getPersistedJamHostSnapshot,
  normalizeJamCode,
  parsePersistedJamGuest,
  parsePersistedJamHost,
  savePersistedJamGuest,
  savePersistedJamHost,
  subscribePersistedJamGuest,
  subscribePersistedJamHost,
} from "@/lib/jam-links";
import { toast } from "@/lib/toast";
import { useOnline } from "@/lib/connectivity";
import { msToTime } from "@/lib/format";
import { toTrack, type SearchResults, type SpUser, type Track } from "@/lib/types";
import { Cover } from "@/components/ui";

type JamRole = "host" | "guest";

interface JamState {
  role: JamRole;
  code: string;
  token: string;
  hostName: string;
}

interface JamPreview {
  hostName: string;
  trackTitle: string;
  trackArtist: string;
  guestCount: number;
  hostOnline?: boolean;
}

interface JamRequestLite {
  id: string;
  title: string;
  artist: string;
  byName: string;
  image: string | null;
  votes: number;
  voted: boolean;
}

interface JamReactionRow {
  id: string;
  emoji: string;
  byName: string;
  at: number;
}
interface JamMessageRow {
  id: string;
  text: string;
  byName: string;
  at: number;
  host?: boolean;
}

/** Letra en vivo para toda la sala: la misma línea para anfitrión e invitados. */
function JamLyricStrip({ onClose }: { onClose: () => void }) {
  const player = usePlayer();
  const position = usePlayerClock(250);
  const lyric = useLiveLyric(player.current, position, player.durationMs);
  if (!player.current) return null;
  return createPortal(
    <div role="status" aria-live="polite" className="jam-lyric-strip pointer-events-auto fixed bottom-[calc(12.5rem+env(safe-area-inset-bottom,0px))] left-1/2 z-[55] w-[min(94vw,34rem)] -translate-x-1/2 rounded-3xl border border-white/10 bg-black/80 px-5 py-3 text-center shadow-2xl backdrop-blur-xl md:bottom-[calc(13.5rem+env(safe-area-inset-bottom,0px))] lg:bottom-36">
      <button type="button" onClick={onClose} aria-label="Ocultar letra del Jam" className="tap absolute right-2 top-2 grid h-6 w-6 place-items-center rounded-full text-white/50 hover:bg-white/10 hover:text-white"><X className="h-3.5 w-3.5" /></button>
      {lyric.status === "ready" ? (
        <>
          <p key={lyric.current ?? ""} className="jam-lyric-strip__now text-lg font-black leading-tight text-white sm:text-xl">{lyric.current}</p>
          {lyric.next && <p className="mt-1 truncate text-xs font-semibold text-white/45">{lyric.next}</p>}
        </>
      ) : (
        <p className="text-sm font-bold text-white/60">{lyric.status === "loading" ? "Buscando la letra…" : lyric.status === "instrumental" ? "♪ Instrumental ♪" : "Letra no disponible"}</p>
      )}
    </div>,
    document.body,
  );
}

/** Chat de la sala: mensajes cortos entre anfitrión e invitados, encima de las barras del Jam. */
function JamChatPanel({ messages, myName, onSend, onClose }: {
  messages: JamMessageRow[];
  myName: string;
  onSend: (text: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const listRef = useRef<HTMLOListElement | null>(null);
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages.length]);
  const submit = async () => {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    const ok = await onSend(text);
    setSending(false);
    if (ok) setDraft("");
  };
  return createPortal(
    <section role="dialog" aria-label="Chat del Jam" className="jam-chat fixed bottom-[calc(12.5rem+env(safe-area-inset-bottom,0px))] left-1/2 z-[60] flex w-[min(94vw,24rem)] -translate-x-1/2 flex-col overflow-hidden rounded-3xl border border-white/10 bg-[#101214]/95 shadow-2xl backdrop-blur-xl md:bottom-[calc(13.5rem+env(safe-area-inset-bottom,0px))] lg:bottom-36">
      <header className="flex items-center gap-2 border-b border-white/10 px-4 py-3">
        <MessageCircle className="h-4 w-4 text-cyan-300" />
        <h2 className="flex-1 text-sm font-extrabold">Chat del Jam</h2>
        <button type="button" onClick={onClose} aria-label="Cerrar chat" className="tap relative grid h-7 w-7 place-items-center rounded-full text-sub hover:bg-white/10 hover:text-white"><X className="h-4 w-4" /></button>
      </header>
      <ol ref={listRef} className="max-h-72 min-h-32 space-y-2 overflow-y-auto px-4 py-3" aria-live="polite">
        {messages.length === 0 && <li className="py-6 text-center text-xs text-sub">Nadie ha escrito todavía. ¡Rompe el hielo!</li>}
        {messages.map((message) => {
          const mine = message.byName === myName;
          return (
            <li key={message.id} className={`flex flex-col ${mine ? "items-end" : "items-start"}`}>
              <span className="mb-0.5 text-[10px] font-bold text-sub">{message.byName}{message.host ? " · anfitrión" : ""}</span>
              <span className={`max-w-[85%] break-words rounded-2xl px-3 py-2 text-sm ${mine ? "rounded-br-md bg-cyan-400 text-black" : message.host ? "rounded-bl-md bg-green/20 text-white" : "rounded-bl-md bg-white/10 text-white"}`}>{message.text}</span>
            </li>
          );
        })}
      </ol>
      <form className="flex items-center gap-2 border-t border-white/10 p-2" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value.slice(0, 140))}
          maxLength={140}
          placeholder="Escribe a la sala…"
          aria-label="Mensaje para el Jam"
          className="min-w-0 flex-1 rounded-full bg-white/10 px-4 py-2.5 text-sm outline-none placeholder:text-sub focus:ring-2 focus:ring-cyan-400/40"
        />
        <button type="submit" disabled={!draft.trim() || sending} aria-label="Enviar mensaje" className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-cyan-400 text-black disabled:opacity-40"><Send className="h-4 w-4" /></button>
      </form>
    </section>,
    document.body,
  );
}

const JAM_REACTIONS = ["🔥", "❤️", "😂", "🎉", "👏", "🤩"] as const;

function sameJamTrack(a: Track | null | undefined, b: Track | null | undefined): boolean {
  return Boolean(a && b && (a.key === b.key || (a.spotifyId != null && a.spotifyId === b.spotifyId)));
}

function getEpochMillis(): number { return Date.now(); }

function getJamStorage(): Storage | null {
  try { return typeof window === "undefined" ? null : window.localStorage; }
  catch { return null; }
}

/** Reloj del servidor, estimado con cada respuesta del Jam (sirve a anfitrión e invitado). */
const jamClock = createJamClock();
/** Hora del servidor a la que corresponde una posición medida ahora (si ya se conoce el reloj). */
const jamPositionAt = () => (jamClock.ready() ? jamClock.now() : undefined);

async function jamPost<T>(payload: Record<string, unknown>): Promise<T> {
  const sentAt = Date.now();
  const res = await apiFetch("/api/jam", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const receivedAt = Date.now();
  const data = await res.json() as T & { error?: string; serverTime?: number };
  jamClock.add(sentAt, receivedAt, data.serverTime);
  if (!res.ok && data.error) throw new Error(data.error);
  return data;
}

/**
 * Escucha conjunta estilo Spotify Jam: el anfitrión emite su estado cada 2s
 * y los invitados se auto-corrigen (canción/posición/pausa) en cada sondeo.
 * En Android el MediaSessionService mantiene anfitrión e invitados al suspender el WebView.
 * Se entra con código corto o con un enlace compartido de Jam.
 */
export default function JamManager({ me, idleButtonClassName = "inline-flex" }: { me: SpUser; idleButtonClassName?: string }) {
  const player = usePlayer();
  // Enlace compartido `?jam=CODIGO`: abrir el diálogo de unirse directamente.
  const [initialJamCode] = useState(() => {
    if (typeof window === "undefined") return "";
    try {
      return normalizeJamCode(new URLSearchParams(window.location.search).get("jam"));
    } catch {
      return "";
    }
  });
  const persistedHostRaw = useSyncExternalStore(
    subscribePersistedJamHost,
    getPersistedJamHostSnapshot,
    getPersistedJamHostServerSnapshot,
  );
  const persistedGuestRaw = useSyncExternalStore(
    subscribePersistedJamGuest,
    getPersistedJamGuestSnapshot,
    getPersistedJamGuestServerSnapshot,
  );
  const persistedJam = useMemo(() => {
    if (initialJamCode) return null;
    return parsePersistedJamHost(persistedHostRaw) ?? parsePersistedJamGuest(persistedGuestRaw);
  }, [initialJamCode, persistedGuestRaw, persistedHostRaw]);
  const [jamOverride, setJamOverride] = useState<JamState | null | undefined>(undefined);
  const jam = jamOverride === undefined ? persistedJam : jamOverride;
  const setJam = useCallback((next: JamState | null | ((current: JamState | null) => JamState | null)) => {
    setJamOverride((currentOverride) => {
      const current = currentOverride === undefined ? persistedJam : currentOverride;
      return typeof next === "function" ? next(current) : next;
    });
  }, [persistedJam]);
  const [modalOpen, setModalOpen] = useState(initialJamCode.length > 0);
  const [modalTab, setModalTab] = useState<"start" | "join">(initialJamCode ? "join" : "start");
  const [joinCode, setJoinCode] = useState(initialJamCode);
  const [preview, setPreview] = useState<(JamPreview & { code: string }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [guests, setGuests] = useState<{ name: string }[]>([]);
  const [guestCount, setGuestCount] = useState(0);
  const [requests, setRequests] = useState<JamRequestLite[]>([]);
  const [duel, setDuel] = useState<JamDuelLite | null>(null);
  // Duelo de canciones: Laboratorio en ONDA Test y también en la app oficial.
  const labOn = useLabFeature("jam-duel");
  const [votingRequestId, setVotingRequestId] = useState<string | null>(null);
  const [floating, setFloating] = useState<{ key: string; emoji: string; byName: string }[]>([]);
  const [messages, setMessages] = useState<JamMessageRow[]>([]);
  const [chatOpen, setChatOpen] = useState(false);
  const [lyricsOn, setLyricsOn] = useState(false);
  const [turnMode, setTurnMode] = useState(false);
  /** Quién maneja la cola: lo elige el anfitrión y lo ven los invitados. */
  const [queueMode, setQueueModeState] = useState<JamQueueMode>("host");
  const queueModeRef = useRef<JamQueueMode>("host");
  queueModeRef.current = queueMode;
  const servedTurnsRef = useRef<Set<string>>(new Set());
  const pendingTurnKeyRef = useRef<string | null>(null);
  const turnBusyRef = useRef(false);
  const [readMessageId, setReadMessageId] = useState<string | null>(null);
  const knownGuestsRef = useRef<Set<string> | null>(null);
  const [guestView, setGuestView] = useState<{ title: string; artist: string; positionMs: number } | null>(null);
  // Ajuste manual del invitado (auriculares Bluetooth, altavoces lentos…).
  const [latencyMs, setLatencyMs] = useState(() => loadJamLatency(getJamStorage()));
  const latencyRef = useRef(latencyMs);
  const changeLatency = useCallback((next: number) => {
    const value = clampJamLatency(next);
    latencyRef.current = value;
    setLatencyMs(value);
    saveJamLatency(getJamStorage(), value);
    if (isAndroid()) void Onda.setJamTuning({ latencyMs: value }).catch(() => undefined);
  }, []);
  const [hostOffline, setHostOffline] = useState(false);
  const [jamConnectivity, setJamConnectivity] = useState<"connected" | "offline" | "reconnecting">("connected");
  const [guestSyncStatus, setGuestSyncStatus] = useState<"syncing" | "synced" | "offline" | "reconnecting">("syncing");
  const [jamReconnectRequest, setJamReconnectRequest] = useState(0);
  const online = useOnline();
  const [copied, setCopied] = useState(false);
  const [codeCopied, setCodeCopied] = useState(false);
  const initialLinkHandled = useRef(false);
  useDismiss(modalOpen, () => setModalOpen(false), 80);
  useEffect(() => {
    if (!initialJamCode || initialLinkHandled.current) return;
    initialLinkHandled.current = true;
    // Un enlace entrante tiene prioridad sobre cualquier Jam recuperado.
    const previousHost = parsePersistedJamHost(persistedHostRaw);
    if (previousHost) {
      void jamPost({ action: "end", code: previousHost.code, hostToken: previousHost.token }).catch(() => undefined);
      if (isAndroid()) void Onda.stopJamHost({ code: previousHost.code, hostToken: previousHost.token }).catch(() => undefined);
    }
    const previousGuest = parsePersistedJamGuest(persistedGuestRaw);
    if (previousGuest) {
      void jamPost({ action: "leave", code: previousGuest.code, guestToken: previousGuest.token }).catch(() => undefined);
      if (isAndroid()) void Onda.stopJamGuest({ code: previousGuest.code, guestToken: previousGuest.token }).catch(() => undefined);
    }
    savePersistedJamHost(null, getJamStorage());
    savePersistedJamGuest(null, getJamStorage());
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete("jam");
      url.searchParams.delete(JAM_APP_OPEN_FALLBACK_PARAM);
      window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    } catch {
      /* el código ya está en estado; no bloquear el inicio del Jam */
    }
  }, [initialJamCode, persistedGuestRaw, persistedHostRaw]);

  // Invitación abierta en un navegador Android: saltar directamente a la app instalada.
  // El URI intent:// no depende de que Google haya verificado los App Links del dominio,
  // así que funciona aunque assetlinks.json aún no responda en producción ni la firma
  // del APK difiera de la huella publicada. Si la app no está, el fallback devuelve a
  // esta misma página con `noapp=1` y no se vuelve a intentar.
  const [androidBrowser] = useState(() =>
    typeof navigator !== "undefined" && isAndroidBrowser(navigator.userAgent, isAndroid()));
  const [appOpenFellBack] = useState(() =>
    typeof window !== "undefined" && jamAppOpenAlreadyFellBack(window.location.search));
  useEffect(() => {
    if (!androidBrowser || !initialJamCode || appOpenFellBack || typeof window === "undefined") return;
    const uri = buildJamAppIntentUri(initialJamCode, `${window.location.origin}/`);
    if (!uri) return;
    // Breve pausa para que la página pinte algo antes de saltar a la app.
    const timer = window.setTimeout(() => {
      window.location.href = uri;
    }, 700);
    return () => window.clearTimeout(timer);
  }, [androidBrowser, initialJamCode, appOpenFellBack]);
  const joinIntentUri = useMemo(() => {
    if (!androidBrowser || typeof window === "undefined") return "";
    return buildJamAppIntentUri(joinCode, `${window.location.origin}/`);
  }, [androidBrowser, joinCode]);

  useEffect(() => {
    const join = (event: Event) => { setJoinCode((event as CustomEvent<string>).detail); setModalTab("join"); setModalOpen(true); };
    // Desde el menú de la canción (barra de reproducción): abrir «Empezar una jam».
    const start = () => { setModalTab("start"); setModalOpen(true); };
    window.addEventListener("onda:join-jam", join);
    window.addEventListener("onda:open-jam", start);
    return () => {
      window.removeEventListener("onda:join-jam", join);
      window.removeEventListener("onda:open-jam", start);
    };
  }, []);

  const playerRef = useRef(player);
  useEffect(() => {
    playerRef.current = player;
  });

  const myName =
    me.display_name && me.display_name !== "Spotify" ? me.display_name.split(" ")[0] : "Invitado";

  const nativeJamRole = jam?.role ?? null;
  const nativeJamCode = jam?.code ?? null;
  const nativeJamToken = jam?.token ?? null;
  useEffect(() => {
    if (!isAndroid() || !nativeJamRole || !nativeJamCode || !nativeJamToken) return;
    let active = true;
    // El Jam vive de latidos en segundo plano: sin exención de batería, Android
    // suspende la red del teléfono y la sala se cae a los ~30 s de silencio.
    void ensureUnrestrictedBackground();
    const options = { code: nativeJamCode, backend: getBackendUrl() };
    const start = nativeJamRole === "host"
      ? Onda.startJamHost({ ...options, hostToken: nativeJamToken })
      : Onda.startJamGuest({ ...options, guestToken: nativeJamToken, name: myName })
        .then(() => Onda.setJamTuning({ latencyMs: latencyRef.current, nudge: 1 }));
    void start.catch(() => {
      if (active) playerRef.current.flash("No se pudo activar la conexión Jam en segundo plano. Mantén ONDA abierta.");
    });
    // No detener al ocultar o desmontar la interfaz: el MediaSessionService es
    // quien mantiene anfitrión e invitados mientras el WebView está pausado.
    return () => { active = false; };
  }, [nativeJamRole, nativeJamCode, nativeJamToken, myName]);

  const seenRxKeysRef = useRef(new Set<string>());
  const rxTimersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const showFloating = useCallback((key: string, emoji: string, byName: string) => {
    setFloating((previous) => [...previous, { key, emoji, byName }].slice(-8));
    const timer = setTimeout(() => {
      setFloating((previous) => previous.filter((reaction) => reaction.key !== key));
      rxTimersRef.current.delete(key);
    }, 3600);
    rxTimersRef.current.set(key, timer);
  }, []);

  const ingestReactions = useCallback((reactions: JamReactionRow[] | undefined, now: number) => {
    for (const reaction of reactions ?? []) {
      if (now - reaction.at >= 15_000) continue;
      const key = `${reaction.id}:${reaction.at}`;
      if (seenRxKeysRef.current.has(key)) continue;
      seenRxKeysRef.current.add(key);
      if (seenRxKeysRef.current.size > 200) {
        seenRxKeysRef.current = new Set([...seenRxKeysRef.current].slice(-100));
      }
      showFloating(key, reaction.emoji, reaction.byName);
    }
  }, [showFloating]);

  const sendMessage = async (text: string): Promise<boolean> => {
    if (!jam) return false;
    try {
      const result = await jamPost<{ ok: boolean; message?: JamMessageRow }>({
        action: "chat",
        code: jam.code,
        ...(jam.role === "host" ? { hostToken: jam.token } : { guestToken: jam.token }),
        text,
      });
      if (!result.ok || !result.message) return false;
      const sent = result.message;
      setMessages((current) => current.some((message) => message.id === sent.id) ? current : [...current, sent].slice(-40));
      setReadMessageId(sent.id);
      return true;
    } catch {
      return false;
    }
  };
  const lastMessageId = messages[messages.length - 1]?.id ?? null;
  const unreadMessages = chatOpen ? 0 : (() => {
    if (!lastMessageId) return 0;
    const readIndex = readMessageId ? messages.findIndex((message) => message.id === readMessageId) : -1;
    return messages.slice(readIndex + 1).filter((message) => message.byName !== myName).length;
  })();
  const chatButton = (
    <button
      type="button"
      onClick={() => { setChatOpen((open) => !open); setReadMessageId(lastMessageId); }}
      aria-label={unreadMessages > 0 ? `Abrir chat del Jam (${unreadMessages} sin leer)` : "Abrir chat del Jam"}
      title="Chat del Jam"
      className="relative inline-flex shrink-0 items-center gap-1 rounded-full bg-white/10 px-2 py-1 text-[11px] font-extrabold text-white hover:bg-white/20"
    >
      <MessageCircle className="h-3.5 w-3.5" />
      {unreadMessages > 0 && <span className="absolute -right-1 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-cyan-400 px-1 text-[9px] font-black text-black">{unreadMessages}</span>}
    </button>
  );

  const lyricsButton = (
    <button
      type="button"
      onClick={() => setLyricsOn((on) => !on)}
      aria-pressed={lyricsOn}
      aria-label={lyricsOn ? "Ocultar letra en vivo" : "Ver letra en vivo"}
      title="Letra en vivo para toda la sala"
      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-1 text-[11px] font-extrabold ${lyricsOn ? "bg-white text-black" : "bg-white/10 text-white hover:bg-white/20"}`}
    >
      <Mic2 className="h-3.5 w-3.5" />
    </button>
  );

  const sendReaction = async (emoji: string, now: number, nonce: string) => {
    if (!jam) return;
    const key = `me:${now}:${nonce}`;
    showFloating(key, emoji, myName);
    try {
      const result = await jamPost<{ ok: boolean; reaction?: JamReactionRow }>({
        action: "react",
        code: jam.code,
        ...(jam.role === "host" ? { hostToken: jam.token } : { guestToken: jam.token }),
        emoji,
      });
      if (result.reaction) {
        seenRxKeysRef.current.add(`${result.reaction.id}:${result.reaction.at}`);
        if (seenRxKeysRef.current.size > 200) {
          seenRxKeysRef.current = new Set([...seenRxKeysRef.current].slice(-100));
        }
      }
    } catch {
      /* reacción efímera: no bloquear la música si la red falla */
    }
  };

  useEffect(() => () => {
    rxTimersRef.current.forEach((timer) => clearTimeout(timer));
    rxTimersRef.current.clear();
  }, []);

  // Vista previa del Jam mientras se escribe el código (etiquetada por código
  // para que las respuestas viejas no se muestren si el usuario sigue escribiendo).
  useEffect(() => {
    const code = joinCode.trim();
    if (code.length < 4 || jam) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      apiFetch(`/api/jam?code=${encodeURIComponent(code)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (!cancelled) setPreview(data?.ok ? { ...(data as JamPreview), code } : null);
        })
        .catch(() => {
          if (!cancelled) setPreview(null);
        });
    }, 400);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [joinCode, jam]);

  const visiblePreview = preview && preview.code === joinCode.trim() && !jam ? preview : null;

  // Latido serializado: no dejar solicitudes de red solapadas y amortiguar en background.
  useEffect(() => {
    if (!jam || jam.role !== "host") return;
    let stop = false;
    let inFlight = false;
    let timer: number | null = null;
    const schedule = () => {
      if (stop) return;
      const interval = !online ? 5_000 : document.hidden ? JAM_BACKGROUND_SYNC_INTERVAL_MS : JAM_VISIBLE_SYNC_INTERVAL_MS;
      timer = window.setTimeout(() => void beat(), interval);
    };
    let resumedAt = 0;
    const beat = async () => {
      if (stop || inFlight) return;
      // Android mantiene el Jam desde MediaSessionService mientras el WebView está oculto.
      if (isAndroid() && document.visibilityState !== "visible") {
        schedule();
        return;
      }
      // Recién vuelto al frente, la interfaz aún muestra el estado de antes de
      // ocultarse: publicarlo haría saltar a los invitados a una canción vieja.
      if (isJamResumeSettling(resumedAt, Date.now())) {
        schedule();
        return;
      }
      if (!online) {
        setJamConnectivity("offline");
        schedule();
        return;
      }
      setJamConnectivity((current) => current === "offline" || current === "reconnecting" ? "reconnecting" : current);
      inFlight = true;
      try {
        const p = playerRef.current;
        const data = await jamPost<{
          ok: boolean;
          reason?: string;
          guests?: { name: string }[];
          requests?: JamRequestLite[];
          reactions?: JamReactionRow[];
          messages?: JamMessageRow[];
          duel?: JamDuelLite | null;
          queueMode?: JamQueueMode;
          queueOps?: JamQueueOp[];
        }>({
          action: "heartbeat",
          takeOps: true,
          code: jam.code,
          hostToken: jam.token,
          track: p.current,
          positionMs: Math.round(p.getPositionMs()),
          positionAt: jamPositionAt(),
          paused: p.paused,
          queue: p.queue.slice(Math.max(0, p.queueIndex - 10), Math.max(0, p.queueIndex - 10) + 60),
          queueIndex: Math.min(10, p.queueIndex),
        });
        if (stop) return;
        if (!data.ok) {
          if (isAndroid()) void Onda.stopJamHost({ code: jam.code, hostToken: jam.token }).catch(() => undefined);
          savePersistedJamHost(null, getJamStorage());
          setJam(null);
          setGuests([]);
          setRequests([]);
          setDuel(null);
          setGuestCount(0);
          setGuestView(null);
          p.flash(data.reason === "host_changed" ? "El Jam cambió de anfitrión." : "El Jam terminó.");
          return;
        }
        setJamConnectivity("connected");
        setGuests(data.guests ?? []);
        // Aviso cuando alguien entra a la sala (no en el primer latido).
        const names = new Set((data.guests ?? []).map((guest) => guest.name));
        if (knownGuestsRef.current) {
          for (const name of names) if (!knownGuestsRef.current.has(name)) p.flash(`${name} se unió al Jam 🎧`);
        }
        knownGuestsRef.current = names;
        setRequests(data.requests ?? []);
        setDuel(data.duel ?? null);
        setMessages(data.messages ?? []);
        if (data.queueMode) setQueueModeState(data.queueMode);
        // Canciones que añadieron o quitaron los invitados: entran a la cola del anfitrión.
        if (data.queueOps?.length) {
          const applied = applyJamQueueOps(p.queue, p.queueIndex, Boolean(p.current), data.queueOps);
          if (applied.changed) {
            if (!p.current && applied.queue.length) p.play(applied.queue, 0, `jam:${jam.code}`);
            else p.syncQueue(applied.queue, applied.queueIndex, p.contextId);
          }
          for (const note of applied.notes) p.flash(note);
        }
        ingestReactions(data.reactions, Date.now());
      } catch {
        setJamConnectivity(online ? "reconnecting" : "offline");
      } finally {
        inFlight = false;
        schedule();
      }
    };
    const resume = () => {
      if (document.visibilityState !== "visible" || stop) return;
      if (timer !== null) window.clearTimeout(timer);
      timer = null;
      if (isAndroid()) resumedAt = Date.now();
      void beat();
    };
    void beat();
    window.addEventListener("focus", resume);
    document.addEventListener("visibilitychange", resume);
    let appStateHandle: PluginListenerHandle | null = null;
    if (isAndroid()) {
      void App.addListener("appStateChange", ({ isActive }) => {
        if (isActive && !stop) resume();
      }).then((handle) => {
        if (stop) void handle.remove();
        else appStateHandle = handle;
      }).catch(() => undefined);
    }
    return () => {
      stop = true;
      if (timer !== null) window.clearTimeout(timer);
      window.removeEventListener("focus", resume);
      document.removeEventListener("visibilitychange", resume);
      if (appStateHandle) void appStateHandle.remove();
    };
  }, [jam, ingestReactions, jamReconnectRequest, online, setJam]);

  // Sondeo serializado: aplicar únicamente cambios reales y no reiniciar el decoder
  // por pequeñas diferencias de reloj/red entre host e invitado.
  useEffect(() => {
    if (!jam || jam.role !== "guest") return;
    let stop = false;
    let inFlight = false;
    let timer: number | null = null;
    let lastHardSeekAt = 0;
    let lastHardSeekTrackKey = "";
    const schedule = () => {
      if (stop) return;
      const interval = !online ? 5_000 : document.hidden ? JAM_BACKGROUND_SYNC_INTERVAL_MS : JAM_VISIBLE_SYNC_INTERVAL_MS;
      timer = window.setTimeout(() => void poll(), interval);
    };
    let syncRate = 1;
    const setRate = (p: ReturnType<typeof usePlayer>, rate: number) => {
      if (Math.abs(rate - syncRate) < 0.0005) return;
      syncRate = rate;
      p.setSyncRate(rate);
    };
    /** Salta si la diferencia es grande; si es pequeña, acelera o frena un poco. */
    const correctPosition = (
      p: ReturnType<typeof usePlayer>,
      targetMs: number,
      trackKey: string,
    ): boolean => {
      if (lastHardSeekTrackKey !== trackKey) {
        lastHardSeekTrackKey = trackKey;
        lastHardSeekAt = 0;
      }
      const now = Date.now();
      const plan = planJamCorrection(p.getPositionMs(), targetMs, p.buffering, p.paused, lastHardSeekAt, now);
      if (plan.kind === "seek") {
        setRate(p, 1);
        p.seek(Math.max(0, targetMs));
        lastHardSeekAt = now;
        return true;
      }
      setRate(p, plan.rate);
      return false;
    };
    let resumedAt = 0;
    const poll = async () => {
      if (stop || inFlight) return;
      // Android uses the native MediaSessionService while its WebView is hidden.
      if (isAndroid() && document.visibilityState !== "visible") {
        schedule();
        return;
      }
      if (!online) {
        setJamConnectivity("offline");
        setGuestSyncStatus("offline");
        schedule();
        return;
      }
      setJamConnectivity((current) => current === "offline" || current === "reconnecting" ? "reconnecting" : current);
      setGuestSyncStatus((current) => current === "offline" || current === "reconnecting" ? "reconnecting" : current);
      inFlight = true;
      try {
        const p = playerRef.current;
        const data = await jamPost<{
          ok: boolean;
          reason?: string;
          promoted?: boolean;
          hostToken?: string;
          state?: {
            hostName: string;
            beatAt: number;
            positionAt?: number;
            guestCount: number;
            hostOnline?: boolean;
            track: Track | null;
            positionMs: number;
            paused: boolean;
            queue: Track[];
            queueIndex: number;
            reactions?: JamReactionRow[];
            requests?: JamRequestLite[];
            messages?: JamMessageRow[];
            duel?: JamDuelLite | null;
            queueMode?: JamQueueMode;
          };
        }>({ action: "touch", code: jam.code, guestToken: jam.token });
        if (stop) return;
        if (!data.ok || !data.state) {
          if (data.reason === "unknown_guest") {
            // Guest tokens expire when no heartbeat reaches the server. Rejoin
            // with the stored room code after a process/WebView suspension.
            const recovered = await jamPost<{
              ok: boolean;
              guestToken?: string;
              state?: { hostName: string; guestCount: number; hostOnline?: boolean; track?: Track | null; positionMs?: number; requests?: JamRequestLite[] };
            }>({ action: "join", code: jam.code, name: myName });
            if (stop) return;
            if (recovered.ok && recovered.guestToken && recovered.state) {
              const recoveredJam = {
                role: "guest" as const,
                code: jam.code,
                token: recovered.guestToken,
                hostName: recovered.state.hostName,
              };
              savePersistedJamGuest(recoveredJam, getJamStorage());
              setJam(recoveredJam);
              setJamConnectivity("connected");
              setGuestSyncStatus("syncing");
              setHostOffline(recovered.state.hostOnline === false);
              setGuestCount(recovered.state.guestCount ?? 0);
              setRequests(recovered.state.requests ?? []);
              setGuestView(recovered.state.track ? {
                title: recovered.state.track.title,
                artist: recovered.state.track.artists[0]?.name ?? "",
                positionMs: recovered.state.positionMs ?? 0,
              } : null);
              p.flash("Reconectado al Jam; sincronizando pista y posición…");
              return;
            }
          }
          if (isAndroid()) void Onda.stopJamGuest({ code: jam.code, guestToken: jam.token }).catch(() => undefined);
          savePersistedJamGuest(null, getJamStorage());
          setJam(null);
          setGuestView(null);
          setHostOffline(false);
          setGuestCount(0);
          setRequests([]);
          setDuel(null);
          p.flash(data.reason === "ended" ? "El Jam terminó. ¡Gracias por escuchar juntos!" : "Se perdió la conexión con el Jam.");
          return;
        }
        setJamConnectivity("connected");
        const s = data.state;
        const st = s.track;
        setQueueModeState(s.queueMode ?? "host");
        setGuestCount(s.guestCount ?? 0);
        setHostOffline(s.hostOnline === false);
        setRequests(s.requests ?? []);
        setDuel(s.duel ?? null);
        setMessages(s.messages ?? []);
        if (!st) {
          setGuestView(null);
          setGuestSyncStatus("synced");
        }
        ingestReactions(s.reactions, Date.now());
        if (data.promoted && data.hostToken) {
          setGuests([]);
          setRequests([]);
          setDuel(null);
          setHostOffline(false);
          const promotedHostJam = { role: "host" as const, code: jam.code, token: data.hostToken, hostName: s.hostName };
          savePersistedJamGuest(null, getJamStorage());
          savePersistedJamHost(promotedHostJam, getJamStorage());
          setJam(promotedHostJam);
          p.flash("El anfitrión se desconectó. Ahora estás a cargo del Jam.");
          return;
        }
        if (s.hostName !== jam.hostName) {
          setJam((current) => current?.role === "guest" ? { ...current, hostName: s.hostName } : current);
        }
        if (!st) return;
        // Al volver de segundo plano el servicio nativo ya venía sincronizando; esperar
        // a que llegue su estado real evita reiniciar la canción que ya suena.
        if (isJamResumeSettling(resumedAt, Date.now())) return;
        // Posición del anfitrión ahora mismo, con la hora del servidor y el ajuste manual.
        const targetNow = () => jamTargetPositionMs(s, jamClock.now(), latencyRef.current, st.durationMs);
        const serverPos = targetNow();
        setGuestView({ title: st.title, artist: st.artists[0]?.name ?? "", positionMs: serverPos });
        const same = sameJamTrack(p.current, st);
        const hostQueue = s.queue ?? [];
        const desiredPaused = Boolean(s.paused);
        if (!same) {
          setGuestSyncStatus("syncing");
          const idx = hostQueue.findIndex((track) => sameJamTrack(track, st));
          if (idx >= 0) p.play(hostQueue, idx, `jam:${jam.code}`);
          else p.play([st], 0, `jam:${jam.code}`);
          // Un único inicio por pista; espera al decoder y luego alinea posición y pausa.
          const targetKey = st.key;
          setRate(p, 1);
          window.setTimeout(() => {
            if (stop) return;
            const now = playerRef.current;
            if (!sameJamTrack(now.current, st)) return;
            // Se recalcula: el anfitrión siguió avanzando mientras cargaba la pista.
            const target = targetNow();
            correctPosition(now, target, targetKey);
            if (now.paused !== desiredPaused) now.setPlaybackPaused(desiredPaused);
            const drift = Math.abs(now.getPositionMs() - target);
            setGuestSyncStatus(now.buffering || drift > JAM_SYNCED_MS ? "syncing" : "synced");
          }, 700);
        } else {
          const hostQueueIndex = hostQueue.length > 0
            ? Math.max(0, Math.min(hostQueue.length - 1, s.queueIndex ?? 0))
            : 0;
          const queueContainsCurrent = hostQueue.length > 0 && sameJamTrack(hostQueue[hostQueueIndex], st);
          const queueChanged = hostQueue.length !== p.queue.length || hostQueueIndex !== p.queueIndex
            || hostQueue.some((track, index) => track.key !== p.queue[index]?.key);
          if (queueContainsCurrent && queueChanged) p.syncQueue(hostQueue, hostQueueIndex, `jam:${jam.code}`);
          const seekIssued = correctPosition(p, serverPos, st.key);
          if (p.paused !== desiredPaused) p.setPlaybackPaused(desiredPaused);
          const drift = Math.abs(p.getPositionMs() - serverPos);
          setGuestSyncStatus(p.buffering || drift > JAM_SYNCED_MS ? "syncing" : "synced");
          if (seekIssued) {
            window.setTimeout(() => {
              if (stop || !sameJamTrack(playerRef.current.current, st)) return;
              const current = playerRef.current;
              const currentDrift = Math.abs(current.getPositionMs() - targetNow());
              setGuestSyncStatus(current.buffering || currentDrift > JAM_SYNCED_MS ? "syncing" : "synced");
            }, 700);
          }
        }
      } catch {
        setJamConnectivity(online ? "reconnecting" : "offline");
        setGuestSyncStatus(online ? "reconnecting" : "offline");
        // Una falla temporal de red no borra el código/token local: el poll reintentará
        // al reconectar. Si el token expiró, la respuesta unknown_guest renueva la sesión.
      } finally {
        inFlight = false;
        schedule();
      }
    };
    const resume = () => {
      if (document.visibilityState !== "visible" || stop) return;
      if (timer !== null) window.clearTimeout(timer);
      timer = null;
      if (isAndroid()) resumedAt = Date.now();
      void poll();
    };
    void poll();
    window.addEventListener("focus", resume);
    document.addEventListener("visibilitychange", resume);
    let appStateHandle: PluginListenerHandle | null = null;
    if (isAndroid()) {
      void App.addListener("appStateChange", ({ isActive }) => {
        if (isActive && !stop) resume();
      }).then((handle) => {
        if (stop) void handle.remove();
        else appStateHandle = handle;
      }).catch(() => undefined);
    }
    return () => {
      stop = true;
      if (timer !== null) window.clearTimeout(timer);
      window.removeEventListener("focus", resume);
      document.removeEventListener("visibilitychange", resume);
      if (appStateHandle) void appStateHandle.remove();
      // Al salir del Jam (o al reiniciar el sondeo) la canción vuelve a su velocidad.
      setRate(playerRef.current, 1);
    };
  }, [jam, jamReconnectRequest, ingestReactions, myName, online, setJam]);

  const startJam = async () => {
    setBusy(true);
    setError(null);
    try {
      const data = await jamPost<{ ok: boolean; code?: string; hostToken?: string }>({
        action: "create",
        name: myName,
        track: player.current,
        positionMs: Math.round(player.getPositionMs()),
        positionAt: jamPositionAt(),
        paused: player.paused,
        queue: player.queue.slice(Math.max(0, player.queueIndex - 10), Math.max(0, player.queueIndex - 10) + 60),
        queueIndex: Math.min(10, player.queueIndex),
      });
      if (!data.ok || !data.code || !data.hostToken) throw new Error("create_failed");
      const activeHostJam = { role: "host" as const, code: data.code, token: data.hostToken, hostName: myName };
      savePersistedJamGuest(null, getJamStorage());
      savePersistedJamHost(activeHostJam, getJamStorage());
      setJam(activeHostJam);
      setJamConnectivity("connected");
      setHostOffline(false);
      setGuests([]);
      setRequests([]);
      setDuel(null);
      setQueueModeState("host");
      setGuestCount(0);
    } catch (error) {
      setError(error instanceof Error && error.message !== "create_failed" ? error.message : "No pudimos iniciar el Jam. Inténtalo de nuevo.");
    } finally {
      setBusy(false);
    }
  };

  const joinJam = async () => {
    const code = joinCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (code.length < 4 || busy) return;
    setBusy(true);
    setError(null);
    try {
      const data = await jamPost<{
        ok: boolean;
        reason?: string;
        guestToken?: string;
        state?: { hostName: string; track: Track | null; positionMs?: number; guestCount: number; hostOnline?: boolean; reactions?: JamReactionRow[]; requests?: JamRequestLite[]; queueMode?: JamQueueMode };
      }>({ action: "join", code, name: myName });
      if (!data.ok || !data.guestToken || !data.state) {
        setError(
          data.reason === "ended"
            ? "Ese Jam ya terminó."
            : "No encontramos ese código. Revísalo e inténtalo de nuevo.",
        );
        return;
      }
      savePersistedJamHost(null, getJamStorage());
      const activeGuestJam = { role: "guest" as const, code, token: data.guestToken, hostName: data.state.hostName };
      savePersistedJamGuest(activeGuestJam, getJamStorage());
      setJam(activeGuestJam);
      setJamConnectivity("connected");
      setGuestSyncStatus("syncing");
      setHostOffline(data.state.hostOnline === false);
      const st = data.state.track;
      setGuestView(st ? {
        title: st.title,
        artist: st.artists[0]?.name ?? "",
        positionMs: data.state.positionMs ?? 0,
      } : null);
      setGuestCount(data.state.guestCount ?? 0);
      setRequests(data.state.requests ?? []);
      setQueueModeState(data.state.queueMode ?? "host");
      ingestReactions(data.state.reactions, getEpochMillis());
      setModalOpen(false);
      player.flash(`Te uniste al Jam de ${data.state.hostName}. ¡A escuchar juntos!`);
    } catch (error) {
      setError(error instanceof Error ? error.message : "No pudimos unirte al Jam. Revisa tu conexión.");
    } finally {
      setBusy(false);
    }
  };

  const endJam = async () => {
    if (!jam) return;
    setBusy(true);
    try {
      if (jam.role === "host") {
        await jamPost({ action: "end", code: jam.code, hostToken: jam.token });
        player.flash("Jam terminado.");
      } else {
        await jamPost({ action: "leave", code: jam.code, guestToken: jam.token });
        player.flash("Saliste del Jam. Sigues con tu música.");
      }
    } catch {
      /* salir localmente aunque falle la red */
    } finally {
      if (isAndroid()) {
        const stopNative = jam.role === "host"
          ? Onda.stopJamHost({ code: jam.code, hostToken: jam.token })
          : Onda.stopJamGuest({ code: jam.code, guestToken: jam.token });
        void stopNative.catch(() => undefined);
      }
      savePersistedJamHost(null, getJamStorage());
      savePersistedJamGuest(null, getJamStorage());
      setJam(null);
      setGuests([]);
      setRequests([]);
      setDuel(null);
      setGuestCount(0);
      setGuestView(null);
      setHostOffline(false);
      setBusy(false);
      setModalOpen(false);
    }
  };

  const changeQueueMode = async (mode: JamQueueMode) => {
    if (!jam || jam.role !== "host" || mode === queueModeRef.current) return;
    const previous = queueModeRef.current;
    setQueueModeState(mode);
    try {
      const result = await jamPost<{ ok: boolean }>({ action: "queueMode", code: jam.code, hostToken: jam.token, queueMode: mode });
      if (!result.ok) throw new Error("queueMode");
      toast(`Cola del Jam: ${JAM_QUEUE_MODE_LABELS[mode].title}.`);
    } catch {
      setQueueModeState(previous);
      toast("No se pudo cambiar el modo de la cola.");
    }
  };

  // Invitado: «Añadir a la cola» y «Quitar» del reproductor van a la cola del Jam.
  useEffect(() => {
    if (!jam || jam.role !== "guest") return;
    const { code, token } = jam;
    return setJamQueueBridge({
      add: (track) => {
        void guestAddToJam(code, token, track, queueModeRef.current);
        return true;
      },
      remove: (track) => {
        if (queueModeRef.current !== "free") {
          toast("En este Jam solo el anfitrión puede quitar canciones.");
          return true;
        }
        void jamPost<{ ok: boolean; reason?: string }>({ action: "queueRemove", code, guestToken: token, trackKey: track.key })
          .then((result) => toast(result.ok ? `Quitaste «${track.title}» de la cola del Jam.` : result.reason === "not_in_queue" ? "Esa canción ya no está en la cola." : "No se pudo quitar la canción."))
          .catch(() => toast("Sin conexión. No se pudo quitar la canción."));
        return true;
      },
    });
  }, [jam]);

  const playRequest = async (id: string, byName: string) => {
    if (!jam || jam.role !== "host") return;
    setBusy(true);
    try {
      const data = await jamPost<{ ok: boolean; track?: Track }>({
        action: "playRequest",
        code: jam.code,
        hostToken: jam.token,
        requestId: id,
      });
      if (!data.ok || !data.track) {
        toast("Esa petición ya no está en la lista.");
        return;
      }
      const p = playerRef.current;
      const tail = p.queue.slice(p.queueIndex + 1);
      p.play([data.track, ...tail], 0, `jam:${jam.code}`);
      p.flash(`Sonando «${data.track.title}» a petición de ${byName}.`);
      setRequests((current) => current.filter((request) => request.id !== id));
    } catch {
      toast("No pudimos reproducir la petición. Revisa tu conexión.");
    } finally {
      setBusy(false);
    }
  };

  // Turnos: con el modo activo, el anfitrión encola sola la siguiente petición,
  // una por persona y por ronda, cuando ya sonó la anterior.
  useEffect(() => {
    if (!turnMode || !jam || jam.role !== "host" || requests.length === 0 || turnBusyRef.current) return;
    const p = playerRef.current;
    const upcoming = p.queue.slice(p.queueIndex + 1).map((item) => item.key);
    if (turnStillPending(pendingTurnKeyRef.current, upcoming)) return;
    const pick = nextTurnRequest(requests, servedTurnsRef.current);
    if (!pick) return;
    turnBusyRef.current = true;
    if (pick.newRound) servedTurnsRef.current = new Set();
    void jamPost<{ ok: boolean; track?: Track }>({ action: "playRequest", code: jam.code, hostToken: jam.token, requestId: pick.request.id })
      .then((data) => {
        if (!data.ok || !data.track) return;
        servedTurnsRef.current.add(pick.request.byName);
        pendingTurnKeyRef.current = data.track.key;
        const current = playerRef.current;
        if (!current.current) current.play([data.track], 0, `jam:${jam.code}`);
        else current.addToQueue(data.track);
        current.flash(`Turno de ${pick.request.byName}: «${data.track.title}» suena a continuación`);
        setRequests((list) => list.filter((request) => request.id !== pick.request.id));
      })
      .catch(() => undefined)
      .finally(() => { turnBusyRef.current = false; });
  }, [turnMode, jam, requests, player.queueIndex]);

  const dismissRequest = async (id: string) => {
    if (!jam || jam.role !== "host") return;
    try {
      await jamPost({
        action: "dismissRequest",
        code: jam.code,
        hostToken: jam.token,
        requestId: id,
      });
      setRequests((current) => current.filter((request) => request.id !== id));
    } catch {
      toast("No pudimos descartar la petición.");
    }
  };

  // Duelo (Laboratorio): las dos siguientes de la cola; la ganadora pasa a ser la siguiente.
  const startDuel = async () => {
    if (!jam || jam.role !== "host") return;
    const p = playerRef.current;
    const pair = duelCandidates(p.queue, p.queueIndex);
    if (!pair) { toast("Necesitas al menos dos canciones en la cola."); return; }
    try {
      const result = await jamPost<{ ok: boolean; reason?: string; duel?: JamDuelLite | null }>({ action: "duelStart", code: jam.code, hostToken: jam.token, duelA: pair[0], duelB: pair[1] });
      if (!result.ok) throw new Error(result.reason ?? "duel");
      setDuel(result.duel ?? null);
      p.flash("¡Duelo abierto! Todos tienen 45 s para votar.");
    } catch {
      toast("El duelo aún no está disponible en el servidor.");
    }
  };
  const voteDuel = async (side: "a" | "b") => {
    if (!jam || !duel) return;
    try {
      const result = await jamPost<{ ok: boolean; duel?: JamDuelLite | null }>({
        action: "duelVote", code: jam.code, duelId: duel.id, side,
        ...(jam.role === "guest" ? { guestToken: jam.token } : { hostToken: jam.token }),
      });
      if (result.duel) setDuel(result.duel);
    } catch {
      toast("No pudimos registrar tu voto.");
    }
  };
  const finishDuel = useCallback(async (duelId: string) => {
    if (!jam || jam.role !== "host") return;
    try {
      const result = await jamPost<{ ok: boolean; track?: Track; votes?: [number, number] }>({ action: "duelFinish", code: jam.code, hostToken: jam.token, duelId });
      setDuel(null);
      if (!result.ok || !result.track) return;
      const p = playerRef.current;
      p.syncQueue(queueWithNext(p.queue, p.queueIndex, result.track), p.queueIndex, p.contextId);
      const [a, b] = result.votes ?? [0, 0];
      p.flash(`Ganó «${result.track.title}» (${Math.max(a, b)} a ${Math.min(a, b)}): suena a continuación.`);
    } catch {
      setDuel(null);
    }
  }, [jam]);

  const toggleRequestVote = async (requestId: string) => {
    if (!jam || votingRequestId) return;
    setVotingRequestId(requestId);
    try {
      const result = await jamPost<{ ok: boolean; votes?: number; voted?: boolean }>({
        action: "voteRequest",
        code: jam.code,
        requestId,
        ...(jam.role === "guest" ? { guestToken: jam.token } : { hostToken: jam.token }),
      });
      if (!result.ok) throw new Error("vote_failed");
      setRequests((current) => current
        .map((request) => request.id === requestId
          ? { ...request, votes: result.votes ?? request.votes, voted: Boolean(result.voted) }
          : request)
        .sort((a, b) => b.votes - a.votes));
      toast(result.voted ? "Voto registrado; la petición subió en la lista." : "Retiraste tu voto.");
    } catch {
      toast("No pudimos registrar tu voto. Inténtalo de nuevo.");
    } finally {
      setVotingRequestId(null);
    }
  };

  const shareLink = jam ? buildJamInviteUrl(jam.code, isAndroid(), window.location.origin) : "";
  const copyLink = async () => {
    if (!shareLink) return;
    if (isAndroid()) {
      await Share.share({
        title: "ONDA Jam",
        text: `Abre este enlace en ONDA para unirte a mi Jam. Código: ${jam?.code}.`,
        url: shareLink,
      }).catch(() => undefined);
      return;
    }
    try {
      await navigator.clipboard.writeText(shareLink);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = shareLink;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  const copyCode = async () => {
    if (!jam) return;
    try {
      await navigator.clipboard.writeText(jam.code);
    } catch {
      const field = document.createElement("textarea");
      field.value = jam.code;
      document.body.appendChild(field);
      field.select();
      document.execCommand("copy");
      document.body.removeChild(field);
    }
    setCodeCopied(true);
    window.setTimeout(() => setCodeCopied(false), 2000);
  };

  return (
    <>
      {/* Botón de entrada junto al menú de usuario */}
      {!jam && (
        <button
          type="button"
          onClick={() => {
            setModalTab("start");
            setError(null);
            setModalOpen(true);
          }}
          title="Escuchar juntos en un Jam"
          className={`${idleButtonClassName} items-center gap-1.5 rounded-full border border-fuchsia-400/40 bg-fuchsia-500/15 px-3 py-1.5 text-xs font-extrabold text-fuchsia-200 transition-all hover:scale-105 hover:border-fuchsia-300`}
        >
          <Radio className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Jam</span>
        </button>
      )}
      {jam?.role === "host" && (
        <button
          type="button"
          onClick={() => setModalOpen(true)}
          title="Ver tu Jam en vivo"
          className="inline-flex animate-pulse items-center gap-1.5 rounded-full border border-red-400/60 bg-red-500/20 px-3 py-1.5 text-xs font-extrabold text-red-200"
        >
          <span className="h-2 w-2 rounded-full bg-red-400" />
          <span className="hidden sm:inline">EN VIVO · {jam.code}</span>
          <span className="sm:hidden">EN VIVO</span>
        </button>
      )}
      {jam?.role === "guest" && (
        <button
          type="button"
          onClick={() => setModalOpen(true)}
          title={`En el Jam de ${jam.hostName}`}
          className="inline-flex items-center gap-1.5 rounded-full border border-cyan-400/50 bg-cyan-500/15 px-3 py-1.5 text-xs font-extrabold text-cyan-200"
        >
          <Radio className="h-3.5 w-3.5" />
          <span className="hidden max-w-28 truncate sm:inline">Jam de {jam.hostName}</span>
        </button>
      )}

      {/* Barra del anfitrión */}
      {jam?.role === "host" && (
        <div className="fixed bottom-[calc(8.75rem+env(safe-area-inset-bottom,0px))] left-1/2 z-50 flex max-w-[96vw] -translate-x-1/2 items-center gap-1.5 rounded-full border border-red-400/40 bg-black/90 py-2 pl-3 pr-2 shadow-2xl backdrop-blur-xl sm:gap-2 sm:pl-4 md:bottom-[calc(9.75rem+env(safe-area-inset-bottom,0px))] lg:bottom-24">
          <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-red-400" />
          <span className="inline-flex min-w-0 items-center gap-1.5 truncate text-xs font-bold text-white">
            Jam <span className="font-black tracking-widest text-red-300">{jam.code}</span>
            <span className="inline-flex shrink-0 items-center gap-1 font-semibold text-sub">
              <Users className="h-3.5 w-3.5" /> {guests.length}
            </span>
          </span>
          {jamConnectivity !== "connected" && (
            <span role="status" className="shrink-0 text-[11px] font-bold text-amber-200">
              {jamConnectivity === "offline" ? "Sin internet" : "Reconectando…"}
            </span>
          )}
          {requests.length > 0 && (
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              aria-label={`${requests.length} peticiones de canción`}
              title="Ver peticiones de canción"
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-400/15 px-2 py-1 text-[11px] font-extrabold text-amber-200"
            >
              <ListMusic className="h-3.5 w-3.5" /> {requests.length}
            </button>
          )}
          <button
            type="button"
            onClick={() => void copyLink()}
            title="Compartir enlace para invitar"
            aria-label="Invitar al Jam"
            className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white/10 px-2 py-1 text-[11px] font-extrabold text-white hover:bg-white/20 sm:px-2.5"
          >
            {copied ? <Check className="h-3 w-3 text-green" /> : <Link2 className="h-3 w-3" />}
            <span className="hidden sm:inline">{copied ? "¡Copiado!" : "Invitar"}</span>
          </button>
          {chatButton}
          {lyricsButton}
          <div className="flex shrink-0 items-center gap-0 rounded-full bg-white/5 px-0.5 py-0.5 sm:gap-0.5 sm:px-1">
            {JAM_REACTIONS.map((emoji, index) => (
              <button
                key={emoji}
                type="button"
                onClick={() => void sendReaction(emoji, Date.now(), Math.random().toString(36).slice(2, 6))}
                title={`Reaccionar ${emoji}`}
                aria-label={`Reaccionar ${emoji}`}
                className={`jam-emoji grid h-6 w-6 place-items-center rounded-full text-sm transition-transform hover:scale-125 active:scale-95 ${index >= 4 ? "hidden md:grid" : index >= 2 ? "hidden min-[380px]:grid" : ""}`}
              >
                {emoji}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => void endJam()}
            disabled={busy}
            aria-label="Terminar Jam"
            className="shrink-0 rounded-full bg-red-500/90 px-2 py-1 text-[11px] font-extrabold text-white hover:bg-red-500 disabled:opacity-50 sm:px-2.5"
          >
            <span className="sm:hidden">×</span>
            <span className="hidden sm:inline">Terminar</span>
          </button>
        </div>
      )}

      {/* Barra del invitado */}
      {jam?.role === "guest" && (
        <div className="fixed bottom-[calc(8.75rem+env(safe-area-inset-bottom,0px))] left-1/2 z-50 flex max-w-[96vw] -translate-x-1/2 items-center gap-1.5 rounded-full border border-cyan-400/40 bg-black/90 py-2 pl-3 pr-2 shadow-2xl backdrop-blur-xl sm:gap-2 sm:pl-4 md:bottom-[calc(9.75rem+env(safe-area-inset-bottom,0px))] lg:bottom-24">
          <Radio className="h-4 w-4 shrink-0 animate-pulse text-cyan-300" />
          <span className="inline-flex min-w-0 items-center gap-1.5 truncate text-xs font-bold text-white">
            <span className="truncate">Jam de <span className="text-cyan-300">{jam.hostName}</span></span>
            <span className="inline-flex shrink-0 items-center gap-1 font-semibold text-sub">
              <Users className="h-3.5 w-3.5" /> {guestCount + 1}
            </span>
            {guestView?.title && (
              <span className="ml-1 hidden font-semibold text-sub sm:inline">
                · {guestView.title} — {guestView.artist} · {msToTime(guestView.positionMs)}
              </span>
            )}
            {guestSyncStatus !== "synced" && (
              <span className="ml-1 shrink-0 text-[11px] font-bold text-amber-200">
                {guestSyncStatus === "offline" ? "Sin internet" : guestSyncStatus === "syncing" ? "Sincronizando…" : "Reconectando…"}
              </span>
            )}
          </span>
          {chatButton}
          {lyricsButton}
          <div className="flex shrink-0 items-center gap-0 rounded-full bg-white/5 px-0.5 py-0.5 sm:gap-0.5 sm:px-1">
            {JAM_REACTIONS.map((emoji, index) => (
              <button
                key={emoji}
                type="button"
                onClick={() => void sendReaction(emoji, Date.now(), Math.random().toString(36).slice(2, 6))}
                title={`Reaccionar ${emoji}`}
                aria-label={`Reaccionar ${emoji}`}
                className={`jam-emoji grid h-6 w-6 place-items-center rounded-full text-sm transition-transform hover:scale-125 active:scale-95 ${index >= 4 ? "hidden md:grid" : index >= 2 ? "hidden min-[380px]:grid" : ""}`}
              >
                {emoji}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => void endJam()}
            disabled={busy}
            title="Salir del Jam"
            aria-label="Salir del Jam"
            className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white/10 px-2 py-1 text-[11px] font-extrabold text-white hover:bg-white/20 disabled:opacity-50 sm:px-2.5"
          >
            <LogOut className="h-3 w-3" />
            <span className="hidden sm:inline">Salir</span>
          </button>
        </div>
      )}

      {jam && lyricsOn && !chatOpen && typeof document !== "undefined" && <JamLyricStrip onClose={() => setLyricsOn(false)} />}
      {jam && chatOpen && typeof document !== "undefined" && (
        <JamChatPanel
          messages={messages}
          myName={myName}
          onSend={sendMessage}
          onClose={() => { setChatOpen(false); setReadMessageId(lastMessageId); }}
        />
      )}

      {/* Fuera del encabezado sticky para que Android no recorte las reacciones flotantes. */}
      {floating.length > 0 && typeof document !== "undefined" && createPortal(
        <div
          className="pointer-events-none fixed left-1/2 z-[100] -translate-x-1/2"
          style={{ bottom: "calc(8rem + env(safe-area-inset-bottom, 0px))", zIndex: 100 }}
          aria-live="off"
        >
          <div className="flex items-end justify-center gap-1.5">
            {floating.map((reaction) => (
              <span key={reaction.key} className="jam-float flex flex-col items-center">
                <span className="jam-emoji text-2xl leading-none drop-shadow-[0_2px_8px_rgba(0,0,0,0.6)]">{reaction.emoji}</span>
                <span className="mt-0.5 max-w-16 truncate rounded-full bg-black/70 px-1.5 py-px text-[10px] font-bold text-white/80">
                  {reaction.byName}
                </span>
              </span>
            ))}
          </div>
        </div>,
        document.body,
      )}

      {/* Modal iniciar / unirse / gestionar */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-[60] grid place-items-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => setModalOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="jam-title"
            className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-3xl border border-white/10 bg-panel p-4 shadow-2xl sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="jam-title" className="text-xl font-black text-white">🎧 Escuchar juntos</h2>
                <p className="mt-1 text-xs text-sub">
                  {jam?.role === "host"
                    ? "Tu Jam está en vivo. Comparte el código o el enlace."
                    : jam?.role === "guest"
                      ? `Estás en el Jam de ${jam.hostName}. Él lleva el control, tú disfrutas.`
                      : "Dos personas, dos dispositivos, la misma música al tiempo."}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Cerrar"
                className="tap relative grid h-8 w-8 shrink-0 place-items-center rounded-full text-sub hover:bg-hover hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Gestionar Jam activo */}
            {jam?.role === "host" && (
              <div className="mt-5 space-y-4">
                {jamConnectivity !== "connected" && (
                  <div role="status" className="flex flex-wrap items-center justify-center gap-2 rounded-xl border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-center text-xs text-amber-100">
                    <span>{online ? "La conexión Jam se está recuperando." : "Sin internet. El Jam se reanudará al volver la conexión."}</span>
                    <button
                      type="button"
                      disabled={!online || busy}
                      onClick={() => {
                        setJamConnectivity(online ? "reconnecting" : "offline");
                        setJamReconnectRequest((value) => value + 1);
                      }}
                      className="rounded-full bg-amber-200 px-3 py-1 font-extrabold text-black hover:bg-amber-100 disabled:opacity-50"
                    >
                      Reintentar ahora
                    </button>
                  </div>
                )}
                <div className="rounded-2xl border border-red-400/30 bg-red-500/10 p-4 text-center">
                  <p className="text-[11px] font-extrabold uppercase tracking-widest text-red-300">
                    Código para compartir
                  </p>
                  <p className="mt-1 text-4xl font-black tracking-[0.3em] text-white">{jam.code}</p>
                  <button
                    type="button"
                    onClick={() => void copyCode()}
                    className="mt-2 inline-flex items-center gap-1 rounded-full bg-white/10 px-3 py-1 text-[11px] font-extrabold text-white hover:bg-white/20"
                  >
                    {codeCopied ? <Check className="h-3 w-3 text-green" /> : <Copy className="h-3 w-3" />}
                    {codeCopied ? "¡Copiado!" : "Copiar código"}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => void copyLink()}
                  className="flex w-full items-center justify-center gap-2 rounded-full bg-white px-4 py-2.5 text-sm font-extrabold text-black transition-transform hover:scale-[1.02]"
                >
                  {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                  {copied ? "¡Enlace copiado!" : "Copiar enlace de invitación"}
                </button>
                <button
                  type="button"
                  onClick={() => { setModalOpen(false); shareToFriend({ kind: "jam", jam: { code: jam.code, hostName: jam.hostName, title: null } }); }}
                  className="flex w-full items-center justify-center gap-2 rounded-full bg-green px-4 py-2.5 text-sm font-extrabold text-black transition-transform hover:scale-[1.02]"
                >
                  <Send className="h-4 w-4" /> Enviar a un amigo por el chat
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTurnMode((on) => !on);
                    servedTurnsRef.current = new Set();
                    pendingTurnKeyRef.current = null;
                  }}
                  aria-pressed={turnMode}
                  className={`flex w-full items-center gap-3 rounded-2xl border p-3 text-left transition ${turnMode ? "border-amber-300/50 bg-amber-400/15" : "border-white/10 bg-white/[0.03] hover:bg-white/[0.06]"}`}
                >
                  <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-full ${turnMode ? "bg-amber-300 text-black" : "bg-white/10 text-white"}`}><Repeat2 className="h-4 w-4" /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-extrabold text-white">Turnos {turnMode ? "activados" : "desactivados"}</span>
                    <span className="block text-[11px] leading-snug text-sub">Cada invitado pone una canción por ronda; las peticiones entran solas a la cola.</span>
                  </span>
                </button>
                <fieldset className="rounded-2xl border border-white/10 bg-white/[0.03] p-3">
                  <legend className="px-1 text-xs font-extrabold text-white">¿Quién maneja la cola?</legend>
                  <div role="radiogroup" aria-label="Quién maneja la cola" className="mt-1 grid grid-cols-3 gap-1.5">
                    {(["host", "add", "free"] as const).map((mode) => (
                      <button key={mode} type="button" role="radio" aria-checked={queueMode === mode} onClick={() => void changeQueueMode(mode)}
                        className={`min-h-11 rounded-xl px-2 text-xs font-extrabold transition ${queueMode === mode ? "bg-green text-black" : "bg-white/10 text-white hover:bg-white/15"}`}>
                        {JAM_QUEUE_MODE_LABELS[mode].title}
                      </button>
                    ))}
                  </div>
                  <p className="mt-2 text-[11px] leading-snug text-sub">{JAM_QUEUE_MODE_LABELS[queueMode].detail}</p>
                </fieldset>
                {labOn && (
                  <JamDuelPanel duel={duel} host canStart={player.queue.length - player.queueIndex > 2}
                    onStart={() => void startDuel()} onVote={(side) => void voteDuel(side)} onFinish={(id) => void finishDuel(id)} />
                )}
                <JamRequestsPanel
                  requests={requests}
                  busy={busy}
                  onPlay={(id, byName) => void playRequest(id, byName)}
                  onDismiss={(id) => void dismissRequest(id)}
                  onVote={(id) => void toggleRequestVote(id)}
                  votingRequestId={votingRequestId}
                  canModerate
                />
                <div className="rounded-2xl border border-white/10 bg-black/30 p-3">
                  <p className="flex items-center gap-1.5 text-xs font-extrabold text-white">
                    <Users className="h-3.5 w-3.5 text-cyan-300" />
                    Escuchando contigo ({guests.length})
                  </p>
                  {guests.length === 0 ? (
                    <p className="mt-1 text-xs text-sub">
                      Nadie todavía. Comparte el código o el enlace.
                    </p>
                  ) : (
                    <ul className="mt-2 flex flex-wrap gap-1.5">
                      {guests.map((g, i) => (
                        <li
                          key={`${g.name}-${i}`}
                          className="rounded-full bg-cyan-500/15 px-2.5 py-0.5 text-xs font-bold text-cyan-200"
                        >
                          {g.name}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => void endJam()}
                  disabled={busy}
                  className="w-full rounded-full border border-red-400/40 bg-red-500/15 px-4 py-2.5 text-sm font-extrabold text-red-200 hover:bg-red-500/25 disabled:opacity-50"
                >
                  Terminar Jam
                </button>
              </div>
            )}

            {jam?.role === "guest" && (
              <div className="mt-5 space-y-4">
                <div className="rounded-2xl border border-cyan-400/30 bg-cyan-500/10 p-4 text-center">
                  <p className="text-[11px] font-extrabold uppercase tracking-widest text-cyan-300">
                    Escuchando con
                  </p>
                  <p className="mt-1 text-2xl font-black text-white">{jam.hostName}</p>
                  {guestView?.title ? (
                    <p className="mt-1 truncate text-xs text-sub">
                      {guestView.title} — {guestView.artist} · {msToTime(guestView.positionMs)}
                    </p>
                  ) : (
                    <p className="mt-1 text-xs text-sub">Esperando a que ponga música…</p>
                  )}
                  <p role="status" aria-live="polite" className="mt-2 text-[11px] font-semibold text-cyan-100/80">
                    {guestSyncStatus === "synced"
                      ? guestView?.title ? `Pista y posición sincronizadas · ${msToTime(guestView.positionMs)}` : "Conectado; esperando la primera pista."
                      : guestSyncStatus === "syncing"
                        ? "Sincronizando pista y posición con el anfitrión…"
                        : guestSyncStatus === "offline"
                          ? "Sin internet. Conservamos el Jam y reintentaremos al volver la conexión."
                          : "Reconectando con el Jam…"}
                  </p>
                </div>
                <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold text-white">Ajuste de retraso</p>
                      <p className="text-[11px] leading-snug text-sub">Si oyes la música tarde (por ejemplo, con auriculares Bluetooth), adelántala.</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button type="button" aria-label="Atrasar 50 ms" disabled={latencyMs <= JAM_LATENCY_MIN_MS} onClick={() => changeLatency(latencyMs - JAM_LATENCY_STEP_MS)} className="tap relative grid h-8 w-8 place-items-center rounded-full bg-white/10 text-base font-black text-white disabled:opacity-40">−</button>
                      <button type="button" aria-label="Quitar el ajuste de retraso" onClick={() => changeLatency(0)} className="min-w-[4.5rem] rounded-full px-2 py-1 text-center text-xs font-extrabold tabular-nums text-cyan-200">
                        {latencyMs === 0 ? "0 ms" : `${latencyMs > 0 ? "+" : "−"}${Math.abs(latencyMs)} ms`}
                      </button>
                      <button type="button" aria-label="Adelantar 50 ms" disabled={latencyMs >= JAM_LATENCY_MAX_MS} onClick={() => changeLatency(latencyMs + JAM_LATENCY_STEP_MS)} className="tap relative grid h-8 w-8 place-items-center rounded-full bg-white/10 text-base font-black text-white disabled:opacity-40">+</button>
                    </div>
                  </div>
                </div>
                {(jamConnectivity !== "connected" || hostOffline) && (
                  <div role="status" className="flex flex-wrap items-center justify-center gap-2 rounded-xl border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-center text-xs text-amber-100">
                    <span>{!online ? "Comprueba tu conexión." : hostOffline ? "El anfitrión está temporalmente fuera de ONDA." : "La conexión Jam se está recuperando."}</span>
                    <button
                      type="button"
                      disabled={!online || busy}
                      onClick={() => {
                        setJamConnectivity(online ? "reconnecting" : "offline");
                        setGuestSyncStatus(online ? "reconnecting" : "offline");
                        setJamReconnectRequest((value) => value + 1);
                      }}
                      className="rounded-full bg-amber-200 px-3 py-1 font-extrabold text-black hover:bg-amber-100 disabled:opacity-50"
                    >
                      Reintentar ahora
                    </button>
                  </div>
                )}
                <p className="rounded-2xl border border-white/10 bg-white/[0.03] px-3 py-2 text-[11px] leading-snug text-sub">
                  <span className="font-extrabold text-white">{JAM_QUEUE_MODE_LABELS[queueMode].title}.</span>{" "}
                  {queueMode === "host"
                    ? "«Añadir a la cola» en el menú de cualquier canción se la pide al anfitrión."
                    : queueMode === "add"
                      ? "«Añadir a la cola» en el menú de cualquier canción la pone en la cola del Jam. Solo el anfitrión quita canciones."
                      : "«Añadir a la cola» y «Quitar» de la cola funcionan para todos."}
                </p>
                <RequestComposer code={jam.code} guestToken={jam.token} mode={queueMode} />
                {labOn && duel && (
                  <JamDuelPanel duel={duel} host={false} canStart={false}
                    onStart={() => undefined} onVote={(side) => void voteDuel(side)} onFinish={() => undefined} />
                )}
                <JamRequestsPanel
                  requests={requests}
                  busy={busy}
                  onPlay={() => undefined}
                  onDismiss={() => undefined}
                  onVote={(id) => void toggleRequestVote(id)}
                  votingRequestId={votingRequestId}
                />
                <p className="text-center text-[11px] leading-relaxed text-sub">
                  El anfitrión lleva el control: si tocas algo, tu app se vuelve a sincronizar sola.
                </p>
                <button
                  type="button"
                  onClick={() => void endJam()}
                  disabled={busy}
                  className="flex w-full items-center justify-center gap-2 rounded-full border border-white/15 bg-white/5 px-4 py-2.5 text-sm font-extrabold text-white hover:bg-white/10 disabled:opacity-50"
                >
                  <LogOut className="h-4 w-4" />
                  Salir del Jam
                </button>
              </div>
            )}

            {/* Iniciar / unirse */}
            {!jam && (
              <>
                <div className="mt-5 grid grid-cols-2 gap-1 rounded-full bg-black/40 p-1">
                  <button
                    type="button"
                    onClick={() => {
                      setModalTab("start");
                      setError(null);
                    }}
                    className={`rounded-full py-2 text-xs font-extrabold transition-colors ${
                      modalTab === "start" ? "bg-white text-black" : "text-sub hover:text-white"
                    }`}
                  >
                    Iniciar Jam
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setModalTab("join");
                      setError(null);
                    }}
                    className={`rounded-full py-2 text-xs font-extrabold transition-colors ${
                      modalTab === "join" ? "bg-white text-black" : "text-sub hover:text-white"
                    }`}
                  >
                    Unirse con código
                  </button>
                </div>

                {modalTab === "start" && (
                  <div className="mt-5 space-y-3">
                    <p className="text-sm leading-relaxed text-white/85">
                      Pon tu música y comparte el código con tu invitado: lo que suene en tu app
                      sonará en la suya, al tiempo.
                    </p>
                    {!player.current && (
                      <p className="rounded-xl border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                        Consejo: pon algo primero para que tu invitado entre directo a la música.
                      </p>
                    )}
                    <button
                      type="button"
                      onClick={() => void startJam()}
                      disabled={busy}
                      className="w-full rounded-full bg-gradient-to-r from-fuchsia-500 to-purple-500 px-4 py-2.5 text-sm font-extrabold text-white transition-transform hover:scale-[1.02] disabled:opacity-50"
                    >
                      {busy ? "Iniciando…" : "Iniciar Jam y generar código"}
                    </button>
                  </div>
                )}

                {modalTab === "join" && (
                  <div className="mt-5 space-y-3">
                    <input
                      value={joinCode}
                      onChange={(e) =>
                        setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12))
                      }
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void joinJam();
                      }}
                      placeholder="Código, ej: K7M2PQ"
                      aria-label="Código del Jam"
                      autoFocus
                      className="h-12 w-full rounded-2xl border border-white/15 bg-black/50 px-4 text-center text-lg font-black tracking-[0.25em] text-white outline-none placeholder:font-semibold placeholder:tracking-normal placeholder:text-sub focus:border-fuchsia-400"
                    />
                    {visiblePreview && (
                      <div className="rounded-xl border border-cyan-400/30 bg-cyan-500/10 px-3 py-2 text-xs text-cyan-100">
                        Jam de <b>{visiblePreview.hostName}</b>
                        {visiblePreview.trackTitle ? (
                          <>
                            {" "}
                            · sonando «{visiblePreview.trackTitle}»
                            {visiblePreview.trackArtist ? ` — ${visiblePreview.trackArtist}` : ""}
                          </>
                        ) : (
                          " · aún sin música"
                        )}
                        {visiblePreview.guestCount > 0 && ` · ${visiblePreview.guestCount} escuchando`}
                        {visiblePreview.hostOnline === false && " · anfitrión temporalmente fuera"}
                      </div>
                    )}
                    {androidBrowser && joinIntentUri && (
                      <div className="rounded-xl border border-green-400/30 bg-green-500/10 px-3 py-2.5 text-center">
                        <p className="text-xs font-bold text-green-200">¿Tienes la app ONDA instalada?</p>
                        <a
                          href={joinIntentUri}
                          className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-full bg-green-500 px-4 py-2.5 text-sm font-extrabold text-black transition-transform hover:scale-[1.02]"
                        >
                          Abrir en la app
                        </a>
                        <p className="mt-1.5 text-[11px] leading-snug text-green-200/70">
                          {appOpenFellBack
                            ? "No se encontró la app en este dispositivo. Puedes seguir aquí en el navegador."
                            : "Si no se abre sola, tócala aquí. También puedes quedarte en el navegador."}
                        </p>
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => void joinJam()}
                      disabled={busy || joinCode.trim().length < 4}
                      className="w-full rounded-full bg-gradient-to-r from-cyan-500 to-emerald-500 px-4 py-2.5 text-sm font-extrabold text-black transition-transform hover:scale-[1.02] disabled:opacity-50"
                    >
                      {busy ? "Uniéndote…" : "Unirse al Jam"}
                    </button>
                  </div>
                )}

                {error && (
                  <p className="mt-3 rounded-xl border border-red-400/30 bg-red-500/10 px-3 py-2 text-center text-xs font-bold text-red-200">
                    {error}
                  </p>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}

/** Panel de peticiones para que el anfitrión reproduzca o descarte canciones. */
function JamRequestsPanel({
  requests,
  busy,
  onPlay,
  onDismiss,
  onVote,
  votingRequestId,
  canModerate = false,
}: {
  requests: JamRequestLite[];
  busy: boolean;
  onPlay: (id: string, byName: string) => void;
  onDismiss: (id: string) => void;
  onVote: (id: string) => void;
  votingRequestId: string | null;
  canModerate?: boolean;
}) {
  return (
    <div className="rounded-2xl border border-white/10 bg-black/30 p-3">
      <p className="flex items-center gap-1.5 text-xs font-extrabold text-white">
        <ListMusic className="h-3.5 w-3.5 text-amber-300" />
        Peticiones de canción
        {requests.length > 0 && (
          <span className="rounded-full bg-amber-400/20 px-1.5 text-[11px] font-black text-amber-200">
            {requests.length}
          </span>
        )}
      </p>
      {requests.length === 0 ? (
        <p className="mt-1 text-xs text-sub">Aún no hay peticiones. Los invitados pueden proponer canciones desde su app.</p>
      ) : (
        <ul className="mt-2 max-h-44 space-y-1.5 overflow-y-auto pr-1">
          {requests.map((request) => (
            <li key={request.id} className="flex items-center gap-2 rounded-xl bg-white/5 p-2">
              {request.image ? (
                <Cover src={request.image} alt="" className="h-9 w-9 shrink-0" rounded="rounded-md" />
              ) : (
                <div className="grid h-9 w-9 shrink-0 place-items-center rounded-md bg-white/10">
                  <Music className="h-4 w-4 text-sub" />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-bold text-white">{request.title}</p>
                <p className="truncate text-[11px] text-sub">{request.artist} · la pidió {request.byName}</p>
              </div>
              <button
                type="button"
                disabled={votingRequestId === request.id}
                onClick={() => onVote(request.id)}
                aria-pressed={request.voted}
                aria-label={`${request.voted ? "Retirar voto" : "Votar por"} ${request.title}`}
                title={request.voted ? "Retirar mi voto" : "Votar por esta canción"}
                className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-1.5 text-xs font-bold transition-colors disabled:opacity-50 ${request.voted ? "bg-cyan-400/25 text-cyan-100" : "bg-white/10 text-sub hover:bg-white/20 hover:text-white"}`}
              >
                <ArrowUp className="h-3.5 w-3.5" /> {request.votes}
              </button>
              {canModerate && <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onPlay(request.id, request.byName)}
                  aria-label={`Reproducir ${request.title} ahora`}
                  title="Reproducir ahora"
                  className="shrink-0 rounded-full bg-green-500/20 p-1.5 text-green-300 transition-colors hover:bg-green-500/35 disabled:opacity-50"
                >
                  <Music className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onDismiss(request.id)}
                  aria-label={`Descartar petición de ${request.title}`}
                  title="Descartar petición"
                  className="shrink-0 rounded-full bg-white/10 p-1.5 text-sub transition-colors hover:bg-white/20 hover:text-white disabled:opacity-50"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Un invitado pone una canción: en «Solo pedidos» la pide al anfitrión; en los otros
 * modos entra directa a la cola del Jam. Devuelve si se envió.
 */
async function guestAddToJam(code: string, guestToken: string, track: Track, mode: JamQueueMode): Promise<boolean> {
  try {
    if (mode !== "host") {
      const result = await jamPost<{ ok: boolean; reason?: string }>({ action: "queueAdd", code, guestToken, requestTrack: track });
      if (result.ok) {
        toast(`«${track.title}» entra a la cola del Jam.`);
        return true;
      }
      if (result.reason !== "requests_only") {
        toast(result.reason === "ended" ? "El Jam terminó." : "No se pudo añadir. Inténtalo de nuevo.");
        return false;
      }
    }
    const result = await jamPost<{ ok: boolean; reason?: string }>({ action: "request", code, guestToken, requestTrack: track });
    if (result.ok) toast(`Pediste «${track.title}» al anfitrión.`);
    else toast(result.reason === "ended" ? "El Jam terminó." : "No se pudo enviar la petición. Inténtalo de nuevo.");
    return result.ok;
  } catch {
    toast("Sin conexión. No se pudo enviar la canción.");
    return false;
  }
}

/** Buscador Spotify compacto para que los invitados pidan o añadan una canción. */
function RequestComposer({ code, guestToken, mode }: { code: string; guestToken: string; mode: JamQueueMode }) {
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [sending, setSending] = useState(false);
  const [sentTitle, setSentTitle] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [query]);

  const searchKey = debouncedQuery.length >= 2
    ? `search?q=${encodeURIComponent(debouncedQuery)}&type=track&limit=6&market=from_token`
    : null;
  const { data, isLoading } = useSWR<SearchResults>(searchKey, {
    keepPreviousData: true,
    revalidateOnFocus: false,
    shouldRetryOnError: false,
  });
  const tracks = useMemo(
    () => (data?.tracks?.items ?? []).filter((item) => item?.id).map((item) => toTrack(item)),
    [data],
  );

  const send = async (track: Track) => {
    if (sending) return;
    setSending(true);
    setSentTitle(null);
    try {
      if (await guestAddToJam(code, guestToken, track, mode)) {
        setSentTitle(track.title);
        setQuery("");
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="rounded-2xl border border-amber-400/20 bg-amber-500/5 p-3">
      <p className="flex items-center gap-1.5 text-xs font-extrabold text-amber-200">
        <Music className="h-3.5 w-3.5" /> {mode === "host" ? "¿Quieres oír algo? Pídelo" : "Añade canciones a la cola"}
      </p>
      <input
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setSentTitle(null);
        }}
        aria-label="Buscar canción para pedir en el Jam"
        placeholder="Título o artista…"
        className="mt-2 h-9 w-full rounded-xl border border-white/10 bg-black/40 px-3 text-xs text-white outline-none placeholder:text-sub focus:border-amber-400/60"
      />
      {sentTitle && (
        <p className="mt-2 flex items-center gap-1 text-[11px] font-bold text-green-300">
          <Check className="h-3 w-3" /> «{sentTitle}» {mode === "host" ? "enviado al anfitrión" : "añadido a la cola"}
        </p>
      )}
      {debouncedQuery.length >= 2 && (
        <div className="mt-2 max-h-52 space-y-1 overflow-y-auto">
          {isLoading && tracks.length === 0 ? (
            <p className="px-2 py-3 text-center text-xs text-sub">Buscando…</p>
          ) : tracks.length === 0 ? (
            <p className="px-2 py-3 text-center text-xs text-sub">No encontramos canciones.</p>
          ) : tracks.map((track) => (
            <button
              key={track.key}
              type="button"
              disabled={sending}
              onClick={() => void send(track)}
              className="flex w-full items-center gap-2 rounded-xl p-2 text-left transition-colors hover:bg-white/10 disabled:opacity-50"
            >
              <Cover src={track.image} alt="" className="h-9 w-9 shrink-0" rounded="rounded-md" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-bold text-white">{track.title}</span>
                <span className="block truncate text-[11px] text-sub">{track.artists.map((artist) => artist.name).join(", ")}</span>
              </span>
              <span className="shrink-0 rounded-full bg-amber-400/15 px-2 py-1 text-[11px] font-bold text-amber-200">
                {sending ? "Enviando…" : mode === "host" ? "Pedir" : "Añadir"}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
