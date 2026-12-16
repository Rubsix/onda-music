"use client";

import { useEffect, useRef, useState } from "react";
import { AudioWaveform, RotateCcw, Search, SlidersHorizontal } from "lucide-react";
import { usePlayer } from "@/hooks/player";
import { sp } from "@/lib/api";
import { isAndroid } from "@/lib/native";
import TransitionEditor, { useTrackAnalysis } from "@/components/TransitionEditor";
import { camelotCompatible, programLabel, type TransitionProgram } from "@/lib/transitions";
import { toTrack, type SpTrack, type Track, type View } from "@/lib/types";
import { Cover } from "@/components/ui";

const MINUTOS = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, "0")}`;

/* --------------------------- Buscador de canción --------------------------- */

function TrackPicker({ label, track, onPick }: { label: string; track: Track | null; onPick: (track: Track) => void }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Track[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const text = query.trim();
    if (text.length < 2) { setResults([]); return; }
    let alive = true;
    setBusy(true);
    const timer = setTimeout(() => {
      sp<{ tracks?: { items?: SpTrack[] } }>(`search?q=${encodeURIComponent(text)}&type=track&limit=8&market=from_token`)
        .then((res) => { if (alive) setResults((res?.tracks?.items ?? []).map((t) => toTrack(t))); })
        .catch(() => { if (alive) setResults([]); })
        .finally(() => { if (alive) setBusy(false); });
    }, 350);
    return () => { alive = false; clearTimeout(timer); };
  }, [query]);

  return (
    <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-3.5">
      <p className="mb-2 text-[11px] font-extrabold uppercase tracking-widest text-sub">{label}</p>
      {track ? (
        <div className="flex items-center gap-3">
          <Cover src={track.image} alt="" className="h-14 w-14 rounded-lg" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-extrabold text-white">{track.title}</p>
            <p className="truncate text-xs text-sub">{track.artists.map((a) => a.name).join(", ")}</p>
            <p className="mt-0.5 text-[11px] font-bold tabular-nums text-sub/70">{MINUTOS(track.durationMs)}</p>
          </div>
          <button
            type="button"
            onClick={() => setQuery(track.title + " ")}
            className="shrink-0 rounded-full bg-white/10 px-3 py-2 text-[11px] font-bold text-white hover:bg-white/15"
          >
            Cambiar
          </button>
        </div>
      ) : (
        <p className="mb-1 text-xs text-sub">Busca y elige la canción de esta baraja.</p>
      )}
      <div className="mt-2.5 flex items-center gap-2 rounded-full bg-black/30 px-3 py-2.5 focus-within:ring-1 focus-within:ring-green/60">
        <Search className="h-4 w-4 shrink-0 text-sub" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={`Buscar canción para ${label.toLowerCase()}…`}
          aria-label={`Buscar canción para ${label}`}
          className="w-full bg-transparent text-sm text-white placeholder:text-sub/70 focus:outline-none"
        />
      </div>
      {busy && <p className="mt-1.5 text-[11px] text-sub/70">Buscando…</p>}
      {results.length > 0 && (
        <ul className="mt-2 max-h-44 space-y-1 overflow-y-auto pr-1" role="listbox" aria-label={`Resultados para ${label}`}>
          {results.map((item) => (
            <li key={item.key}>
              <button
                type="button"
                role="option"
                aria-selected={track?.key === item.key}
                onClick={() => { onPick(item); setResults([]); setQuery(""); }}
                className="flex w-full items-center gap-2.5 rounded-xl px-2 py-2 text-left hover:bg-white/10"
              >
                <Cover src={item.image} alt="" className="h-9 w-9 rounded-md" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-bold text-white">{item.title}</span>
                  <span className="block truncate text-[11px] text-sub">{item.artists.map((a) => a.name).join(", ")}</span>
                </span>
                <span className="text-[11px] font-bold tabular-nums text-sub/70">{MINUTOS(item.durationMs)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ------------------------------ Mezclador DJ ------------------------------ */

/**
 * Mezclador suelto: elige dos canciones cualquiera y abre el editor de transición
 * (el mismo que usan las playlists con Mix). Para guardar transiciones, Mix de playlist.
 */
export default function MixerView({ navigate }: { navigate: (v: View) => void }) {
  const player = usePlayer();
  const android = isAndroid();

  const [trackA, setTrackA] = useState<Track | null>(player.current);
  const [trackB, setTrackB] = useState<Track | null>(null);
  /* A = la que suena, B = la siguiente de la cola (valores por defecto; se pueden pisar). */
  const manualA = useRef(false), manualB = useRef(false);
  const [editing, setEditing] = useState(false);
  const [lastProgram, setLastProgram] = useState<TransitionProgram | null>(null);

  /* Defaults en vivo: A = sonando, B = siguiente de la cola (sin pisar elecciones manuales). */
  const nextInQueue = player.queue[player.queueIndex + 1] ?? null;
  const playingNow = player.current;
  useEffect(() => {
    if (!manualA.current && playingNow) setTrackA(playingNow);
  }, [playingNow]);
  useEffect(() => {
    if (!manualB.current && nextInQueue) setTrackB(nextInQueue);
  }, [nextInQueue]);
  const useQueueDefaults = () => {
    manualA.current = false; manualB.current = false;
    setTrackA(player.current);
    setTrackB(nextInQueue);
  };

  const analysisA = useTrackAnalysis(trackA, "end");
  const analysisB = useTrackAnalysis(trackB, "start");
  const compatible = analysisA.data && analysisB.data ? camelotCompatible(analysisA.data.camelot, analysisB.data.camelot) : null;

  return (
    <div className="pb-40 pt-3">
      <header className="flex items-center gap-3 px-1">
        <span className="grid h-11 w-11 place-items-center rounded-2xl bg-gradient-to-br from-[#5b8def] to-[#b06ee8] text-white">
          <AudioWaveform className="h-6 w-6" />
        </span>
        <div>
          <h1 className="text-xl font-black text-white">Mezclador DJ</h1>
          <p className="text-xs text-sub">Tempo, compás y tonalidad se detectan solos. Ajusta volumen, EQ y efectos sobre la onda.</p>
        </div>
      </header>

      {!android && (
        <p className="mx-1 mt-3 rounded-2xl border border-amber-300/30 bg-amber-300/10 px-4 py-3 text-xs font-bold text-amber-200">
          El mezclador en vivo necesita el motor nativo de Android. En la web puedes prepararlo, pero no escucharlo.
        </p>
      )}

      <section className="mx-1 mt-3 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={useQueueDefaults}
          title="Baraja A = la que suena · Baraja B = la siguiente de la cola"
          className="inline-flex min-h-[36px] items-center gap-2 rounded-full border border-white/15 px-3.5 py-1.5 text-[11px] font-bold text-sub hover:text-white"
        >
          <RotateCcw className="h-3.5 w-3.5" /> Usar actual y siguiente
        </button>
        <p className="text-[11px] text-sub/70">A suena · B sigue en tu cola</p>
      </section>

      <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
        <TrackPicker label="Baraja A · sale" track={trackA} onPick={(t) => { manualA.current = true; setTrackA(t); }} />
        <TrackPicker label="Baraja B · entra" track={trackB} onPick={(t) => { manualB.current = true; setTrackB(t); }} />
      </div>

      {trackA && trackB && (
        <section className="mt-3 rounded-3xl border border-white/10 bg-white/[0.03] p-4">
          <div className="grid grid-cols-2 gap-3 text-center">
            {[analysisA, analysisB].map((analysis, i) => (
              <div key={i} className="rounded-2xl bg-white/[0.05] p-3">
                <p className="text-[11px] font-extrabold uppercase tracking-widest text-sub">{i ? "Entra" : "Sale"}</p>
                <p className="mt-1 text-lg font-black tabular-nums text-white">
                  {analysis.data ? `${Math.round(analysis.data.bpm)} bpm` : analysis.loading ? "Analizando…" : "—"}
                </p>
                <p className="text-xs font-bold text-sub">{analysis.data ? `${analysis.data.camelot} · ${analysis.data.key}` : android ? "" : "Solo en Android"}</p>
              </div>
            ))}
          </div>
          {compatible !== null && (
            <p className={`mt-2 text-center text-[11px] font-bold ${compatible ? "text-green" : "text-sub"}`}>
              {compatible ? "Tonalidades compatibles: la mezcla sonará armónica." : "Tonalidades lejanas: una transición corta o con filtros disimula el cambio."}
            </p>
          )}
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="mt-3 flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full bg-green text-sm font-black text-black"
          >
            <SlidersHorizontal className="h-4 w-4" /> Editar y escuchar transición · {programLabel(lastProgram)}
          </button>
          <button
            type="button"
            onClick={() => navigate({ type: "home" })}
            className="mt-2 w-full text-center text-[11px] font-bold text-sub hover:text-white"
          >
            Para guardar transiciones, abre una playlist y activa Mix
          </button>
        </section>
      )}

      {editing && trackA && trackB && (
        <TransitionEditor
          a={trackA}
          b={trackB}
          initial={lastProgram}
          onCancel={() => setEditing(false)}
          onSave={(program) => { setLastProgram(program); setEditing(false); }}
        />
      )}
    </div>
  );
}
