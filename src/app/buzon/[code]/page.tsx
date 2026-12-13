import type { Metadata } from "next";
import { notFound } from "next/navigation";
import BuzonPlayer from "@/components/BuzonPlayer";
import GiftAppJump from "@/components/GiftAppJump";

export const metadata: Metadata = {
  title: "Una canción para ti · ONDA",
  description: "Alguien te ha enviado una dedicatoria musical.",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

/**
 * Buzón de canciones — página PÚBLICA (sin sesión de Spotify): es la que
 * recibe el destinatario de una dedicatoria. Solo puede oír la canción.
 */
export default async function BuzonPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  const clean = code.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
  if (!/^[A-Z0-9]{4,8}$/.test(clean)) notFound();

  return (
    <>
      <GiftAppJump code={clean} />
      <BuzonPlayer code={clean} />
    </>
  );
}
