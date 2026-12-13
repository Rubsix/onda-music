"use client";

import { ArrowRight, Check, Copy, Link2, Loader2, LogOut, Search, Users, X } from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Cover } from "@/components/ui";
import ConfirmDialog from "@/components/ConfirmDialog";
import { sessionHeaders } from "@/lib/api";
import { apiFetch } from "@/lib/backend";
import { toast } from "@/lib/toast";
import { artistLine, toTrack, type SearchResults, type Track } from "@/lib/types";

const panel = "rounded-3xl border border-white/10 bg-white/[0.035] p-5 sm:p-6";

interface TurnPlaylistSession {
  code: string;
  token: string;
  name: string;
  isHost: boolean;
}

interface TurnPlaylistSnapshot {
  code: string;
  title: string;
  hostName: string;
  status: "active";
  createdAt: number;
  updatedAt: number;
  participants: { name: string; isHost: boolean; isMe: boolean; isCurrentTurn: boolean }[];
  entries: { id: string; track: Track; byName: string; addedAt: number; round: number }[];
  currentTurnName: string;
  currentRound: number;
  isHost: boolean;
  isMyTurn: boolean;
  waitingForPlayers: boolean;
}

interface TurnPlaylistResponse {
  ok: boolean;
  reason?: string;
  message?: string;
  code?: string;
  token?: string;
  state?: TurnPlaylistSnapshot;
  ended?: boolean;
}

const TURN_PLAYLIST_SESSION_PREFIX = "onda.turn-playlist.session.v1:";
const TURN_PLAYLIST_LAST_SESSION = "onda.turn-playlist.last-session.v1";

async function requestTurnPlaylist(body: Record<string, unknown>): Promise<TurnPlaylistResponse> {
  // apiFetch: dentro del APK el origen es el bundle local (https://onda.local);
  // una ruta relativa nunca llegaría al servidor y crear/unirse moría en silencio.
  const response = await apiFetch("/api/turn-playlist", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  const result = await response.json().catch(() => ({})) as TurnPlaylistResponse;
  if (!response.ok && result.ok !== false) return { ok: false, reason: "store_error" };
  return result;
}

function readTurnPlaylistSession(code?: string): TurnPlaylistSession | null {
  if (typeof window === "undefined") return null;
  try {
    const targetCode = code || window.localStorage.getItem(TURN_PLAYLIST_LAST_SESSION) || "";
    if (!targetCode) return null;
    const raw = window.localStorage.getItem(`${TURN_PLAYLIST_SESSION_PREFIX}${targetCode}`);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<TurnPlaylistSession>;
    if (value.code !== targetCode || typeof value.token !== "string" || typeof value.name !== "string") return null;
    return { code: value.code, token: value.token, name: value.name, isHost: Boolean(value.isHost) };
  } catch {
    return null;
  }
}

function saveTurnPlaylistSession(session: TurnPlaylistSession): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(`${TURN_PLAYLIST_SESSION_PREFIX}${session.code}`, JSON.stringify(session));
    window.localStorage.setItem(TURN_PLAYLIST_LAST_SESSION, session.code);
  } catch {
    // La sala sigue viva durante esta sesión aunque el navegador bloquee el almacenamiento local.
  }
}

function removeTurnPlaylistSession(session: TurnPlaylistSession): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(`${TURN_PLAYLIST_SESSION_PREFIX}${session.code}`);
    if (window.localStorage.getItem(TURN_PLAYLIST_LAST_SESSION) === session.code) {
      window.localStorage.removeItem(TURN_PLAYLIST_LAST_SESSION);
    }
  } catch {
    // No bloquear la salida si el navegador no permite modificar localStorage.
  }
}

function turnPlaylistError(reason?: string): string {
  switch (reason) {
    case "not_found": return "No encontramos esa sala. Revisa el código y vuelve a intentarlo.";
    case "expired": return "Esta sala expiró después de un tiempo sin actividad.";
    case "ended": return "La persona anfitriona terminó esta playlist.";
    case "unknown_participant": return "Esta sesión ya no pertenece a la sala. Vuelve a unirte con el enlace.";
    case "not_your_turn": return "Todavía no es tu turno. Espera a que cada participante agregue su canción.";
    case "waiting_for_players": return "Invita al menos a otra persona para empezar los turnos.";
    case "duplicate_track": return "Esa canción ya está en la playlist.";
    case "room_full": return "La sala alcanzó el máximo de 20 participantes.";
    case "playlist_full": return "La playlist alcanzó el máximo de canciones.";
    case "database_required": return "Las playlists compartidas necesitan una base de datos configurada en el servidor.";
    case "origin_rejected": return "La solicitud no se pudo validar. Recarga ONDA e inténtalo de nuevo.";
    default: return "No se pudo completar la acción. Inténtalo de nuevo.";
  }
}

export default function TurnPlaylist({ seed }: { seed: Track | null }) {
  const [initialRoom] = useState(() => {
    if (typeof window === "undefined") return { inviteCode: "", session: null as TurnPlaylistSession | null };
    const params = new URLSearchParams(window.location.search);
    const inviteCode = params.get("turnPlaylist")?.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6) ?? "";
    return { inviteCode, session: readTurnPlaylistSession(inviteCode || undefined) };
  });
  const [session, setSession] = useState<TurnPlaylistSession | null>(initialRoom.session);
  const [snapshot, setSnapshot] = useState<TurnPlaylistSnapshot | null>(null);
  const [participantName, setParticipantName] = useState(initialRoom.session?.name ?? "");
  const [playlistTitle, setPlaylistTitle] = useState(seed ? `Pasa el control · ${seed.title}` : "Pasa el control");
  const [joinCode, setJoinCode] = useState(initialRoom.inviteCode);
  const [formMode, setFormMode] = useState<"create" | "join">(initialRoom.inviteCode ? "join" : "create");
  const [roomBusy, setRoomBusy] = useState(false);
  const [roomError, setRoomError] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<Track[]>([]);
  const [searchResultsFor, setSearchResultsFor] = useState("");
  const [searchingFor, setSearchingFor] = useState("");
  const [searchError, setSearchError] = useState("");
  const [addingKey, setAddingKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const clientReady = useSyncExternalStore(() => () => {}, () => true, () => false);

  const roomCode = session?.code;
  const roomToken = session?.token;
  useEffect(() => {
    if (!roomCode || !roomToken) return;
    let active = true;
    const refresh = async () => {
      try {
        const result = await requestTurnPlaylist({ action: "state", code: roomCode, token: roomToken });
        if (!active) return;
        if (result.ok && result.state) {
          setSnapshot(result.state);
          setRoomError("");
        } else if (["not_found", "expired", "ended", "unknown_participant"].includes(result.reason ?? "")) {
          const previous = readTurnPlaylistSession(roomCode);
          if (previous) removeTurnPlaylistSession(previous);
          setSnapshot(null);
          setSession(null);
          setRoomError(turnPlaylistError(result.reason));
        } else {
          setRoomError(turnPlaylistError(result.reason));
        }
      } catch {
        if (active) setRoomError("No se pudo actualizar la sala. Comprueba tu conexión.");
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 2500);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [roomCode, roomToken]);

  const searchRoomCode = session?.code;
  const myTurn = Boolean(snapshot?.isMyTurn && !snapshot.waitingForPlayers);
  const searchBusy = searchQuery.trim().length >= 2 && searchingFor === searchQuery.trim();
  useEffect(() => {
    const query = searchQuery.trim();
    if (!searchRoomCode || !myTurn || query.length < 2) return;
    let active = true;
    const timer = window.setTimeout(() => {
      setSearchingFor(query);
      setSearchError("");
      void (async () => {
        try {
          const response = await apiFetch(`/api/spotify/search?q=${encodeURIComponent(query)}&type=track&limit=12&market=from_token`, {
            headers: sessionHeaders(),
            cache: "no-store",
          });
          const result = await response.json().catch(() => ({})) as SearchResults & { error?: { message?: string } };
          if (!active) return;
          if (!response.ok) {
            setSearchError(result.error?.message ?? "No se pudo buscar en Spotify.");
            setSearchResults([]);
            setSearchResultsFor(query);
            return;
          }
          setSearchResults((result.tracks?.items ?? []).map((track) => toTrack(track)));
          setSearchResultsFor(query);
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
  }, [searchQuery, searchRoomCode, myTurn]);

  const createRoom = async () => {
    const cleanName = participantName.trim();
    const cleanTitle = playlistTitle.trim();
    if (!cleanName || !cleanTitle) return;
    setRoomBusy(true);
    setRoomError("");
    try {
      const result = await requestTurnPlaylist({ action: "create", title: cleanTitle, name: cleanName });
      if (!result.ok || !result.code || !result.token || !result.state) {
        setRoomError(turnPlaylistError(result.reason));
        return;
      }
      const nextSession = { code: result.code, token: result.token, name: cleanName, isHost: true };
      saveTurnPlaylistSession(nextSession);
      setSession(nextSession);
      setSnapshot(result.state);
      toast("Playlist de ONDA creada. Invita a tu grupo para empezar los turnos.");
    } catch {
      setRoomError("No se pudo crear la sala. Inténtalo de nuevo.");
    } finally {
      setRoomBusy(false);
    }
  };

  const joinRoom = async () => {
    const cleanName = participantName.trim();
    const cleanCode = joinCode.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
    if (!cleanName || cleanCode.length !== 6) return;
    setRoomBusy(true);
    setRoomError("");
    try {
      const result = await requestTurnPlaylist({ action: "join", code: cleanCode, name: cleanName });
      if (!result.ok || !result.token || !result.state) {
        setRoomError(turnPlaylistError(result.reason));
        return;
      }
      const nextSession = { code: cleanCode, token: result.token, name: cleanName, isHost: false };
      saveTurnPlaylistSession(nextSession);
      setSession(nextSession);
      setSnapshot(result.state);
      toast(`Te uniste a «${result.state.title}» en ONDA.`);
    } catch {
      setRoomError("No se pudo unir a la sala. Inténtalo de nuevo.");
    } finally {
      setRoomBusy(false);
    }
  };

  const addTrack = async (track: Track) => {
    if (!session || !snapshot?.isMyTurn || snapshot.waitingForPlayers) return;
    setAddingKey(track.key);
    setRoomError("");
    try {
      const result = await requestTurnPlaylist({ action: "add", code: session.code, token: session.token, track });
      if (!result.ok || !result.state) {
        setRoomError(turnPlaylistError(result.reason));
        if (result.reason === "not_your_turn") {
          const latest = await requestTurnPlaylist({ action: "state", code: session.code, token: session.token });
          if (latest.ok && latest.state) setSnapshot(latest.state);
        }
        return;
      }
      setSnapshot(result.state);
      setSearchQuery("");
      setSearchResults([]);
      setSearchResultsFor("");
      toast(`«${track.title}» quedó en la playlist. Le toca a ${result.state.currentTurnName}.`);
    } catch {
      setRoomError("No se pudo agregar la canción. Inténtalo de nuevo.");
    } finally {
      setAddingKey(null);
    }
  };

  const shareInvite = async () => {
    if (!session) return;
    const link = `${window.location.origin}/?turnPlaylist=${encodeURIComponent(session.code)}`;
    try {
      await navigator.clipboard.writeText(link);
    } catch {
      const textArea = document.createElement("textarea");
      textArea.value = link;
      textArea.style.position = "fixed";
      textArea.style.opacity = "0";
      document.body.appendChild(textArea);
      textArea.select();
      document.execCommand("copy");
      textArea.remove();
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
    toast("Enlace de invitación copiado. Se abre directamente en ONDA.");
  };

  // Confirmación propia: window.confirm se descarta en silencio en el WebView de Android.
  const [confirmEndRoom, setConfirmEndRoom] = useState(false);
  const leaveRoom = async () => {
    if (!session) return;
    if (session.isHost && !confirmEndRoom) {
      setConfirmEndRoom(true);
      return;
    }
    setConfirmEndRoom(false);
    setRoomBusy(true);
    try {
      const result = await requestTurnPlaylist({
        action: session.isHost ? "end" : "leave",
        code: session.code,
        token: session.token,
      });
      if (!result.ok) {
        setRoomError(turnPlaylistError(result.reason));
        return;
      }
      removeTurnPlaylistSession(session);
      setSession(null);
      setSnapshot(null);
      setSearchQuery("");
      setSearchResults([]);
      setRoomError("");
      toast(session.isHost ? "Playlist terminada." : "Saliste de la playlist.");
    } catch {
      setRoomError("No se pudo salir de la sala. Inténtalo de nuevo.");
    } finally {
      setRoomBusy(false);
    }
  };

  if (!clientReady) {
    return (
      <section className={`${panel} mb-8`}>
        <p className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-[0.17em] text-amber-200"><Users className="h-4 w-4" /> Pasa el control · solo en ONDA</p>
        <div className="mt-4 flex items-center gap-2 text-xs text-sub"><Loader2 className="h-4 w-4 animate-spin" /> Cargando tu sala…</div>
      </section>
    );
  }

  return (
    <section className={`${panel} mb-8`}>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-[0.17em] text-amber-200"><Users className="h-4 w-4" /> Pasa el control · solo en ONDA</p>
          <h2 className="mt-1 text-xl font-extrabold">Una playlist, canción por turno</h2>
          <p className="mt-2 max-w-2xl text-xs leading-relaxed text-sub">Crea una sala y comparte el enlace. Cada persona agrega una canción desde ONDA; el servidor no habilita el siguiente turno hasta que todo el grupo haya participado. La lista no se crea ni se modifica en Spotify.</p>
        </div>
        {session && (
          <button type="button" onClick={() => void shareInvite()} className="inline-flex items-center justify-center gap-2 rounded-full bg-amber-200 px-4 py-2.5 text-xs font-extrabold text-black transition-transform hover:scale-[1.03]">
            {copied ? <Check className="h-4 w-4" /> : <Link2 className="h-4 w-4" />}{copied ? "Enlace copiado" : "Invitar"}
          </button>
        )}
      </div>

      {roomError && <p role="status" className="mt-4 rounded-xl border border-amber-200/20 bg-amber-200/[0.07] px-3 py-2 text-xs leading-relaxed text-amber-100">{roomError}</p>}

      {!session ? (
        <>
          <div className="mt-5 max-w-sm">
            <label className="block text-[11px] font-bold uppercase tracking-wider text-white/50" htmlFor="turn-playlist-name">Tu nombre en la sala</label>
            <input id="turn-playlist-name" value={participantName} onChange={(event) => setParticipantName(event.target.value)} maxLength={40} className="mt-1.5 h-10 w-full rounded-xl border border-white/10 bg-black/25 px-3 text-sm outline-none focus:border-amber-200/60" placeholder="¿Cómo te llamas?" />
          </div>
          <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <article className={`rounded-2xl border p-4 ${formMode === "create" ? "border-amber-200/30 bg-amber-200/[0.05]" : "border-white/[0.07] bg-black/15"}`}>
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-extrabold">Crear una playlist</h3>
                  <p className="mt-1 text-[11px] text-sub">Abre una sala nueva y comparte el código.</p>
                </div>
                <button type="button" onClick={() => setFormMode("create")} className="rounded-full px-3 py-1.5 text-[11px] font-bold text-amber-100 hover:bg-white/[0.06]">Crear</button>
              </div>
              <label className="mt-4 block text-[11px] font-bold uppercase tracking-wider text-white/50" htmlFor="turn-playlist-title">Nombre de la playlist</label>
              <input id="turn-playlist-title" value={playlistTitle} onChange={(event) => setPlaylistTitle(event.target.value)} maxLength={60} className="mt-1.5 h-10 w-full rounded-xl border border-white/10 bg-black/25 px-3 text-sm outline-none focus:border-amber-200/60" placeholder="Pasa el control" />
              <button type="button" disabled={roomBusy || !participantName.trim() || !playlistTitle.trim()} onClick={() => void createRoom()} className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-full bg-amber-200 px-4 py-2.5 text-xs font-extrabold text-black transition-transform hover:scale-[1.01] disabled:cursor-not-allowed disabled:opacity-50">
                {roomBusy && formMode === "create" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Users className="h-4 w-4" />}{roomBusy && formMode === "create" ? "Creando sala…" : "Crear playlist de ONDA"}
              </button>
            </article>

            <article className={`rounded-2xl border p-4 ${formMode === "join" ? "border-amber-200/30 bg-amber-200/[0.05]" : "border-white/[0.07] bg-black/15"}`}>
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-extrabold">Unirme a una playlist</h3>
                  <p className="mt-1 text-[11px] text-sub">Abre el enlace recibido o escribe el código.</p>
                </div>
                <button type="button" onClick={() => setFormMode("join")} className="rounded-full px-3 py-1.5 text-[11px] font-bold text-amber-100 hover:bg-white/[0.06]">Unirme</button>
              </div>
              <label className="mt-4 block text-[11px] font-bold uppercase tracking-wider text-white/50" htmlFor="turn-playlist-code">Código de sala</label>
              <input id="turn-playlist-code" value={joinCode} onFocus={() => setFormMode("join")} onChange={(event) => setJoinCode(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6))} maxLength={6} className="mt-1.5 h-10 w-full rounded-xl border border-white/10 bg-black/25 px-3 font-mono text-sm tracking-[0.2em] outline-none focus:border-amber-200/60" placeholder="ABC234" />
              <button type="button" disabled={roomBusy || !participantName.trim() || joinCode.replace(/[^A-Z0-9]/gi, "").length !== 6} onClick={() => void joinRoom()} className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-full border border-white/15 bg-white/[0.06] px-4 py-2.5 text-xs font-extrabold transition-colors hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50">
                {roomBusy && formMode === "join" ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRight className="h-4 w-4" />}{roomBusy && formMode === "join" ? "Uniéndote…" : "Unirme en ONDA"}
              </button>
            </article>
          </div>
        </>
      ) : snapshot ? (
        <>
          <div className="mt-5 flex flex-wrap items-end justify-between gap-3 rounded-2xl border border-amber-200/15 bg-amber-200/[0.05] p-4">
            <div className="min-w-0">
              <p className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-amber-100/70">Playlist de ONDA · código {snapshot.code}</p>
              <h3 className="mt-1 truncate text-lg font-extrabold">{snapshot.title}</h3>
              <p className="mt-1 text-[11px] text-sub">Comparte la invitación para que el grupo se una desde ONDA. Las canciones se guardan aquí, no en Spotify.</p>
            </div>
            <div className="flex shrink-0 flex-wrap gap-2">
              <button type="button" onClick={() => void shareInvite()} className="inline-flex items-center gap-2 rounded-full bg-amber-200 px-3.5 py-2 text-[11px] font-extrabold text-black">{copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}{copied ? "Copiado" : "Copiar invitación"}</button>
              <button type="button" disabled={roomBusy} onClick={() => void leaveRoom()} className="inline-flex items-center gap-2 rounded-full border border-white/10 px-3.5 py-2 text-[11px] font-bold text-white/70 hover:bg-white/[0.06] disabled:opacity-50">{roomBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : session.isHost ? <X className="h-3.5 w-3.5" /> : <LogOut className="h-3.5 w-3.5" />}{session.isHost ? "Terminar" : "Salir"}</button>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1.5fr)_minmax(220px,0.8fr)]">
            <div className="rounded-2xl border border-white/[0.07] bg-black/20 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-[11px] font-extrabold uppercase tracking-[0.16em] text-white/45">Ronda {snapshot.currentRound}</p>
                  <motion.p
                    key={`${snapshot.currentRound}:${snapshot.currentTurnName}:${snapshot.isMyTurn ? "my-turn" : "other-turn"}:${snapshot.waitingForPlayers ? "waiting" : "active"}`}
                    initial={{ opacity: 0, y: 7 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.24, ease: "easeOut" }}
                    className="mt-1 text-sm font-extrabold"
                  >
                    {snapshot.waitingForPlayers ? "Esperando a alguien más" : snapshot.isMyTurn ? "Tu turno" : `Turno de ${snapshot.currentTurnName}`}
                  </motion.p>
                </div>
                <span className="rounded-full border border-white/10 px-3 py-1.5 text-[11px] font-bold text-white/60">{snapshot.participants.length} {snapshot.participants.length === 1 ? "persona" : "personas"}</span>
              </div>
              {snapshot.waitingForPlayers ? (
                <p className="mt-3 text-xs leading-relaxed text-sub">Invita al menos a otra persona. Cuando se una, empiezan las rondas y cada participante podrá agregar una canción antes de volver a tener el turno.</p>
              ) : snapshot.isMyTurn ? (
                <p className="mt-3 flex items-center gap-2 text-xs font-bold text-green-hi"><Check className="h-4 w-4" /> ¡Te toca! Busca una canción y agrégala para pasar el turno.</p>
              ) : (
                <p className="mt-3 text-xs leading-relaxed text-sub">Tu canción de esta ronda ya está en la lista. Espera a que participen las demás personas.</p>
              )}
            </div>
            <div className="rounded-2xl border border-white/[0.07] bg-black/20 p-4">
              <p className="flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-[0.16em] text-white/45"><Users className="h-3.5 w-3.5" /> Participantes</p>
              <ul className="mt-3 space-y-2">
                {snapshot.participants.map((participant, index) => (
                  <li key={`${participant.name}-${index}`} className="flex items-center gap-2 text-xs">
                    <span className={`turn-indicator h-2 w-2 rounded-full ${participant.isCurrentTurn && !snapshot.waitingForPlayers ? "turn-indicator--active bg-amber-200" : "bg-white/20"}`} />
                    <span className="min-w-0 flex-1 truncate font-semibold">{participant.name}{participant.isMe ? " (tú)" : ""}</span>
                    {participant.isHost && <span className="text-[11px] font-bold uppercase tracking-wider text-amber-100/70">Anfitrión</span>}
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {myTurn && (
            <div className="mt-3 rounded-2xl border border-green/20 bg-green/5 p-4">
              <label htmlFor="turn-playlist-search" className="flex items-center gap-2 text-xs font-extrabold"><Search className="h-4 w-4 text-green-hi" /> Busca la canción que quieres agregar</label>
              <div className="relative mt-2">
                <input id="turn-playlist-search" value={searchQuery} onChange={(event) => { setSearchQuery(event.target.value); setSearchError(""); }} maxLength={100} className="h-11 w-full rounded-xl border border-white/10 bg-black/30 px-4 pr-10 text-sm outline-none focus:border-green/60" placeholder="Canción o artista…" />
                {searchQuery && <button type="button" onClick={() => { setSearchQuery(""); setSearchError(""); setSearchingFor(""); }} aria-label="Limpiar búsqueda" className="absolute right-3 top-1/2 -translate-y-1/2 text-white/45 hover:text-white"><X className="h-4 w-4" /></button>}
              </div>
              {searchBusy && <p className="mt-3 flex items-center gap-2 text-xs text-sub"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Buscando en Spotify…</p>}
              {searchError && <p role="status" className="mt-2 text-xs text-amber-100">{searchError}</p>}
              {searchResultsFor === searchQuery.trim() && searchResults.length > 0 && (
                <motion.ul layout className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <AnimatePresence initial={false}>
                    {searchResults.filter((track) => !snapshot.entries.some((entry) => entry.track.spotifyId === track.spotifyId)).map((track) => (
                      <motion.li
                        key={track.key}
                        layout
                        initial={{ opacity: 0, y: 8, scale: 0.98 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: -5, scale: 0.98 }}
                        transition={{ duration: 0.2, ease: "easeOut" }}
                        className="flex min-w-0 items-center gap-2 rounded-xl bg-black/25 p-2"
                      >
                        <Cover src={track.image} alt="" className="h-10 w-10 shrink-0" rounded="rounded-lg" />
                        <span className="min-w-0 flex-1"><span className="block truncate text-xs font-bold">{track.title}</span><span className="block truncate text-[11px] text-sub">{artistLine(track)}</span></span>
                        <motion.button type="button" whileHover={{ scale: 1.08 }} whileTap={{ scale: 0.92 }} disabled={addingKey !== null} onClick={() => void addTrack(track)} aria-label={`Agregar ${track.title}`} className="rounded-full bg-green/15 p-2 text-green-hi hover:bg-green/25 disabled:opacity-40"><ArrowRight className="h-4 w-4" /></motion.button>
                      </motion.li>
                    ))}
                  </AnimatePresence>
                </motion.ul>
              )}
              {searchResultsFor === searchQuery.trim() && searchResults.length > 0 && searchResults.every((track) => snapshot.entries.some((entry) => entry.track.spotifyId === track.spotifyId)) && <p className="mt-3 text-xs text-sub">Todas las canciones de esta búsqueda ya están en la playlist.</p>}
              {searchResultsFor === searchQuery.trim() && searchQuery.trim().length >= 2 && searchResults.length === 0 && !searchBusy && !searchError && <p className="mt-3 text-xs text-sub">No encontramos canciones para esa búsqueda.</p>}
            </div>
          )}

          <div className="mt-3 rounded-2xl border border-white/[0.07] bg-black/15 p-4">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-xs font-extrabold uppercase tracking-[0.16em] text-white/65">Playlist compartida</h3>
              <span className="text-[11px] text-white/40">{snapshot.entries.length} {snapshot.entries.length === 1 ? "canción" : "canciones"}</span>
            </div>
            {snapshot.entries.length === 0 ? (
              <p className="mt-3 rounded-xl border border-dashed border-white/10 px-3 py-5 text-center text-xs text-sub">La playlist empieza cuando se una alguien más y la primera persona agregue una canción.</p>
            ) : (
              <motion.ol layout className="mt-3 space-y-2">
                <AnimatePresence initial={false}>
                  {snapshot.entries.map((entry, index) => (
                    <motion.li
                      key={entry.id}
                      layout
                      initial={{ opacity: 0, x: -12, scale: 0.99 }}
                      animate={{ opacity: 1, x: 0, scale: 1 }}
                      exit={{ opacity: 0, x: 12, scale: 0.99 }}
                      transition={{ duration: 0.28, ease: "easeOut" }}
                      className="flex min-w-0 items-center gap-3 rounded-xl bg-white/[0.035] p-2.5"
                    >
                      <span className="w-5 shrink-0 text-center text-[11px] font-bold text-white/35">{index + 1}</span>
                      <Cover src={entry.track.image} alt="" className="h-10 w-10 shrink-0" rounded="rounded-lg" />
                      <span className="min-w-0 flex-1"><span className="block truncate text-xs font-bold">{entry.track.title}</span><span className="block truncate text-[11px] text-sub">{artistLine(entry.track)}</span></span>
                      <span className="shrink-0 text-right text-[11px] leading-relaxed text-white/45">Ronda {entry.round}<br />por {entry.byName}</span>
                    </motion.li>
                  ))}
                </AnimatePresence>
              </motion.ol>
            )}
          </div>
        </>
      ) : (
        <div className="mt-5 flex items-center gap-2 rounded-xl bg-black/20 p-4 text-xs text-sub">{roomError ? <span>La sala no está disponible por el momento. Reintenta en unos segundos.</span> : <><Loader2 className="h-4 w-4 animate-spin" /> Conectando con la sala…</>}</div>
      )}
      {confirmEndRoom && (
        <ConfirmDialog
          open
          title="¿Terminar esta playlist para todos?"
          message="La sala dejará de aceptar canciones y todos los participantes saldrán. La playlist quedará como está."
          confirmLabel="Terminar para todos"
          onConfirm={() => void leaveRoom()}
          onCancel={() => setConfirmEndRoom(false)}
        />
      )}
    </section>
  );
}

