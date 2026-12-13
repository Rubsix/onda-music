"use client";

import { useSyncExternalStore } from "react";
import { isValidBackupTrack } from "@/lib/listening-history";
import { getClientSession, subscribeClientSession } from "@/lib/session-client";
import type { Track } from "@/lib/types";

const STORAGE_PREFIX = "onda.saved_moments.v1:";
const MAX_SAVED_MOMENTS = 200;
const MAX_NOTE_LENGTH = 180;

export interface SavedMoment {
  id: string;
  track: Track;
  positionMs: number;
  note: string;
  createdAt: number;
}

const listeners = new Set<() => void>();
const snapshots = new Map<string, { raw: string | null; moments: SavedMoment[] }>();
const emptySnapshot: SavedMoment[] = [];
let storageListenerInstalled = false;

function emit() {
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  installStorageListener();
  return () => listeners.delete(listener);
}

function scopeId(): string {
  const session = getClientSession();
  if (session?.userId) return `user:${session.userId}`;
  if (session?.userName) return `${session.mode}:${session.userName.trim().toLowerCase()}`;
  return session?.mode ?? "anonymous";
}

function storageKey(scope = scopeId()): string {
  return `${STORAGE_PREFIX}${encodeURIComponent(scope)}`;
}

function isSavedMoment(value: unknown): value is SavedMoment {
  if (!value || typeof value !== "object") return false;
  const moment = value as Partial<SavedMoment>;
  return typeof moment.id === "string" && moment.id.length > 0 &&
    typeof moment.positionMs === "number" && Number.isFinite(moment.positionMs) && moment.positionMs >= 0 &&
    typeof moment.note === "string" && moment.note.trim().length > 0 &&
    typeof moment.createdAt === "number" && Number.isFinite(moment.createdAt) &&
    Boolean(moment.track && isValidBackupTrack(moment.track));
}

function installStorageListener() {
  if (storageListenerInstalled || typeof window === "undefined") return;
  storageListenerInstalled = true;
  window.addEventListener("storage", (event) => {
    if (!event.key?.startsWith(STORAGE_PREFIX)) return;
    try {
      snapshots.delete(decodeURIComponent(event.key.slice(STORAGE_PREFIX.length)));
    } catch {
      // Ignore malformed keys from another tab.
    }
    emit();
  });
}

export function getSavedMoments(): SavedMoment[] {
  if (typeof window === "undefined") return emptySnapshot;
  installStorageListener();
  const scope = scopeId();
  let raw: string | null;
  try {
    raw = localStorage.getItem(storageKey(scope));
  } catch {
    return emptySnapshot;
  }
  const cached = snapshots.get(scope);
  if (cached?.raw === raw) return cached.moments;

  let moments: SavedMoment[] = [];
  try {
    const parsed: unknown = JSON.parse(raw ?? "[]");
    if (Array.isArray(parsed)) moments = parsed.filter(isSavedMoment).slice(0, MAX_SAVED_MOMENTS);
  } catch {
    moments = [];
  }
  moments.sort((a, b) => b.createdAt - a.createdAt);
  snapshots.set(scope, { raw, moments });
  return moments;
}

function persistMoments(moments: SavedMoment[]): void {
  const scope = scopeId();
  const next = [...moments].sort((a, b) => b.createdAt - a.createdAt).slice(0, MAX_SAVED_MOMENTS);
  const raw = JSON.stringify(next);
  try {
    localStorage.setItem(storageKey(scope), raw);
  } catch {
    throw new Error("No se pudo guardar este momento en el navegador. Revisa el espacio disponible e inténtalo de nuevo.");
  }
  snapshots.set(scope, { raw, moments: next });
  emit();
}

/** Saves the current song position and a short, private note on this device. */
export function saveMoment(track: Track, positionMs: number, note: string, createdAt = Date.now()): SavedMoment {
  if (typeof window === "undefined") throw new Error("Los momentos solo se pueden guardar desde el navegador.");
  if (!track?.key || !track.title) throw new Error("No hay una canción válida para guardar.");
  const cleanNote = note.trim().slice(0, MAX_NOTE_LENGTH);
  if (!cleanNote) throw new Error("Escribe una nota breve para guardar este momento.");
  const safePosition = Math.max(0, Math.round(Number.isFinite(positionMs) ? positionMs : 0));
  const cappedPosition = track.durationMs > 0 ? Math.min(safePosition, track.durationMs) : safePosition;
  const moment: SavedMoment = {
    id: globalThis.crypto?.randomUUID?.() ?? `${createdAt.toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
    track,
    positionMs: cappedPosition,
    note: cleanNote,
    createdAt,
  };
  persistMoments([moment, ...getSavedMoments()]);
  return moment;
}

export function deleteSavedMoment(id: string): void {
  const current = getSavedMoments();
  const next = current.filter((moment) => moment.id !== id);
  if (next.length === current.length) return;
  persistMoments(next);
}

subscribeClientSession(emit);

export function useSavedMoments(): SavedMoment[] {
  return useSyncExternalStore(subscribe, getSavedMoments, () => emptySnapshot);
}
