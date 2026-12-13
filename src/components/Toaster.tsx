"use client";

import { useEffect, useSyncExternalStore } from "react";
import { X } from "lucide-react";
import { dismissToast, getToasts, subscribeToasts, type ToastItem } from "@/lib/toast";

function ToastCard({ t }: { t: ToastItem }) {
  useEffect(() => {
    const timer = window.setTimeout(() => dismissToast(t.id), t.duration);
    return () => window.clearTimeout(timer);
  }, [t.id, t.duration]);

  return (
    <div className="animate-toast-in pointer-events-auto flex w-full max-w-md items-center gap-3 rounded-xl border border-white/10 bg-[#282828]/95 px-4 py-3 shadow-[0_18px_50px_rgba(0,0,0,0.65)] backdrop-blur-sm">
      <p className="min-w-0 flex-1 truncate text-sm text-white">{t.msg}</p>
      {t.action && (
        <button
          type="button"
          onClick={() => {
            t.action?.fn();
            dismissToast(t.id);
          }}
          className="shrink-0 rounded-md px-2 py-1 text-sm font-bold text-green transition-colors hover:bg-white/10"
        >
          {t.action.label}
        </button>
      )}
      <button
        type="button"
        aria-label="Cerrar aviso"
        onClick={() => dismissToast(t.id)}
        className="shrink-0 text-sub transition-colors hover:text-white"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}

/** Pila de toasts: arriba de la barra de reproducción, centrada. */
export default function Toaster() {
  const toasts = useSyncExternalStore(subscribeToasts, getToasts, getToasts);
  if (toasts.length === 0) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-24 z-[130] flex flex-col items-center gap-2 px-4 md:bottom-6">
      {toasts.map((t) => (
        <ToastCard key={t.id} t={t} />
      ))}
    </div>
  );
}
