"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Cover } from "@/components/ui";
import { camelotColor } from "@/hooks/useMixAnalyses";
import { getBackendUrl } from "@/lib/backend";
import { isAndroid, Onda } from "@/lib/native";
import { resolvedEffect, resolvedFilter, type TrackAnalysis, type TransitionProgram } from "@/lib/transitions";
import type { Track } from "@/lib/types";

/* Piezas comunes de los dos editores de transiciones (el clásico y el del Mix de ONDA Test). */

/* ============================ Análisis (caché) ============================ */

const analysisCache = new Map<string, TrackAnalysis>();
const analysisInFlight = new Map<string, Promise<TrackAnalysis>>();

function loadAnalysis(track: Track, region: "start" | "end"): Promise<TrackAnalysis> {
  const id = `${region}|${track.key}`;
  const hit = analysisCache.get(id);
  if (hit) return Promise.resolve(hit);
  const pending = analysisInFlight.get(id);
  if (pending) return pending;
  const request = Onda.analyzeTrack({ track, region, backend: getBackendUrl() })
    .then((result) => { analysisCache.set(id, result); return result; })
    .finally(() => { analysisInFlight.delete(id); });
  analysisInFlight.set(id, request);
  return request;
}

/** Onda real, BPM, compás y tonalidad de una canción (solo Android: decodifica en nativo). */
export function useTrackAnalysis(track: Track | null, region: "start" | "end") {
  const id = track ? `${region}|${track.key}` : "";
  const [state, setState] = useState<{ id: string; data: TrackAnalysis | null; failed: boolean }>(
    () => ({ id, data: id ? analysisCache.get(id) ?? null : null, failed: false }),
  );
  useEffect(() => {
    if (!track || !isAndroid()) return;
    let alive = true;
    const cached = analysisCache.get(id);
    if (cached) { setState({ id, data: cached, failed: false }); return; }
    setState({ id, data: null, failed: false });
    loadAnalysis(track, region)
      .then((data) => { if (alive) setState({ id, data, failed: false }); })
      .catch(() => { if (alive) setState({ id, data: null, failed: true }); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  const current = state.id === id ? state : { data: null, failed: false };
  return { data: current.data, failed: current.failed, loading: Boolean(track) && isAndroid() && !current.data && !current.failed };
}

/* ============================== Utilidades ============================== */

export const clock = (ms: number) => {
  const total = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
};

export function peakAt(analysis: TrackAnalysis | null, fallback: number[], durationMs: number, ms: number): number {
  if (ms < 0 || ms > durationMs) return 0;
  if (analysis) {
    const index = Math.floor((ms - analysis.windowStartMs) / analysis.bucketMs);
    if (index >= 0 && index < analysis.peaks.length) return analysis.peaks[index] ?? 0;
  }
  const i = Math.max(0, Math.min(fallback.length - 1, Math.floor((ms / Math.max(1, durationMs)) * fallback.length)));
  return (fallback[i] ?? 0.4) * 0.7;
}

/** Corte de filtro (Hz) a 0..1 en escala logarítmica, para dibujarlo. */
export const cutoffLevel = (hz: number) => (hz <= 0 ? 1 : Math.max(0, Math.min(1, Math.log(hz / 20) / Math.log(1000))));

/** Pasa los filtros antiguos de `fx` al campo `filter`: así filtro y efecto se eligen por separado. */
export const splitFx = (program: TransitionProgram): TransitionProgram =>
  ({ ...program, filter: resolvedFilter(program), fx: resolvedEffect(program) });

export function CamelotBadge({ camelot, tone }: { camelot: string; tone?: string }) {
  return (
    <span
      className="rounded px-1 text-[11px] font-black text-white"
      style={{ backgroundColor: camelotColor(camelot) }}
      title={tone ? `Tonalidad ${tone}` : undefined}
    >
      {camelot}
    </span>
  );
}

export function TrackRow({ track, analysis, loading, badgeTone, extra }: {
  track: Track; analysis: TrackAnalysis | null; loading: boolean; badgeTone: "good" | "plain"; extra?: string;
}) {
  return (
    <div className="flex items-center gap-3 px-4 py-1">
      <Cover src={track.image} alt="" className="h-12 w-12 rounded-md" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[15px] font-bold">{track.title}</p>
        <p className="truncate text-xs text-sub">{track.artists.map((artist) => artist.name).join(", ")}</p>
      </div>
      <div className="shrink-0 text-right">
        <p className="text-sm font-bold tabular-nums">
          {loading ? <Loader2 className="ml-auto h-4 w-4 animate-spin text-sub" /> : analysis ? `${Math.round(analysis.bpm)} bpm` : "— bpm"}
        </p>
        <p className="mt-0.5 flex items-center justify-end gap-1.5 text-xs text-sub tabular-nums">
          {analysis?.camelot && (
            <span className={`rounded px-1 text-[11px] font-black ${badgeTone === "good" ? "bg-[#3a4bd8] text-white" : "bg-white/15 text-white"}`}
              title={`Tonalidad ${analysis.key}`}>
              {analysis.camelot}
            </span>
          )}
          {clock(track.durationMs)}
        </p>
        {extra && <p className="text-[11px] text-cyan-300">{extra}</p>}
      </div>
    </div>
  );
}

