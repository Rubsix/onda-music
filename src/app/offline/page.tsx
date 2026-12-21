"use client";

import Link from "next/link";
import { WifiOff } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useOfflineIndex, useOnline } from "@/lib/offline";

/** Respaldo cuando no hay red ni caché de la página (la sirve el SW). */
export default function OfflinePage() {
  const online = useOnline();
  const saved = useOfflineIndex();
  const router = useRouter();

  useEffect(() => {
    if (online) router.replace("/");
  }, [online, router]);

  return (
    <div className="grid min-h-dvh place-items-center bg-canvas px-6">
      <div className="max-w-md text-center">
        <WifiOff className="mx-auto mb-6 h-12 w-12 text-sub" />
        <h1 className="mb-3 text-2xl font-extrabold">Sin conexión</h1>
        <p className="mb-6 text-sm leading-relaxed text-sub">
          {saved.length > 0
            ? `Tienes ${saved.length} ${saved.length === 1 ? "canción guardada" : "canciones guardadas"}. Abre ONDA para oírlas sin internet.`
            : "ONDA necesita internet la primera vez. Cuando vuelva la red podrás guardar canciones para oírlas aquí."}
        </p>
        <Link
          href="/"
          className="inline-flex h-12 items-center rounded-full bg-green px-8 font-bold text-black hover:bg-green-hi"
        >
          Abrir ONDA
        </Link>
      </div>
    </div>
  );
}
