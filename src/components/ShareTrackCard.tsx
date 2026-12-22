"use client";

import { Download, Loader2, Share2, X } from "lucide-react";
import { createPortal } from "react-dom";
import { useState } from "react";
import { useDismiss } from "@/hooks/useDismiss";
import type { Track } from "@/lib/types";
import { Cover } from "@/components/ui";
import { cardFileName, renderShareCard } from "@/lib/share-card";
import { canvasToPng, savePngImage, sharePngImage } from "@/lib/share-image";
import { artistLine } from "@/lib/types";

export default function ShareTrackCard({ track }: { track: Track }) {
  const [open, setOpen] = useState(false);
  const [phrase, setPhrase] = useState("");
  const [busy, setBusy] = useState<"share" | "save" | null>(null);
  const [status, setStatus] = useState("");
  useDismiss(open, () => setOpen(false), 92);

  const run = async (mode: "share" | "save") => {
    setBusy(mode);
    setStatus("");
    try {
      const blob = await canvasToPng(await renderShareCard(track, [], { phrase }));
      const options = { fileName: cardFileName(track), title: `${track.title} · ONDA`, text: phrase.trim() || `${track.title} — ${artistLine(track)}` };
      const result = mode === "share" ? await sharePngImage(blob, options) : await savePngImage(blob, options);
      if (result === "saved") setStatus("Guardada en tu galería (Imágenes › ONDA).");
      else if (result === "downloaded") setStatus("Tarjeta descargada como PNG.");
      else if (result === "shared") setStatus("");
    } catch (error) {
      setStatus((error as Error).message || "No se pudo preparar la tarjeta.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <button type="button" onClick={() => { setStatus(""); setOpen(true); }} title="Crear tarjeta visual de esta canción" aria-label="Compartir canción como tarjeta" className="grid h-8 w-8 place-items-center rounded-full text-sub transition-colors hover:bg-hover hover:text-white">
        <Share2 className="h-4.5 w-4.5" />
      </button>
      {open && createPortal(
        <div className="fixed inset-0 z-[90] grid place-items-center bg-black/75 p-4 backdrop-blur-sm" onMouseDown={(event) => { if (event.target === event.currentTarget) setOpen(false); }}>
          <section role="dialog" aria-modal="true" aria-labelledby="share-track-heading" className="w-full max-w-md rounded-3xl border border-white/10 bg-panel p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div><p className="text-[11px] font-extrabold uppercase tracking-[.18em] text-green-hi">Tarjeta musical</p><h2 id="share-track-heading" className="mt-1 text-lg font-extrabold">Comparte esta canción</h2></div>
              <button type="button" onClick={() => setOpen(false)} aria-label="Cerrar tarjeta" className="tap relative grid h-8 w-8 place-items-center rounded-full text-sub hover:bg-white/10 hover:text-white"><X className="h-4 w-4" /></button>
            </div>
            <div className="mt-4 flex items-center gap-3 rounded-2xl bg-black/20 p-3">
              <Cover src={track.image} alt="" className="h-14 w-14 shrink-0" rounded="rounded-xl" />
              <div className="min-w-0"><p className="truncate text-sm font-bold">{track.title}</p><p className="truncate text-xs text-sub">{track.artists.map((artist) => artist.name).join(", ")}</p></div>
            </div>
            <label htmlFor="share-track-phrase" className="mt-4 block text-xs font-bold text-white/80">Añade una frase (opcional)</label>
            <input id="share-track-phrase" value={phrase} onChange={(event) => setPhrase(event.target.value.slice(0, 100))} maxLength={100} placeholder="Esta canción me hace pensar en…" className="mt-2 h-11 w-full rounded-xl border border-white/10 bg-black/25 px-3 text-sm text-white outline-none placeholder:text-white/35 focus:border-green/50" />
            <p className="mt-1 text-right text-[11px] text-white/35">{phrase.length}/100</p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button type="button" onClick={() => void run("share")} disabled={busy !== null} className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-green text-sm font-extrabold text-black transition-transform hover:scale-[1.01] disabled:opacity-55">
                {busy === "share" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Share2 className="h-4 w-4" />}{busy === "share" ? "Preparando…" : "Compartir"}
              </button>
              <button type="button" onClick={() => void run("save")} disabled={busy !== null} className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-white/10 text-sm font-extrabold text-white transition-colors hover:bg-white/15 disabled:opacity-55">
                {busy === "save" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}{busy === "save" ? "Guardando…" : "Guardar imagen"}
              </button>
            </div>
            {status && <p role="status" className="mt-3 text-center text-xs text-green-hi">{status}</p>}
            <p className="mt-3 text-center text-[11px] leading-relaxed text-sub">La tarjeta incluye la portada si está disponible y no publica tu historial.</p>
          </section>
        </div>,
        document.body,
      )}
    </>
  );
}
