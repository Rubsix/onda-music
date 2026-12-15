"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Onda } from "@/lib/native";
import { toast } from "@/lib/toast";

/** Rango de la barra (MB): igual que AudioCache.MIN/MAX_LIMIT_MB en Android. */
export const AUDIO_CACHE_MIN_MB = 0;
export const AUDIO_CACHE_MAX_MB = 10000;
export const AUDIO_CACHE_STEP_MB = 50;
/** Una canción ocupa ≈ 4 MB en la calidad habitual. */
export function cacheSongsHint(mb: number): string {
  if (mb <= 0) return "Caché apagada: nada se guarda";
  const songs = Math.round(mb / 4);
  return `≈ ${songs.toLocaleString("es-CO")} canciones`;
}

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

  const savedMb = info ? Math.round(info.limitBytes / 1024 ** 2) : 1024;
  const [draftMb, setDraftMb] = useState<number | null>(null);
  const limitMb = draftMb ?? savedMb;
  const saveTimer = useRef<number | null>(null);
  const usedPct = info && info.limitBytes > 0 ? Math.min(100, (info.usedBytes / info.limitBytes) * 100) : 0;
  useEffect(() => () => { if (saveTimer.current) window.clearTimeout(saveTimer.current); }, []);

  // Guarda cuando la barra deja de moverse, no en cada paso del arrastre.
  const changeLimit = (mb: number) => {
    setDraftMb(mb);
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      setBusy(true);
      void Promise.resolve().then(() => Onda.setAudioCacheLimit({ mb }))
        .then(() => toast(mb > 0 ? `Caché de ${formatBytes(mb * 1024 ** 2)}` : "Caché apagada"))
        .catch(() => toast("No se pudo cambiar el tamaño"))
        .finally(() => { setBusy(false); setDraftMb(null); refresh(); });
    }, 500);
  };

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
      <div className="mt-4">
        <div className="flex items-baseline justify-between">
          <label htmlFor="audio-cache-limit" className="text-sm font-bold">Tamaño máximo</label>
          <span className="text-sm font-extrabold text-green tabular-nums">{limitMb.toLocaleString("es-CO")} MB</span>
        </div>
        <input
          id="audio-cache-limit"
          type="range"
          min={AUDIO_CACHE_MIN_MB}
          max={AUDIO_CACHE_MAX_MB}
          step={AUDIO_CACHE_STEP_MB}
          value={limitMb}
          disabled={!info}
          aria-valuetext={`${limitMb} MB, ${cacheSongsHint(limitMb)}`}
          onChange={(event) => changeLimit(Number(event.target.value))}
          className="onda-range onda-range--fill mt-3 w-full disabled:opacity-50"
          style={{ ["--range-fill" as string]: `${(limitMb / AUDIO_CACHE_MAX_MB) * 100}%` }}
        />
        <div className="mt-1 flex justify-between text-[11px] text-sub tabular-nums"><span>0 MB</span><span>{cacheSongsHint(limitMb)}</span><span>10.000 MB</span></div>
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
