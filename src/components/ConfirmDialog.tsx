"use client";

import { useEffect, useRef } from "react";
import { useAndroidBack } from "@/hooks/useAndroidBack";
import { TriangleAlert } from "lucide-react";

/**
 * Diálogo de confirmación propio de ONDA.
 *
 * NO usar `window.confirm`: en el WebView de Android los diálogos JS llegan al
 * WebChromeClient por defecto, que los descarta en silencio (confirm() devuelve
 * false sin mostrar nada). Este modal es React puro: funciona igual en la web
 * y dentro del APK.
 */
export default function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = "Eliminar",
  cancelLabel = "Cancelar",
  danger = true,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);

  // En Android, atrás equivale a Cancelar (z-[90]: la capa más alta).
  useAndroidBack(open, () => { onCancel(); return true; }, 200);

  useEffect(() => {
    if (!open) return;
    cancelRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[90] grid place-items-center bg-black/70 p-5 backdrop-blur-sm"
      onClick={onCancel}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="w-full max-w-sm rounded-3xl border border-white/10 bg-panel p-6 shadow-[0_24px_80px_rgba(0,0,0,0.8)]"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mb-4 flex items-center gap-3">
          <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-full ${danger ? "bg-red-500/15 text-red-300" : "bg-green/15 text-green"}`}>
            <TriangleAlert className="h-5 w-5" />
          </span>
          <h2 className="text-lg font-extrabold text-white">{title}</h2>
        </div>
        <p className="mb-6 text-sm leading-relaxed text-sub">{message}</p>
        <div className="flex justify-end gap-2.5">
          <button
            ref={cancelRef}
            type="button"
            onClick={onCancel}
            className="rounded-full border border-white/20 px-5 py-2.5 text-sm font-bold text-white transition-colors hover:border-white"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`rounded-full px-5 py-2.5 text-sm font-bold transition-colors ${
              danger ? "bg-red-500 text-white hover:bg-red-400" : "bg-green text-black hover:bg-green-hi"
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
