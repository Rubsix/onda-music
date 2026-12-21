"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Pause, Play, SkipForward, X } from "lucide-react";
import { usePlayer } from "@/hooks/player";
import { useAndroidBack } from "@/hooks/useAndroidBack";
import { getBackendUrl } from "@/lib/backend";
import { getVisualizerAnalyser } from "@/lib/equalizer";
import { setLabLive, useLabLive } from "@/lib/lab/store";
import { barIndex, beatPulse, hueFor, peakAt, spectrumBands, synthBands } from "@/lib/lab/visualizer";
import { isAndroid, Onda } from "@/lib/native";
import type { TrackAnalysis } from "@/lib/transitions";
import { artistLine } from "@/lib/types";

const BANDS = 48;

/**
 * Visualizador a pantalla completa. En la web mide el audio real (AnalyserNode);
 * en Android el audio suena en nativo, así que usa el BPM y la onda que analiza
 * el teléfono (TrackAnalyzer) para latir a tiempo con la canción.
 */
export default function LabVisualizer() {
  const { visualizerOpen } = useLabLive();
  if (!visualizerOpen || typeof document === "undefined") return null;
  return createPortal(<VisualizerScreen />, document.body);
}

function VisualizerScreen() {
  const player = usePlayer();
  const { current, paused } = player;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [analysis, setAnalysis] = useState<{ key: string; data: TrackAnalysis | null }>({ key: "", data: null });
  const live = useRef({ player, analysis: analysis.data, key: current?.key ?? "" });
  useEffect(() => { live.current = { player, analysis: analysis.key === current?.key ? analysis.data : null, key: current?.key ?? "" }; });

  // Android: BPM y onda del principio de la canción (se cachea en el teléfono).
  useEffect(() => {
    if (!current || !isAndroid()) return;
    let alive = true;
    const key = current.key;
    Onda.analyzeTrack({ track: current, region: "start", backend: getBackendUrl() })
      .then((data) => { if (alive) setAnalysis({ key, data }); })
      .catch(() => { if (alive) setAnalysis({ key, data: null }); });
    return () => { alive = false; };
  }, [current]);

  useAndroidBack(true, () => { setLabLive({ visualizerOpen: false }); return true; }, 300);

  // Pantalla siempre encendida mientras miras.
  useEffect(() => {
    let lock: { release(): Promise<void> } | null = null;
    const nav = navigator as Navigator & { wakeLock?: { request(type: "screen"): Promise<{ release(): Promise<void> }> } };
    void nav.wakeLock?.request("screen").then((value) => { lock = value; }).catch(() => {});
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setLabLive({ visualizerOpen: false }); };
    window.addEventListener("keydown", onKey);
    return () => { void lock?.release().catch(() => {}); window.removeEventListener("keydown", onKey); };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const analyser = isAndroid() ? null : getVisualizerAnalyser();
    const data = analyser ? new Uint8Array(analyser.frequencyBinCount) : null;
    const smooth = new Array<number>(BANDS).fill(0);
    let frame = 0;
    let bass = 0;
    const draw = (time: number) => {
      frame = requestAnimationFrame(draw);
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const width = canvas.clientWidth, height = canvas.clientHeight;
      if (canvas.width !== Math.round(width * dpr)) { canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr); }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const { player: p, analysis: info, key } = live.current;
      const position = p.getPositionMs();
      const bpm = info?.bpm && info.bpm > 0 ? info.bpm : 112;
      const pulse = p.paused ? 0 : beatPulse(position, bpm, info?.downbeatMs ?? 0);
      let bands: number[];
      let realAudio = false;
      if (analyser && data) {
        analyser.getByteFrequencyData(data);
        bands = spectrumBands(data, BANDS);
        realAudio = bands.some((value) => value > 0.02);
      } else bands = [];
      if (!realAudio) {
        const energy = peakAt(position, info ?? null) ?? 0.7;
        bands = p.paused ? new Array<number>(BANDS).fill(0.04) : synthBands(BANDS, time, pulse, energy);
      }
      for (let i = 0; i < BANDS; i++) smooth[i] += ((bands[i] ?? 0) - smooth[i]) * (bands[i] > smooth[i] ? 0.55 : 0.12);
      const low = (smooth[0] + smooth[1] + smooth[2] + smooth[3]) / 4;
      bass += ((realAudio ? low : pulse) - bass) * 0.3;
      const baseHue = (hueFor(key) + barIndex(position, bpm, info?.downbeatMs ?? 0) * 24) % 360;

      // Fondo con un halo que respira con los graves.
      ctx.fillStyle = "rgba(6,6,10,0.32)";
      ctx.fillRect(0, 0, width, height);
      const cx = width / 2, cy = height * 0.42;
      const radius = Math.min(width, height) * (0.17 + bass * 0.04);
      const halo = ctx.createRadialGradient(cx, cy, radius * 0.4, cx, cy, radius * 3.2);
      halo.addColorStop(0, `hsla(${baseHue},90%,60%,${0.18 + bass * 0.35})`);
      halo.addColorStop(1, "hsla(0,0%,0%,0)");
      ctx.fillStyle = halo;
      ctx.fillRect(0, 0, width, height);

      // Barras en círculo (espejadas) alrededor de la portada.
      ctx.lineCap = "round";
      const total = BANDS * 2;
      for (let i = 0; i < total; i++) {
        const value = smooth[i < BANDS ? i : total - 1 - i];
        const angle = (i / total) * Math.PI * 2 - Math.PI / 2;
        const inner = radius + 10;
        const outer = inner + 8 + value * Math.min(width, height) * 0.22;
        ctx.strokeStyle = `hsla(${(baseHue + i * 2) % 360},95%,${55 + value * 20}%,${0.55 + value * 0.45})`;
        ctx.lineWidth = Math.max(2, (Math.PI * 2 * inner) / total * 0.55);
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(angle) * inner, cy + Math.sin(angle) * inner);
        ctx.lineTo(cx + Math.cos(angle) * outer, cy + Math.sin(angle) * outer);
        ctx.stroke();
      }
      const scale = 1 + bass * 0.06;
      const cover = document.getElementById("lab-visualizer-cover");
      if (cover) cover.style.transform = `translate(-50%, -50%) scale(${scale})`;
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, []);

  const close = () => setLabLive({ visualizerOpen: false });
  return (
    <div className="fixed inset-0 z-[300] select-none bg-[#06060a] text-white" role="dialog" aria-label="Visualizador">
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
      {current?.image && (
        // eslint-disable-next-line @next/next/no-img-element
        <img id="lab-visualizer-cover" src={current.image} alt="" style={{ transform: "translate(-50%, -50%)" }} className="absolute left-1/2 top-[42%] aspect-square w-[30vmin] rounded-full object-cover shadow-2xl" />
      )}
      <button type="button" onClick={close} aria-label="Cerrar visualizador" className="absolute right-4 top-[max(1rem,env(safe-area-inset-top))] grid h-11 w-11 place-items-center rounded-full bg-white/10 backdrop-blur hover:bg-white/20">
        <X className="h-6 w-6" />
      </button>
      <div className="absolute inset-x-0 bottom-[max(2rem,env(safe-area-inset-bottom))] flex flex-col items-center gap-4 px-6 text-center">
        <div className="min-w-0 max-w-full">
          <p className="truncate text-2xl font-extrabold">{current?.title ?? "Nada sonando"}</p>
          <p className="truncate text-sm text-white/70">{current ? artistLine(current) : "Pon una canción para ver el visualizador"}</p>
          {analysis.data && analysis.key === current?.key && analysis.data.bpm > 0 && (
            <p className="mt-1 text-xs font-bold text-white/50">{Math.round(analysis.data.bpm)} BPM{analysis.data.camelot ? ` · ${analysis.data.camelot}` : ""}</p>
          )}
        </div>
        <div className="flex items-center gap-5">
          <button type="button" onClick={() => player.toggle()} aria-label={paused ? "Reproducir" : "Pausar"} className="grid h-14 w-14 place-items-center rounded-full bg-white text-black">
            {paused ? <Play className="h-7 w-7 fill-current" /> : <Pause className="h-7 w-7 fill-current" />}
          </button>
          <button type="button" onClick={() => player.next()} aria-label="Siguiente" className="grid h-11 w-11 place-items-center rounded-full bg-white/10 hover:bg-white/20">
            <SkipForward className="h-6 w-6 fill-current" />
          </button>
        </div>
      </div>
    </div>
  );
}
