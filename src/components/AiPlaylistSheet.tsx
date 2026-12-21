"use client";

/**
 * Playlist con IA (como la de Spotify): describes lo que quieres oír y ONDA
 * arma la lista con el motor de DJ Livi. Puedes quitar canciones de la vista
 * previa, pedir «otra versión» y guardarla como playlist (o solo escucharla).
 */

import { createPortal } from "react-dom";
import { useState } from "react";
import { Loader2, Play, RefreshCw, Sparkles, X } from "lucide-react";
import { useAndroidBack } from "@/hooks/useAndroidBack";
import { useLocalPlaylists } from "@/hooks/useLocalPlaylists";
import { usePlayer } from "@/hooks/player";
import { sessionHeaders } from "@/lib/api";
import { apiFetch } from "@/lib/backend";
import { aiPlaylistName, AI_PLAYLIST_IDEAS, cleanAiTracks } from "@/lib/ai-playlist";
import { getYouTubeMode } from "@/lib/youtube-mode";
import { toast } from "@/lib/toast";
import { tracksRequireLocalOnlyPlaylist } from "@/lib/playlist-sources";
import { artistLine, type Track } from "@/lib/types";
import { Cover } from "@/components/ui";

export default function AiPlaylistSheet({ onClose, onCreated }: { onClose: () => void; onCreated: (playlistId: string) => void }) {
  const player = usePlayer();
  const { createPlaylist, addTracksToPlaylist } = useLocalPlaylists();
  const [prompt, setPrompt] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ title: string; tracks: Track[]; prompt: string } | null>(null);
  const [name, setName] = useState("");

  useAndroidBack(true, () => { onClose(); return true; }, 30);

  const generate = async (text = prompt) => {
    const clean = text.trim();
    if (clean.length < 3 || loading) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch("/api/dj", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...sessionHeaders() },
        body: JSON.stringify({ prompt: clean, mode: "query" }),
      });
      const data = (await res.json().catch(() => ({}))) as { tracks?: Track[]; sessionTitle?: string; error?: string };
      if (!res.ok) throw new Error(data.error || "No pudimos crear la playlist ahora.");
      const tracks = cleanAiTracks(data.tracks ?? [], getYouTubeMode());
      if (tracks.length < 5) throw new Error("No encontramos suficientes canciones para eso. Prueba describiéndolo de otra forma (género, artistas, época, momento).");
      const title = aiPlaylistName(clean, data.sessionTitle);
      setResult({ title, tracks, prompt: clean });
      setName(title);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No pudimos crear la playlist ahora.");
    } finally {
      setLoading(false);
    }
  };

  const save = async () => {
    if (!result || saving) return;
    setSaving(true);
    try {
      const id = await createPlaylist(name.trim() || result.title, `Creada con IA: «${result.prompt}»`, null, { localOnly: tracksRequireLocalOnlyPlaylist(result.tracks) });
      await addTracksToPlaylist(id, result.tracks);
      toast(`Playlist «${name.trim() || result.title}» creada`);
      onCreated(id);
      onClose();
    } catch (e) {
      toast(e instanceof Error ? e.message : "No se pudo guardar la playlist.");
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[115] flex flex-col bg-canvas text-text" role="dialog" aria-label="Playlist con IA">
      <header className="flex items-center gap-3 px-4 pb-3 pt-[max(12px,env(safe-area-inset-top))]">
        <button type="button" onClick={onClose} aria-label="Cerrar" className="rounded-full p-2 hover:bg-white/10">
          <X className="h-6 w-6" />
        </button>
        <p className="flex items-center gap-2 text-lg font-extrabold">
          <Sparkles className="h-5 w-5 text-emerald-300" /> Playlist con IA
        </p>
      </header>

      <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col overflow-y-auto px-4 pb-6">
        <form
          onSubmit={(e) => { e.preventDefault(); void generate(); }}
          className="rounded-2xl border border-emerald-300/25 bg-gradient-to-br from-emerald-500/10 to-cyan-500/10 p-4"
        >
          <label htmlFor="ai-prompt" className="text-sm font-bold">¿Qué quieres escuchar?</label>
          <textarea
            id="ai-prompt"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void generate(); } }}
            maxLength={300}
            rows={3}
            autoFocus
            placeholder="Ej.: reguetón viejo para entrenar, 40 canciones"
            className="mt-2 w-full resize-none rounded-xl border border-white/15 bg-black/40 p-3 text-sm outline-none placeholder:text-white/35 focus:border-emerald-300/60"
          />
          <div className="mt-2 flex flex-wrap gap-2">
            {AI_PLAYLIST_IDEAS.map((idea) => (
              <button
                key={idea}
                type="button"
                onClick={() => { setPrompt(idea); void generate(idea); }}
                className="rounded-full border border-white/15 px-3 py-1 text-xs text-white/80 hover:border-white/40 hover:text-white"
              >
                {idea}
              </button>
            ))}
          </div>
          <button
            type="submit"
            disabled={loading || prompt.trim().length < 3}
            className="mt-3 inline-flex items-center gap-2 rounded-full bg-green px-5 py-2.5 text-sm font-bold text-black disabled:opacity-50"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            {loading ? "Creando…" : "Crear"}
          </button>
          {error && <p className="mt-3 text-sm text-red-300">{error}</p>}
        </form>

        {result && (
          <section className="mt-5" aria-label="Vista previa">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={100}
              aria-label="Nombre de la playlist"
              className="w-full bg-transparent text-2xl font-black outline-none"
            />
            <p className="mt-1 text-xs text-sub">{result.tracks.length} canciones · toca ✕ para quitar las que no quieras</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void save()}
                disabled={saving}
                className="inline-flex items-center gap-2 rounded-full bg-green px-5 py-2.5 text-sm font-bold text-black disabled:opacity-60"
              >
                {saving && <Loader2 className="h-4 w-4 animate-spin" />} Guardar playlist
              </button>
              <button
                type="button"
                onClick={() => player.play(result.tracks, 0, `ai:${result.prompt.slice(0, 60)}`)}
                className="inline-flex items-center gap-2 rounded-full border border-white/30 px-4 py-2.5 text-sm font-bold"
              >
                <Play className="h-4 w-4" /> Escuchar
              </button>
              <button
                type="button"
                onClick={() => void generate(result.prompt)}
                disabled={loading}
                className="inline-flex items-center gap-2 rounded-full px-3 py-2.5 text-sm font-semibold text-sub hover:text-white"
              >
                <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Otra versión
              </button>
            </div>
            <ul className="mt-4 divide-y divide-white/5">
              {result.tracks.map((track, i) => (
                <li key={track.key} className="flex items-center gap-3 py-2">
                  <button type="button" onClick={() => player.play(result.tracks, i, `ai:${result.prompt.slice(0, 60)}`)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                    <Cover src={track.image} alt="" className="h-11 w-11 shrink-0" rounded="rounded" />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold">{track.title}</span>
                      <span className="block truncate text-xs text-sub">{artistLine(track)}</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label={`Quitar ${track.title}`}
                    onClick={() => setResult((r) => (r ? { ...r, tracks: r.tracks.filter((t) => t.key !== track.key) } : r))}
                    className="grid h-9 w-9 place-items-center rounded-full text-sub hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>,
    document.body,
  );
}
