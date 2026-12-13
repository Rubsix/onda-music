import type { Track } from "@/lib/types";

export type ContextDJKey = "commute" | "focus" | "mood" | "workout" | "wind-down";

export interface ContextDJPhase {
  key: string;
  label: string;
  weight: number;
  prompt: string;
  reason: string;
}

export interface ContextDJPreset {
  key: ContextDJKey;
  label: string;
  emoji: string;
  description: string;
  djPrompt: string;
  phases: readonly ContextDJPhase[];
}

export interface ContextDJPhaseSelection extends ContextDJPhase {
  tracks: Track[];
}

export interface ContextDJQueue {
  tracks: Track[];
  phases: ContextDJPhaseSelection[];
  durationMs: number;
}

export const CONTEXT_DJ_PRESETS: readonly ContextDJPreset[] = [
  {
    key: "commute",
    label: "Camino a casa",
    emoji: "🛣️",
    description: "Ritmo cantable para el trayecto y una llegada más tranquila.",
    djPrompt: "para manejar de camino a casa",
    phases: [
      { key: "salida", label: "Salida", weight: 0.22, prompt: "una salida ligera y cálida", reason: "Arranca suave para dejar atrás el día sin cortar el ritmo." },
      { key: "trayecto", label: "Trayecto", weight: 0.56, prompt: "un tramo de carretera con ritmo constante y canciones cantables", reason: "Mantiene un pulso parejo y temas familiares para acompañar el camino." },
      { key: "llegada", label: "Llegada", weight: 0.22, prompt: "un cierre luminoso y sereno para llegar a casa", reason: "Baja la intensidad poco a poco para cerrar el recorrido." },
    ],
  },
  {
    key: "focus",
    label: "Concentración",
    emoji: "🧠",
    description: "Un fondo estable que acompaña sin robarte la atención.",
    djPrompt: "para concentrarme y estudiar",
    phases: [
      { key: "entrada", label: "Entrada", weight: 0.22, prompt: "una entrada instrumental, limpia y tranquila", reason: "Abre espacio mental con un comienzo despejado y sin demasiados cambios." },
      { key: "foco", label: "Foco", weight: 0.56, prompt: "un bloque largo de lo-fi, instrumental o beats estables para concentrarme", reason: "Prioriza texturas constantes y pocas distracciones para sostener el foco." },
      { key: "pausa", label: "Pausa", weight: 0.22, prompt: "un cierre cálido para descansar la mente", reason: "Afloja el pulso para que puedas tomar aire al terminar." },
    ],
  },
  {
    key: "mood",
    label: "Subir el ánimo",
    emoji: "☀️",
    description: "De una entrada amable a un final más luminoso y arriba.",
    djPrompt: "para animarme y subir el ánimo",
    phases: [
      { key: "despegue", label: "Despegue", weight: 0.22, prompt: "canciones cálidas y optimistas para arrancar", reason: "Empieza con melodías amables que hacen más fácil despegar." },
      { key: "arriba", label: "Arriba", weight: 0.56, prompt: "un bloque alegre, bailable y lleno de energía positiva", reason: "Sube la energía con canciones luminosas y un ritmo más activo." },
      { key: "sonrisa", label: "Cierre", weight: 0.22, prompt: "un cierre optimista y reconfortante", reason: "Termina arriba, pero con una sensación cálida y redonda." },
    ],
  },
  {
    key: "workout",
    label: "Entrenar",
    emoji: "🏃",
    description: "Calentamiento, tramo de energía alta y recuperación.",
    djPrompt: "para entrenar y hacer ejercicio",
    phases: [
      { key: "calentamiento", label: "Calentamiento", weight: 0.22, prompt: "un calentamiento rítmico que suba poco a poco", reason: "Prepara el cuerpo con un ritmo que aumenta gradualmente." },
      { key: "potencia", label: "Potencia", weight: 0.56, prompt: "un bloque intenso y motivador para el pico del entrenamiento", reason: "Reserva el bloque más potente para mantener el empuje en la parte central." },
      { key: "recuperación", label: "Recuperación", weight: 0.22, prompt: "una bajada de energía para recuperar al final", reason: "Reduce la intensidad de forma gradual para cerrar la sesión." },
    ],
  },
  {
    key: "wind-down",
    label: "Bajar revoluciones",
    emoji: "🌙",
    description: "Sonidos suaves para soltar el ritmo y cerrar el día.",
    djPrompt: "para relajarme y bajar revoluciones",
    phases: [
      { key: "respira", label: "Respira", weight: 0.22, prompt: "un inicio suave y acogedor para relajarse", reason: "Invita a bajar el ritmo con una entrada íntima y tranquila." },
      { key: "calma", label: "Calma", weight: 0.56, prompt: "un bloque de música calmada, melódica y envolvente", reason: "Sostiene una atmósfera estable sin picos bruscos de energía." },
      { key: "aterriza", label: "Aterriza", weight: 0.22, prompt: "un cierre lento y apacible para terminar el día", reason: "Cierra con un aterrizaje sereno, sin un corte de energía." },
    ],
  },
] as const;

export function getContextDJPreset(key: ContextDJKey): ContextDJPreset {
  return CONTEXT_DJ_PRESETS.find((preset) => preset.key === key) ?? CONTEXT_DJ_PRESETS[0];
}

function trackDuration(track: Track): number {
  return track.durationMs > 0 ? track.durationMs : 210_000;
}

function uniqueTracks(tracks: Track[]): Track[] {
  const seen = new Set<string>();
  return tracks.filter((track) => {
    const identity = track.spotifyId || track.key;
    if (!identity || seen.has(identity)) return false;
    seen.add(identity);
    return true;
  });
}

/** Fits each DJ phase into the requested duration and tags its tracks with context. */
export function buildContextDJQueue(
  preset: ContextDJPreset,
  phaseTrackLists: Track[][],
  minutes: number,
): ContextDJQueue {
  const budgetMs = Math.max(1, minutes) * 60_000;
  const seen = new Set<string>();
  const tracks: Track[] = [];
  const phases: ContextDJPhaseSelection[] = [];
  let remainingMs = budgetMs;

  preset.phases.forEach((phase, index) => {
    const targetMs = index === preset.phases.length - 1
      ? remainingMs
      : Math.round(budgetMs * phase.weight);
    const available = uniqueTracks(phaseTrackLists[index] ?? []).filter((track) => {
      const identity = track.spotifyId || track.key;
      return !seen.has(identity);
    });
    const selected: Track[] = [];
    let elapsedMs = 0;
    for (const track of available) {
      const length = trackDuration(track);
      if (selected.length > 0 && elapsedMs + length > targetMs) break;
      selected.push({
        ...track,
        themeTag: `${preset.emoji} ${preset.label} · ${phase.label}`,
      });
      seen.add(track.spotifyId || track.key);
      elapsedMs += length;
      if (elapsedMs >= targetMs) break;
    }
    tracks.push(...selected);
    remainingMs = Math.max(0, remainingMs - elapsedMs);
    phases.push({ ...phase, tracks: selected });
  });

  return {
    tracks,
    phases,
    durationMs: tracks.reduce((sum, track) => sum + trackDuration(track), 0),
  };
}
