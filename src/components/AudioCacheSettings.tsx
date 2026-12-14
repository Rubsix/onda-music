"use client";

import { useCallback, useEffect, useState } from "react";
import { Onda } from "@/lib/native";
import { toast } from "@/lib/toast";

/** Opciones de tamaño (MB) que acepta el motor nativo. */
export const AUDIO_CACHE_OPTIONS = [
  { mb: 512, label: "512 MB", hint: "≈ 120 canciones" },
  { mb: 1024, label: "1 GB", hint: "≈ 250 canciones" },
  { mb: 2048, label: "2 GB", hint: "≈ 500 canciones" },
  { mb: 4096, label: "4 GB", hint: "≈ 1.000 canciones" },
] as const;

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  const gb = bytes / 1024 ** 3;
  return gb >= 1 ? `${gb.toFixed(1).replace(".0", "")} GB` : `${Math.round(bytes / 1024 ** 2)} MB`;
}

type Info = { usedBytes: number; limitBytes: number; songs: number };

/** Ajustes de la caché de audio (solo Android): lo que ya sonó arranca al instante. */
export default function AudioCacheSettings() {
  const [info, setInfo] = useState<Info | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(() => {
    void Promise.resolve().then(() => Onda.getAudioCacheInfo()).then(setInfo).catch(() => setInfo(null));
  }, []);
  useEffect(refresh, [refresh]);

  const limitMb = info ? Math.round(info.limitBytes / 1024 ** 2) : 1024;
  const usedPct = info && info.limitBytes > 0 ? Math.min(100, (info.usedBytes / info.limitBytes) * 100) : 0;

  return (
    <section className="mt-4 rounded-2xl border border-white/10 bg-card p-5 md:p-6" aria-labelledby="audio-cache-heading">
      <h2 id="audio-cache-heading" className="text-lg font-bold">Caché de canciones</h2>
      <p className="mt-1 text-sm leading-6 text-sub">
        ONDA guarda lo que escuchas para que al repetirlo suene al instante y sin gastar datos. Lo más antiguo se borra solo al llenarse.
      </p>
      <div className="mt-4 rounded-xl bg-black/20 p-3">
        <div className="flex items-baseline justify-between text-sm">
          <span className="font-bold">{info ? `${info.songs} canciones guardadas` : "Calculando…"}</span>
          <span className="text-xs text-sub">{info ? `${formatBytes(info.usedBytes)} de ${formatBytes(info.limitBytes)}` : ""}</span>
        </div>
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10" aria-hidden="true">
          <div className="h-full rounded-full bg-green" style={{ width: `${usedPct}%` }} />
        </div>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {AUDIO_CACHE_OPTIONS.map((option) => (
          <button
            key={option.mb}
            type="button"
            aria-pressed={limitMb === option.mb}
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void Promise.resolve().then(() => Onda.setAudioCacheLimit({ mb: option.mb }))
                .then(() => toast(`Caché de ${option.label}`))
                .catch(() => toast("No se pudo cambiar el tamaño"))
                .finally(() => { setBusy(false); refresh(); });
            }}
            className={`min-h-12 rounded-xl border px-3 py-2 text-left text-sm font-bold disabled:opacity-60 ${limitMb === option.mb ? "border-green/50 bg-green/10 text-green" : "border-white/10 bg-black/20 text-white hover:bg-white/[0.06]"}`}
          >
            {option.label}
            <span className="mt-0.5 block text-xs font-normal text-sub">{option.hint}</span>
          </button>
        ))}
      </div>
      <button
        type="button"
        disabled={busy || !info?.usedBytes}
        onClick={() => {
          setBusy(true);
          void Promise.resolve().then(() => Onda.clearAudioCache())
            .then(() => toast("Caché vaciada"))
            .catch(() => toast("No se pudo vaciar la caché"))
            .finally(() => { setBusy(false); refresh(); });
        }}
        className="mt-3 min-h-11 rounded-full border border-white/15 px-4 text-sm font-bold text-white hover:bg-white/[0.06] disabled:opacity-50"
      >
        Vaciar caché
      </button>
      <p className="mt-2 text-xs text-sub">Las descargas no cuentan aquí: siguen disponibles aunque vacíes la caché.</p>
    </section>
  );
}
