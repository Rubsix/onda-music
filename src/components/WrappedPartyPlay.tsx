"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Check, Crown, Loader2, PartyPopper, Trophy, X } from "lucide-react";
import { apiFetch } from "@/lib/backend";
import { partyVerdict, type PartyPublic } from "@/lib/wrapped-party";

type Stage = "loading" | "missing" | "intro" | "playing" | "sending" | "done";

function playerIdFor(code: string): string {
  const key = `onda.party.player:${code}`;
  try {
    const existing = localStorage.getItem(key);
    if (existing && existing.length >= 8) return existing;
    const created = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
    localStorage.setItem(key, created);
    return created;
  } catch {
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
  }
}

function timeLeft(expiresAt: number): string {
  const ms = Math.max(0, expiresAt - Date.now());
  const hours = Math.floor(ms / 3_600_000);
  const minutes = Math.floor((ms % 3_600_000) / 60_000);
  return hours > 0 ? `${hours} h ${minutes} min` : `${minutes} min`;
}

/** Quiz de la Wrapped Party: cada amigo juega a su ritmo y entra a la tabla. */
export default function WrappedPartyPlay({ code }: { code: string }) {
  const [party, setParty] = useState<PartyPublic | null>(null);
  const [stage, setStage] = useState<Stage>("loading");
  const [name, setName] = useState("");
  const [answers, setAnswers] = useState<number[]>([]);
  const [picked, setPicked] = useState<number | null>(null);
  const [result, setResult] = useState<{ score: number; total: number; correct: number[] } | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void apiFetch(`/api/wrapped-party?code=${encodeURIComponent(code)}`)
      .then(async (response) => {
        const body = (await response.json()) as { ok?: boolean; party?: PartyPublic };
        if (!active) return;
        if (!response.ok || !body.party) { setStage("missing"); return; }
        setParty(body.party);
        setStage("intro");
      })
      .catch(() => { if (active) setStage("missing"); });
    try { setName(localStorage.getItem("onda.party.name") ?? ""); } catch { /* sin almacenamiento */ }
    return () => { active = false; };
  }, [code]);

  const index = answers.length;
  const question = party?.questions[index] ?? null;

  const choose = (option: number) => {
    if (picked !== null || !party) return;
    setPicked(option);
    window.setTimeout(() => {
      const next = [...answers, option];
      setPicked(null);
      setAnswers(next);
      if (next.length >= party.questions.length) void submit(next);
    }, 450);
  };

  const submit = async (final: number[]) => {
    setStage("sending");
    setError("");
    try {
      const response = await apiFetch("/api/wrapped-party", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "answer", code, playerId: playerIdFor(code), name, answers: final }),
      });
      const body = (await response.json()) as { ok?: boolean; score?: number; total?: number; correct?: number[]; party?: PartyPublic };
      if (!response.ok || !body.ok || !body.party) throw new Error();
      setParty(body.party);
      setResult({ score: body.score ?? 0, total: body.total ?? final.length, correct: body.correct ?? [] });
      setStage("done");
    } catch {
      setError("No pudimos guardar tu jugada. Revisa tu conexión e inténtalo otra vez.");
      setStage("playing");
      setAnswers(final.slice(0, -1));
    }
  };

  const start = () => {
    const clean = name.trim().slice(0, 30);
    if (!clean) return;
    try { localStorage.setItem("onda.party.name", clean); } catch { /* sin almacenamiento */ }
    setName(clean);
    setAnswers([]);
    setStage("playing");
  };

  return (
    <main className="wparty min-h-dvh px-5 py-10 text-white">
      <div aria-hidden="true" className="wparty__rings"><span /><span /><span /></div>
      <div className="relative mx-auto flex w-full max-w-md flex-col">
        <p className="wparty__badge"><PartyPopper className="h-4 w-4" /> ONDA · Wrapped Party</p>

        {stage === "loading" && <p className="mt-16 flex items-center justify-center gap-2 text-white/70"><Loader2 className="h-5 w-5 animate-spin" /> Abriendo la fiesta…</p>}

        {stage === "missing" && (
          <section className="mt-12 text-center">
            <h1 className="wparty__title">Esta fiesta ya terminó</h1>
            <p className="mt-3 text-white/70">Las Wrapped Party duran 24 horas. Pídele a tu amigo un enlace nuevo.</p>
          </section>
        )}

        {party && stage === "intro" && (
          <section className="mt-10">
            <h1 className="wparty__title">¿Cuánto sabes de lo que escuchó {party.hostName} en {party.periodLabel}?</h1>
            <p className="mt-3 text-white/75">{party.questions.length} preguntas. Juega a tu ritmo: la fiesta cierra en {timeLeft(party.expiresAt)}.</p>
            <label htmlFor="wparty-name" className="mt-8 block text-sm font-bold">Tu nombre para la tabla</label>
            <input id="wparty-name" value={name} maxLength={30} onChange={(event) => setName(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") start(); }} placeholder="Ej.: Laura" className="mt-2 h-12 w-full rounded-2xl border border-white/15 bg-black/40 px-4 outline-none focus:border-fuchsia-300" />
            <button type="button" onClick={start} disabled={!name.trim()} className="wparty__primary mt-4">Empezar el quiz</button>
            {party.results.length > 0 && <p className="mt-4 text-center text-xs text-white/60">Ya jugaron {party.results.length} {party.results.length === 1 ? "persona" : "personas"}.</p>}
          </section>
        )}

        {party && (stage === "playing" || stage === "sending") && question && (
          <section className="mt-8" aria-live="polite">
            <div className="flex gap-1.5" aria-hidden="true">
              {party.questions.map((item, at) => <span key={item.id} className={`h-1.5 flex-1 rounded-full ${at < index ? "bg-fuchsia-300" : at === index ? "bg-white" : "bg-white/20"}`} />)}
            </div>
            <p className="mt-6 text-xs font-extrabold uppercase tracking-[0.2em] text-fuchsia-200">Pregunta {index + 1} de {party.questions.length}</p>
            <h2 key={question.id} className="wparty__question">{question.prompt}</h2>
            <div className="mt-6 grid gap-3">
              {question.options.map((option, at) => (
                <button key={option} type="button" onClick={() => choose(at)} disabled={picked !== null || stage === "sending"} className={`wparty__option ${picked === at ? "wparty__option--picked" : ""}`}>
                  <span className="wparty__letter">{String.fromCharCode(65 + at)}</span>{option}
                </button>
              ))}
            </div>
            {error && <p role="alert" className="mt-4 text-sm text-amber-200">{error}</p>}
          </section>
        )}
        {party && stage === "sending" && !question && <p className="mt-16 flex items-center justify-center gap-2 text-white/70"><Loader2 className="h-5 w-5 animate-spin" /> Contando tus aciertos…</p>}

        {party && stage === "done" && result && (
          <section className="mt-8 text-center">
            <Trophy className="mx-auto h-12 w-12 text-amber-300" />
            <p className="wparty__score">{result.score}<span>/{result.total}</span></p>
            <p className="text-lg font-bold">{partyVerdict(result.score, result.total)}</p>
            <ol className="mt-6 grid gap-2 text-left">
              {party.questions.map((item, at) => {
                const right = answers[at] === result.correct[at];
                return (
                  <li key={item.id} className="rounded-2xl bg-white/[0.07] p-3 text-sm">
                    <p className="flex items-start gap-2 font-bold">{right ? <Check className="mt-0.5 h-4 w-4 shrink-0 text-green-300" /> : <X className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />}{item.prompt}</p>
                    <p className="ml-6 mt-1 text-white/70">{item.options[result.correct[at]] ?? ""}</p>
                  </li>
                );
              })}
            </ol>
            <h3 className="mt-8 text-left text-xs font-extrabold uppercase tracking-[0.2em] text-white/60">Tabla de la fiesta</h3>
            <ol className="mt-2 grid gap-2 text-left">
              {party.results.map((row, at) => (
                <li key={`${row.name}-${row.at}`} className={`flex items-center gap-3 rounded-2xl px-4 py-3 ${row.name === name ? "bg-fuchsia-400/25" : "bg-white/[0.06]"}`}>
                  <span className="w-6 text-center font-black">{at === 0 ? <Crown className="h-5 w-5 text-amber-300" /> : at + 1}</span>
                  <span className="min-w-0 flex-1 truncate font-bold">{row.name}</span>
                  <span className="font-black tabular-nums">{row.score}/{row.total}</span>
                </li>
              ))}
            </ol>
            <Link href="/" className="wparty__primary mt-8 inline-flex">Haz tu propio Wrapped en ONDA</Link>
          </section>
        )}
      </div>
    </main>
  );
}
