"use client";

/* Atajos de teclado (escritorio) + overlay de ayuda.
   Se ignora cuando se esta escribiendo en un input y cuando hay
   modificadores (Ctrl/Meta/Alt) para no pisar atajos del navegador. */
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Keyboard, X } from "lucide-react";
import { usePlayer } from "@/hooks/player";
import { useLikes } from "@/hooks/useLikes";
import { toast } from "@/lib/toast";

const SHORTCUTS: { keys: string; desc: string }[] = [
  { keys: "Espacio", desc: "Reproducir / pausar" },
  { keys: "→  /  ←", desc: "Avanzar / retroceder 5 s" },
  { keys: "N  /  P", desc: "Siguiente / anterior" },
  { keys: "L", desc: "Me gusta la canción actual" },
  { keys: "S", desc: "Ciclar modo shuffle" },
  { keys: "R", desc: "Ciclar repetición" },
  { keys: "M", desc: "Silenciar / restaurar" },
  { keys: "?", desc: "Mostrar / ocultar esta ayuda" },
];

export default function KeyboardShortcuts() {
  const player = usePlayer();
  const { likedOf, toggle } = useLikes(player.current ? [player.current] : []);
  const [help, setHelp] = useState(false);
  const volRef = useRef(0.7);

  // Refs con el valor mas reciente: el handler de keydown (suscripto una sola
  // vez) lee siempre el player/likes actuales sin re-suscribirse en cada render.
  const playerRef = useRef(player);
  const likesRef = useRef({ likedOf, toggle });
  useEffect(() => {
    playerRef.current = player;
    likesRef.current = { likedOf, toggle };
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const tgt = e.target as HTMLElement | null;
      if (tgt && (tgt.tagName === "INPUT" || tgt.tagName === "TEXTAREA" || tgt.tagName === "SELECT" || tgt.isContentEditable)) {
        return;
      }
      const p = playerRef.current;
      switch (e.key) {
        case " ":
          // Si el foco esta en un boton/enlace, Espacio le pertenece a el.
          if (tgt && (tgt.tagName === "BUTTON" || tgt.tagName === "A")) return;
          e.preventDefault();
          p.toggle();
          break;
        case "ArrowRight":
          e.preventDefault();
          p.seek(Math.min(p.getPositionMs() + 5_000, p.durationMs > 0 ? p.durationMs : p.getPositionMs() + 5_000));
          break;
        case "ArrowLeft":
          e.preventDefault();
          p.seek(Math.max(0, p.getPositionMs() - 5_000));
          break;
        case "n":
        case "N":
          p.next();
          break;
        case "p":
        case "P":
          p.previous();
          break;
        case "l":
        case "L": {
          const cur = p.current;
          if (!cur) break;
          const wasLiked = likesRef.current.likedOf(cur);
          void likesRef.current.toggle(cur);
          if (wasLiked) {
            toast(`«${cur.title}» quitada de Tus me gusta`, {
              action: { label: "Deshacer", fn: () => void likesRef.current.toggle(cur) },
            });
          } else {
            toast(`«${cur.title}» guardada en Tus me gusta`);
          }
          break;
        }
        case "s":
        case "S":
          void p.cycleShuffleMode();
          break;
        case "r":
        case "R":
          p.cycleRepeat();
          break;
        case "m":
        case "M":
          if (p.volume > 0) {
            volRef.current = p.volume;
            p.setVolume(0);
            toast("Silenciado");
          } else {
            p.setVolume(volRef.current > 0 ? volRef.current : 0.7);
            toast("Volumen restaurado");
          }
          break;
        case "?":
          setHelp((v) => !v);
          break;
        case "Escape":
          setHelp(false);
          break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!help) return null;
  return createPortal(
    <div
      className="fixed inset-0 z-[140] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setHelp(false);
      }}
    >
      <div className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#1f1f1f] p-5 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <p className="flex items-center gap-2 text-base font-bold text-white">
            <Keyboard className="h-5 w-5 text-green" /> Atajos de teclado
          </p>
          <button type="button" aria-label="Cerrar" onClick={() => setHelp(false)} className="text-sub transition-colors hover:text-white">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="space-y-2">
          {SHORTCUTS.map((s) => (
            <div key={s.keys} className="flex items-center justify-between gap-4">
              <span className="rounded-md border border-white/15 bg-black/40 px-2 py-1 font-mono text-xs text-white">{s.keys}</span>
              <span className="text-sm text-sub">{s.desc}</span>
            </div>
          ))}
        </div>
        <p className="mt-4 text-[11px] leading-relaxed text-dim">
          Esc o clic fuera cierra esta ayuda. Los atajos se ignoran mientras escribes en un campo de texto.
        </p>
      </div>
    </div>,
    document.body,
  );
}
