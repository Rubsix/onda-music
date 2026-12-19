"use client";

import { Loader2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import useSWR from "swr";
import { useAndroidBack } from "@/hooks/useAndroidBack";
import { sp } from "@/lib/api";
import type { TrackCredits } from "@/lib/track-credits";
import type { Track, View } from "@/lib/types";

export const OPEN_CREDITS_EVENT = "onda:open-credits";

export function openCredits(track: Track): void {
  window.dispatchEvent(new CustomEvent<Track>(OPEN_CREDITS_EVENT, { detail: track }));
}

interface AlbumInfo { release_date?: string; copyrights?: { text: string }[]; name?: string }

export function CreditsSheet({ track, onClose, navigate }: { track: Track; onClose: () => void; navigate?: (view: View) => void }) {
  useAndroidBack(true, () => { onClose(); return true; }, 95);
  const { data: credits, error, isLoading } = useSWR<TrackCredits>(
    track.spotifyId ? `track-credits/${track.spotifyId}` : null,
    (key: string) => sp<TrackCredits>(key),
    { revalidateOnFocus: false, shouldRetryOnError: false },
  );
  const { data: album } = useSWR<AlbumInfo>(
    track.album?.id ? `albums/${track.album.id}` : null,
    (key: string) => sp<AlbumInfo>(key),
    { revalidateOnFocus: false, shouldRetryOnError: false },
  );
  const groups = credits?.groups?.length
    ? credits.groups
    : [{ title: "Intérpretes", people: track.artists.map((artist) => ({ name: artist.name, roles: ["Artista principal"], artistId: artist.id })) }];

  return createPortal(
    <div className="fixed inset-0 z-[116]" role="dialog" aria-label={`Créditos de ${track.title}`}>
      <button type="button" aria-label="Cerrar" onClick={onClose} className="absolute inset-0 h-full w-full bg-black/60" />
      <div className="absolute inset-x-0 bottom-0 mx-auto flex max-h-[85dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl border-t border-white/10 bg-[#1f1f1f] animate-[sheet-up_.26s_cubic-bezier(0.22,0.68,0.36,1)]">
        <div className="flex items-center gap-3 border-b border-white/10 px-5 py-4">
          <div className="min-w-0 flex-1">
            <p className="text-lg font-extrabold">Créditos</p>
            <p className="truncate text-sm text-sub">{track.title}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Cerrar créditos" className="grid h-10 w-10 place-items-center rounded-full hover:bg-white/10"><X className="h-5 w-5" /></button>
        </div>
        <div className="overflow-y-auto px-5 pb-[max(env(safe-area-inset-bottom),1.25rem)] pt-3">
          {isLoading && <p className="flex items-center gap-2 py-2 text-sm text-sub"><Loader2 className="h-4 w-4 animate-spin" /> Buscando créditos…</p>}
          {groups.map((group) => (
            <section key={group.title} className="mb-5">
              <h3 className="mb-2 text-base font-bold">{group.title}</h3>
              <ul className="space-y-2.5">
                {group.people.map((person, index) => (
                  <li key={`${person.name}-${index}`}>
                    {person.artistId && navigate ? (
                      <button type="button" onClick={() => { onClose(); navigate({ type: "artist", id: person.artistId! }); }} className="text-left text-[15px] font-semibold hover:underline">{person.name}</button>
                    ) : (
                      <p className="text-[15px] font-semibold">{person.name}</p>
                    )}
                    {person.roles.length > 0 && <p className="text-sm text-sub">{person.roles.join(", ")}</p>}
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {error && !credits && track.spotifyId && (
            <p className="mb-4 rounded-xl bg-white/[0.05] px-3 py-2.5 text-xs leading-relaxed text-sub">Spotify no devolvió composición ni producción para esta canción; se muestran sus intérpretes.</p>
          )}
          {!track.spotifyId && <p className="mb-4 text-xs text-sub">Esta canción viene de YouTube: solo se conocen sus intérpretes.</p>}
          {(album?.release_date || album?.copyrights?.length) && (
            <section className="mb-2 border-t border-white/10 pt-4 text-sm text-sub">
              {album.name && <p><span className="text-white/80">Álbum:</span> {album.name}</p>}
              {album.release_date && <p><span className="text-white/80">Lanzamiento:</span> {album.release_date}</p>}
              {(album.copyrights ?? []).map((copyright) => <p key={copyright.text} className="mt-1 text-xs">{copyright.text}</p>)}
            </section>
          )}
          {credits?.sources?.length ? <p className="mt-2 text-xs text-sub">Fuente: {credits.sources.join(", ")}</p> : null}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Se monta una vez en la app y abre los créditos de cualquier canción. */
export function CreditsHost({ navigate }: { navigate?: (view: View) => void }) {
  const [track, setTrack] = useState<Track | null>(null);
  useEffect(() => {
    const onOpen = (event: Event) => setTrack((event as CustomEvent<Track>).detail);
    window.addEventListener(OPEN_CREDITS_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_CREDITS_EVENT, onOpen);
  }, []);
  return track ? <CreditsSheet track={track} onClose={() => setTrack(null)} navigate={navigate} /> : null;
}
