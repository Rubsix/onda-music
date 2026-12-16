/** Modo concentración (Pomodoro): bloques de música sin voz y descansos. */

export type FocusPhase = "idle" | "focus" | "break";
export interface FocusState {
  phase: FocusPhase;
  endsAt: number;
  focusMin: number;
  breakMin: number;
  /** Bloques de concentración terminados hoy. */
  today: number;
  day: string;
}

const KEY = "onda.lab.focus";
export const FOCUS_QUERIES = ["lofi instrumental study", "piano instrumental concentración", "ambient focus music", "jazz instrumental estudio"];

const dayKey = (now: number) => {
  const d = new Date(now);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};

export function initialFocus(now = Date.now()): FocusState {
  return { phase: "idle", endsAt: 0, focusMin: 25, breakMin: 5, today: 0, day: dayKey(now) };
}

export function loadFocus(now = Date.now()): FocusState {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<FocusState> | null;
    if (!raw) return initialFocus(now);
    const state = { ...initialFocus(now), ...raw } as FocusState;
    return state.day === dayKey(now) ? state : { ...state, today: 0, day: dayKey(now) };
  } catch {
    return initialFocus(now);
  }
}

export function saveFocus(state: FocusState): void {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* almacenamiento bloqueado */ }
}

export function startFocus(state: FocusState, now = Date.now()): FocusState {
  return { ...state, phase: "focus", endsAt: now + state.focusMin * 60_000 };
}

export function stopFocus(state: FocusState): FocusState {
  return { ...state, phase: "idle", endsAt: 0 };
}

/** Avanza de fase si el tiempo se cumplió. Devuelve el estado nuevo y qué cambió. */
export function tickFocus(state: FocusState, now = Date.now()): { state: FocusState; changed: "toBreak" | "toFocus" | null } {
  if (state.phase === "idle" || now < state.endsAt) return { state, changed: null };
  const base = state.day === dayKey(now) ? state : { ...state, today: 0, day: dayKey(now) };
  if (state.phase === "focus") {
    return { state: { ...base, phase: "break", endsAt: now + base.breakMin * 60_000, today: base.today + 1 }, changed: "toBreak" };
  }
  return { state: { ...base, phase: "focus", endsAt: now + base.focusMin * 60_000 }, changed: "toFocus" };
}

/** Livi no habla mientras haya concentración activa. */
export function isFocusSilent(): boolean {
  try {
    const state = JSON.parse(localStorage.getItem(KEY) ?? "null") as FocusState | null;
    return state?.phase === "focus" && state.endsAt > Date.now();
  } catch {
    return false;
  }
}

export function formatRemaining(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}
