"use client";

/**
 * Piezas compartidas por las listas de canciones (playlists y «Tus me gusta»),
 * con el diseño de la app de Spotify adaptado a ONDA: fila de píldoras de
 * acciones, hoja «Ordenar por», barra flotante de selección múltiple, barra
 * flotante de filtros y botón de aleatorio junto al play.
 */

import { createPortal } from "react-dom";
import { useState } from "react";
import { ArrowUpDown, Check, ListMusic, Loader2, Shuffle, X, type LucideIcon } from "lucide-react";
import { usePlayer } from "@/hooks/player";
import { useAndroidBack } from "@/hooks/useAndroidBack";
import { usePlaylistModes, type TrackSortBy } from "@/components/ui";
import { OnlyOn } from "@/lib/channel";
import type { Track } from "@/lib/types";

/* --------------------------------- Píldoras -------------------------------- */

export function CollectionChip({
  icon: Icon,
  label,
  onClick,
  pressed,
  disabled = false,
  title,
}: {
  icon?: LucideIcon;
  label: string;
  onClick: () => void;
  /** Solo para las que se encienden/apagan (Seleccionar, Filtrar, Editar). */
  pressed?: boolean;
  disabled?: boolean;
  title?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={pressed}
      title={title}
      className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 py-1.5 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
        pressed ? "bg-white text-black" : "bg-white/10 text-white hover:bg-white/20"
      }`}
    >
      {Icon && <Icon className="h-4 w-4" aria-hidden="true" />}
      {label}
    </button>
  );
}

/* ------------------------------ Ordenar por -------------------------------- */

/** Una opción de la hoja: su orden por defecto y, si lo tiene, el inverso. */
export interface SortChoice {
  label: string;
  values: readonly [TrackSortBy] | readonly [TrackSortBy, TrackSortBy];
  /** Cómo se lee cada sentido («A-Z» / «Z-A», «Más recientes» / «Más antiguas»). */
  hints?: readonly [string, string];
}

/** Opciones de la hoja para playlists (con fechas reales o por orden de agregado). */
export function playlistSortChoices(withDates: boolean): SortChoice[] {
  const choices: SortChoice[] = [{ label: "Orden personalizado", values: ["original"] }];
  if (withDates) {
    choices.push({ label: "Agregados recientemente", values: ["date-desc", "date-asc"], hints: ["Más recientes", "Más antiguas"] });
  }
  choices.push(
    { label: "Título", values: ["title-asc", "title-desc"], hints: ["A-Z", "Z-A"] },
    { label: "Artista", values: ["artist-asc", "artist-desc"], hints: ["A-Z", "Z-A"] },
    { label: "Álbum", values: ["album-asc", "album-desc"], hints: ["A-Z", "Z-A"] },
    { label: "Duración", values: ["duration-asc", "duration-desc"], hints: ["Más cortas", "Más largas"] },
  );
  return choices;
}

/** «Tus me gusta»: su orden propio ya es «agregados recientemente». */
export function likedSortChoices(): SortChoice[] {
  return [
    { label: "Agregados recientemente", values: ["original", "date-asc"], hints: ["Más recientes", "Más antiguas"] },
    { label: "Título", values: ["title-asc", "title-desc"], hints: ["A-Z", "Z-A"] },
    { label: "Artista", values: ["artist-asc", "artist-desc"], hints: ["A-Z", "Z-A"] },
    { label: "Álbum", values: ["album-asc", "album-desc"], hints: ["A-Z", "Z-A"] },
    { label: "Duración", values: ["duration-asc", "duration-desc"], hints: ["Más cortas", "Más largas"] },
  ];
}

/** Texto corto del orden activo para la píldora («Ordenar: Título»). */
export function sortChoiceLabel(choices: SortChoice[], value: TrackSortBy): string | null {
  const choice = choices.find((c) => (c.values as readonly TrackSortBy[]).includes(value));
  if (!choice || choice === choices[0]) return null;
  return choice.label;
}

/**
 * Hoja inferior «Ordenar por». Tocar otra opción la aplica en su sentido por
 * defecto; tocar la que ya está marcada invierte el sentido. Ambas cierran.
 */
export function SortSheet({
  title = "Ordenar por",
  value,
  choices,
  onChange,
  onClose,
}: {
  title?: string;
  value: TrackSortBy;
  choices: SortChoice[];
  onChange: (value: TrackSortBy) => void;
  onClose: () => void;
}) {
  useAndroidBack(true, () => { onClose(); return true; }, 96);
  return createPortal(
    <div className="fixed inset-0 z-[116]" role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" aria-label="Cerrar" onClick={onClose} className="absolute inset-0 h-full w-full bg-black/60" />
      <div className="absolute inset-x-0 bottom-0 mx-auto w-full max-w-lg rounded-t-3xl border-t border-white/10 bg-[#1f1f1f] pb-[max(env(safe-area-inset-bottom),1rem)] animate-[sheet-up_.26s_cubic-bezier(0.22,0.68,0.36,1)]">
        <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-white/25" aria-hidden="true" />
        <p className="px-6 pb-1 pt-4 text-base font-extrabold">{title}</p>
        <ul className="pb-2">
          {choices.map((choice) => {
            const values = choice.values as readonly TrackSortBy[];
            const at = values.indexOf(value);
            const active = at >= 0;
            const reversible = values.length === 2;
            return (
              <li key={choice.label}>
                <button
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    if (!active) onChange(values[0]);
                    else if (reversible) onChange(values[at === 0 ? 1 : 0]);
                    onClose();
                  }}
                  className="flex w-full items-center gap-3 px-6 py-3.5 text-left transition-colors hover:bg-white/5"
                >
                  <span className={`min-w-0 flex-1 text-[15px] ${active ? "font-bold text-green" : "text-white"}`}>
                    {choice.label}
                  </span>
                  {active && reversible && choice.hints && (
                    <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-sub">
                      <ArrowUpDown className="h-3.5 w-3.5" aria-hidden="true" />
                      {choice.hints[at]}
                    </span>
                  )}
                  {active && <Check className="h-5 w-5 shrink-0 text-green" aria-hidden="true" />}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>,
    document.body,
  );
}

/* --------------------------- Selección múltiple ---------------------------- */

export interface SelectionAction {
  id: string;
  label: string;
  onClick: () => void;
  danger?: boolean;
  /** Texto para lectores de pantalla cuando la etiqueta corta no basta. */
  ariaLabel?: string;
}

/**
 * Barra flotante de la selección (sobre el reproductor): salir, cuántas hay,
 * marcar todas y las acciones. Va al final de la vista con `sticky bottom`.
 */
export function SelectionBar({
  count,
  total,
  onExit,
  onToggleAll,
  actions,
}: {
  count: number;
  total: number;
  onExit: () => void;
  onToggleAll?: () => void;
  actions: SelectionAction[];
}) {
  const all = total > 0 && count >= total;
  return (
    <div
      role="toolbar"
      aria-label="Acciones de la selección"
      className="no-scrollbar sticky bottom-3 z-20 mx-3 mt-3 flex items-center gap-2 overflow-x-auto rounded-full border border-white/10 bg-[#2a2a2a]/95 p-1.5 pr-2 shadow-[0_10px_30px_rgba(0,0,0,0.6)] backdrop-blur-xl animate-[fade-up_.2s_ease-out] md:mx-6"
    >
      <button
        type="button"
        onClick={onExit}
        aria-label="Salir de la selección"
        className="tap relative grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20"
      >
        <X className="h-4.5 w-4.5" />
      </button>
      <span role="status" className="shrink-0 px-1 text-xs font-bold tabular-nums text-white">
        {count === 1 ? "1 seleccionada" : `${count} seleccionadas`}
      </span>
      {onToggleAll && total > 0 && (
        <button
          type="button"
          onClick={onToggleAll}
          className="shrink-0 rounded-full border border-white/20 px-3 py-2 text-xs font-bold text-white/85 transition-colors hover:border-white hover:text-white"
        >
          {all ? "Ninguna" : "Todas"}
        </button>
      )}
      {actions.map((action) => (
        <button
          key={action.id}
          type="button"
          onClick={action.onClick}
          disabled={count === 0}
          aria-label={action.ariaLabel}
          className={`shrink-0 whitespace-nowrap rounded-full px-3.5 py-2 text-xs font-extrabold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
            action.danger ? "bg-red-500/90 text-white hover:bg-red-500" : "bg-white text-black hover:bg-white/85"
          }`}
        >
          {action.label}
        </button>
      ))}
    </div>
  );
}

/* --------------------------------- Filtrar --------------------------------- */

/**
 * Barra flotante «Filtrar» (como los filtros de Tus me gusta en Spotify): los
 * géneros reales de la lista; tocar uno filtra y la «×» quita el filtro.
 */
export function FilterBar({
  chips,
  active,
  labelOf,
  onPick,
  onClose,
}: {
  chips: string[];
  active: string | null;
  labelOf: (chip: string) => string;
  onPick: (chip: string | null) => void;
  onClose: () => void;
}) {
  return (
    <div
      aria-label="Filtrar por género"
      className="no-scrollbar sticky bottom-3 z-20 mx-3 mt-3 flex items-center gap-2 overflow-x-auto rounded-full border border-white/10 bg-[#2a2a2a]/95 p-1.5 shadow-[0_10px_30px_rgba(0,0,0,0.6)] backdrop-blur-xl animate-[fade-up_.2s_ease-out] md:mx-6"
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="Quitar el filtro y cerrar"
        className="tap relative grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20"
      >
        <X className="h-4.5 w-4.5" />
      </button>
      {chips.length === 0 && (
        <span className="shrink-0 px-2 text-xs text-sub">Buscando los géneros de tus canciones…</span>
      )}
      {chips.map((chip) => {
        const on = active === chip;
        return (
          <button
            key={chip}
            type="button"
            aria-pressed={on}
            onClick={() => onPick(on ? null : chip)}
            className={`shrink-0 whitespace-nowrap rounded-full px-3.5 py-2 text-xs font-bold transition-colors ${
              on ? "bg-white text-black" : "bg-white/10 text-white hover:bg-white/20"
            }`}
          >
            {labelOf(chip)}
          </button>
        );
      })}
    </div>
  );
}

/* -------------------------------- Aleatorio -------------------------------- */

interface ShuffleProps {
  tracks: Track[];
  contextId: string;
  loading?: boolean;
}

/**
 * Aleatorio junto al play. En ONDA Test abre los modos de reproducción (Orden
 * normal, Aleatorio Variado, Inteligente, Temática y Full Random); en la app
 * oficial y la web alterna el aleatorio como Spotify.
 */
export function ShuffleToggle(props: ShuffleProps) {
  return (
    <OnlyOn channels={["android-test", "android"]} fallback={<ClassicShuffleToggle {...props} />}>
      <ShuffleModeButton {...props} />
    </OnlyOn>
  );
}

/** ONDA Test: el botón muestra el modo activo y abre la hoja de modos. */
function ShuffleModeButton({ tracks, contextId, loading = false }: ShuffleProps) {
  const [open, setOpen] = useState(false);
  const { options, current, busy, restore } = usePlaylistModes(tracks, contextId, loading, () => setOpen(false));
  const Icon = current?.Icon ?? Shuffle;
  const label = current ? `Modo: ${current.label}. Cambiar modo` : "Elegir modo de reproducción";
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={label}
        title={label}
        disabled={tracks.length === 0}
        onClick={() => setOpen(true)}
        className={`relative grid h-11 w-11 shrink-0 place-items-center rounded-full transition-colors disabled:opacity-50 ${
          current ? current.accent : "text-white/80 hover:text-white"
        }`}
      >
        {busy ? <Loader2 className="h-6 w-6 animate-spin" /> : <Icon className="h-6 w-6" />}
        {current && <span className="absolute bottom-1 h-1 w-1 rounded-full bg-current" aria-hidden="true" />}
      </button>
      {open && (
        <ShuffleModeSheet
          loading={loading}
          options={options}
          normalOn={!current}
          onNormal={restore}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

function ShuffleModeSheet({
  loading,
  options,
  normalOn,
  onNormal,
  onClose,
}: {
  loading: boolean;
  options: ReturnType<typeof usePlaylistModes>["options"];
  normalOn: boolean;
  onNormal: () => void;
  onClose: () => void;
}) {
  useAndroidBack(true, () => { onClose(); return true; }, 96);
  const rows = [
    {
      key: "off",
      label: "Orden normal",
      desc: "Reproduce la lista tal cual está ordenada",
      Icon: ListMusic,
      accent: "text-white",
      on: normalOn,
      disabled: loading,
      run: () => (normalOn ? onClose() : onNormal()),
    },
    ...options.map((option) => ({ key: option.mode, ...option })),
  ];
  return createPortal(
    <div className="fixed inset-0 z-[116] text-white" role="dialog" aria-modal="true" aria-label="Modo de reproducción">
      <button type="button" aria-label="Cerrar" onClick={onClose} className="absolute inset-0 h-full w-full bg-black/60" />
      <div className="absolute inset-x-0 bottom-0 mx-auto w-full max-w-lg rounded-t-3xl border-t border-white/10 bg-[#1f1f1f] pb-[max(env(safe-area-inset-bottom),1rem)] animate-[sheet-up_.26s_cubic-bezier(0.22,0.68,0.36,1)]">
        <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-white/25" aria-hidden="true" />
        <p className="px-6 pb-1 pt-4 text-base font-extrabold text-white">Modo de reproducción</p>
        {loading && (
          <p role="status" className="px-6 pb-1 text-xs text-sub">Cargando todas las canciones antes de aplicar el modo…</p>
        )}
        <ul className="pb-2">
          {rows.map(({ key, label, desc, Icon, accent, on, disabled, run }) => (
            <li key={key}>
              <button
                type="button"
                aria-pressed={on}
                disabled={disabled}
                onClick={run}
                className="flex w-full items-center gap-4 px-6 py-3 text-left transition-colors hover:bg-white/5 disabled:cursor-wait disabled:opacity-50"
              >
                <Icon className={`h-6 w-6 shrink-0 ${accent}`} aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className={`block text-[15px] ${on ? "font-bold text-green" : "text-white"}`}>{label}</span>
                  <span className="block text-xs text-white/60">{desc}</span>
                </span>
                {on && <Check className="h-5 w-5 shrink-0 text-green" aria-hidden="true" />}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>,
    document.body,
  );
}

/**
 * Aleatorio junto al play (como Spotify): si la lista no suena, empieza a
 * sonar barajada; si ya suena barajada, vuelve a su orden.
 */
function ClassicShuffleToggle({
  tracks,
  contextId,
  loading = false,
}: {
  tracks: Track[];
  contextId: string;
  loading?: boolean;
}) {
  const player = usePlayer();
  const on = player.contextId === contextId && player.shuffleMode === "shuffle";
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={on ? "Quitar el aleatorio" : "Reproducir en aleatorio"}
      title={loading ? "Espera a que cargue la lista completa" : on ? "Quitar el aleatorio" : "Reproducir en aleatorio"}
      disabled={loading || tracks.length === 0}
      onClick={() => {
        if (on) void player.setShuffleMode("off", tracks, contextId, false);
        else void player.setShuffleMode("shuffle", tracks, contextId, true);
      }}
      className={`relative grid h-11 w-11 shrink-0 place-items-center rounded-full transition-colors disabled:cursor-wait disabled:opacity-50 ${
        on ? "text-green" : "text-white/80 hover:text-white"
      }`}
    >
      <Shuffle className="h-6 w-6" />
      {on && <span className="absolute bottom-1 h-1 w-1 rounded-full bg-green" aria-hidden="true" />}
    </button>
  );
}
