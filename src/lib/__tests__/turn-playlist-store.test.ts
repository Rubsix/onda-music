import { beforeAll, describe, expect, it } from "vitest";
import type { Track } from "@/lib/types";

let playlists: typeof import("@/lib/turn-playlist-store");

beforeAll(async () => {
  delete process.env.DATABASE_URL;
  delete process.env.POSTGRES_URL_NON_POOLING;
  delete process.env.POSTGRES_URL;
  playlists = await import("@/lib/turn-playlist-store");
});

function track(id: string, title = `Canción ${id}`): Track {
  return {
    key: id,
    spotifyId: id,
    uri: `spotify:track:${id}`,
    title,
    artists: [{ id: null, name: "Artista" }],
    album: null,
    image: null,
    durationMs: 180_000,
    explicit: false,
  };
}

describe("playlist de ONDA por turnos", () => {
  it("espera a que se una el grupo y permite una canción por persona en cada ronda", async () => {
    const created = await playlists.createTurnPlaylist("Pasa el control", "Rubi");
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    expect(created.code).toMatch(/^[A-HJ-KM-NP-Z2-9]{6}$/);
    expect(created.state.waitingForPlayers).toBe(true);
    expect(created.state.isHost).toBe(true);
    expect(created.state.isMyTurn).toBe(true);
    expect(await playlists.addTurnPlaylistSong(created.code, created.token, track("track1"))).toEqual({
      ok: false,
      reason: "waiting_for_players",
    });

    const joined = await playlists.joinTurnPlaylist(` ${created.code.slice(0, 3)}-${created.code.slice(3)} `, "Gato");
    expect(joined.ok).toBe(true);
    if (!joined.ok) return;
    expect(joined.state.participants.map((participant) => participant.name)).toEqual(["Rubi", "Gato"]);

    const hostPick = await playlists.addTurnPlaylistSong(created.code, created.token, track("track1", "Primera"));
    expect(hostPick.ok).toBe(true);
    if (!hostPick.ok) return;
    expect(hostPick.state.isMyTurn).toBe(false);
    expect(hostPick.state.currentTurnName).toBe("Gato");
    expect(hostPick.state.entries[0]).toMatchObject({ byName: "Rubi", round: 1 });
    expect(hostPick.state.entries[0]).not.toHaveProperty("participantToken");

    const prematureHostPick = await playlists.addTurnPlaylistSong(created.code, created.token, track("track2"));
    expect(prematureHostPick).toEqual({ ok: false, reason: "not_your_turn" });

    const guestPick = await playlists.addTurnPlaylistSong(created.code, joined.token, track("track2", "Segunda"));
    expect(guestPick.ok).toBe(true);
    if (!guestPick.ok) return;
    expect(guestPick.state.isMyTurn).toBe(false);
    expect(guestPick.state.currentTurnName).toBe("Rubi");
    expect(guestPick.state.currentRound).toBe(2);
    expect(guestPick.state.entries.map((entry) => entry.round)).toEqual([1, 1]);

    const duplicate = await playlists.addTurnPlaylistSong(created.code, created.token, track("track1"));
    expect(duplicate).toEqual({ ok: false, reason: "duplicate_track" });

    const nextRoundHostPick = await playlists.addTurnPlaylistSong(created.code, created.token, track("track3"));
    expect(nextRoundHostPick.ok).toBe(true);
    if (!nextRoundHostPick.ok) return;
    expect(nextRoundHostPick.state.currentTurnName).toBe("Gato");
    expect(nextRoundHostPick.state.entries[2].round).toBe(2);
  });

  it("espera a cada integrante de un grupo antes de abrir la siguiente ronda", async () => {
    const created = await playlists.createTurnPlaylist("Tres", "Host");
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const firstGuest = await playlists.joinTurnPlaylist(created.code, "Primera");
    const secondGuest = await playlists.joinTurnPlaylist(created.code, "Segunda");
    expect(firstGuest.ok && secondGuest.ok).toBe(true);
    if (!firstGuest.ok || !secondGuest.ok) return;

    const first = await playlists.addTurnPlaylistSong(created.code, created.token, track("group1"));
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.state.currentTurnName).toBe("Primera");
    expect(first.state.currentRound).toBe(1);

    const second = await playlists.addTurnPlaylistSong(created.code, firstGuest.token, track("group2"));
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.state.currentTurnName).toBe("Segunda");
    expect(second.state.currentRound).toBe(1);

    const third = await playlists.addTurnPlaylistSong(created.code, secondGuest.token, track("group3"));
    expect(third.ok).toBe(true);
    if (third.ok) {
      expect(third.state.currentTurnName).toBe("Host");
      expect(third.state.currentRound).toBe(2);
      expect(third.state.entries.map((entry) => entry.round)).toEqual([1, 1, 1]);
    }
  });

  it("serializa intentos simultáneos para que sólo se acepte una canción por turno", async () => {
    const created = await playlists.createTurnPlaylist("Concurrencia", "Host");
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const joined = await playlists.joinTurnPlaylist(created.code, "Invitado");
    expect(joined.ok).toBe(true);
    if (!joined.ok) return;

    const results = await Promise.all([
      playlists.addTurnPlaylistSong(created.code, created.token, track("race1")),
      playlists.addTurnPlaylistSong(created.code, created.token, track("race2")),
    ]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.filter((result) => !result.ok)).toEqual([{ ok: false, reason: "not_your_turn" }]);
  });

  it("valida el participante y pasa el turno si quien debía jugar sale", async () => {
    const created = await playlists.createTurnPlaylist("Sala", "Host");
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const guest = await playlists.joinTurnPlaylist(created.code, "Invitada");
    expect(guest.ok).toBe(true);
    if (!guest.ok) return;

    const outsider = await playlists.getTurnPlaylistState(created.code, "token-ajeno");
    expect(outsider).toEqual({ ok: false, reason: "unknown_participant" });

    const hostPick = await playlists.addTurnPlaylistSong(created.code, created.token, track("leave1"));
    expect(hostPick.ok).toBe(true);
    const leave = await playlists.leaveTurnPlaylist(created.code, guest.token);
    expect(leave).toEqual({ ok: true, ended: false });

    const hostState = await playlists.getTurnPlaylistState(created.code, created.token);
    expect(hostState.ok).toBe(true);
    if (hostState.ok) {
      expect(hostState.state.isMyTurn).toBe(true);
      expect(hostState.state.waitingForPlayers).toBe(true);
      expect(hostState.state.participants).toHaveLength(1);
      expect(hostState.state.currentRound).toBe(2);
    }

    const replacement = await playlists.joinTurnPlaylist(created.code, "Nueva invitada");
    expect(replacement.ok).toBe(true);
    if (!replacement.ok) return;
    const nextRound = await playlists.addTurnPlaylistSong(created.code, created.token, track("leave2"));
    expect(nextRound.ok).toBe(true);
    if (nextRound.ok) {
      expect(nextRound.state.currentTurnName).toBe("Nueva invitada");
      expect(nextRound.state.currentRound).toBe(2);
    }
  });

  it("solo el anfitrión puede terminar la sala y las salas terminadas no aceptan canciones", async () => {
    const created = await playlists.createTurnPlaylist("Final", "Host");
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const guest = await playlists.joinTurnPlaylist(created.code, "Invitada");
    expect(guest.ok).toBe(true);
    if (!guest.ok) return;

    expect(await playlists.endTurnPlaylist(created.code, guest.token)).toEqual({ ok: false, reason: "not_host" });
    expect(await playlists.endTurnPlaylist(created.code, created.token)).toEqual({ ok: true });
    expect(await playlists.getTurnPlaylistState(created.code, created.token)).toEqual({ ok: false, reason: "ended" });
  });

  it("no admite canciones sin identificador de pista Spotify", async () => {
    const created = await playlists.createTurnPlaylist("Sala", "Host");
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const guest = await playlists.joinTurnPlaylist(created.code, "Oyente");
    expect(guest.ok).toBe(true);
    if (!guest.ok) return;

    expect(await playlists.addTurnPlaylistSong(created.code, created.token, { title: "No Spotify" })).toEqual({
      ok: false,
      reason: "invalid_track",
    });
  });
});
