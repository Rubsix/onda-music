"use client";

import { useState } from "react";
import { Combine } from "lucide-react";
import FusionPlaylistSheet from "@/components/FusionPlaylistSheet";
import { Card, Primary } from "@/components/lab/LabUi";

/** Playlist fusión (Laboratorio): abre la misma hoja que el botón «Fusión» de la Biblioteca. */
export function FusionCard() {
  const [open, setOpen] = useState(false);
  return (
    <Card icon={<Combine className="h-6 w-6" />} tone="bg-violet-500/15 text-violet-300" title="Playlist fusión"
      description="Combina tus gustos con los de uno o varios amigos del chat. Queda en tu biblioteca y se renueva sola cada día. También la creas con el botón «Fusión» de la Biblioteca.">
      <Primary onClick={() => setOpen(true)}>Crear playlist fusión</Primary>
      {open && <FusionPlaylistSheet onClose={() => setOpen(false)} onCreated={() => setOpen(false)} />}
    </Card>
  );
}
