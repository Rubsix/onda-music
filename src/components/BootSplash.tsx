"use client";

import { useEffect, useState } from "react";
import { SpotifyLogo } from "@/components/Login";

/** Solo una vez por arranque real de la app (no al navegar entre vistas). */
let alreadyShown = false;

/**
 * Animación de inicio de ONDA: logo con pulso y resplandor verde sobre fondo
 * oscuro que se desvanece al terminar de montar la app. Pensada para el
 * arranque de la APK (también se ve en web en la primera carga).
 */
export default function BootSplash() {
  const [stage, setStage] = useState<"show" | "fade" | "done">(() =>
    alreadyShown ? "done" : "show",
  );

  useEffect(() => {
    if (stage === "done") return;
    alreadyShown = true;
    const t = setTimeout(
      () => setStage((s) => (s === "show" ? "fade" : "done")),
      stage === "show" ? 1_600 : 500,
    );
    return () => clearTimeout(t);
  }, [stage]);

  if (stage === "done") return null;

  return (
    <div
      aria-hidden
      className={`fixed inset-0 z-[200] grid place-items-center bg-[#121212] transition-opacity duration-500 ${
        stage === "fade" ? "pointer-events-none opacity-0" : "opacity-100"
      }`}
    >
      <div className="flex flex-col items-center gap-5 animate-[splash-pop_.8s_cubic-bezier(0.22,0.68,0.36,1)]">
        <span className="grid place-items-center rounded-full bg-green/10 p-7 shadow-[0_0_90px_rgba(29,185,84,0.35)] animate-[splash-glow_1.6s_ease-in-out_infinite]">
          <SpotifyLogo className="h-16 w-16 text-green" />
        </span>
        <p className="text-[26px] font-black tracking-[0.35em] text-white">ONDA</p>
        <span className="flex items-end gap-1" role="presentation">
          {[0, 1, 2, 3].map((i) => (
            <span
              key={i}
              className="w-1 rounded-full bg-green animate-[splash-bar_.9s_ease-in-out_infinite]"
              style={{ height: 14, animationDelay: `${i * 0.12}s` }}
            />
          ))}
        </span>
      </div>
    </div>
  );
}
