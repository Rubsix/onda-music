"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { Check, Combine, Loader2, X } from "lucide-react";
import { useAndroidBack } from "@/hooks/useAndroidBack";
import { usePlayerControls } from "@/hooks/player";
import { useLocalPlaylists } from "@/hooks/useLocalPlaylists";
import { clearTasteSample, openChat, useSocial } from "@/lib/social-client";
import { fusionTitle, generateFusionTracks, isTasteSharing, shareMyTaste, TASTE_SHARE_KEY, type FusionFriend } from "@/lib/lab/fusion-playlist";

const MAX_FRIENDS = 10;
/** Canciones por fusión (también en cada renovación). */
const FUSION_SIZE = 60;

/**
 * Crear una playlist fusión (Laboratorio): eliges uno o varios amigos del chat y ONDA
 * combina los gustos de todos. Queda en tu biblioteca y se renueva sola cada día.
 */
export default function FusionPlaylistSheet({ onClose, onCreated }: { onClose: () => void; onCreated: (playlistId: string) => void }) {
  const { identity, inbox } = useSocial();
  const friends = inbox?.friends ?? [];
  const { createPlaylist, addTracksToPlaylist, setPlaylistAutoRefresh } = useLocalPlaylists();
  const [picked, setPicked] = useState<string[]>([]);
  const [sharing, setSharing] = useState(() => isTasteSharing());
  const [busy, setBusy] = useState<"share" | "create" | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const { flash } = usePlayerControls();
  useAndroidBack(true, () => { onClose(); return true; }, 30);

  const toggleFriend = (id: string) => setPicked((list) => list.includes(id) ? list.filter((item) => item !== id) : list.length >= MAX_FRIENDS ? list : [...list, id]);

  const toggleSharing = async () => {
    setBusy("share");
    setNote(null);
    try {
      if (sharing) {
        await clearTasteSample();
        try { localStorage.setItem(TASTE_SHARE_KEY, "0"); } catch { /* noop */ }
        setSharing(false);
      } else {
        await shareMyTaste();
        setSharing(true);
      }
    } catch (error) {
      setNote(error instanceof Error ? error.message : "No se pudo guardar.");
    } finally {
      setBusy(null);
    }
  };

  const create = async () => {
    const chosen: FusionFriend[] = friends.filter((friend) => picked.includes(friend.id)).map((friend) => ({ id: friend.id, name: friend.name }));
    if (!chosen.length) return;
    setBusy("create");
    setNote(null);
    try {
      const result = await generateFusionTracks(chosen, FUSION_SIZE);
      const included = chosen.filter((friend) => !result.missing.includes(friend.name));
      const id = await createPlaylist(fusionTitle(included), `${result.affinity} % de afinidad · se renueva cada día con los gustos de todos`, result.tracks.find((track) => track.image)?.image ?? null, { localOnly: true });
      await addTracksToPlaylist(id, result.tracks);
      setPlaylistAutoRefresh(id, 1, FUSION_SIZE, { source: "fusion", friends: included });
      flash(result.missing.length
        ? `Fusión creada. Quedaron fuera porque aún no comparten sus gustos: ${result.missing.join(", ")}.`
        : `Fusión creada: ${result.affinity} % de afinidad.`);
      onCreated(id);
    } catch (error) {
      setNote(error instanceof Error ? error.message : "No se pudo crear la fusión.");
    } finally {
      setBusy(null);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[115] flex flex-col bg-canvas text-text" role="dialog" aria-label="Playlist fusión">
      <header className="flex items-center gap-3 px-4 pb-3 pt-[max(12px,env(safe-area-inset-top))]">
        <button type="button" onClick={onClose} aria-label="Cerrar" className="rounded-full p-2 hover:bg-white/10">
          <X className="h-6 w-6" />
        </button>
        <p className="flex items-center gap-2 text-lg font-extrabold">
          <Combine className="h-5 w-5 text-violet-300" /> Playlist fusión
        </p>
      </header>

      <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-4 overflow-y-auto px-4 pb-6">
        <p className="text-sm leading-6 text-sub">
          Combina tus gustos con los de uno o varios amigos del chat. Primero suena lo que les gusta a varios, después se turnan, y se renueva sola cada día.
        </p>

        {!identity ? (
          <button type="button" onClick={() => { onClose(); openChat(); }} className="self-start rounded-full bg-green px-5 py-2.5 text-sm font-bold text-black">Crear mi perfil del chat</button>
        ) : (
          <>
            <button type="button" onClick={() => void toggleSharing()} aria-pressed={sharing} disabled={busy === "share"}
              className={`flex min-h-14 items-center gap-3 rounded-xl border px-4 text-left transition-colors ${sharing ? "border-violet-300/50 bg-violet-500/10" : "border-white/10 bg-white/[0.03]"}`}>
              <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full ${sharing ? "bg-violet-300 text-black" : "bg-white/10 text-sub"}`}>
                {busy === "share" ? <Loader2 className="h-4 w-4 animate-spin" /> : sharing ? <Check className="h-4 w-4" strokeWidth={3} /> : <Combine className="h-4 w-4" />}
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-bold">Compartir mis gustos con mis amigos</span>
                <span className="block text-xs leading-5 text-sub">Unas 50 canciones de lo que más escuchas y de tus me gusta. Así ellos también pueden crear fusiones contigo.</span>
              </span>
            </button>

            {!friends.length ? (
              <button type="button" onClick={() => { onClose(); openChat(); }} className="self-start rounded-full border border-white/20 px-4 py-2 text-sm font-bold">Agregar a un amigo en el chat</button>
            ) : (
              <fieldset>
                <legend className="mb-2 text-sm font-bold">¿Con quién? <span className="font-normal text-sub">({picked.length}/{MAX_FRIENDS})</span></legend>
                <div className="space-y-1.5">
                  {friends.map((friend) => {
                    const on = picked.includes(friend.id);
                    return (
                      <button key={friend.id} type="button" onClick={() => toggleFriend(friend.id)} aria-pressed={on}
                        className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left ${on ? "border-green/50 bg-green/10" : "border-white/10 bg-white/[0.03] hover:bg-white/[0.06]"}`}>
                        <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-md border ${on ? "border-green bg-green text-black" : "border-white/30"}`}>{on && <Check className="h-4 w-4" strokeWidth={3} />}</span>
                        <span className="truncate text-sm font-bold">{friend.name}</span>
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            )}

            {note && <p role="status" className="text-sm text-amber-200">{note}</p>}

            {friends.length > 0 && (
              <button type="button" onClick={() => void create()} disabled={!picked.length || busy === "create"}
                className="inline-flex items-center justify-center gap-2 self-start rounded-full bg-green px-5 py-2.5 text-sm font-bold text-black disabled:opacity-50">
                {busy === "create" && <Loader2 className="h-4 w-4 animate-spin" />}
                {busy === "create" ? "Mezclando gustos…" : picked.length > 1 ? `Crear fusión de ${picked.length + 1}` : "Crear fusión"}
              </button>
            )}
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
