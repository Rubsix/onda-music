import { randomBytes, randomInt } from "node:crypto";
import type { Track } from "@/lib/types";
import { createStoredJam, mutateStoredJam, readStoredJam } from "@/lib/jam-persistence";

export interface JamGuestInfo { name: string; lastSeen: number }
export interface JamSnapshot { track: Track | null; positionMs: number; paused: boolean; queue: Track[]; queueIndex: number }
export interface JamRequestInfo { id: string; track: Track; byName: string; at: number; votes?: string[] }
export interface JamRequestLite { id: string; title: string; artist: string; byName: string; image: string | null; votes: number; voted: boolean }
export interface JamReactionInfo { id: string; emoji: string; byName: string; at: number }
/** Mensaje del chat del Jam: corto, sin enlaces activos y visible para toda la sala. */
export interface JamMessageInfo { id: string; text: string; byName: string; at: number; host?: boolean }
/** Duelo (Laboratorio): dos canciones, cada quien vota una; la ganadora suena después. */
/**
 * Quién maneja la cola del Jam: "host" (los invitados solo piden canciones), "add" (todos
 * añaden a la cola; solo el anfitrión quita) o "free" (elección libre: todos añaden y quitan).
 */
export type JamQueueMode = "host" | "add" | "free";
export const JAM_QUEUE_MODES: readonly JamQueueMode[] = ["host", "add", "free"];
/** Cambio en la cola pedido por un invitado; lo aplica el anfitrión en su siguiente latido. */
export type JamQueueOp =
  | { id: string; kind: "add"; track: Track; byName: string; at: number }
  | { id: string; kind: "remove"; key: string; title: string; byName: string; at: number };
export interface JamDuelInfo { id: string; a: Track; b: Track; votesA: string[]; votesB: string[]; endsAt: number }
export interface JamDuelSide { title: string; artist: string; image: string | null; votes: number }
export interface JamDuelLite { id: string; a: JamDuelSide; b: JamDuelSide; endsAt: number; myVote: "a" | "b" | null }
export const JAM_DUEL_MS = 45_000;
export interface JamSession extends JamSnapshot {
  code: string; hostToken: string; hostName: string; createdAt: number; beatAt: number; guests: Record<string, JamGuestInfo>;
  /** Hora del servidor a la que corresponde positionMs (el anfitrión la mide al enviarla). */
  positionAt?: number;
  requests: JamRequestInfo[]; reactions: JamReactionInfo[]; messages?: JamMessageInfo[];
  duel?: JamDuelInfo | null;
  queueMode?: JamQueueMode;
  queueOps?: JamQueueOp[];
}
export interface JamPublicState extends JamSnapshot { queueMode: JamQueueMode; hostName: string; beatAt: number; positionAt: number; guestCount: number; hostOnline: boolean; requests: JamRequestLite[]; reactions: JamReactionInfo[]; messages: JamMessageInfo[]; duel?: JamDuelLite | null }
const HOST_TIMEOUT_MS = 60_000;
const GUEST_TIMEOUT_MS = 30_000;
const SESSION_MAX_AGE_MS = 6 * 3_600_000;
const HOST_RECONNECT_GRACE_MS = SESSION_MAX_AGE_MS;
const QUEUE_CAP = 60;
const REQUEST_CAP = 12;
const QUEUE_OPS_CAP = 30;
const REACTION_CAP = 40;
const REACTION_TTL_MS = 15_000;
const REACTION_EMOJIS = new Set(["🔥", "❤️", "😂", "🎉", "👏", "🤩"]);
const MESSAGE_CAP = 40;
const MESSAGE_MAX_CHARS = 140;
/** Limpia el texto del chat: sin saltos de línea ni caracteres de control, y como máximo 140 caracteres. */
export function cleanJamMessage(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e]/g, " ").replace(/\s+/g, " ").trim().slice(0, MESSAGE_MAX_CHARS);
}
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const normalizeCode = (raw: string) => raw.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12);
const cleanName = (raw: string, fallback: string) => String(raw).trim().slice(0, 40) || fallback;
function randomCode(): string { return Array.from({ length: 6 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join(""); }
function pruneGuests(session: JamSession, now: number) {
  for (const [token, guest] of Object.entries(session.guests)) {
    if (now - guest.lastSeen <= GUEST_TIMEOUT_MS) continue;
    delete session.guests[token];
    for (const request of session.requests ?? []) {
      request.votes = (request.votes ?? []).filter((voter) => voter !== token);
    }
    if (session.duel) {
      session.duel.votesA = session.duel.votesA.filter((voter) => voter !== token);
      session.duel.votesB = session.duel.votesB.filter((voter) => voter !== token);
    }
  }
}
function requestLites(session: JamSession, voterToken?: string): JamRequestLite[] {
  return [...(session.requests ?? [])]
    .sort((a, b) => (b.votes?.length ?? 0) - (a.votes?.length ?? 0) || b.at - a.at)
    .map((request) => {
      const votes = Array.isArray(request.votes) ? request.votes : [];
      return {
        id: request.id,
        title: request.track.title,
        artist: request.track.artists[0]?.name ?? "",
        byName: request.byName,
        image: request.track.image,
        votes: votes.length,
        voted: voterToken ? votes.includes(voterToken) : false,
      };
    });
}
export function duelLite(duel: JamDuelInfo | null | undefined, voterToken?: string): JamDuelLite | null {
  if (!duel) return null;
  const side = (track: Track, votes: string[]): JamDuelSide => ({ title: track.title, artist: track.artists[0]?.name ?? "", image: track.image, votes: votes.length });
  return {
    id: duel.id, a: side(duel.a, duel.votesA), b: side(duel.b, duel.votesB), endsAt: duel.endsAt,
    myVote: voterToken ? (duel.votesA.includes(voterToken) ? "a" : duel.votesB.includes(voterToken) ? "b" : null) : null,
  };
}
/** Ganadora del duelo: más votos; si empatan, la A (la que eligió primero el anfitrión). */
export function duelWinner(duel: Pick<JamDuelInfo, "a" | "b" | "votesA" | "votesB">): Track {
  return duel.votesB.length > duel.votesA.length ? duel.b : duel.a;
}
function publicState(session: JamSession, voterToken?: string): JamPublicState {
  const now = Date.now();
  return {
    hostName: session.hostName,
    queueMode: session.queueMode ?? "host",
    beatAt: session.beatAt,
    positionAt: session.positionAt ?? session.beatAt,
    guestCount: Object.keys(session.guests).length,
    hostOnline: isJamAlive(session),
    track: session.track,
    positionMs: session.positionMs,
    paused: session.paused,
    queue: session.queue,
    queueIndex: session.queueIndex,
    requests: requestLites(session, voterToken),
    reactions: (session.reactions ?? []).filter((reaction) => now - reaction.at < REACTION_TTL_MS),
    messages: (session.messages ?? []).slice(-30),
    duel: duelLite(session.duel, voterToken),
  };
}
function cleanTrack(raw: unknown): Track | null {
  if (!raw || typeof raw !== "object") return null;
  const track = raw as Track;
  if (typeof track.key !== "string" || !track.key || typeof track.title !== "string") return null;
  return {
    key: track.key.slice(0, 200), title: track.title.slice(0, 200),
    spotifyId: typeof track.spotifyId === "string" ? track.spotifyId.slice(0, 200) : null,
    uri: typeof track.uri === "string" ? track.uri.slice(0, 300) : null,
    artists: Array.isArray(track.artists) ? track.artists.slice(0, 20).filter((artist) => typeof artist?.name === "string").map((artist) => ({ name: artist.name.slice(0, 100), id: typeof artist.id === "string" ? artist.id.slice(0, 200) : null })) : [],
    album: track.album && typeof track.album.name === "string" ? { name: track.album.name.slice(0, 200), id: typeof track.album.id === "string" ? track.album.id.slice(0, 200) : null } : null,
    image: typeof track.image === "string" && track.image.startsWith("https://") ? track.image.slice(0, 2048) : null,
    durationMs: Math.max(0, Math.min(86_400_000, Number(track.durationMs) || 0)), explicit: Boolean(track.explicit),
    videoId: typeof track.videoId === "string" && /^[\w-]{11}$/.test(track.videoId) ? track.videoId : undefined,
  };
}
function sanitizeSnapshot(input: Partial<JamSnapshot>): JamSnapshot {
  const queue = Array.isArray(input.queue) ? input.queue.slice(0, QUEUE_CAP).map(cleanTrack).filter((track): track is Track => Boolean(track)) : [];
  return { track: cleanTrack(input.track), positionMs: Math.max(0, Math.min(86_400_000, Math.floor(Number(input.positionMs) || 0))),
    paused: Boolean(input.paused), queue, queueIndex: Math.max(0, Math.min(Math.max(0, queue.length - 1), Math.floor(Number(input.queueIndex) || 0))) };
}
/**
 * Momento (hora del servidor) en que el anfitrión midió su posición. Lo estima el
 * anfitrión con su reloj ya ajustado al del servidor; así se descuenta el viaje por la
 * red. Si falta o no es creíble, se usa la hora de llegada.
 */
export function cleanPositionAt(raw: unknown, now: number): number {
  const at = Math.floor(Number(raw));
  if (!Number.isFinite(at) || at <= 0) return now;
  return Math.max(now - 5_000, Math.min(now, at));
}
function decode(raw: string | null): JamSession | null {
  try {
    const session = raw ? JSON.parse(raw) as JamSession : null;
    if (!session || Date.now() - session.createdAt > SESSION_MAX_AGE_MS) return null;
    // Compatibilidad con Jams creados antes de añadir solicitudes y reacciones.
    session.requests ??= [];
    for (const request of session.requests) request.votes ??= [];
    session.reactions ??= [];
    return session;
  } catch { return null; }
}
async function mutate<T>(code: string, operation: (session: JamSession | null) => { result: T; delete?: boolean }): Promise<T> {
  return mutateStoredJam(normalizeCode(code), (raw) => {
    const session = decode(raw);
    const outcome = operation(session);
    return { result: outcome.result, value: session && !outcome.delete ? JSON.stringify(session) : null,
      ttl: session ? Math.ceil((SESSION_MAX_AGE_MS - (Date.now() - session.createdAt)) / 1000) : 1 };
  });
}
export async function createJamSession(hostName: string, snapshot: Partial<JamSnapshot>, positionAt?: number): Promise<JamSession> {
  const now = Date.now();
  for (let attempt = 0; attempt < 10; attempt++) {
    const session: JamSession = {
      ...sanitizeSnapshot(snapshot),
      code: randomCode(),
      hostToken: randomBytes(24).toString("base64url"),
      hostName: cleanName(hostName, "Anfitrión"),
      createdAt: now,
      beatAt: now,
      positionAt: cleanPositionAt(positionAt, now),
      guests: {},
      requests: [],
      reactions: [],
    };
    if (await createStoredJam(session.code, JSON.stringify(session), Math.ceil(SESSION_MAX_AGE_MS / 1000))) return session;
  }
  throw new Error("No se pudo generar un código Jam.");
}
export async function getJamSession(code: string): Promise<JamSession | null> { return decode(await readStoredJam(normalizeCode(code))); }
export function isJamAlive(session: JamSession): boolean { return Date.now() - session.beatAt <= HOST_TIMEOUT_MS; }

export async function heartbeatJam(
  code: string,
  token: string,
  snapshot: Partial<JamSnapshot>,
  positionAt?: number,
  /** Solo la interfaz del anfitrión aplica los cambios de los invitados; el latido nativo en segundo plano no. */
  takeOps = false,
): Promise<{
  ok: boolean;
  reason?: string;
  guests?: { name: string }[];
  requests?: JamRequestLite[];
  reactions?: JamReactionInfo[];
  messages?: JamMessageInfo[];
  duel?: JamDuelLite | null;
  queueMode?: JamQueueMode;
  queueOps?: JamQueueOp[];
}> {
  return mutate<{
    ok: boolean;
    reason?: string;
    guests?: { name: string }[];
    requests?: JamRequestLite[];
    reactions?: JamReactionInfo[];
    messages?: JamMessageInfo[];
    duel?: JamDuelLite | null;
    queueMode?: JamQueueMode;
    queueOps?: JamQueueOp[];
  }>(code, (session) => {
    if (!session) return { result: { ok: false, reason: "not_found" } };
    if (session.hostToken !== token) return { result: { ok: false, reason: "host_changed" } };
    const now = Date.now();
    Object.assign(session, sanitizeSnapshot(snapshot), { beatAt: now, positionAt: cleanPositionAt(positionAt, now) });
    pruneGuests(session, session.beatAt);
    session.requests ??= [];
    session.reactions = (session.reactions ?? []).filter((reaction) => session.beatAt - reaction.at < REACTION_TTL_MS);
    return {
      result: {
        ok: true,
        guests: Object.values(session.guests).map((guest) => ({ name: guest.name })),
        requests: requestLites(session, session.hostToken),
        reactions: session.reactions,
        messages: (session.messages ?? []).slice(-30),
        duel: duelLite(session.duel, session.hostToken),
        queueMode: session.queueMode ?? "host",
        // Los cambios de los invitados se entregan una sola vez, a quien pueda aplicarlos.
        queueOps: takeOps ? takeQueueOps(session) : [],
      },
    };
  });
}
function takeQueueOps(session: JamSession): JamQueueOp[] {
  const ops = session.queueOps ?? [];
  session.queueOps = [];
  return ops;
}
function pushQueueOp(session: JamSession, op: JamQueueOp): void {
  session.queueOps = [...(session.queueOps ?? []), op].slice(-QUEUE_OPS_CAP);
}

/** El anfitrión elige quién maneja la cola. */
export async function setJamQueueMode(code: string, hostToken: string, rawMode: unknown): Promise<{ ok: boolean; reason?: string; queueMode?: JamQueueMode }> {
  return mutate<{ ok: boolean; reason?: string; queueMode?: JamQueueMode }>(code, (session) => {
    if (!session) return { result: { ok: false, reason: "not_found" } };
    if (session.hostToken !== hostToken) return { result: { ok: false, reason: "host_changed" } };
    if (!JAM_QUEUE_MODES.includes(rawMode as JamQueueMode)) return { result: { ok: false, reason: "bad_mode" } };
    session.queueMode = rawMode as JamQueueMode;
    return { result: { ok: true, queueMode: session.queueMode } };
  });
}

/** Un invitado añade una canción a la cola (modos "add" y "free"). */
export async function addJamQueueTrack(code: string, guestToken: string, rawTrack: unknown): Promise<{ ok: boolean; reason?: string }> {
  return mutate<{ ok: boolean; reason?: string }>(code, (session) => {
    if (!session) return { result: { ok: false, reason: "not_found" } };
    const now = Date.now();
    pruneGuests(session, now);
    const guest = session.guests[guestToken];
    if (!guest) return { result: { ok: false, reason: "unknown_guest" } };
    guest.lastSeen = now;
    if ((session.queueMode ?? "host") === "host") return { result: { ok: false, reason: "requests_only" } };
    const track = cleanTrack(rawTrack);
    if (!track) return { result: { ok: false, reason: "bad_track" } };
    pushQueueOp(session, { id: randomBytes(8).toString("base64url"), kind: "add", track, byName: guest.name, at: now });
    return { result: { ok: true } };
  });
}

/** Un invitado quita una canción de la cola (solo en elección libre). */
export async function removeJamQueueTrack(code: string, guestToken: string, rawKey: unknown): Promise<{ ok: boolean; reason?: string }> {
  return mutate<{ ok: boolean; reason?: string }>(code, (session) => {
    if (!session) return { result: { ok: false, reason: "not_found" } };
    const now = Date.now();
    pruneGuests(session, now);
    const guest = session.guests[guestToken];
    if (!guest) return { result: { ok: false, reason: "unknown_guest" } };
    guest.lastSeen = now;
    if ((session.queueMode ?? "host") !== "free") return { result: { ok: false, reason: "host_only" } };
    const key = typeof rawKey === "string" ? rawKey.slice(0, 200) : "";
    const upcoming = session.queue.slice(session.queueIndex + 1).find((track) => track.key === key);
    if (!upcoming) return { result: { ok: false, reason: "not_in_queue" } };
    pushQueueOp(session, { id: randomBytes(8).toString("base64url"), kind: "remove", key, title: upcoming.title, byName: guest.name, at: now });
    return { result: { ok: true } };
  });
}
export async function joinJam(code: string, name: string): Promise<{ ok: boolean; reason?: string; guestToken?: string; state?: JamPublicState }> {
  return mutate<{ ok: boolean; reason?: string; guestToken?: string; state?: JamPublicState }>(code, (session) => {
    if (!session) return { result: { ok: false, reason: "not_found" } };
    const now = Date.now();
    // La sesión sigue siendo válida mientras exista; hostOnline permite que el
    // invitado distinga una pausa/background de un Jam terminado explícitamente.
    pruneGuests(session, now);
    if (Object.keys(session.guests).length >= 80) return { result: { ok: false, reason: "full" } };
    const token = randomBytes(24).toString("base64url");
    session.guests[token] = { name: cleanName(name, "Invitado"), lastSeen: now };
    return { result: { ok: true, guestToken: token, state: publicState(session, token) } };
  });
}
export async function touchJam(
  code: string,
  token: string,
): Promise<{ ok: boolean; reason?: string; state?: JamPublicState }> {
  return mutate<{ ok: boolean; reason?: string; state?: JamPublicState }>(code, (session) => {
    if (!session) return { result: { ok: false, reason: "not_found" } };
    const now = Date.now();
    // Una app Android en segundo plano puede suspender el WebView y sus latidos.
    // Conserva a los invitados durante una ventana de reconexión y deja que el
    // anfitrión original recupere el control con su token persistido.
    if (now - session.beatAt > HOST_RECONNECT_GRACE_MS) return { result: { ok: false, reason: "ended" } };
    pruneGuests(session, now);
    const guest = session.guests[token];
    if (!guest) return { result: { ok: false, reason: "unknown_guest" } };
    guest.lastSeen = now;
    return { result: { ok: true, state: publicState(session, token) } };
  });
}
export async function addJamRequest(
  code: string,
  guestToken: string,
  rawTrack: unknown,
): Promise<{ ok: boolean; reason?: string; count?: number }> {
  return mutate<{ ok: boolean; reason?: string; count?: number }>(code, (session) => {
    if (!session) return { result: { ok: false, reason: "not_found" } };
    const now = Date.now();
    pruneGuests(session, now);
    const guest = session.guests[guestToken];
    if (!guest) return { result: { ok: false, reason: "unknown_guest" } };
    guest.lastSeen = now;
    const track = cleanTrack(rawTrack);
    if (!track) return { result: { ok: false, reason: "bad_track" } };
    session.requests ??= [];
    const existing = session.requests.find((request) => request.track.key === track.key);
    if (existing) {
      existing.votes ??= [];
      if (!existing.votes.includes(guestToken)) existing.votes.push(guestToken);
    } else {
      session.requests.unshift({
        id: randomBytes(10).toString("base64url"),
        track,
        byName: guest.name,
        at: now,
        votes: [guestToken],
      });
      if (session.requests.length > REQUEST_CAP) session.requests.length = REQUEST_CAP;
    }
    return { result: { ok: true, count: session.requests.length } };
  });
}

export async function voteJamRequest(
  code: string,
  requestId: string,
  guestToken?: string,
  hostToken?: string,
): Promise<{ ok: boolean; reason?: string; votes?: number; voted?: boolean }> {
  return mutate<{ ok: boolean; reason?: string; votes?: number; voted?: boolean }>(code, (session) => {
    if (!session) return { result: { ok: false, reason: "not_found" } };
    pruneGuests(session, Date.now());
    const voterToken = guestToken && session.guests[guestToken]
      ? guestToken
      : hostToken && session.hostToken === hostToken
        ? hostToken
        : null;
    if (!voterToken) return { result: { ok: false, reason: "unknown_guest" } };
    const request = session.requests.find((item) => item.id === requestId);
    if (!request) return { result: { ok: false, reason: "request_not_found" } };
    request.votes ??= [];
    const index = request.votes.indexOf(voterToken);
    const voted = index < 0;
    if (voted) request.votes.push(voterToken);
    else request.votes.splice(index, 1);
    return { result: { ok: true, votes: request.votes.length, voted } };
  });
}

export async function dismissJamRequest(code: string, hostToken: string, requestId: string): Promise<boolean> {
  return mutate(code, (session) => {
    if (!session || session.hostToken !== hostToken) return { result: false };
    session.requests ??= [];
    const before = session.requests.length;
    session.requests = session.requests.filter((request) => request.id !== requestId);
    return { result: session.requests.length !== before };
  });
}

export async function getJamRequest(code: string, hostToken: string, requestId: string): Promise<{ ok: boolean; track?: Track }> {
  return mutate(code, (session) => {
    if (!session || session.hostToken !== hostToken) return { result: { ok: false } };
    const request = (session.requests ?? []).find((item) => item.id === requestId);
    return { result: request ? { ok: true, track: request.track } : { ok: false } };
  });
}

/** El anfitrión abre un duelo entre dos canciones (reemplaza el anterior). */
export async function startJamDuel(code: string, hostToken: string, rawA: unknown, rawB: unknown): Promise<{ ok: boolean; reason?: string; duel?: JamDuelLite | null }> {
  return mutate<{ ok: boolean; reason?: string; duel?: JamDuelLite | null }>(code, (session) => {
    if (!session || session.hostToken !== hostToken) return { result: { ok: false, reason: "forbidden" } };
    const a = cleanTrack(rawA), b = cleanTrack(rawB);
    if (!a || !b || a.key === b.key) return { result: { ok: false, reason: "bad_track" } };
    session.duel = { id: randomBytes(8).toString("base64url"), a, b, votesA: [], votesB: [], endsAt: Date.now() + JAM_DUEL_MS };
    return { result: { ok: true, duel: duelLite(session.duel, hostToken) } };
  });
}

/** Un voto por persona (invitado o anfitrión); votar la otra canción cambia el voto. */
export async function voteJamDuel(code: string, duelId: string, side: unknown, guestToken?: string, hostToken?: string): Promise<{ ok: boolean; reason?: string; duel?: JamDuelLite | null }> {
  return mutate<{ ok: boolean; reason?: string; duel?: JamDuelLite | null }>(code, (session) => {
    if (!session) return { result: { ok: false, reason: "not_found" } };
    pruneGuests(session, Date.now());
    const voter = guestToken && session.guests[guestToken] ? guestToken : hostToken && session.hostToken === hostToken ? hostToken : null;
    if (!voter) return { result: { ok: false, reason: "unknown_guest" } };
    const duel = session.duel;
    if (!duel || duel.id !== duelId) return { result: { ok: false, reason: "duel_not_found" } };
    if (Date.now() > duel.endsAt) return { result: { ok: false, reason: "duel_closed", duel: duelLite(duel, voter) } };
    if (side !== "a" && side !== "b") return { result: { ok: false, reason: "bad_side" } };
    duel.votesA = duel.votesA.filter((item) => item !== voter);
    duel.votesB = duel.votesB.filter((item) => item !== voter);
    (side === "a" ? duel.votesA : duel.votesB).push(voter);
    return { result: { ok: true, duel: duelLite(duel, voter) } };
  });
}

/** El anfitrión cierra el duelo: devuelve la ganadora para ponerla a sonar. */
export async function finishJamDuel(code: string, hostToken: string, duelId: string): Promise<{ ok: boolean; reason?: string; track?: Track; votes?: [number, number] }> {
  return mutate<{ ok: boolean; reason?: string; track?: Track; votes?: [number, number] }>(code, (session) => {
    if (!session || session.hostToken !== hostToken) return { result: { ok: false, reason: "forbidden" } };
    const duel = session.duel;
    if (!duel || duel.id !== duelId) return { result: { ok: false, reason: "duel_not_found" } };
    session.duel = null;
    return { result: { ok: true, track: duelWinner(duel), votes: [duel.votesA.length, duel.votesB.length] } };
  });
}

export async function reactJam(
  code: string,
  guestToken: string | undefined,
  hostToken: string | undefined,
  rawEmoji: string,
): Promise<{ ok: boolean; reason?: string; count?: number; reaction?: JamReactionInfo }> {
  if (!REACTION_EMOJIS.has(rawEmoji)) return { ok: false, reason: "bad_emoji" };
  return mutate<{ ok: boolean; reason?: string; count?: number; reaction?: JamReactionInfo }>(code, (session) => {
    if (!session) return { result: { ok: false, reason: "not_found" } };
    const now = Date.now();
    pruneGuests(session, now);
    let byName: string | null = null;
    if (guestToken && session.guests[guestToken]) {
      byName = session.guests[guestToken].name;
      session.guests[guestToken].lastSeen = now;
    } else if (hostToken && session.hostToken === hostToken) byName = session.hostName;
    if (!byName) return { result: { ok: false, reason: "unknown_guest" } };
    session.reactions = (session.reactions ?? []).filter((reaction) => now - reaction.at < REACTION_TTL_MS);
    const reaction: JamReactionInfo = { id: randomBytes(10).toString("base64url"), emoji: rawEmoji, byName, at: now };
    session.reactions.push(reaction);
    if (session.reactions.length > REACTION_CAP) session.reactions.splice(0, session.reactions.length - REACTION_CAP);
    return { result: { ok: true, count: session.reactions.length, reaction } };
  });
}

export async function chatJam(
  code: string,
  guestToken: string | undefined,
  hostToken: string | undefined,
  rawText: unknown,
): Promise<{ ok: boolean; reason?: string; message?: JamMessageInfo }> {
  const text = cleanJamMessage(rawText);
  if (!text) return { ok: false, reason: "empty" };
  return mutate<{ ok: boolean; reason?: string; message?: JamMessageInfo }>(code, (session) => {
    if (!session) return { result: { ok: false, reason: "not_found" } };
    const now = Date.now();
    pruneGuests(session, now);
    let byName: string | null = null;
    let host = false;
    if (guestToken && session.guests[guestToken]) {
      byName = session.guests[guestToken].name;
      session.guests[guestToken].lastSeen = now;
    } else if (hostToken && session.hostToken === hostToken) { byName = session.hostName; host = true; }
    if (!byName) return { result: { ok: false, reason: "unknown_guest" } };
    const message: JamMessageInfo = { id: randomBytes(10).toString("base64url"), text, byName, at: now, ...(host ? { host: true } : {}) };
    session.messages = [...(session.messages ?? []), message].slice(-MESSAGE_CAP);
    return { result: { ok: true, message } };
  });
}

export async function leaveJam(code: string, token: string): Promise<void> {
  await mutate(code, (session) => {
    if (session) {
      delete session.guests[token];
      for (const request of session.requests) request.votes = (request.votes ?? []).filter((voter) => voter !== token);
    }
    return { result: undefined };
  });
}
export async function endJam(code: string, token: string): Promise<boolean> {
  return mutate(code, (session) => {
    const authorized = Boolean(session && session.hostToken === token);
    return { result: authorized, delete: authorized };
  });
}
export async function previewJam(code: string): Promise<{ hostName: string; trackTitle: string; trackArtist: string; guestCount: number; hostOnline: boolean } | null> {
  const session = await getJamSession(code);
  if (!session) return null;
  pruneGuests(session, Date.now());
  return {
    hostName: session.hostName,
    trackTitle: session.track?.title || "",
    trackArtist: session.track?.artists[0]?.name || "",
    guestCount: Object.keys(session.guests).length,
    hostOnline: isJamAlive(session),
  };
}
