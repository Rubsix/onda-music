/* Toasts globales con acción opcional ("Deshacer").
   Store externo minimal: `toast(msg, { action })` y un <Toaster/> en raiz. */
export type ToastAction = { label: string; fn: () => void };
export type ToastItem = {
  id: number;
  msg: string;
  action?: ToastAction;
  /** ms hasta autodismiss; con acción, más tiempo para que se pueda reaccionar. */
  duration: number;
};

let toasts: ToastItem[] = [];
let nextId = 1;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => l());
}

/** Muestra un toast (máximo 3 apilados). Devuelve su id. */
export function toast(msg: string, opts?: { action?: ToastAction; duration?: number }): number {
  const id = nextId++;
  toasts = [
    ...toasts.slice(-2),
    { id, msg, action: opts?.action, duration: opts?.duration ?? (opts?.action ? 6500 : 3200) },
  ];
  emit();
  return id;
}

export function dismissToast(id: number) {
  if (!toasts.some((t) => t.id === id)) return;
  toasts = toasts.filter((t) => t.id !== id);
  emit();
}

export function subscribeToasts(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export function getToasts(): ToastItem[] {
  return toasts;
}
