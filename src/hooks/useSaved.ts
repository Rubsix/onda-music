"use client";

import useSWR from "swr";
import { sp } from "@/lib/api";

/** Guardar/seguir cualquier URI de Spotify (álbum, artista, playlist) vía /me/library. */
export function useSaved(uri: string | null | undefined) {
  const key = uri ? `saved:${uri}` : null;
  const { data, mutate } = useSWR<boolean>(key, () =>
    sp<boolean[]>(`me/library/contains?uris=${encodeURIComponent(uri!)}`)
      .then((r) => Boolean(r?.[0]))
      .catch(() => false),
  );
  const toggle = async () => {
    if (!uri) return;
    const now = Boolean(data);
    await mutate(!now, { revalidate: false });
    try {
      await sp(`me/library?uris=${encodeURIComponent(uri)}`, { method: now ? "DELETE" : "PUT" });
    } catch {
      await mutate(now, { revalidate: false });
    }
  };
  return { saved: Boolean(data), ready: data !== undefined, toggle };
}
