"use client";

import { useMemo, useState, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import useSWR from "swr";
import { usePlayerControls } from "@/hooks/player";
import { useLocalPlaylists } from "@/hooks/useLocalPlaylists";
import { spAllFast } from "@/lib/api";
import { moodTracks } from "@/lib/lab/mood-tracks";
import type { SpPlaylist, Track } from "@/lib/types";

/* Piezas comunes de las tarjetas del Laboratorio. */

/**
 * min-w-0 + w-full: una tarjeta nunca puede ser más ancha que la pantalla. Antes una línea
 * recortada con «…» (las canciones de un lugar) pedía su ancho completo y todas las tarjetas
 * del grid se salían por la derecha en el teléfono.
 */
export function Card({ icon, title, tone, children, description, id }: { icon: ReactNode; title: string; tone: string; description: string; children?: ReactNode; id?: string }) {
  return (
    <section id={id} className="w-full min-w-0 rounded-2xl border border-white/10 bg-card p-4 sm:p-5 md:p-6">
      <div className="flex min-w-0 items-start gap-3 sm:gap-4">
        <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl sm:h-12 sm:w-12 ${tone}`}>{icon}</span>
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-bold leading-6">{title}</h2>
          <p className="mt-1 break-words text-sm leading-6 text-sub">{description}</p>
        </div>
      </div>
      {children && <div className="mt-4 min-w-0">{children}</div>}
    </section>
  );
}

export function AndroidOnly({ icon, title, text }: { icon: ReactNode; title: string; text: string }) {
  return <Card icon={icon} title={title} tone="bg-white/5 text-white/50" description={text} />;
}

export function Primary({ onClick, children, busy, disabled }: { onClick: () => void; children: ReactNode; busy?: boolean; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={busy || disabled}
      className="inline-flex max-w-full items-center gap-2 rounded-full bg-green px-5 py-2.5 text-sm font-bold text-black transition-transform hover:scale-[1.03] disabled:opacity-50">
      {busy ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" /> : null}{children}
    </button>
  );
}

export function Secondary({ onClick, children, disabled }: { onClick: () => void; children: ReactNode; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled}
      className="inline-flex max-w-full items-center gap-2 rounded-full border border-white/20 px-4 py-2 text-sm font-bold hover:border-white disabled:opacity-50">
      {children}
    </button>
  );
}

export function Chips<T extends string | number>({ value, options, onChange, label }: { value: T; options: { id: T; label: string }[]; onChange: (value: T) => void; label?: string }) {
  return (
    <div className="flex min-w-0 flex-wrap gap-2" role="group" aria-label={label}>
      {options.map((option) => (
        <button key={String(option.id)} type="button" onClick={() => onChange(option.id)} aria-pressed={option.id === value}
          className={`max-w-full rounded-full px-3 py-1.5 text-sm font-semibold ${option.id === value ? "bg-white text-black" : "bg-white/10 hover:bg-white/15"}`}>
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (value: boolean) => void; label: string }) {
  return (
    <label className="flex min-w-0 cursor-pointer items-center justify-between gap-4 py-1.5 text-sm font-semibold">
      <span className="min-w-0">{label}</span>
      <input type="checkbox" className="h-5 w-5 shrink-0 accent-[#1ed760]" checked={checked} onChange={(event) => onChange(event.target.checked)} />
    </label>
  );
}

/** Busca canciones de ambiente y las pone a sonar. */
export function usePlayMood() {
  const player = usePlayerControls();
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (id: string, queries: readonly string[], contextId: string, limit = 40): Promise<Track[]> => {
    setBusy(id);
    try {
      const tracks = await moodTracks(queries, limit);
      if (!tracks.length) { player.flash("No encontré canciones ahora. Revisa la conexión."); return []; }
      player.play(tracks, 0, contextId);
      return tracks;
    } finally {
      setBusy(null);
    }
  };
  return { busy, run, player };
}

/** Tus me gusta, tus playlists de ONDA y las de tu cuenta, para elegir una fuente. */
export function usePlaylistOptions(enabled: boolean): { id: string; name: string }[] {
  const { playlists: localPlaylists } = useLocalPlaylists();
  const { data: accountPlaylists } = useSWR(enabled ? "lab:playlists" : null, () => spAllFast<SpPlaylist>("me/playlists?limit=100", 500));
  return useMemo(() => [
    { id: "liked", name: "Tus me gusta" },
    ...localPlaylists.filter((item) => item.tracks.length > 0).map((item) => ({ id: item.id, name: item.name })),
    ...(accountPlaylists ?? []).filter((item) => item?.id).map((item) => ({ id: item.id, name: item.name })),
  ], [localPlaylists, accountPlaylists]);
}

export function PlaylistSelect({ value, onChange, options, label }: { value: string; onChange: (value: string) => void; options: { id: string; name: string }[]; label: string }) {
  return (
    <select value={value} onChange={(event) => onChange(event.target.value)} aria-label={label}
      className="w-full min-w-0 max-w-full truncate rounded-lg bg-white/10 px-3 py-2 text-sm outline-none [color-scheme:dark]">
      {options.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select>
  );
}

/** «1 h 05 min» / «31:40». */
export function formatLength(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours} h ${String(minutes).padStart(2, "0")} min`;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}
