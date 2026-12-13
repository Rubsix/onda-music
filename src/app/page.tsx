import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import AppGate from "@/components/AppGate";

export const dynamic = "force-dynamic";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; code?: string; state?: string; login?: string }>;
}) {
  const { error, code, state, login } = await searchParams;

  if (code && state) {
    const qs = new URLSearchParams({ code, state });
    redirect(`/api/auth/callback?${qs.toString()}`);
  }

  const store = await cookies();
  const serverHasSession = Boolean(
    store.get("sp_dc")?.value ||
      process.env.SPOTIFY_SP_DC?.trim() ||
      store.get("sp_direct_token")?.value ||
      store.get("sp_user")?.value ||
      store.get("sp_guest")?.value ||
      store.get("sp_rt")?.value,
  );

  return (
    <AppGate
      serverHasSession={serverHasSession}
      forceLogin={login === "1"}
      error={error ?? null}
    />
  );
}
