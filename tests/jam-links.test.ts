import { describe, expect, it } from "vitest";
import {
  buildJamInviteUrl,
  jamCodeFromAndroidUrl,
  loadPersistedJamGuest,
  loadPersistedJamHost,
  normalizeJamCode,
  savePersistedJamGuest,
  savePersistedJamHost,
  type JamSessionStorage,
} from "@/lib/jam-links";

function memoryStorage(): JamSessionStorage {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value); },
    removeItem: (key) => { values.delete(key); },
  };
}

describe("Jam client links and session recovery", () => {
  it("builds a verified HTTPS App Link for Android and parses it", () => {
    // El alias de la rama de la app es el dominio que sirve assetlinks.json
    // con la huella del APK: solo allí los App Links se verifican de verdad.
    const link = buildJamInviteUrl("ab-c123", true, "https://spotv3.vercel.app");
    expect(link).toBe("https://spotv3-git-arena-5ef6b9d3-spotv3-rubsix.vercel.app/?jam=ABC123");
    expect(jamCodeFromAndroidUrl(link)).toBe("ABC123");
  });

  it("keeps web invites on the Jam route and normalizes the code", () => {
    expect(buildJamInviteUrl("ab-c123", false, "https://spotv3.vercel.app/somewhere"))
      .toBe("https://spotv3.vercel.app/?jam=ABC123");
    expect(normalizeJamCode(" k-7 m2pq! ")).toBe("K7M2PQ");
    expect(jamCodeFromAndroidUrl("onda://jam?code=ab-c123")).toBe("ABC123");
    // Las invitaciones viejas del dominio raíz se siguen aceptando.
    expect(jamCodeFromAndroidUrl("https://spotv3.vercel.app/?jam=ABC123")).toBe("ABC123");
    expect(jamCodeFromAndroidUrl("https://spotv3.vercel.app/jam/ABC123/extra")).toBe("");
    expect(jamCodeFromAndroidUrl("https://spotv3.vercel.app/jam/ABC123/extra?jam=ABCD")).toBe("");
    expect(jamCodeFromAndroidUrl("https://example.com/jam/ABC123")).toBe("");
  });

  it("persists only a valid host token so its Jam can resume after app restart", () => {
    const storage = memoryStorage();
    const host = { role: "host" as const, code: "K7M2PQ", token: "h".repeat(32), hostName: "Host" };

    savePersistedJamHost(host, storage);
    expect(loadPersistedJamHost(storage)).toEqual(host);
    savePersistedJamHost(null, storage);
    expect(loadPersistedJamHost(storage)).toBeNull();

    storage.setItem("onda:jam:host:v1", JSON.stringify({ ...host, token: "short" }));
    expect(loadPersistedJamHost(storage)).toBeNull();
  });

  it("persists an Android guest token for background-session recovery", () => {
    const storage = memoryStorage();
    const guest = { role: "guest" as const, code: "K7M2PQ", token: "g".repeat(32), hostName: "Host" };

    savePersistedJamGuest(guest, storage);
    expect(loadPersistedJamGuest(storage)).toEqual(guest);
    savePersistedJamGuest(null, storage);
    expect(loadPersistedJamGuest(storage)).toBeNull();
  });
});
