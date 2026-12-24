"use client";

import { useEffect, useState } from "react";
import { Combine, Play, Save } from "lucide-react";
import { usePlayerControls } from "@/hooks/player";
import { useLocalPlaylists } from "@/hooks/useLocalPlaylists";
import { useStatsListeningHistory } from "@/lib/listening-history";
import { buildFusion, TASTE_TRACKS, topArtists, type FusionResult } from "@/lib/lab/fusion";
import { moodTracks } from "@/lib/lab/mood-tracks";
import { resolveModeSource } from "@/lib/mode-sources";
import { chatTrackFrom, clearTasteSample, fetchFusion, openChat, publishTasteSample, trackFromChat, useSocial } from "@/lib/social-client";
import type { ChatTrack } from "@/lib/social-types";
import type { Track } from "@/lib/types";
import { Card, PlaylistSelect, Primary, Secondary, Toggle } from "@/components/lab/LabUi";

const SHARE_KEY = "onda.lab.fusion.share";

function topPlayed(entries: readonly { track?: Track | null }[], limit: number): Track[] {
  const plays = new Map<string, { track: Track; plays: number }>();
  for (const entry of entries) {
    if (!entry.track?.key) continue;
    const current = plays.get(entry.track.key) ?? { track: entry.track, plays: 0 };
    current.plays++;
    plays.set(entry.track.key, current);
  }
  return [...plays.values()].sort((a, b) => b.plays - a.plays).slice(0, limit).map((item) => item.track);
}

/**
 * Playlist fusión (Laboratorio): junta tus gustos con los de un amigo del chat. Cada uno
 * comparte, si quiere, una muestra de lo que más escucha (top y me gusta recientes).
 */
export function FusionCard() {
  const player = usePlayerControls();
  const history = useStatsListeningHistory();
  const { createPlaylist, addTracksToPlaylist } = useLocalPlaylists();
  const { identity, inbox } = useSocial();
  const friends = inbox?.friends ?? [];
  const [sharing, setSharing] = useState(() => { try { return localStorage.getItem(SHARE_KEY) === "1"; } catch { return false; } });
  const [friendId, setFriendId] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [fusion, setFusion] = useState<(FusionResult & { friend: string; tracks: (ChatTrack & { from: string })[] }) | null>(null);
  const selected = friends.find((friend) => friend.id === friendId) ?? friends[0] ?? null;

  /** Lo que más escuchas y tus me gusta recientes, como muestra para tus amigos. */
  const mySample = async (): Promise<{ tracks: ChatTrack[]; artists: string[] }> => {
    const top = topPlayed(history.entries, 30);
    const liked = await resolveModeSource("liked").catch(() => [] as Track[]);
    const all: ChatTrack[] = [];
    for (const track of [...top, ...(liked ?? []).slice(0, 40)]) {
      const shared = chatTrackFrom(track);
      if (shared && !all.some((item) => item.key === shared.key)) all.push(shared);
      if (all.length >= TASTE_TRACKS) break;
    }
    return { tracks: all, artists: topArtists(all) };
  };

  const publish = async () => {
    const sample = await mySample();
    await publishTasteSample(sample.tracks, sample.artists);
    return sample;
  };

  // Con «compartir» activo, la muestra se renueva una vez al día al abrir el Laboratorio.
  useEffect(() => {
    if (!sharing || !identity) return;
    try {
      const last = Number(localStorage.getItem(`${SHARE_KEY}.at`) || 0);
      if (Date.now() - last < 86_400_000) return;
      localStorage.setItem(`${SHARE_KEY}.at`, String(Date.now()));
    } catch { /* sin almacenamiento */ }
    void publish().catch(() => undefined);
  }, [sharing, identity]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleSharing = async (on: boolean) => {
    setBusy("share");
    setNote(null);
    try {
      if (on) await publish(); else await clearTasteSample();
      setSharing(on);
      try { localStorage.setItem(SHARE_KEY, on ? "1" : "0"); localStorage.setItem(`${SHARE_KEY}.at`, String(Date.now())); } catch { /* noop */ }
      setNote(on ? "Tus amigos ya pueden crear una fusión contigo." : "Dejaste de compartir tus gustos.");
    } catch (error) {
      setNote(error instanceof Error ? error.message : "No se pudo guardar.");
    } finally {
      setBusy(null);
    }
  };

  const create = async () => {
    if (!selected) return;
    setBusy("fusion");
    setNote(null);
    try {
      let { mine, theirs } = await fetchFusion(selected.id);
      if (!theirs) { setNote(`${selected.name} aún no comparte sus gustos. Pídele que active «Compartir mis gustos» en esta tarjeta.`); return; }
      if (!mine) mine = { ...(await mySample()), updatedAt: Date.now() };
      const result = buildFusion(mine, theirs, 50);
      // Algunas canciones nuevas de los artistas que escuchan los dos.
      if (result.sharedArtists.length) {
        const extra = await moodTracks(result.sharedArtists.slice(0, 4).map((name) => `artist:"${name}"`), 12).catch(() => [] as Track[]);
        for (const track of extra) {
          const shared = chatTrackFrom(track);
          if (shared && !result.tracks.some((item) => item.key === shared.key || item.title.toLowerCase() === shared.title.toLowerCase())) result.tracks.push({ ...shared, from: "both" });
          if (result.tracks.length >= 60) break;
        }
      }
      if (!result.tracks.length) { setNote("No hubo canciones para mezclar."); return; }
      setFusion({ ...result, friend: selected.name });
      player.play(result.tracks.map(trackFromChat), 0, `lab:fusion:${selected.id}`);
    } catch (error) {
      setNote(error instanceof Error ? error.message : "No se pudo crear la fusión.");
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    if (!fusion) return;
    setBusy("save");
    try {
      const id = await createPlaylist(`Fusión: tú y ${fusion.friend}`, `${fusion.affinity} % de afinidad · creada en el Laboratorio de ONDA`, null, { localOnly: true });
      await addTracksToPlaylist(id, fusion.tracks.map(trackFromChat));
      player.flash(`Guardada «Fusión: tú y ${fusion.friend}» en tu biblioteca.`);
    } catch {
      player.flash("No se pudo guardar la playlist.");
    } finally {
      setBusy(null);
    }
  };

  const fromLabel = (from: string) => (from === "both" ? "de los dos" : from === "me" ? "tuya" : `de ${fusion?.friend ?? ""}`);

  return (
    <Card icon={<Combine className="h-6 w-6" />} tone="bg-violet-500/15 text-violet-300" title="Playlist fusión"
      description="Una lista que combina tus gustos con los de un amigo del chat: primero lo que les gusta a los dos y después se turnan.">
      {!identity ? (
        <Primary onClick={() => openChat()}>Crear mi perfil del chat</Primary>
      ) : (
        <div className="space-y-3">
          <Toggle checked={sharing} onChange={(on) => void toggleSharing(on)} label={busy === "share" ? "Guardando…" : "Compartir mis gustos con mis amigos"} />
          <p className="text-xs leading-5 text-sub">Comparte unas 50 canciones de lo que más escuchas y de tus me gusta. Solo las usan tus amigos del chat para la fusión; lo apagas cuando quieras.</p>
          {!friends.length ? (
            <Secondary onClick={() => openChat()}>Agregar a un amigo en el chat</Secondary>
          ) : (
            <>
              {friends.length > 1 && (
                <PlaylistSelect label="Amigo" value={selected?.id ?? ""} onChange={setFriendId} options={friends.map((friend) => ({ id: friend.id, name: `Con ${friend.name}` }))} />
              )}
              <Primary onClick={() => void create()} busy={busy === "fusion"}>Crear fusión con {selected?.name}</Primary>
            </>
          )}
          {note && <p role="status" className="text-xs text-amber-200">{note}</p>}
          {fusion && (
            <div className="rounded-xl bg-black/25 p-3">
              <p className="text-2xl font-black">{fusion.affinity} % <span className="text-sm font-bold text-sub">de afinidad con {fusion.friend}</span></p>
              <p className="mt-1 text-xs text-sub">
                {fusion.tracks.length} canciones · {fusion.shared} les gustan a los dos{fusion.sharedArtists.length ? ` · en común: ${fusion.sharedArtists.slice(0, 3).join(", ")}` : ""}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Secondary onClick={() => player.play(fusion.tracks.map(trackFromChat), 0, "lab:fusion")}><Play className="h-4 w-4" /> Reproducir</Secondary>
                <Secondary onClick={() => void save()} disabled={busy === "save"}><Save className="h-4 w-4" /> Guardar en mi biblioteca</Secondary>
              </div>
              <ul className="mt-3 max-h-60 space-y-1 overflow-y-auto">
                {fusion.tracks.map((track, index) => (
                  <li key={track.key}>
                    <button type="button" onClick={() => player.play(fusion.tracks.map(trackFromChat), index, "lab:fusion")} className="flex w-full min-w-0 items-center justify-between gap-2 rounded-lg px-1.5 py-1 text-left hover:bg-white/[0.05]">
                      <span className="min-w-0 truncate text-sm"><span className="font-bold">{track.title}</span> <span className="text-sub">· {track.artist}</span></span>
                      <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${track.from === "both" ? "bg-green/15 text-green" : "bg-white/10 text-sub"}`}>{fromLabel(track.from)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
