/**
 * Recuerdos por lugar: qué escuchas en cada sitio (casa, trabajo, el gym…).
 * La ubicación se redondea a una cuadrícula de ~1 km y se guarda SOLO en este
 * dispositivo; nunca se envía a ningún servidor.
 */
import type { Track } from "@/lib/types";

export interface PlaceMemory {
  id: string;
  name: string;
  lat: number;
  lon: number;
  firstAt: number;
  lastAt: number;
  plays: { key: string; track: Track; count: number; lastAt: number }[];
}

const KEY = "onda.lab.places";
const MAX_PLACES = 40;
const MAX_TRACKS = 60;

/** Celda de ~1,1 km (0,01°). Basta para distinguir casa del trabajo sin guardar la dirección exacta. */
export function placeCell(lat: number, lon: number): { id: string; lat: number; lon: number } {
  const cellLat = Math.round(lat * 100) / 100;
  const cellLon = Math.round(lon * 100) / 100;
  return { id: `${cellLat.toFixed(2)},${cellLon.toFixed(2)}`, lat: cellLat, lon: cellLon };
}

export function loadPlaces(): PlaceMemory[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? "[]") as PlaceMemory[];
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}

export function savePlaces(places: PlaceMemory[]): void {
  try { localStorage.setItem(KEY, JSON.stringify(places)); } catch { /* almacenamiento lleno */ }
}

/** Suma una reproducción en el lugar; crea el lugar si es nuevo («Lugar 3»…). */
export function recordPlay(places: PlaceMemory[], lat: number, lon: number, track: Track, now = Date.now()): PlaceMemory[] {
  const cell = placeCell(lat, lon);
  const list = places.map((place) => ({ ...place, plays: [...place.plays] }));
  let place = list.find((item) => item.id === cell.id);
  if (!place) {
    place = { id: cell.id, name: `Lugar ${list.length + 1}`, lat: cell.lat, lon: cell.lon, firstAt: now, lastAt: now, plays: [] };
    list.push(place);
  }
  place.lastAt = now;
  const existing = place.plays.find((play) => play.key === track.key);
  if (existing) { existing.count++; existing.lastAt = now; }
  else place.plays.push({ key: track.key, track, count: 1, lastAt: now });
  place.plays.sort((a, b) => b.count - a.count || b.lastAt - a.lastAt);
  place.plays = place.plays.slice(0, MAX_TRACKS);
  return list.sort((a, b) => b.lastAt - a.lastAt).slice(0, MAX_PLACES);
}

export function renamePlace(places: PlaceMemory[], id: string, name: string): PlaceMemory[] {
  const clean = name.trim().slice(0, 40);
  return clean ? places.map((place) => (place.id === id ? { ...place, name: clean } : place)) : places;
}

export function removePlace(places: PlaceMemory[], id: string): PlaceMemory[] {
  return places.filter((place) => place.id !== id);
}

/** El lugar en el que estás ahora (misma celda o una vecina). */
export function placeAt(places: readonly PlaceMemory[], lat: number, lon: number): PlaceMemory | null {
  const cell = placeCell(lat, lon);
  return places.find((place) => place.id === cell.id) ??
    places.find((place) => Math.abs(place.lat - cell.lat) <= 0.011 && Math.abs(place.lon - cell.lon) <= 0.011) ?? null;
}

export function placeTracks(place: PlaceMemory): Track[] {
  return place.plays.map((play) => play.track);
}

const ENABLED_KEY = "onda.lab.places.enabled";
export function placesEnabled(): boolean {
  try { return localStorage.getItem(ENABLED_KEY) === "1"; } catch { return false; }
}
export function setPlacesEnabled(value: boolean): void {
  try { if (value) localStorage.setItem(ENABLED_KEY, "1"); else localStorage.removeItem(ENABLED_KEY); } catch { /* bloqueado */ }
}

/** Ubicación aproximada del navegador/WebView (Android pide el permiso la primera vez). */
export function currentPosition(timeoutMs = 15_000): Promise<{ lat: number; lon: number } | null> {
  if (typeof navigator === "undefined" || !navigator.geolocation) return Promise.resolve(null);
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (position) => resolve({ lat: position.coords.latitude, lon: position.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: false, maximumAge: 10 * 60_000, timeout: timeoutMs },
    );
  });
}
