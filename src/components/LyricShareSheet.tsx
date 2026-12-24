"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Clapperboard, Image as ImageIcon, Loader2, X } from "lucide-react";
import { useAndroidBack } from "@/hooks/useAndroidBack";
import { useLabFeature } from "@/lib/lab/flags";
import { isAndroid } from "@/lib/native";
import { MAX_LYRIC_LINES, shareTrackCard } from "@/lib/share-card";
import { clipAvailable, clipSpanForLines, makeStatusClip } from "@/lib/status-clip";
import { toast } from "@/lib/toast";
import type { Track } from "@/lib/types";

/** Líneas que se marcan al abrir: la que suena y la siguiente. */
export function initialLyricPick(lines: readonly { words: string }[], from: number): number[] {
  const out: number[] = [];
  for (let i = Math.max(0, from); i < lines.length && out.length < 2; i++) if (lines[i].words.replace(/♪/g, "").trim()) out.push(i);
  return out;
}

/** Elige hasta 4 líneas y comparte su tarjeta (o, en Android, un video con ese tramo). */
export default function LyricShareSheet({ track, lines, synced, from, onClose }: {
  track: Track;
  lines: readonly { startMs: number; words: string }[];
  synced: boolean;
  from: number;
  onClose: () => void;
}) {
  useAndroidBack(true, () => { onClose(); return true; }, 30);
  const [picked, setPicked] = useState<number[]>(() => initialLyricPick(lines, from));
  const [busy, setBusy] = useState<"image" | "clip" | null>(null);
  const clipFeature = useLabFeature("status-clip") && isAndroid() && synced;
  const [canClip, setCanClip] = useState(false);
  useEffect(() => {
    if (!clipFeature) return;
    let alive = true;
    void clipAvailable(track.key).then((ok) => { if (alive) setCanClip(ok); });
    return () => { alive = false; };
  }, [clipFeature, track.key]);

  const chosen = useMemo(() => [...picked].sort((a, b) => a - b), [picked]);
  const words = chosen.map((index) => lines[index].words.replace(/♪/g, "").trim()).filter(Boolean);

  const toggle = (index: number) => setPicked((list) => {
    if (list.includes(index)) return list.filter((item) => item !== index);
    if (list.length >= MAX_LYRIC_LINES) {
      toast(`Puedes elegir hasta ${MAX_LYRIC_LINES} líneas.`);
      return list;
    }
    return [...list, index];
  });

  const shareImage = async () => {
    setBusy("image");
    try { await shareTrackCard(track, words); onClose(); } finally { setBusy(null); }
  };
  const shareClip = async () => {
    const span = clipSpanForLines(lines, chosen, track.durationMs);
    if (!span) return;
    setBusy("clip");
    try {
      await makeStatusClip(track, words, span.startMs, span.durationMs);
      onClose();
    } catch (error) {
      toast(error instanceof Error && error.message ? error.message : "No se pudo crear el clip.");
    } finally {
      setBusy(null);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[120] flex flex-col bg-canvas text-text" role="dialog" aria-label="Compartir letra">
      <header className="flex items-center gap-3 px-4 pb-2 pt-[max(12px,env(safe-area-inset-top))]">
        <button type="button" onClick={onClose} aria-label="Cerrar" className="rounded-full p-2 hover:bg-white/10"><X className="h-6 w-6" /></button>
        <div className="min-w-0">
          <p className="text-lg font-extrabold">Compartir letra</p>
          <p className="truncate text-xs text-sub">Toca las líneas que quieres compartir ({picked.length}/{MAX_LYRIC_LINES})</p>
        </div>
      </header>
      <div className="mx-auto w-full max-w-2xl flex-1 overflow-y-auto px-4 pb-4">
        {lines.map((line, index) => {
          const text = line.words.replace(/♪/g, "").trim();
          if (!text) return null;
          const on = picked.includes(index);
          return (
            <button key={`${line.startMs}-${index}`} type="button" onClick={() => toggle(index)} aria-pressed={on}
              className={`mb-1.5 flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left text-base font-bold leading-snug transition-colors ${on ? "bg-green/15 text-white" : "text-white/60 hover:bg-white/[0.06]"}`}>
              <span className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-md border ${on ? "border-green bg-green text-black" : "border-white/30"}`}>{on && <Check className="h-3.5 w-3.5" strokeWidth={3} />}</span>
              <span className="min-w-0">{text}</span>
            </button>
          );
        })}
      </div>
      <footer className="border-t border-white/10 px-4 pb-[max(env(safe-area-inset-bottom),1rem)] pt-3">
        <div className="mx-auto flex max-w-2xl flex-wrap gap-2">
          <button type="button" onClick={() => void shareImage()} disabled={!words.length || busy !== null}
            className="inline-flex min-h-11 items-center gap-2 rounded-full bg-green px-5 text-sm font-bold text-black disabled:opacity-50">
            {busy === "image" ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImageIcon className="h-4 w-4" />} Compartir imagen
          </button>
          {clipFeature && canClip && (
            <button type="button" onClick={() => void shareClip()} disabled={!words.length || busy !== null}
              className="inline-flex min-h-11 items-center gap-2 rounded-full border border-white/25 px-5 text-sm font-bold text-white disabled:opacity-50">
              {busy === "clip" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Clapperboard className="h-4 w-4" />} {busy === "clip" ? "Creando video…" : "Video con audio"}
            </button>
          )}
        </div>
      </footer>
    </div>,
    document.body,
  );
}
