"use client";

const LOCAL_MUSIC_DATA_CHANGED = "onda:local-music-data-changed";

export function announceMusicDataChanged(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(LOCAL_MUSIC_DATA_CHANGED));
}

export function addMusicDataChangedListener(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(LOCAL_MUSIC_DATA_CHANGED, listener);
  return () => window.removeEventListener(LOCAL_MUSIC_DATA_CHANGED, listener);
}
