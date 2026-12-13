"use client";

import { useSyncExternalStore } from "react";
import { getClientSession, subscribeClientSession } from "@/lib/session-client";
import { announceMusicDataChanged } from "@/lib/music-data-events";

const STORAGE_PREFIX = "onda.artist_notification_preferences.v1:";
export const NOTIFICATION_LOOKBACK_OPTIONS = [7, 30, 90, 365] as const;
export type NotificationLookbackDays = (typeof NOTIFICATION_LOOKBACK_OPTIONS)[number];
export type NotificationReleaseType = "all" | "album" | "ep" | "single";

export interface ArtistNotificationPreferences {
  releaseType: NotificationReleaseType;
  lookbackDays: NotificationLookbackDays;
  unreadOnly: boolean;
  updatedAt: number;
}

const DEFAULT_PREFERENCES: ArtistNotificationPreferences = {
  releaseType: "all",
  lookbackDays: 365,
  unreadOnly: false,
  updatedAt: 0,
};
const listeners = new Set<() => void>();
let revision = 0;
let storageListenerInstalled = false;

function emit() {
  revision++;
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

function isLookback(value: unknown): value is NotificationLookbackDays {
  return NOTIFICATION_LOOKBACK_OPTIONS.some((option) => option === value);
}

function sanitize(value: unknown): ArtistNotificationPreferences {
  if (!value || typeof value !== "object") return DEFAULT_PREFERENCES;
  const raw = value as Partial<ArtistNotificationPreferences>;
  return {
    releaseType: raw.releaseType === "album" || raw.releaseType === "ep" || raw.releaseType === "single" ? raw.releaseType : "all",
    lookbackDays: isLookback(raw.lookbackDays) ? raw.lookbackDays : DEFAULT_PREFERENCES.lookbackDays,
    unreadOnly: raw.unreadOnly === true,
    updatedAt: typeof raw.updatedAt === "number" && Number.isFinite(raw.updatedAt) ? raw.updatedAt : 0,
  };
}

export function getArtistNotificationPreferences(): ArtistNotificationPreferences {
  if (typeof window === "undefined") return DEFAULT_PREFERENCES;
  try {
    const raw = localStorage.getItem(storageKey());
    return raw ? sanitize(JSON.parse(raw)) : DEFAULT_PREFERENCES;
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

export function useArtistNotificationPreferences(): ArtistNotificationPreferences {
  useSyncExternalStore(subscribe, () => revision, () => 0);
  return getArtistNotificationPreferences();
}

export function setArtistNotificationPreferences(
  patch: Partial<Omit<ArtistNotificationPreferences, "updatedAt">>,
): ArtistNotificationPreferences {
  const current = getArtistNotificationPreferences();
  const next = sanitize({ ...current, ...patch, updatedAt: Date.now() });
  if (JSON.stringify({ ...current, updatedAt: 0 }) === JSON.stringify({ ...next, updatedAt: 0 })) return current;
  try {
    localStorage.setItem(storageKey(), JSON.stringify(next));
  } catch {
    return current;
  }
  emit();
  announceMusicDataChanged();
  return next;
}

export function mergeArtistNotificationPreferences(
  incoming: unknown,
): ArtistNotificationPreferences {
  const current = getArtistNotificationPreferences();
  const candidate = sanitize(incoming);
  if (candidate.updatedAt <= current.updatedAt) return current;
  return setArtistNotificationPreferences(candidate);
}

export function installArtistNotificationPreferencesStorageListener() {
  installStorageListener();
}

function installStorageListener() {
  if (storageListenerInstalled || typeof window === "undefined") return;
  storageListenerInstalled = true;
  window.addEventListener("storage", (event) => {
    if (event.key?.startsWith(STORAGE_PREFIX)) emit();
  });
}

subscribeClientSession(emit);
