#!/usr/bin/env node

/**
 * Smoke test against a deployed Preview/production URL (real YouTube search + radio).
 * Usage: ONDA_SMOKE_URL=https://onda.example npm run smoke:youtube
 * Add -- --stream to also resolve an audio stream for the matched video.
 */

const base = process.env.ONDA_SMOKE_URL?.replace(/\/+$/, "");
if (!base) {
  console.error("Define ONDA_SMOKE_URL con la URL de la Preview o del despliegue.");
  process.exit(2);
}

const query = process.env.ONDA_SMOKE_QUERY?.trim() || "Cuesta abajo Morat";
const controller = new AbortController();
const timeout = setTimeout(() => controller.abort(), 30_000);

function normalize(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase();
}

try {
  const response = await fetch(`${base}/api/yt/search?q=${encodeURIComponent(query)}`, {
    cache: "no-store",
    signal: controller.signal,
  });
  if (!response.ok) {
    throw new Error(`La búsqueda respondió HTTP ${response.status}.`);
  }

  const payload = await response.json();
  const tracks = Array.isArray(payload?.tracks) ? payload.tracks : [];
  const match = tracks.find((track) => {
    const title = normalize(track?.title);
    const artists = normalize(Array.isArray(track?.artists)
      ? track.artists.map((artist) => artist?.name).join(" ")
      : "");
    return title.includes("cuesta abajo") && (artists.includes("morat") || title.includes("morat"));
  });

  if (!match?.videoId) {
    const sample = tracks.slice(0, 5).map((track) => `${track?.title ?? "?"} — ${(track?.artists ?? []).map((artist) => artist?.name).join(", ")}`).join("\n");
    throw new Error(`No apareció «Cuesta abajo» de Morat en los resultados reales.\nResultados recibidos: ${tracks.length}\n${sample || "(ninguno)"}`);
  }

  console.log(`OK búsqueda real: ${match.title} — ${(match.artists ?? []).map((artist) => artist.name).join(", ")} [${match.videoId}]`);

  const radioResponse = await fetch(`${base}/api/yt/radio?v=${encodeURIComponent(match.videoId)}`, {
    cache: "no-store",
    signal: controller.signal,
  });
  if (!radioResponse.ok) {
    throw new Error(`La radio de YouTube respondió HTTP ${radioResponse.status}.`);
  }
  const radioPayload = await radioResponse.json();
  const radioTracks = Array.isArray(radioPayload?.tracks)
    ? radioPayload.tracks.filter((track) => track?.source === "youtube" && track?.videoId)
    : [];
  if (radioTracks.length === 0) {
    throw new Error("La búsqueda encontró la canción, pero la radio de YouTube no devolvió pistas reproducibles.");
  }
  console.log(`OK radio real: ${radioTracks.length} pistas; siguiente: ${radioTracks[0].title}`);

  if (process.argv.includes("--stream")) {
    const streamResponse = await fetch(`${base}/api/yt/stream?videoId=${encodeURIComponent(match.videoId)}`, {
      cache: "no-store",
      signal: controller.signal,
    });
    if (!streamResponse.ok) {
      const detail = await streamResponse.text().catch(() => "");
      throw new Error(`El video coincidió, pero la resolución del stream respondió HTTP ${streamResponse.status}. ${detail.slice(0, 240)}`);
    }
    const stream = await streamResponse.json();
    if (typeof stream?.url !== "string" || !stream.url.startsWith("https://")) {
      throw new Error("La ruta no devolvió una URL HTTPS de audio utilizable.");
    }
    console.log("OK resolución de stream HTTPS.");
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  clearTimeout(timeout);
}
