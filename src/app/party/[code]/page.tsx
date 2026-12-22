import type { Metadata } from "next";
import { notFound } from "next/navigation";
import PartyAppJump from "@/components/PartyAppJump";
import WrappedPartyPlay from "@/components/WrappedPartyPlay";

export const metadata: Metadata = {
  title: "Wrapped Party · ONDA",
  description: "¿Cuánto sabes de lo que escuchó tu amigo este año? Juega el quiz de su Wrapped.",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

/** Página pública del quiz: no exige cuenta ni sesión de Spotify. */
export default async function PartyPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const clean = code.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
  if (!/^[A-Z0-9]{6}$/.test(clean)) notFound();
  return <>
    <PartyAppJump code={clean} />
    <WrappedPartyPlay code={clean} />
  </>;
}
