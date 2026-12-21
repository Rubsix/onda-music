"use client";

import { Download, Loader2, Share2, X } from "lucide-react";
import { createPortal } from "react-dom";
import { useState } from "react";
import { useDismiss } from "@/hooks/useDismiss";
import type { Track } from "@/lib/types";
import { Cover } from "@/components/ui";

function loadCover(url: string | null): Promise<HTMLImageElement | null> {
  if (!url) return Promise.resolve(null);
  return new Promise((resolve) => {
    const image = new window.Image();
    image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = url;
  });
}

function roundedRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function roundedImage(ctx: CanvasRenderingContext2D, image: CanvasImageSource, x: number, y: number, size: number) {
  ctx.save();
  roundedRectPath(ctx, x, y, size, size, 34);
  ctx.clip();
  ctx.drawImage(image, x, y, size, size);
  ctx.restore();
}

async function createTrackCard(track: Track, phrase: string, includeCover = true): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 1350;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No se pudo crear la tarjeta.");

  const bg = ctx.createLinearGradient(0, 0, 1080, 1350);
  bg.addColorStop(0, "#071b14");
  bg.addColorStop(0.52, "#111927");
  bg.addColorStop(1, "#25102b");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "rgba(29,185,84,.18)";
  ctx.beginPath(); ctx.arc(950, 130, 270, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "rgba(217,70,239,.12)";
  ctx.beginPath(); ctx.arc(105, 1085, 300, 0, Math.PI * 2); ctx.fill();

  ctx.fillStyle = "#86efac";
  ctx.font = "800 30px system-ui, sans-serif";
  ctx.fillText("ONDA  ·  UNA CANCIÓN PARA TI", 76, 110);

  const coverSize = 740;
  const coverX = (canvas.width - coverSize) / 2;
  const coverY = 175;
  const cover = includeCover ? await loadCover(track.image) : null;
  if (cover) {
    roundedImage(ctx, cover, coverX, coverY, coverSize);
    const shade = ctx.createLinearGradient(coverX, coverY + 450, coverX, coverY + coverSize);
    shade.addColorStop(0, "rgba(0,0,0,0)");
    shade.addColorStop(1, "rgba(0,0,0,.38)");
    ctx.fillStyle = shade;
    roundedRectPath(ctx, coverX, coverY, coverSize, coverSize, 34); ctx.fill();
  } else {
    const coverBg = ctx.createLinearGradient(coverX, coverY, coverX + coverSize, coverY + coverSize);
    coverBg.addColorStop(0, "#15803d");
    coverBg.addColorStop(1, "#7e22ce");
    ctx.fillStyle = coverBg;
    roundedRectPath(ctx, coverX, coverY, coverSize, coverSize, 34); ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,.9)";
    ctx.font = "900 160px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(track.title.trim().slice(0, 1).toLocaleUpperCase("es-CO") || "♪", canvas.width / 2, coverY + 420);
    ctx.textAlign = "left";
  }

  ctx.fillStyle = "#ffffff";
  ctx.font = "900 54px system-ui, sans-serif";
  ctx.fillText(track.title, 76, 1000, 928);
  ctx.fillStyle = "rgba(255,255,255,.7)";
  ctx.font = "600 32px system-ui, sans-serif";
  ctx.fillText(track.artists.map((artist) => artist.name).join(", "), 78, 1055, 920);

  if (phrase.trim()) {
    ctx.fillStyle = "#a5f3fc";
    ctx.font = "700 27px system-ui, sans-serif";
    ctx.fillText(`“${phrase.trim()}”`, 78, 1130, 920);
  }
  ctx.fillStyle = "rgba(255,255,255,.42)";
  ctx.font = "600 22px system-ui, sans-serif";
  ctx.fillText("Compartida desde ONDA", 78, 1280);

  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("No se pudo exportar la tarjeta.")), "image/png");
    } catch (error) {
      reject(error);
    }
  });
}

export default function ShareTrackCard({ track }: { track: Track }) {
  const [open, setOpen] = useState(false);
  const [phrase, setPhrase] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  useDismiss(open, () => setOpen(false), 92);

  const share = async () => {
    setBusy(true);
    setStatus("");
    try {
      let blob: Blob;
      try {
        blob = await createTrackCard(track, phrase, true);
      } catch {
        // Algunas portadas CDN no permiten canvas cross-origin; el diseño se
        // conserva y usa una portada tipográfica para que compartir no falle.
        blob = await createTrackCard(track, phrase, false);
      }
      const file = new File([blob], `onda-${track.title.toLocaleLowerCase("es-CO").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "cancion"}.png`, { type: "image/png" });
      if (navigator.share && navigator.canShare?.({ files: [file] })) {
        try {
          await navigator.share({ title: `${track.title} · ONDA`, text: phrase.trim() || `Una canción para compartir: ${track.title}`, files: [file] });
          setStatus("Tarjeta compartida.");
          return;
        } catch (error) {
          if ((error as DOMException)?.name === "AbortError") return;
        }
      }
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = file.name;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
      setStatus("Tarjeta descargada como PNG para compartirla.");
    } catch (error) {
      setStatus((error as Error).message || "No se pudo preparar la tarjeta.");
    } finally {
      setBusy(false);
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
            <button type="button" onClick={() => void share()} disabled={busy} className="mt-3 inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-green font-extrabold text-black transition-transform hover:scale-[1.01] disabled:opacity-55">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}{busy ? "Preparando tarjeta…" : "Compartir o descargar PNG"}
            </button>
            {status && <p role="status" className="mt-3 text-center text-xs text-green-hi">{status}</p>}
            <p className="mt-3 text-center text-[11px] leading-relaxed text-sub">La tarjeta incluye la portada si está disponible y no publica tu historial.</p>
          </section>
        </div>,
        document.body,
      )}
    </>
  );
}
