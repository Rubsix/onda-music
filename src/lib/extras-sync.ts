"use client";

/**
 * Sección «extras» de la nube: votos del Duelo, playlists con «Mejorar»,
 * historial reciente de DJ Livi y «Guardar al salir». Gana la copia más
 * reciente; la fecha local se actualiza sola cuando cambia el contenido.
 */

import { readDuelStats, replaceDuelStats } from "@/lib/blind-duel";
import { readRecentDjSongs, replaceRecentDjSongs } from "@/lib/dj-session";
import type { MusicSyncExtras, MusicSyncSetting } from "@/lib/music-sync-contract";
import { getEnhancedIds, replaceEnhancedIds } from "@/lib/playlist-enhance";
import { readPresaves, replacePresaves } from "@/lib/release-countdown";

const META_KEY = "onda.extras-sync.v1";

function currentExtras(): MusicSyncExtras {
  return { duel: readDuelStats(), enhanced: getEnhancedIds(), djRecent: readRecentDjSongs(), presaves: readPresaves() };
}

function readMeta(): { hash: string; updatedAt: number } {
  try {
    const raw = JSON.parse(localStorage.getItem(META_KEY) ?? "null") as { hash?: unknown; updatedAt?: unknown } | null;
    if (raw && typeof raw.hash === "string" && typeof raw.updatedAt === "number") return { hash: raw.hash, updatedAt: raw.updatedAt };
  } catch { /* sin datos */ }
  return { hash: "", updatedAt: 0 };
}

function writeMeta(hash: string, updatedAt: number): void {
  try { localStorage.setItem(META_KEY, JSON.stringify({ hash, updatedAt })); } catch { /* sin espacio */ }
}

export function getExtrasSync(now = Date.now()): MusicSyncSetting<MusicSyncExtras> {
  if (typeof window === "undefined") return { updatedAt: 0, value: { duel: { duels: 0, tournaments: 0, wins: {} }, enhanced: [], djRecent: [], presaves: [] } };
  const value = currentExtras();
  const hash = JSON.stringify(value);
  const meta = readMeta();
  const empty = value.duel.duels === 0 && value.enhanced.length === 0 && value.djRecent.length === 0 && value.presaves.length === 0;
  if (hash !== meta.hash) {
    // Un dispositivo nuevo (vacío) no debe ganarle a la nube.
    const updatedAt = empty && meta.updatedAt === 0 ? 0 : now;
    writeMeta(hash, updatedAt);
    return { updatedAt, value };
  }
  return { updatedAt: meta.updatedAt, value };
}

export function applySyncedExtras(remote: MusicSyncSetting<MusicSyncExtras>): boolean {
  if (typeof window === "undefined") return false;
  const local = getExtrasSync();
  if (remote.updatedAt <= local.updatedAt) return false;
  replaceDuelStats(remote.value.duel);
  replaceEnhancedIds(remote.value.enhanced);
  replaceRecentDjSongs(remote.value.djRecent);
  replacePresaves(remote.value.presaves);
  writeMeta(JSON.stringify(currentExtras()), remote.updatedAt);
  return true;
}
