"use client";

import { Check, Copy, ExternalLink, History, Loader2, Mail, RefreshCw, Share2, ShieldCheck, Trash2, X } from "lucide-react";
import { createPortal } from "react-dom";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "@/lib/toast";
import { forgetMailHistoryItem, readMailHistory, type MailHistoryItem } from "@/lib/mail-history";
import { MAIL_TTL_MS } from "@/lib/mail-repo";
import { apiFetch } from "@/lib/backend";
import { giftLink } from "@/lib/public-web";

interface MailSnapshot {
  code: string;
  createdAt: number;
  expiresAt: number;
  lastOpenedAt: number | null;
  openCount: number;
  revokedAt: number | null;
  scheduledAt?: number | null;
  collectionTitle?: string | null;
  trackCount?: number;
  theme?: string;
}

let open = false;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((listener) => listener());
}

export function openMailHistory() {
  open = true;
  emit();
}

function closeMailHistory() {
  open = false;
  emit();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function MailHistoryButton() {
  return (
    <button
      type="button"
      onClick={openMailHistory}
      aria-label="Mis dedicatorias"
      title="Mis dedicatorias"
      className="grid h-9 w-9 place-items-center rounded-full text-sub transition-colors hover:bg-white/10 hover:text-white"
    >
      <History className="h-4.5 w-4.5" />
    </button>
  );
}

export function MailHistoryHost() {
  const isOpen = useSyncExternalStore(subscribe, () => open, () => false);
  return isOpen ? <MailHistoryModal /> : null;
}

function formatDate(value: number | null): string {
  if (!value) return "Aún no se ha abierto";
  return new Intl.DateTimeFormat("es-CO", { dateStyle: "medium", timeStyle: "short" }).format(value);
}

function formatSchedule(value: number | null): string {
  return value
    ? new Intl.DateTimeFormat("es-CO", { dateStyle: "medium", timeStyle: "short" }).format(value)
    : "Disponible al crear";
}

function MailHistoryModal() {
  const [items, setItems] = useState<MailHistoryItem[]>(() => readMailHistory());
  const [snapshots, setSnapshots] = useState<Record<string, MailSnapshot | null>>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [now, setNow] = useState(0);
  const [error, setError] = useState("");
  const [workingCode, setWorkingCode] = useState<string | null>(null);
  const [confirmRevokeCode, setConfirmRevokeCode] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    let active = true;
    const links = readMailHistory();
    void apiFetch("/api/mail", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "manage-list",
        links: links.map(({ code, managementToken }) => ({ code, managementToken })),
      }),
    })
      .then(async (response) => {
        const body = (await response.json()) as { ok?: boolean; items?: MailSnapshot[] };
        if (!response.ok || !body.ok) throw new Error("No se pudieron consultar las dedicatorias.");
        if (!active) return;
        setSnapshots(Object.fromEntries((body.items ?? []).map((snapshot) => [snapshot.code, snapshot])));
        setError("");
      })
      .catch(() => {
        if (active) setError("No se pudo actualizar el estado de los enlaces. Revisa tu conexión.");
      })
      .finally(() => {
        if (active) {
          setLoading(false);
          setRefreshing(false);
        }
      });
    closeButtonRef.current?.focus();
    return () => {
      active = false;
    };
  }, [refreshKey]);

  useEffect(() => {
    const timer = window.setTimeout(() => setNow(Date.now()), 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeMailHistory();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const refresh = () => {
    setLoading(false);
    setRefreshing(true);
    setRefreshKey((value) => value + 1);
  };

  const copyLink = async (code: string) => {
    const url = giftLink(code);
    try {
      await navigator.clipboard.writeText(url);
      setCopiedCode(code);
      toast("Enlace de dedicatoria copiado");
      window.setTimeout(() => setCopiedCode((current) => (current === code ? null : current)), 2_000);
    } catch {
      toast("No se pudo copiar el enlace.");
    }
  };

  const revoke = async (item: MailHistoryItem) => {
    if (confirmRevokeCode !== item.code) {
      setConfirmRevokeCode(item.code);
      return;
    }
    setWorkingCode(item.code);
    setError("");
    try {
      const response = await apiFetch("/api/mail", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "revoke", code: item.code, managementToken: item.managementToken }),
      });
      const body = (await response.json()) as { ok?: boolean } & Partial<MailSnapshot>;
      if (!response.ok || !body.ok) throw new Error("No se pudo revocar el enlace.");
      setSnapshots((current) => ({ ...current, [item.code]: body as MailSnapshot }));
      setConfirmRevokeCode(null);
      toast("Enlace revocado. Ya no se puede abrir.");
    } catch {
      setError("No se pudo revocar el enlace. Inténtalo de nuevo.");
    } finally {
      setWorkingCode(null);
    }
  };

  const forget = (code: string) => {
    forgetMailHistoryItem(code);
    setItems((current) => current.filter((item) => item.code !== code));
    setSnapshots((current) => {
      const next = { ...current };
      delete next[code];
      return next;
    });
  };

  return createPortal(
    <div className="fixed inset-0 z-[75] grid place-items-center p-4" role="presentation">
      <button type="button" aria-label="Cerrar historial" onClick={closeMailHistory} className="absolute inset-0 cursor-default bg-black/75 backdrop-blur-sm" />
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="mail-history-title"
        className="relative flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden rounded-3xl border border-white/10 bg-[#151816] shadow-2xl"
      >
        <header className="flex items-start gap-3 border-b border-white/10 px-5 py-4 sm:px-6">
          <span className="mt-0.5 grid h-10 w-10 shrink-0 place-items-center rounded-full bg-green/15 text-green-hi">
            <Mail className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1 pr-8">
            <h2 id="mail-history-title" className="text-lg font-extrabold">Mis dedicatorias</h2>
            <p className="mt-1 text-xs leading-relaxed text-sub">Historial privado de este navegador. El destinatario no recibe la clave de gestión.</p>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={closeMailHistory}
            aria-label="Cerrar"
            className="absolute right-4 top-4 grid h-8 w-8 place-items-center rounded-full text-sub transition-colors hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
          <div className="mb-4 flex items-center justify-between gap-3">
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-white/50">
              {items.length} {items.length === 1 ? "enlace guardado" : "enlaces guardados"}
            </p>
            <button
              type="button"
              onClick={refresh}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/10 px-3 py-1.5 text-xs font-bold text-sub transition-colors hover:border-white/25 hover:text-white disabled:opacity-50"
            >
              {refreshing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
              Actualizar
            </button>
          </div>

          {error && <p role="alert" className="mb-3 rounded-xl border border-amber-300/20 bg-amber-300/10 px-3 py-2 text-xs leading-relaxed text-amber-100">{error}</p>}
          {loading && <p role="status" className="py-8 text-center text-sm text-sub">Cargando estadísticas…</p>}
          {!loading && items.length === 0 && (
            <div className="grid min-h-52 place-items-center rounded-2xl border border-dashed border-white/10 px-5 text-center">
              <div>
                <span className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-full bg-white/5 text-white/40"><Mail className="h-5 w-5" /></span>
                <p className="font-bold">Aún no tienes enlaces guardados</p>
                <p className="mt-1 max-w-xs text-xs leading-relaxed text-sub">Al crear una dedicatoria, aparecerá aquí para que puedas ver aperturas, compartirla o revocarla.</p>
              </div>
            </div>
          )}

          <div className="space-y-3">
            {items.map((item) => {
              const snapshot = snapshots[item.code];
              const expiresAt = snapshot?.expiresAt ?? item.createdAt + MAIL_TTL_MS;
              const scheduledAt = snapshot?.scheduledAt ?? item.scheduledAt ?? null;
              const isRevoked = Boolean(snapshot?.revokedAt);
              const isExpired = now > 0 && now >= expiresAt;
              const isScheduled = Boolean(scheduledAt && now > 0 && scheduledAt > now);
              const notVerified = !loading && !snapshot && !isExpired;
              const status = isRevoked ? "Revocada" : isExpired ? "Caducada" : notVerified ? "Sin verificar" : isScheduled ? "Programada" : "Activa";
              const statusStyle = isRevoked || isExpired || notVerified
                ? "border-white/10 bg-white/[0.04] text-white/45"
                : "border-green/20 bg-green/10 text-green-hi";
              const collectionTitle = snapshot?.collectionTitle ?? item.collectionTitle ?? null;
              const trackCount = snapshot?.trackCount ?? item.trackCount ?? 1;
              const isWorking = workingCode === item.code;
              return (
                <article key={item.code} className="rounded-2xl border border-white/10 bg-white/[0.035] p-4">
                  <div className="flex items-start gap-3">
                    <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-green/20 to-white/5 text-green-hi"><Mail className="h-5 w-5" /></span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="max-w-full truncate text-sm font-extrabold">{collectionTitle || item.title}</h3>
                        <span className={`rounded-full border px-2 py-0.5 text-[11px] font-extrabold uppercase tracking-wider ${statusStyle}`}>{status}</span>
                      </div>
                      <p className="mt-0.5 truncate text-xs text-sub">{trackCount > 1 ? `${trackCount} canciones` : item.artist || "Artista desconocido"}</p>
                      <p className="mt-2 text-[11px] text-white/40">Creada {formatDate(item.createdAt)} · código {item.code}</p>
                    </div>
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-2 rounded-xl bg-black/20 p-3 text-[11px]">
                    <span className="text-white/45">Aperturas</span>
                    <span className="text-right font-bold text-white">{snapshot ? snapshot.openCount : "—"}</span>
                    <span className="text-white/45">Última apertura</span>
                    <span className="text-right text-white/75">{snapshot ? formatDate(snapshot.lastOpenedAt) : "Sin datos"}</span>
                    <span className="text-white/45">Disponible</span>
                    <span className="text-right text-white/75">{formatSchedule(scheduledAt)}</span>
                    <span className="text-white/45">Caduca</span>
                    <span className="text-right text-white/75">{formatDate(expiresAt)}</span>
                  </div>

                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" onClick={() => void copyLink(item.code)} className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full bg-white px-3 py-2 text-[11px] font-extrabold text-black hover:bg-white/90">
                      {copiedCode === item.code ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      {copiedCode === item.code ? "Copiado" : "Copiar enlace"}
                    </button>
<a href={`https://wa.me/?text=${encodeURIComponent(`${trackCount > 1 ? `Te preparé una mini-mixtape 🎶` : `Te dediqué una canción 💌`} ${giftLink(item.code)}`)}`} target="_blank" rel="noreferrer" className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full border border-white/15 px-3 py-2 text-[11px] font-bold text-white hover:bg-white/5">
                      <Share2 className="h-3.5 w-3.5" /> WhatsApp
                    </a>
                    <a href={giftLink(item.code)} target="_blank" rel="noreferrer" className="inline-flex items-center justify-center gap-1.5 rounded-full border border-white/15 px-3 py-2 text-[11px] font-bold text-white hover:bg-white/5">
                      <ExternalLink className="h-3.5 w-3.5" /> Vista
                    </a>
                    {!isRevoked && !isExpired && snapshot && (
                      <button type="button" onClick={() => void revoke(item)} disabled={isWorking} className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-full border px-3 py-2 text-[11px] font-bold transition-colors disabled:opacity-50 ${confirmRevokeCode === item.code ? "border-red-300/40 bg-red-400/15 text-red-100" : "border-white/15 text-sub hover:border-red-300/30 hover:text-red-200"}`}>
                        {isWorking ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                        {isWorking ? "Revocando…" : confirmRevokeCode === item.code ? "¿Revocar? Toca de nuevo" : "Revocar enlace"}
                      </button>
                    )}
                    {notVerified && <p className="w-full text-[11px] leading-relaxed text-amber-100/65">No se pudo verificar la clave. Comprueba la conexión o configura almacenamiento persistente.</p>}
                    {(isRevoked || isExpired) && (
                      <button type="button" onClick={() => forget(item.code)} className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full border border-white/10 px-3 py-2 text-[11px] font-bold text-white/50 hover:text-white">
                        <X className="h-3.5 w-3.5" /> Quitar del historial
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>

          <p className="mt-4 flex items-center justify-center gap-1.5 text-center text-[11px] leading-relaxed text-white/35">
            <ShieldCheck className="h-3 w-3 shrink-0" />
            El historial vive en este navegador. Si lo borras o cambias de dispositivo, no podremos recuperar la clave.
          </p>
        </div>
      </section>
    </div>,
    document.body,
  );
}
