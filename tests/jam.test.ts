import { afterEach, describe, expect, it, vi } from "vitest";
import {
  addJamRequest,
  chatJam,
  cleanJamMessage,
  voteJamRequest,
  createJamSession,
  dismissJamRequest,
  endJam,
  getJamRequest,
  getJamSession,
  heartbeatJam,
  joinJam,
  leaveJam,
  previewJam,
  reactJam,
  touchJam,
} from "@/lib/jam-store";
import { mutateStoredJam } from "@/lib/jam-persistence";
import type { Track } from "@/lib/types";
const track: Track = { key: "track-a", spotifyId: null, uri: null, title: "Tema A", artists: [{ id: null, name: "Artista" }], album: null, image: null, durationMs: 120_000, explicit: false };
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
describe("Jam", () => {
  it("chat: anfitrión e invitados escriben a la sala y se limpia el texto", async () => {
    const session = await createJamSession("Host", { track, queue: [track], queueIndex: 0, paused: false, positionMs: 0 });
    const guest = await joinJam(session.code, "Amigo");
    const sent = await chatJam(session.code, guest.guestToken, undefined, "  hola\n  a todos  ");
    expect(sent).toMatchObject({ ok: true, message: { text: "hola a todos", byName: "Amigo" } });
    expect(sent.message).not.toHaveProperty("host");
    expect(await chatJam(session.code, undefined, session.hostToken, "bienvenidos")).toMatchObject({ ok: true, message: { byName: "Host", host: true } });
    expect(await chatJam(session.code, undefined, "token-falso", "hola")).toMatchObject({ ok: false, reason: "unknown_guest" });
    expect(await chatJam(session.code, guest.guestToken, undefined, "   ")).toMatchObject({ ok: false, reason: "empty" });
    const heartbeat = await heartbeatJam(session.code, session.hostToken, { track, queue: [track], positionMs: 0, paused: false });
    expect(heartbeat.messages?.map((message) => message.text)).toEqual(["hola a todos", "bienvenidos"]);
    expect((await touchJam(session.code, guest.guestToken!)).state?.messages).toHaveLength(2);
    expect(cleanJamMessage("x".repeat(500))).toHaveLength(140);
    expect(cleanJamMessage(42)).toBe("");
  });
  it("sincroniza host e invitados sin exponer tokens del host", async () => {
    const session = await createJamSession("Rubsix", { track, queue: [track], queueIndex: 0, paused: false, positionMs: 1234 });
    expect(session.hostToken.length).toBeGreaterThanOrEqual(32);
    const guest = await joinJam(session.code, "Amigo");
    expect(guest.ok).toBe(true);
    expect(guest.state?.track?.title).toBe("Tema A");
    expect(guest.state).not.toHaveProperty("hostToken");
    expect((await heartbeatJam(session.code, session.hostToken, { track, queue: [track], positionMs: 5000, paused: true })).guests).toEqual([{ name: "Amigo" }]);
    const state = await touchJam(session.code, guest.guestToken!);
    expect(state.state?.positionMs).toBe(5000);
    expect(state.state?.paused).toBe(true);
    expect(state.state?.queue.map((item) => item.key)).toEqual(["track-a"]);
    expect(state.state?.queueIndex).toBe(0);
    await leaveJam(session.code, guest.guestToken!);
    expect((await touchJam(session.code, guest.guestToken!)).reason).toBe("unknown_guest");
    expect(await endJam(session.code, session.hostToken)).toBe(true);
    expect(await previewJam(session.code)).toBeNull();
  });
  it("no acepta control de un host ajeno", async () => {
    const session = await createJamSession("Host", { track });
    expect((await heartbeatJam(session.code, "incorrecto", { positionMs: 9999 })).ok).toBe(false);
    expect(await endJam(session.code, "incorrecto")).toBe(false);
    expect((await getJamSession(session.code))?.positionMs).toBe(0);
  });
  it("mantiene la sesión joinable durante la suspensión del host y respeta la vida máxima", async () => {
    vi.useFakeTimers();
    const session = await createJamSession("Nombre".repeat(50), { track, queue: Array.from({ length: 100 }, () => track), queueIndex: 90, positionMs: -1 });
    expect(session.hostName.length).toBe(40);
    expect(session.queue.length).toBe(60);
    expect(session.queueIndex).toBe(59);
    vi.advanceTimersByTime(61_000);
    const guest = await joinJam(session.code, "Tarde");
    expect(guest).toMatchObject({ ok: true, state: { hostOnline: false } });
    expect(await previewJam(session.code)).toMatchObject({ hostName: "Nombre".repeat(50).slice(0, 40), hostOnline: false });
    vi.advanceTimersByTime(6 * 60 * 60 * 1000);
    expect(await previewJam(session.code)).toBeNull();
  });
  it("recibe, limita y reproduce peticiones de canción solo con permisos", async () => {
    const session = await createJamSession("Host", { track });
    const guest = await joinJam(session.code, "Amigo");
    const first = await addJamRequest(session.code, guest.guestToken!, track);
    expect(first).toMatchObject({ ok: true, count: 1 });
    expect(await addJamRequest(session.code, guest.guestToken!, track)).toMatchObject({ ok: true, count: 1 });
    const heartbeat = await heartbeatJam(session.code, session.hostToken, { track });
    expect(heartbeat.requests).toEqual([{
      id: expect.any(String), title: "Tema A", artist: "Artista", byName: "Amigo", image: null,
      votes: 1, voted: false,
    }]);
    expect((await getJamRequest(session.code, "host-ajeno", heartbeat.requests![0].id)).ok).toBe(false);
    const requested = await getJamRequest(session.code, session.hostToken, heartbeat.requests![0].id);
    expect(requested).toMatchObject({ ok: true, track: { key: "track-a" } });
    expect(await dismissJamRequest(session.code, "host-ajeno", heartbeat.requests![0].id)).toBe(false);
    expect(await dismissJamRequest(session.code, session.hostToken, heartbeat.requests![0].id)).toBe(true);
    expect((await heartbeatJam(session.code, session.hostToken, { track })).requests).toEqual([]);
  });
  it("ordena peticiones por votos y permite un solo voto reversible por participante", async () => {
    const session = await createJamSession("Host", { track });
    const firstGuest = await joinJam(session.code, "Amigo");
    const secondGuest = await joinJam(session.code, "Otra persona");
    await addJamRequest(session.code, firstGuest.guestToken!, track);
    const initial = await touchJam(session.code, firstGuest.guestToken!);
    const requestId = initial.state!.requests[0].id;
    expect(initial.state!.requests[0]).toMatchObject({ votes: 1, voted: true });
    expect((await touchJam(session.code, secondGuest.guestToken!)).state!.requests[0].voted).toBe(false);

    expect(await voteJamRequest(session.code, requestId, "intruso")).toMatchObject({
      ok: false,
      reason: "unknown_guest",
    });
    expect(await voteJamRequest(session.code, requestId, secondGuest.guestToken!)).toMatchObject({
      ok: true,
      votes: 2,
      voted: true,
    });
    expect(await voteJamRequest(session.code, requestId, secondGuest.guestToken!)).toMatchObject({
      ok: true,
      votes: 1,
      voted: false,
    });
    expect(await voteJamRequest(session.code, requestId, undefined, session.hostToken)).toMatchObject({
      ok: true,
      votes: 2,
      voted: true,
    });
    expect((await heartbeatJam(session.code, session.hostToken, { track })).requests![0]).toMatchObject({
      id: requestId,
      votes: 2,
      voted: true,
    });
  });
  it("difunde solo reacciones permitidas y reconoce host e invitados", async () => {
    const session = await createJamSession("Host", { track });
    const guest = await joinJam(session.code, "Amigo");
    const guestReaction = await reactJam(session.code, guest.guestToken, undefined, "🔥");
    expect(guestReaction).toMatchObject({ ok: true, count: 1, reaction: { id: expect.any(String), emoji: "🔥" } });
    expect(await reactJam(session.code, undefined, session.hostToken, "❤️")).toMatchObject({ ok: true, count: 2, reaction: { emoji: "❤️" } });
    expect(await reactJam(session.code, guest.guestToken, undefined, "<script>")).toMatchObject({ ok: false, reason: "bad_emoji" });
    const heartbeat = await heartbeatJam(session.code, session.hostToken, { track });
    expect(heartbeat.reactions?.map((reaction) => reaction.emoji)).toEqual(["🔥", "❤️"]);
    expect(heartbeat.reactions?.[0]).toEqual(guestReaction.reaction);
    expect(heartbeat.reactions?.every((reaction) => reaction.byName === "Amigo" || reaction.byName === "Host")).toBe(true);
  });
  it("permite que un invitado Android reconecte con el código si su heartbeat venció", async () => {
    vi.useFakeTimers();
    const session = await createJamSession("Host", { track });
    const guest = await joinJam(session.code, "Amigo");
    vi.advanceTimersByTime(31_000);

    expect((await touchJam(session.code, guest.guestToken!)).reason).toBe("unknown_guest");
    const recovered = await joinJam(session.code, "Amigo");
    expect(recovered.ok).toBe(true);
    expect((await touchJam(session.code, recovered.guestToken!)).ok).toBe(true);
  });
  it("mantiene al host original durante una pausa de la app y acepta su reconexión", async () => {
    vi.useFakeTimers();
    const session = await createJamSession("Host", { track });
    const guest = await joinJam(session.code, "Amigo");

    // El invitado sigue activo mientras el WebView del host está suspendido.
    vi.advanceTimersByTime(25_000);
    expect((await touchJam(session.code, guest.guestToken!)).state?.hostOnline).toBe(true);
    vi.advanceTimersByTime(15_000);
    expect((await touchJam(session.code, guest.guestToken!)).state?.hostOnline).toBe(true);
    vi.advanceTimersByTime(21_000);
    const offline = await touchJam(session.code, guest.guestToken!);
    expect(offline).toMatchObject({ ok: true, state: { hostName: "Host", hostOnline: false } });
    expect(offline).not.toHaveProperty("promoted");

    expect((await heartbeatJam(session.code, session.hostToken, { track, positionMs: 9000 })).ok).toBe(true);
    expect(await touchJam(session.code, guest.guestToken!)).toMatchObject({
      ok: true,
      state: { hostName: "Host", hostOnline: true, positionMs: 9000 },
    });
  });
  it("lee sesiones antiguas sin solicitudes ni reacciones", async () => {
    const session = await createJamSession("Host", { track });
    await mutateStoredJam(session.code, (raw) => {
      const value = JSON.parse(raw!) as Record<string, unknown>;
      delete value.requests;
      delete value.reactions;
      return { result: undefined, value: JSON.stringify(value), ttl: 3600 };
    });
    const restored = await getJamSession(session.code);
    expect(restored?.requests).toEqual([]);
    expect(restored?.reactions).toEqual([]);
  });
  it("rechaza fingir que memoria local funciona en Vercel", async () => {
    vi.stubEnv("VERCEL", "1"); vi.stubEnv("UPSTASH_REDIS_REST_URL", ""); vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "");
    await expect(createJamSession("Host", {})).rejects.toThrow("UPSTASH_REDIS_REST_URL");
  });
  it("verifica el lock con Lua antes de modificar Redis", async () => {
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://redis.example"); vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "test-only");
    const fetch = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ result: "OK" })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ result: "value" })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ result: 1 })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ result: 0 })));
    vi.stubGlobal("fetch", fetch);
    expect(await mutateStoredJam("ABCDEF", () => ({ result: "updated", value: "new", ttl: 60 }))).toBe("updated");
    const command = JSON.parse(fetch.mock.calls[2][1].body);
    expect(command[0]).toBe("EVAL");
    expect(command[1]).toContain("~= ARGV[1]");
    expect(command[6]).toBe("new");
  });
});

describe("hora de la posición del anfitrión", () => {
  it("acepta la hora estimada por el anfitrión solo si es creíble", async () => {
    const { cleanPositionAt } = await import("@/lib/jam-store");
    expect(cleanPositionAt(9_800, 10_000)).toBe(9_800);
    expect(cleanPositionAt(undefined, 10_000)).toBe(10_000);
    expect(cleanPositionAt(1_000, 10_000)).toBe(5_000);
    expect(cleanPositionAt(20_000, 10_000)).toBe(10_000);
  });
});

describe("duelo en el Jam (Laboratorio)", () => {
  it("elige las dos siguientes distintas y pone la ganadora justo después", async () => {
    const { duelCandidates, queueWithNext, duelSecondsLeft } = await import("@/lib/lab/jam-duel");
    const t = (key: string) => ({ key, title: key, artists: [], album: null, image: null, durationMs: 1, explicit: false, spotifyId: null, uri: null });
    const queue = [t("a"), t("b"), t("b"), t("c"), t("d")];
    expect(duelCandidates(queue, 0)?.map((x) => x.key)).toEqual(["b", "c"]);
    expect(duelCandidates(queue, 3)).toBeNull();
    expect(queueWithNext(queue, 0, t("c")).map((x) => x.key)).toEqual(["a", "c", "b", "b", "d"]);
    expect(duelSecondsLeft(10_000, 9_100)).toBe(1);
    expect(duelSecondsLeft(10_000, 12_000)).toBe(0);
  });
  it("gana la más votada y, si empatan, la primera", async () => {
    const { duelWinner, duelLite } = await import("@/lib/jam-store");
    const t = (key: string) => ({ key, title: key, artists: [{ name: "X", id: null }], album: null, image: null, durationMs: 1, explicit: false, spotifyId: null, uri: null });
    expect(duelWinner({ a: t("a"), b: t("b"), votesA: ["1"], votesB: ["2", "3"] }).key).toBe("b");
    expect(duelWinner({ a: t("a"), b: t("b"), votesA: ["1"], votesB: ["2"] }).key).toBe("a");
    expect(duelLite({ id: "d", a: t("a"), b: t("b"), votesA: ["yo"], votesB: [], endsAt: 5 }, "yo")?.myVote).toBe("a");
  });
});

describe("modos de la cola del Jam", () => {
  const other: Track = { ...track, key: "track-b", title: "Tema B" };
  it("por defecto los invitados solo piden; en «add» añaden y en «free» también quitan", async () => {
    const { addJamQueueTrack, removeJamQueueTrack, setJamQueueMode } = await import("@/lib/jam-store");
    const session = await createJamSession("Host", { track, queue: [track, other], queueIndex: 0, paused: false, positionMs: 0 });
    const guest = await joinJam(session.code, "Ana");
    expect(guest.state?.queueMode).toBe("host");
    expect(await addJamQueueTrack(session.code, guest.guestToken!, other)).toMatchObject({ ok: false, reason: "requests_only" });
    expect(await setJamQueueMode(session.code, guest.guestToken!, "free")).toMatchObject({ ok: false, reason: "host_changed" });
    expect(await setJamQueueMode(session.code, session.hostToken, "todo")).toMatchObject({ ok: false, reason: "bad_mode" });

    expect(await setJamQueueMode(session.code, session.hostToken, "add")).toMatchObject({ ok: true, queueMode: "add" });
    expect(await addJamQueueTrack(session.code, guest.guestToken!, { ...other, key: "track-c", title: "Tema C" })).toMatchObject({ ok: true });
    expect(await removeJamQueueTrack(session.code, guest.guestToken!, "track-b")).toMatchObject({ ok: false, reason: "host_only" });

    await setJamQueueMode(session.code, session.hostToken, "free");
    expect(await removeJamQueueTrack(session.code, guest.guestToken!, "track-a")).toMatchObject({ ok: false, reason: "not_in_queue" });
    expect(await removeJamQueueTrack(session.code, guest.guestToken!, "track-b")).toMatchObject({ ok: true });

    // El latido nativo (sin takeOps) no se los lleva.
    expect((await heartbeatJam(session.code, session.hostToken, { track, queue: [track, other], queueIndex: 0, positionMs: 0, paused: false })).queueOps).toEqual([]);
    const beat = await heartbeatJam(session.code, session.hostToken, { track, queue: [track, other], queueIndex: 0, positionMs: 0, paused: false }, undefined, true);
    expect(beat.queueMode).toBe("free");
    expect(beat.queueOps?.map((op) => [op.kind, op.byName])).toEqual([["add", "Ana"], ["remove", "Ana"]]);
    // Se entregan una sola vez.
    expect((await heartbeatJam(session.code, session.hostToken, { track, queue: [track], positionMs: 0, paused: false }, undefined, true)).queueOps).toEqual([]);
    expect((await touchJam(session.code, guest.guestToken!)).state?.queueMode).toBe("free");
  });
});
