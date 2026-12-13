import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");

describe("«Mis Me gusta» como playlist en Descargas", () => {
  const offline = read("src/components/views/OfflineView.tsx");

  it("existe el grupo virtual con las descargas que están en Tus me gusta", () => {
    expect(offline).toContain('const LIKED_GROUP_ID = "onda:liked-downloads"');
    expect(offline).toContain('name: "Mis Me gusta"');
    expect(offline).toContain("entries.filter((entry) => likedOf(entry.track))");
    // Aparece al frente de la sección Playlists.
    expect(offline).toContain("likedGroup ? [likedGroup, ...groups] : groups");
  });

  it("el grupo es virtual: quitar una fila elimina el archivo con confirmación", () => {
    expect(offline).toContain("selectedIsVirtual");
    expect(offline).toContain("if (!selectedGroup || selectedIsVirtual) return;");
    expect(offline).toContain("selectedGroup && !selectedIsVirtual ? removeFromPlaylist(track)");
  });

  it("la tarjeta usa el corazón (como Tus me gusta)", () => {
    expect(offline).toContain("group.playlist.id === LIKED_GROUP_ID ? (");
    expect(offline).toContain("<Heart");
  });
});

describe("Historial sin repetidos", () => {
  const view = read("src/components/views/ListeningHistoryView.tsx");

  it("cada canción aparece una sola vez: su escucha más reciente", () => {
    expect(view).toContain("const recentUnique = useMemo(");
    expect(view).toContain("if (seen.has(entry.track.key)) return false;");
    // La lista por días y la reproducción usan la lista deduplicada.
    expect(view).toContain("for (const entry of recentUnique)");
    expect(view).toContain("recentUnique.map((entry) => entry.track)");
    expect(view).toContain("recentUnique.findIndex((item) => item.id === entry.id)");
  });

  it("las repeticiones siguen contando en «Más escuchadas»", () => {
    const mostPlayed = view.slice(view.indexOf("const mostPlayed"));
    expect(mostPlayed.slice(0, 400)).toContain("for (const entry of history)");
  });
});
