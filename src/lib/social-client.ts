"use client";

import { useSyncExternalStore } from "react";
import { apiFetch, getBackendUrl } from "@/lib/backend";
import { isAndroid, Onda } from "@/lib/native";
import type { Track } from "@/lib/types";
import {
  normalizeFriendCode,
  type ChatJam,
  type ChatMessage,
  type ChatTrack,
  type SocialInbox,
  type SocialProfile,
} from "@/lib/social-types";

/*
 * Lado de la app del chat entre amigos. La identidad del chat (no la de
 * Spotify) es una clave aleatoria que solo conoce este dispositivo.
 */

const STORAGE_KEY = "onda.social.v1";
const PENDING_FRIEND_KEY = "onda.pending.friend";
const INBOX_POLL_MS = 20_000;

export interface SocialIdentity extends SocialProfile { token: string }
export interface SocialState { identity: SocialIdentity | null; inbox: SocialInbox | null; error: string | null; loaded: boolean }

let state: SocialState = { identity: null, inbox: null, error: null, loaded: false };
const listeners = new Set<() => void>();
const notify = () => { for (const listener of listeners) listener(); };
const update = (patch: Partial<SocialState>) => { state = { ...state, ...patch }; notify(); };

function hydrate() {
  if (state.loaded || typeof window === "undefined") return;
  let identity: SocialIdentity | null = null;
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as SocialIdentity | null;
    if (parsed && typeof parsed.id === "string" && typeof parsed.token === "string") identity = parsed;
  } catch { /* sin almacenamiento */ }
  state = { ...state, identity, loaded: true };
}

function saveIdentity(identity: SocialIdentity | null) {
  try {
    if (identity) localStorage.setItem(STORAGE_KEY, JSON.stringify(identity));
    else localStorage.removeItem(STORAGE_KEY);
  } catch { /* sin almacenamiento */ }
}

const REASONS: Record<string, string> = {
  name_required: "Escribe un nombre.",
  bad_code: "Ese código no es válido. Tiene 8 letras y números, por ejemplo K7Q2-M9XA.",
  not_found: "No encontramos a nadie con ese código.",
  self: "Ese es tu propio código.",
  too_many_friends: "Llegaste al máximo de amigos.",
  not_friends: "Ya no son amigos en ONDA.",
  empty: "Escribe algo para enviar.",
  rate_limited: "Vas muy rápido. Espera un momento.",
  storage_unavailable: "El chat no está disponible ahora. Inténtalo en un rato.",
  unauthorized: "Tu perfil del chat ya no es válido. Créalo de nuevo.",
  bad_track: "No se pudo enviar esa canción.",
  bad_jam: "No se pudo enviar ese Jam.",
  playlist_full: "La playlist en común ya tiene 100 canciones.",
  empty_taste: "Aún no hay canciones tuyas para compartir: escucha algo o dale me gusta a unas cuantas.",
  bad_action: "Esta función aún no está en el servidor.",
};

export class SocialRequestError extends Error {
  constructor(public readonly reason: string) { super(REASONS[reason] ?? "No pudimos conectar con el chat."); }
}

async function call<T>(action: string, body: Record<string, unknown> = {}, auth = true): Promise<T> {
  hydrate();
  const identity = state.identity;
  if (auth && !identity) throw new SocialRequestError("unauthorized");
  let response: Response;
  try {
    response = await apiFetch("/api/social", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...(auth && identity ? { id: identity.id, token: identity.token } : {}), ...body }),
    });
  } catch {
    throw new SocialRequestError("offline");
  }
  const data = (await response.json().catch(() => ({}))) as { ok?: boolean; reason?: string } & T;
  if (!response.ok || !data.ok) {
    const reason = data.reason ?? (response.status === 404 ? "unavailable" : "server_error");
    // El servidor olvidó el perfil (o la clave cambió): hay que crear otro.
    if (reason === "unauthorized" && auth) { saveIdentity(null); update({ identity: null, inbox: null }); void syncChatAlerts(); }
    throw new SocialRequestError(reason);
  }
  return data;
}

/* ------------------------ avisos de mensajes (Android) ------------------------ */

const ALERTS_KEY = "onda.chat.alerts";
let alertsSyncedFor: string | null = null;

/** Avisos del sistema cuando un amigo te escribe. Activados por defecto. */
export function chatAlertsEnabled(): boolean {
  try { return localStorage.getItem(ALERTS_KEY) !== "0"; } catch { return true; }
}

export async function setChatAlertsEnabled(on: boolean): Promise<boolean> {
  try { localStorage.setItem(ALERTS_KEY, on ? "1" : "0"); } catch { /* sin almacenamiento */ }
  alertsSyncedFor = null;
  return syncChatAlerts();
}

/**
 * Le pasa a Android la identidad del chat para que revise el buzón en segundo plano. Devuelve
 * false si el usuario negó el permiso de notificaciones.
 */
export async function syncChatAlerts(): Promise<boolean> {
  if (!isAndroid()) return false;
  hydrate();
  const identity = state.identity;
  const wanted = chatAlertsEnabled() && identity ? `${identity.id}:${getBackendUrl()}` : "off";
  if (alertsSyncedFor === wanted) return wanted !== "off";
  alertsSyncedFor = wanted;
  try {
    if (wanted === "off" || !identity) {
      await Onda.setChatAlerts({ enabled: false });
      return false;
    }
    const result = await Onda.setChatAlerts({ enabled: true, backend: getBackendUrl(), id: identity.id, token: identity.token });
    return result?.granted !== false;
  } catch {
    alertsSyncedFor = null;
    return false;
  }
}

/* -------------------------------- acciones -------------------------------- */

export async function createSocialProfile(name: string): Promise<void> {
  const data = await call<{ me: SocialProfile; token: string }>("register", { name }, false);
  const identity: SocialIdentity = { ...data.me, token: data.token };
  saveIdentity(identity);
  update({ identity, error: null });
  void syncChatAlerts();
  await refreshInbox();
}

export async function renameSocialProfile(name: string): Promise<void> {
  const data = await call<{ me: SocialProfile }>("rename", { name });
  if (!state.identity) return;
  const identity = { ...state.identity, ...data.me };
  saveIdentity(identity);
  update({ identity });
  await refreshInbox();
}

export async function refreshInbox(): Promise<void> {
  hydrate();
  if (!state.identity) return;
  try {
    const data = await call<{ inbox: SocialInbox }>("inbox");
    update({ inbox: data.inbox, error: null });
  } catch (error) {
    update({ error: error instanceof Error ? error.message : "No pudimos conectar con el chat." });
  }
}

export async function addFriend(code: string): Promise<{ status: "requested" | "friends" | "already_friends"; friend: SocialProfile }> {
  const data = await call<{ status: "requested" | "friends" | "already_friends"; friend: SocialProfile }>("add", { code });
  await refreshInbox();
  return data;
}

export async function respondFriendRequest(friendId: string, accept: boolean): Promise<void> {
  await call("respond", { friendId, accept });
  await refreshInbox();
}

export async function removeSocialFriend(friendId: string): Promise<void> {
  await call("remove", { friendId });
  await refreshInbox();
}

export async function fetchMessages(friendId: string, since = 0): Promise<{ messages: ChatMessage[]; readAt: number }> {
  return call<{ messages: ChatMessage[]; readAt: number }>("messages", { friendId, since });
}

export async function sendChatMessage(friendId: string, input: { kind: "text"; text: string } | { kind: "track"; track: ChatTrack; text?: string } | { kind: "jam"; jam: ChatJam; text?: string }): Promise<ChatMessage> {
  const data = await call<{ message: ChatMessage }>("send", { friendId, ...input });
  void refreshInbox();
  return data.message;
}

/** Lo que el chat necesita de una canción para enviarla y volver a ponerla. */
export function chatTrackFrom(track: Track): ChatTrack | null {
  if (!track.spotifyId && !track.videoId) return null;
  return {
    key: track.key,
    spotifyId: track.spotifyId,
    videoId: track.videoId ?? null,
    title: track.title,
    artist: track.artists.map((artist) => artist.name).join(", "),
    image: track.image,
    durationMs: track.durationMs,
  };
}

/* --------------------- playlist en común (Laboratorio) --------------------- */

export interface SharedPlaylistItem extends ChatTrack { addedBy: string; at: number }

export async function getSharedPlaylist(friendId: string): Promise<SharedPlaylistItem[]> {
  return (await call<{ items: SharedPlaylistItem[] }>("sharedGet", { friendId })).items ?? [];
}

export async function editSharedPlaylist(friendId: string, change: { add?: ChatTrack; remove?: string }): Promise<SharedPlaylistItem[]> {
  return (await call<{ items: SharedPlaylistItem[] }>("sharedEdit", { friendId, ...change })).items ?? [];
}

/* ---------------------- playlist fusión (Laboratorio) ---------------------- */

export interface TasteSampleDto { tracks: ChatTrack[]; artists: string[]; updatedAt: number }

export async function publishTasteSample(tracks: ChatTrack[], artists: string[]): Promise<number> {
  return (await call<{ updatedAt: number }>("tastePublish", { tracks, artists })).updatedAt;
}

export async function clearTasteSample(): Promise<void> {
  await call("tasteClear");
}

export async function fetchFusion(friendId: string): Promise<{ mine: TasteSampleDto | null; theirs: TasteSampleDto | null }> {
  const data = await call<{ mine: TasteSampleDto | null; theirs: TasteSampleDto | null }>("fusion", { friendId });
  return { mine: data.mine ?? null, theirs: data.theirs ?? null };
}

/** Convierte la canción recibida en una pista que el reproductor sabe tocar. */
export function trackFromChat(track: ChatTrack): Track {
  return {
    key: track.spotifyId ?? `yt:${track.videoId}`,
    spotifyId: track.spotifyId,
    uri: track.spotifyId ? `spotify:track:${track.spotifyId}` : null,
    title: track.title,
    artists: track.artist ? track.artist.split(", ").map((name) => ({ id: null, name })) : [],
    album: null,
    image: track.image,
    durationMs: track.durationMs,
    explicit: false,
    ...(track.videoId ? { videoId: track.videoId } : {}),
    ...(!track.spotifyId ? { source: "youtube" as const } : {}),
  };
}

/* ------------------------------- eventos UI ------------------------------- */

export type ChatShare = { kind: "track"; track: ChatTrack } | { kind: "jam"; jam: ChatJam };

/** Abre el chat para elegir a qué amigo enviar una canción o un Jam. */
export function shareToFriend(share: ChatShare): void {
  window.dispatchEvent(new CustomEvent<ChatShare>("onda:share-to-friend", { detail: share }));
}

/** Abre el chat; con `friendId`, directamente en la conversación con ese amigo. */
export function openChat(friendId?: string): void {
  window.dispatchEvent(new CustomEvent<string | undefined>("onda:open-chat", { detail: friendId }));
}

/** Guarda el código de un enlace de invitación (?amigo=…) hasta que el chat lo use. */
export function capturePendingFriend(search: string): string {
  const code = normalizeFriendCode(new URLSearchParams(search).get("amigo"));
  if (!code) return "";
  try { sessionStorage.setItem(PENDING_FRIEND_KEY, code); } catch { /* sin almacenamiento */ }
  return code;
}

export function takePendingFriend(): string {
  try {
    const code = sessionStorage.getItem(PENDING_FRIEND_KEY) ?? "";
    sessionStorage.removeItem(PENDING_FRIEND_KEY);
    return normalizeFriendCode(code);
  } catch { return ""; }
}

/* ---------------------------------- hook ---------------------------------- */

let pollTimer: number | undefined;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1 && typeof window !== "undefined") {
    hydrate();
    void refreshInbox();
    void syncChatAlerts();
    // Solo con la app a la vista: en segundo plano no gasta batería ni datos.
    pollTimer = window.setInterval(() => { if (document.visibilityState === "visible") void refreshInbox(); }, INBOX_POLL_MS);
    document.addEventListener("visibilitychange", onVisible);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && typeof window !== "undefined") {
      window.clearInterval(pollTimer);
      document.removeEventListener("visibilitychange", onVisible);
    }
  };
}

function onVisible() { if (document.visibilityState === "visible") void refreshInbox(); }

const getSnapshot = () => { hydrate(); return state; };
const serverState: SocialState = { identity: null, inbox: null, error: null, loaded: false };

export function useSocial(): SocialState {
  return useSyncExternalStore(subscribe, getSnapshot, () => serverState);
}

export function unreadTotal(inbox: SocialInbox | null): number {
  if (!inbox) return 0;
  return inbox.friends.reduce((sum, friend) => sum + friend.unread, 0) + inbox.requests.length;
}

/** Solo para pruebas. */
export function resetSocialClientForTests(): void {
  state = { identity: null, inbox: null, error: null, loaded: false };
}
