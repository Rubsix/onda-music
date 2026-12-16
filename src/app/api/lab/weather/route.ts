import { NextRequest, NextResponse } from "next/server";
import { weatherMood, type WeatherNow } from "@/lib/lab/weather";

export const dynamic = "force-dynamic";

/**
 * GET /api/lab/weather → clima actual donde está el usuario y el ambiente musical.
 * La ubicación es aproximada (la ciudad de la conexión, que Vercel da en cabeceras);
 * no se guarda. El clima lo da Open-Meteo (gratis, sin clave).
 */
export async function GET(req: NextRequest) {
  // Number(null) sería 0 (golfo de Guinea): un valor ausente debe quedar en NaN.
  const coord = (value: string | null) => (value && value.trim() ? Number(value) : NaN);
  const lat = coord(req.headers.get("x-vercel-ip-latitude") ?? req.nextUrl.searchParams.get("lat"));
  const lon = coord(req.headers.get("x-vercel-ip-longitude") ?? req.nextUrl.searchParams.get("lon"));
  const rawCity = req.headers.get("x-vercel-ip-city");
  let city: string | null = null;
  try { city = rawCity ? decodeURIComponent(rawCity) : null; } catch { city = rawCity; }
  const headers = { "cache-control": "private, max-age=600" };
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    return NextResponse.json({ error: "no_location" }, { status: 404, headers });
  }
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(2)}&longitude=${lon.toFixed(2)}&current=temperature_2m,weather_code,is_day&timezone=auto`;
    const response = await fetch(url, { signal: AbortSignal.timeout(6_000), next: { revalidate: 600 } } as RequestInit);
    if (!response.ok) throw new Error(String(response.status));
    const data = await response.json() as { current?: { temperature_2m?: number; weather_code?: number; is_day?: number } };
    const temperature = Math.round(data.current?.temperature_2m ?? NaN);
    const code = Number(data.current?.weather_code ?? NaN);
    if (!Number.isFinite(temperature) || !Number.isFinite(code)) throw new Error("bad_data");
    const isDay = data.current?.is_day !== 0;
    const body: WeatherNow = { city, temperature, code, isDay, mood: weatherMood(code, isDay, temperature) };
    return NextResponse.json(body, { headers });
  } catch {
    return NextResponse.json({ error: "weather_unavailable" }, { status: 502, headers: { "cache-control": "no-store" } });
  }
}
