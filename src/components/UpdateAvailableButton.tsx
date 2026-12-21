"use client";

import { Download } from "lucide-react";
import { openAvailableUpdate, useAvailableUpdate } from "@/lib/update-store";

/** Botón de la barra superior: solo aparece si hay una versión nueva de ONDA por instalar. */
export default function UpdateAvailableButton() {
  const update = useAvailableUpdate();
  if (!update) return null;
  const label = update.ready
    ? `Instalar la versión ${update.versionName} de ONDA`
    : `Actualización disponible: versión ${update.versionName}`;
  return (
    <button
      type="button"
      onClick={openAvailableUpdate}
      aria-label={label}
      title={label}
      className="relative grid h-9 w-9 shrink-0 place-items-center rounded-full bg-green/15 text-green transition hover:bg-green/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green"
    >
      <Download className="h-4.5 w-4.5" aria-hidden="true" />
      <span className="absolute right-0.5 top-0.5 h-2.5 w-2.5 rounded-full border-2 border-panel bg-green" aria-hidden="true" />
    </button>
  );
}
