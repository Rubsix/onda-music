// @vitest-environment node
import { NextRequest } from "next/server";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { POST } from "@/app/api/social/route";
import { clearLocalRateLimitsForTests } from "@/lib/rate-limit";
import { createMemoryKv, setSocialKvForTests } from "@/lib/social-kv";
import { cleanChatText, formatFriendCode, friendCodeFromAndroidUrl, friendInviteUrl, messagePreview, normalizeFriendCode } from "@/lib/social-types";

const ORIGIN = "https://spotv3.vercel.app";

function call(body: Record<string, unknown>, origin: string | null = ORIGIN, ip = "203.0.113.7") {
  const headers = new Headers({ "content-type": "application/json", "x-forwarded-for": ip });
  if (origin) headers.set("origin", origin);
  return POST(new NextRequest(`${ORIGIN}/api/social`, { method: "POST", headers, body: JSON.stringify(body) }));
}

async function ok(body: Record<string, unknown>) {
  const response = await call(body);
  const data = await response.json() as Record<string, unknown>;
  expect(response.status, JSON.stringify(data)).toBe(200);
  return data as Record<string, any>;
}

async function register(name: string) {
  const data = await ok({ action: "register", name });
  return { id: data.me.id as string, token: data.token as string, code: data.me.code as string };
}

beforeEach(() => {
  clearLocalRateLimitsForTests();
  setSocialKvForTests(createMemoryKv());
});
afterAll(() => setSocialKvForTests(null));

describe("chat entre amigos: servidor", () => {
  it("dos personas se agregan, conversan y se envían un Jam y una canción", async () => {
    const ana = await register("Ana");
    const beto = await register("Beto");

    const add = await ok({ action: "add", ...ana, code: formatFriendCode(beto.code).toLowerCase() });
    expect(add.status).toBe("requested");
    // Antes de aceptar no pueden escribirse.
    expect((await call({ action: "send", ...ana, friendId: beto.id, text: "hola" })).status).toBe(403);

    const betoInbox = await ok({ action: "inbox", ...beto });
    expect(betoInbox.inbox.requests.map((item: { name: string }) => item.name)).toEqual(["Ana"]);
    expect((await ok({ action: "inbox", ...ana })).inbox.sent).toHaveLength(1);
    await ok({ action: "respond", ...beto, friendId: ana.id, accept: true });

    await ok({ action: "send", ...ana, friendId: beto.id, text: "  ¿Escuchamos algo?  " });
    await ok({ action: "send", ...ana, friendId: beto.id, kind: "jam", jam: { code: "ab-12cd", hostName: "Ana", title: "Viernes" } });
    await ok({
      action: "send", ...ana, friendId: beto.id, kind: "track",
      track: { spotifyId: "4uLU6hMCjMI75M1A2tKUQC", title: "Canción", artist: "Artista", image: "javascript:alert(1)", durationMs: 1000 },
    });

    let inbox = (await ok({ action: "inbox", ...beto })).inbox;
    expect(inbox.friends[0]).toMatchObject({ name: "Ana", unread: 3 });
    expect(messagePreview(inbox.friends[0].last, beto.id)).toBe("🎵 Canción");

    const chat = await ok({ action: "messages", ...beto, friendId: ana.id });
    expect(chat.messages.map((item: { kind: string }) => item.kind)).toEqual(["text", "jam", "track"]);
    expect(chat.messages[0].text).toBe("¿Escuchamos algo?");
    expect(chat.messages[1].jam).toEqual({ code: "AB12CD", hostName: "Ana", title: "Viernes" });
    expect(chat.messages[2].track.image).toBeNull();

    inbox = (await ok({ action: "inbox", ...beto })).inbox;
    expect(inbox.friends[0].unread).toBe(0);
    // Ana ve que Beto ya leyó.
    expect((await ok({ action: "inbox", ...ana })).inbox.friends[0].readAt).toBeGreaterThan(0);

    // Solo los nuevos con `since`.
    const since = chat.messages[2].at;
    await ok({ action: "send", ...beto, friendId: ana.id, text: "¡Voy!" });
    const fresh = await ok({ action: "messages", ...ana, friendId: beto.id, since });
    expect(fresh.messages.map((item: { text: string }) => item.text)).toEqual(["¡Voy!"]);
  });

  it("si los dos se agregan, quedan como amigos sin aceptar", async () => {
    const ana = await register("Ana");
    const beto = await register("Beto");
    await ok({ action: "add", ...ana, code: beto.code });
    expect((await ok({ action: "add", ...beto, code: ana.code })).status).toBe("friends");
    expect((await ok({ action: "inbox", ...ana })).inbox.friends).toHaveLength(1);
  });

  it("eliminar a un amigo corta la conversación en los dos lados", async () => {
    const ana = await register("Ana");
    const beto = await register("Beto");
    await ok({ action: "add", ...ana, code: beto.code });
    await ok({ action: "respond", ...beto, friendId: ana.id, accept: true });
    await ok({ action: "remove", ...beto, friendId: ana.id });
    expect((await ok({ action: "inbox", ...ana })).inbox.friends).toHaveLength(0);
    expect((await call({ action: "messages", ...ana, friendId: beto.id })).status).toBe(403);
  });

  it("rechaza claves falsas, códigos propios o inexistentes y mensajes vacíos", async () => {
    const ana = await register("Ana");
    expect((await call({ action: "inbox", id: ana.id, token: "x".repeat(43) })).status).toBe(401);
    expect((await call({ action: "add", ...ana, code: ana.code })).status).toBe(400);
    expect((await call({ action: "add", ...ana, code: "ZZZZZZZZ" })).status).toBe(404);
    expect((await call({ action: "register", name: "   " })).status).toBe(400);
    const beto = await register("Beto");
    await ok({ action: "add", ...ana, code: beto.code });
    await ok({ action: "respond", ...beto, friendId: ana.id, accept: true });
    expect((await call({ action: "send", ...ana, friendId: beto.id, text: "\u0000 \n" })).status).toBe(400);
  });

  it("solo acepta el origen de ONDA y limita los registros", async () => {
    expect((await call({ action: "register", name: "X" }, "https://malo.example")).status).toBe(403);
    expect((await call({ action: "register", name: "X" }, null)).status).toBe(403);
    for (let i = 0; i < 6; i++) expect((await call({ action: "register", name: `N${i}` }, ORIGIN, "198.51.100.9")).status).toBe(200);
    expect((await call({ action: "register", name: "otra" }, ORIGIN, "198.51.100.9")).status).toBe(429);
  });
});

describe("chat entre amigos: utilidades", () => {
  it("normaliza códigos y enlaces de amigo", () => {
    expect(normalizeFriendCode("k7q2-m9xa")).toBe("K7Q2M9XA");
    expect(normalizeFriendCode(friendInviteUrl("K7Q2M9XA"))).toBe("K7Q2M9XA");
    expect(normalizeFriendCode("K7Q2M9X")).toBe("");
    expect(normalizeFriendCode("K7Q2M9X1")).toBe(""); // el 1 no existe en los códigos
    expect(formatFriendCode("K7Q2M9XA")).toBe("K7Q2-M9XA");
    expect(friendCodeFromAndroidUrl("https://spotv3.vercel.app/?amigo=K7Q2-M9XA")).toBe("K7Q2M9XA");
    expect(friendCodeFromAndroidUrl("https://otro.example/?amigo=K7Q2M9XA")).toBe("");
    expect(friendCodeFromAndroidUrl("https://spotv3.vercel.app/?jam=ABCD")).toBe("");
  });
  it("limpia el texto del chat", () => {
    expect(cleanChatText("hola\u202e\u0007  mundo\n\n\n\nadiós")).toBe("hola mundo\n\nadiós");
    expect(cleanChatText("x".repeat(900))).toHaveLength(500);
  });
});

describe("lectura de Redis", () => {
  it("entiende HGETALL como lista plana o como objeto", async () => {
    const { hashFromRedis } = await import("@/lib/social-kv");
    expect(hashFromRedis(["amigo1", "1700", "amigo2", "1800"])).toEqual({ amigo1: "1700", amigo2: "1800" });
    expect(hashFromRedis({ amigo1: 1700 })).toEqual({ amigo1: "1700" });
    expect(hashFromRedis(null)).toEqual({});
  });
});

describe("playlist en común (Laboratorio)", () => {
  it("dos amigos la editan; alguien de fuera no la ve", async () => {
    const ana = await register("Ana");
    const beto = await register("Beto");
    const eva = await register("Eva");
    await ok({ action: "add", ...ana, code: beto.code });
    await ok({ action: "respond", ...beto, friendId: ana.id, accept: true });
    const song = { spotifyId: "4uLU6hMCjMI75M1A2tKUQC", title: "Canción", artist: "Artista", image: null, durationMs: 1000 };

    expect((await ok({ action: "sharedGet", ...ana, friendId: beto.id })).items).toEqual([]);
    await ok({ action: "sharedEdit", ...ana, friendId: beto.id, add: song });
    await ok({ action: "sharedEdit", ...ana, friendId: beto.id, add: song }); // repetida: no se duplica
    const seen = (await ok({ action: "sharedGet", ...beto, friendId: ana.id })).items;
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ key: "4uLU6hMCjMI75M1A2tKUQC", addedBy: ana.id });

    const removed = await ok({ action: "sharedEdit", ...beto, friendId: ana.id, remove: "4uLU6hMCjMI75M1A2tKUQC" });
    expect(removed.items).toEqual([]);
    expect((await call({ action: "sharedGet", ...eva, friendId: ana.id })).status).toBe(403);
    expect((await call({ action: "sharedEdit", ...ana, friendId: beto.id, add: { title: "sin id" } })).status).toBe(400);
  });
});

describe("playlist fusión (Laboratorio)", () => {
  it("solo un amigo ve tu muestra de gustos y apagarla la borra", async () => {
    const ana = await register("Ana");
    const beto = await register("Beto");
    const eva = await register("Eva");
    await ok({ action: "add", ...ana, code: beto.code });
    await ok({ action: "respond", ...beto, friendId: ana.id, accept: true });
    const song = (id: string) => ({ spotifyId: id, title: `Canción ${id}`, artist: "Artista", image: "https://i.scdn.co/image/abc", durationMs: 1000 });

    expect((await call({ action: "tastePublish", ...ana, tracks: [{ title: "sin id" }] })).status).toBe(400);
    await ok({ action: "tastePublish", ...ana, tracks: [song("4uLU6hMCjMI75M1A2tKUQC"), song("4uLU6hMCjMI75M1A2tKUQC"), song("7qiZfU4dY1lWllzX7mPBI3")], artists: ["Artista", 5] });
    const fusion = await ok({ action: "fusion", ...beto, friendId: ana.id });
    expect(fusion.mine).toBeNull();
    expect(fusion.theirs.tracks).toHaveLength(2);
    expect(fusion.theirs.artists).toEqual(["Artista"]);
    expect((await call({ action: "fusion", ...eva, friendId: ana.id })).status).toBe(403);

    await ok({ action: "tasteClear", ...ana });
    expect((await ok({ action: "fusion", ...beto, friendId: ana.id })).theirs).toBeNull();
  });

  it("caben 50 canciones con portada en una sola petición", async () => {
    const ana = await register("Ana");
    const tracks = Array.from({ length: 50 }, (_, i) => ({ spotifyId: `4uLU6hMCjMI75M1A2tK${String(i).padStart(3, "0")}`, title: `Una canción con un título bastante largo ${i}`, artist: "Artista Uno, Artista Dos", image: `https://i.scdn.co/image/ab67616d0000b273${"a".repeat(24)}${i}`, durationMs: 200000 }));
    expect((await ok({ action: "tastePublish", ...ana, tracks, artists: ["Artista Uno"] })).count).toBe(50);
  });
});
