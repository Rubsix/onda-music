import type { ListeningArchiveSnapshot } from "@/lib/listening-archive";
import type { ListeningEntry } from "@/lib/listening-history";
import type { Track } from "@/lib/types";

/**
 * Historias de la edición 2026 del Wrapped de ONDA: primera canción del periodo,
 * estado sentimental musical, lugar del mundo, el año como libro, máquina del
 * tiempo y recibos de escucha. Todo se calcula en el dispositivo con el historial.
 */

export interface WrappedPeriod {
  /** "2026" (anual) o "2026-12" (mensual). */
  key: string;
  start: number;
  end: number;
}

export function wrappedPeriod(key: string): WrappedPeriod | null {
  const annual = /^(\d{4})$/.exec(key);
  if (annual) {
    const year = Number(annual[1]);
    return { key, start: new Date(year, 0, 1).getTime(), end: new Date(year + 1, 0, 1).getTime() };
  }
  const monthly = /^(\d{4})-(\d{2})$/.exec(key);
  if (monthly) {
    const year = Number(monthly[1]);
    const month = Number(monthly[2]) - 1;
    if (month < 0 || month > 11) return null;
    return { key, start: new Date(year, month, 1).getTime(), end: new Date(year, month + 1, 1).getTime() };
  }
  return null;
}

export function entriesInPeriod(entries: readonly ListeningEntry[], period: WrappedPeriod): ListeningEntry[] {
  return entries.filter((entry) => entry.playedAt >= period.start && entry.playedAt < period.end)
    .sort((a, b) => a.playedAt - b.playedAt);
}

/* ---------------- Primera canción ---------------- */

export interface IntroTrack { track: Track; playedAt: number }

export function introTrack(periodEntries: readonly ListeningEntry[]): IntroTrack | null {
  const first = periodEntries[0];
  return first ? { track: first.track, playedAt: first.playedAt } : null;
}

/* ---------------- Estado sentimental musical ---------------- */

export type SoundStatusId = "married" | "steady" | "complicated" | "open" | "single" | "long-distance";

export interface SoundStatus {
  id: SoundStatusId;
  label: string;
  blurb: string;
  /** Datos que llevaron a la etiqueta, para mostrarlos y explicarlos. */
  signals: { topArtistShare: number; replayRate: number; newArtistRate: number; activeDayRate: number };
}

const SOUND_STATUS_COPY: Record<SoundStatusId, { label: string; blurb: string }> = {
  married: { label: "Casado", blurb: "Encontraste a tu artista y no lo sueltas. Semana tras semana, la misma voz." },
  steady: { label: "En una relación estable", blurb: "Tienes tus favoritos de siempre y vuelves a ellos sin dudar." },
  complicated: { label: "Es complicado", blurb: "Repites canciones como si no hubiera mañana… y luego cambias de golpe." },
  open: { label: "Relación abierta", blurb: "Ningún artista te tiene atado: saltas de género en género sin culpa." },
  single: { label: "Soltero y explorando", blurb: "Siempre hay alguien nuevo. Tu música cambia más rápido que tus planes." },
  "long-distance": { label: "Relación a distancia", blurb: "No escuchas todos los días, pero cuando vuelves, vuelves con todo." },
};

function artistKey(track: Track): string {
  const first = track.artists[0];
  return first?.id ? `id:${first.id}` : (first?.name ?? "").trim().toLocaleLowerCase("es");
}

export function soundStatus(periodEntries: readonly ListeningEntry[], periodDays: number): SoundStatus | null {
  if (periodEntries.length < 12) return null;
  const artistPlays = new Map<string, number>();
  const trackPlays = new Map<string, number>();
  const days = new Set<string>();
  const seenArtists = new Set<string>();
  let newArtists = 0;
  for (const entry of periodEntries) {
    const artist = artistKey(entry.track);
    artistPlays.set(artist, (artistPlays.get(artist) ?? 0) + 1);
    trackPlays.set(entry.track.key, (trackPlays.get(entry.track.key) ?? 0) + 1);
    const date = new Date(entry.playedAt);
    days.add(`${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`);
    if (!seenArtists.has(artist)) { seenArtists.add(artist); newArtists++; }
  }
  const total = periodEntries.length;
  const topArtistShare = Math.max(...artistPlays.values()) / total;
  const replayRate = 1 - trackPlays.size / total;
  const newArtistRate = newArtists / total;
  const activeDayRate = Math.min(1, days.size / Math.max(1, periodDays));
  let id: SoundStatusId;
  if (topArtistShare >= 0.3) id = "married";
  else if (activeDayRate < 0.25 && total / Math.max(1, days.size) >= 15) id = "long-distance";
  else if (replayRate >= 0.75 && newArtistRate >= 0.15) id = "complicated";
  else if (replayRate >= 0.6) id = "steady";
  else if (newArtistRate >= 0.35) id = "single";
  else id = "open";
  return { id, ...SOUND_STATUS_COPY[id], signals: { topArtistShare, replayRate, newArtistRate, activeDayRate } };
}

/* ---------------- Lugar del mundo ---------------- */

export interface ListeningPlace { city: string; country: string; why: string }

const PLACES: { match: RegExp; place: Omit<ListeningPlace, "why"> }[] = [
  { match: /reggaet|urbano latino|trap latino|dembow/, place: { city: "San Juan", country: "Puerto Rico" } },
  { match: /k-?pop|korean/, place: { city: "Seúl", country: "Corea del Sur" } },
  { match: /j-?pop|anime|japanese/, place: { city: "Tokio", country: "Japón" } },
  { match: /regional mexican|corrido|banda|norteñ|mariachi/, place: { city: "Guadalajara", country: "México" } },
  { match: /vallenato/, place: { city: "Valledupar", country: "Colombia" } },
  { match: /salsa|cumbia|champeta/, place: { city: "Cali", country: "Colombia" } },
  { match: /bachata|merengue/, place: { city: "Santo Domingo", country: "República Dominicana" } },
  { match: /afrobeat|amapiano/, place: { city: "Lagos", country: "Nigeria" } },
  { match: /country/, place: { city: "Nashville", country: "Estados Unidos" } },
  { match: /jazz|blues|soul/, place: { city: "Nueva Orleans", country: "Estados Unidos" } },
  { match: /r&b|rnb/, place: { city: "Toronto", country: "Canadá" } },
  { match: /hip hop|rap|trap|drill/, place: { city: "Atlanta", country: "Estados Unidos" } },
  { match: /house|techno|electr|edm|dance/, place: { city: "Berlín", country: "Alemania" } },
  { match: /rock|punk|metal|grunge/, place: { city: "Londres", country: "Reino Unido" } },
  { match: /indie|alternative|alternativ/, place: { city: "Brooklyn", country: "Estados Unidos" } },
  { match: /flamenco|rumba/, place: { city: "Sevilla", country: "España" } },
  { match: /bossa|samba|mpb|funk carioca|brazil/, place: { city: "Río de Janeiro", country: "Brasil" } },
  { match: /tango/, place: { city: "Buenos Aires", country: "Argentina" } },
  { match: /pop/, place: { city: "Los Ángeles", country: "Estados Unidos" } },
];

export function listeningPlace(genres: readonly { name: string; plays: number }[]): ListeningPlace | null {
  for (const genre of genres.slice(0, 5)) {
    const name = genre.name.toLocaleLowerCase("es");
    const found = PLACES.find((candidate) => candidate.match.test(name));
    if (found) return { ...found.place, why: `Tu ${genre.name.toLocaleLowerCase("es")} suena como sus calles.` };
  }
  return null;
}

/* ---------------- El año como libro ---------------- */

function seededIndex(seed: string, length: number): number {
  let hash = 2166136261;
  for (let index = 0; index < seed.length; index++) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash) % Math.max(1, length);
}

export interface YearBook { title: string; chapters: string[] }

export function yearAsBook(input: {
  periodKey: string;
  topArtist: string | null;
  topTrack: string | null;
  bestMonthLabel: string | null;
  topGenre: string | null;
  status: SoundStatus | null;
}): YearBook | null {
  if (!input.topArtist && !input.topTrack) return null;
  const artist = input.topArtist ?? "alguien";
  const month = (input.bestMonthLabel ?? "aquel mes").split(" ")[0]?.toLocaleLowerCase("es") || "aquel mes";
  const templates = [
    `Crónica de un ${month} con ${artist}`,
    `Todo lo que ${artist} sabía de mí`,
    `${input.topTrack ?? artist} y otras formas de volver`,
    `El año en que ${artist} no se fue`,
    `Cien días de ${input.topGenre?.toLocaleLowerCase("es") ?? "repeat"}`,
    `Manual para sobrevivir a ${month}`,
  ];
  const title = templates[seededIndex(`${input.periodKey}:${artist}:${input.topTrack}`, templates.length)];
  const parts = [
    input.topTrack ? `«${input.topTrack}» en bucle` : null,
    input.bestMonthLabel ? `${input.bestMonthLabel}, el mes que más sonó` : null,
    input.status ? input.status.label.toLocaleLowerCase("es") : null,
  ].filter((part): part is string => Boolean(part));
  const chapters = parts.map((part, index) => `Capítulo ${index + 1}: ${part}`);
  if (input.topGenre) chapters.push(`Epílogo: de vuelta al ${input.topGenre.toLocaleLowerCase("es")}`);
  return { title, chapters };
}

/* ---------------- Máquina del tiempo ---------------- */

export interface TimeMachineYear { year: number; plays: number; track: Track | null }

export function timeMachine(archive: ListeningArchiveSnapshot, currentYear: number): TimeMachineYear[] {
  const byYear = new Map<number, { plays: number; tracks: Map<string, { track: Track; plays: number }> }>();
  for (const month of archive.months) {
    const year = Number(month.month.slice(0, 4));
    if (!Number.isInteger(year) || year >= currentYear) continue;
    const bucket = byYear.get(year) ?? { plays: 0, tracks: new Map() };
    bucket.plays += Math.max(0, month.plays);
    for (const item of month.tracks) {
      const current = bucket.tracks.get(item.track.key);
      bucket.tracks.set(item.track.key, { track: item.track, plays: (current?.plays ?? 0) + item.plays });
    }
    byYear.set(year, bucket);
  }
  return Array.from(byYear.entries())
    .filter(([, bucket]) => bucket.plays > 0)
    .sort(([a], [b]) => b - a)
    .slice(0, 4)
    .map(([year, bucket]) => {
      let best: { track: Track; plays: number } | null = null;
      for (const item of bucket.tracks.values()) if (!best || item.plays > best.plays) best = item;
      return { year, plays: bucket.plays, track: best?.track ?? null };
    });
}

/* ---------------- Recibos de escucha ---------------- */

export interface ListeningReceipt {
  title: string;
  subtitle: string;
  plays: number;
  minutes: number;
  share: number;
  firstPlayedAt: number | null;
  lastPlayedAt: number | null;
  activeDays: number;
  peakHour: number | null;
  repeatStreak: number;
}

export function listeningReceipt(
  periodEntries: readonly ListeningEntry[],
  matches: (track: Track) => boolean,
  title: string,
  subtitle: string,
  fallbackPlays = 0,
): ListeningReceipt {
  const hits = periodEntries.filter((entry) => matches(entry.track));
  const days = new Set<string>();
  const hours = new Array<number>(24).fill(0);
  let minutes = 0;
  let streak = 0;
  let bestStreak = 0;
  for (const entry of periodEntries) {
    if (matches(entry.track)) { streak++; bestStreak = Math.max(bestStreak, streak); }
    else streak = 0;
  }
  for (const entry of hits) {
    const date = new Date(entry.playedAt);
    days.add(`${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`);
    hours[date.getHours()]++;
    minutes += (entry.track.durationMs > 0 ? entry.track.durationMs : 210_000) / 60_000;
  }
  const plays = Math.max(hits.length, fallbackPlays);
  if (hits.length === 0 && fallbackPlays > 0) minutes = fallbackPlays * 3.5;
  const peak = hits.length ? hours.indexOf(Math.max(...hours)) : null;
  return {
    title,
    subtitle,
    plays,
    minutes: Math.round(minutes),
    share: periodEntries.length ? hits.length / periodEntries.length : 0,
    firstPlayedAt: hits[0]?.playedAt ?? null,
    lastPlayedAt: hits[hits.length - 1]?.playedAt ?? null,
    activeDays: days.size,
    peakHour: peak,
    repeatStreak: bestStreak,
  };
}

export function hourLabel(hour: number): string {
  if (hour < 6) return "de madrugada";
  if (hour < 12) return "en la mañana";
  if (hour < 19) return "en la tarde";
  return "en la noche";
}

/* ---------- Edad musical ---------- */

export interface MusicAge {
  /** Edad de alguien para quien esta música sería la de su adolescencia. */
  age: number;
  /** Año de lanzamiento mediano, ponderado por reproducciones. */
  medianYear: number;
  /** «principios de la década de 2020», «finales de los 90»… */
  eraLabel: string;
}

/**
 * Edad musical: la música que más nos marca es la que sale cuando tenemos ~17 años,
 * así que la edad es (año actual − año mediano de lo que escuchas) + 17.
 */
export function musicalAge(items: readonly { year: number; weight: number }[], nowYear: number): MusicAge | null {
  const valid = items.filter((item) => Number.isInteger(item.year) && item.year >= 1900 && item.year <= nowYear && item.weight > 0)
    .sort((a, b) => a.year - b.year);
  const total = valid.reduce((sum, item) => sum + item.weight, 0);
  if (valid.length < 3 || total <= 0) return null;
  let running = 0;
  let medianYear = valid[valid.length - 1].year;
  for (const item of valid) {
    running += item.weight;
    if (running >= total / 2) { medianYear = item.year; break; }
  }
  const age = Math.max(10, Math.min(99, nowYear - medianYear + 17));
  const decade = Math.floor(medianYear / 10) * 10;
  const offset = medianYear - decade;
  const part = offset <= 3 ? "principios" : offset <= 6 ? "mediados" : "finales";
  const decadeName = decade >= 2000 ? `la década de ${decade}` : `los ${String(decade).slice(2)}`;
  return { age, medianYear, eraLabel: `${part} de ${decadeName}` };
}

/* ---------- Datos de las tarjetas de artista ---------- */

export interface ArtistCardStats { firstPlayedAt: number | null; songs: number; days: number; minutes: number; plays: number }

const normalizeArtist = (name: string) => name.trim().toLocaleLowerCase("es").normalize("NFD").replace(/[̀-ͯ]/g, "");

/** Primera escucha, canciones distintas, días y minutos de cada artista en el periodo. */
export function artistCardStats(entries: readonly ListeningEntry[], names: readonly string[]): Map<string, ArtistCardStats> {
  const wanted = new Map(names.map((name) => [normalizeArtist(name), name]));
  const buckets = new Map<string, { first: number; songs: Set<string>; days: Set<string>; ms: number; plays: number }>();
  for (const entry of entries) {
    for (const artist of entry.track.artists) {
      const original = wanted.get(normalizeArtist(artist.name));
      if (!original) continue;
      const bucket = buckets.get(original) ?? { first: Infinity, songs: new Set<string>(), days: new Set<string>(), ms: 0, plays: 0 };
      bucket.first = Math.min(bucket.first, entry.playedAt);
      bucket.songs.add(entry.track.key);
      const day = new Date(entry.playedAt);
      bucket.days.add(`${day.getFullYear()}-${day.getMonth()}-${day.getDate()}`);
      bucket.ms += Math.max(0, entry.track.durationMs || 0);
      bucket.plays += 1;
      buckets.set(original, bucket);
    }
  }
  const result = new Map<string, ArtistCardStats>();
  for (const name of names) {
    const bucket = buckets.get(name);
    result.set(name, bucket
      ? { firstPlayedAt: Number.isFinite(bucket.first) ? bucket.first : null, songs: bucket.songs.size, days: bucket.days.size, minutes: Math.round(bucket.ms / 60_000), plays: bucket.plays }
      : { firstPlayedAt: null, songs: 0, days: 0, minutes: 0, plays: 0 });
  }
  return result;
}

/** Primera vez que sonó una canción en el periodo (para «la escuchaste por primera vez en…»). */
export function firstPlayOf(entries: readonly ListeningEntry[], trackKey: string): number | null {
  let first: number | null = null;
  for (const entry of entries) {
    if (entry.track.key === trackKey && (first === null || entry.playedAt < first)) first = entry.playedAt;
  }
  return first;
}

/* ---------- Datos curiosos de cada álbum ---------- */

export interface AlbumFacts { minutes: number; days: number; months: number; peakDay: number | null; peakDayPlays: number }

/** Minutos, días y meses distintos, y el día en que más sonó un álbum. */
export function albumFacts(entries: readonly ListeningEntry[], albumName: string): AlbumFacts {
  const target = albumName.trim().toLocaleLowerCase("es");
  const days = new Map<string, { at: number; plays: number }>();
  const months = new Set<string>();
  let ms = 0;
  for (const entry of entries) {
    if ((entry.track.album?.name ?? "").trim().toLocaleLowerCase("es") !== target) continue;
    const date = new Date(entry.playedAt);
    const dayKey = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
    const day = days.get(dayKey) ?? { at: entry.playedAt, plays: 0 };
    day.plays += 1;
    days.set(dayKey, day);
    months.add(`${date.getFullYear()}-${date.getMonth()}`);
    ms += Math.max(0, entry.track.durationMs || 0);
  }
  let peak: { at: number; plays: number } | null = null;
  for (const day of days.values()) if (!peak || day.plays > peak.plays) peak = day;
  return { minutes: Math.round(ms / 60_000), days: days.size, months: months.size, peakDay: peak?.at ?? null, peakDayPlays: peak?.plays ?? 0 };
}

/** Día en que más sonó una canción del periodo. */
export function trackPeakDay(entries: readonly ListeningEntry[], trackKey: string): { at: number; plays: number } | null {
  const days = new Map<string, { at: number; plays: number }>();
  for (const entry of entries) {
    if (entry.track.key !== trackKey) continue;
    const date = new Date(entry.playedAt);
    const key = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
    const day = days.get(key) ?? { at: entry.playedAt, plays: 0 };
    day.plays += 1;
    days.set(key, day);
  }
  let peak: { at: number; plays: number } | null = null;
  for (const day of days.values()) if (!peak || day.plays > peak.plays) peak = day;
  return peak;
}

/* ---------------- Solo en el Wrapped anual ---------------- */

const MONTH_NAMES_ES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

export interface YearCalendar {
  /** Reproducciones por día, una fila por mes (enero → diciembre). */
  months: { label: string; days: number[] }[];
  activeDays: number;
  /** Días del año transcurridos hasta hoy (o 365/366 si el año ya terminó). */
  elapsedDays: number;
  maxPlays: number;
  best: { date: string; plays: number } | null;
  /** Racha más larga de días seguidos con música. */
  longestStreak: number;
}

/** El año día por día, a partir de los conteos diarios del archivo de escucha. */
export function yearCalendar(days: { date: string; plays: number }[], year: number, now = Date.now()): YearCalendar {
  const byDate = new Map<string, number>();
  for (const day of days) {
    if (day.date.startsWith(`${year}-`) && day.plays > 0) byDate.set(day.date, (byDate.get(day.date) ?? 0) + day.plays);
  }
  const months = MONTH_NAMES_ES.map((label, monthIndex) => {
    const length = new Date(year, monthIndex + 1, 0).getDate();
    return {
      label,
      days: Array.from({ length }, (_, dayIndex) => byDate.get(`${year}-${String(monthIndex + 1).padStart(2, "0")}-${String(dayIndex + 1).padStart(2, "0")}`) ?? 0),
    };
  });
  let maxPlays = 0;
  let best: YearCalendar["best"] = null;
  let streak = 0;
  let longestStreak = 0;
  months.forEach((month, monthIndex) => month.days.forEach((plays, dayIndex) => {
    if (plays > maxPlays) {
      maxPlays = plays;
      best = { date: `${year}-${String(monthIndex + 1).padStart(2, "0")}-${String(dayIndex + 1).padStart(2, "0")}`, plays };
    }
    streak = plays > 0 ? streak + 1 : 0;
    longestStreak = Math.max(longestStreak, streak);
  }));
  const yearStart = new Date(year, 0, 1).getTime();
  const yearEnd = new Date(year + 1, 0, 1).getTime();
  const totalDays = Math.round((yearEnd - yearStart) / 86_400_000);
  const elapsedDays = Math.max(1, Math.min(totalDays, Math.ceil((Math.min(now, yearEnd) - yearStart) / 86_400_000)));
  return { months, activeDays: byDate.size, elapsedDays, maxPlays, best, longestStreak };
}

export interface MonthSoundtrack {
  month: string;
  label: string;
  plays: number;
  track: Track | null;
  trackPlays: number;
}

/** La canción más escuchada de cada mes del año (los doce, aunque alguno quede en silencio). */
export function monthlySoundtrack(archive: ListeningArchiveSnapshot, year: number): MonthSoundtrack[] {
  return MONTH_NAMES_ES.map((label, index) => {
    const key = `${year}-${String(index + 1).padStart(2, "0")}`;
    const month = archive.months.find((candidate) => candidate.month === key);
    let best: { track: Track; plays: number } | null = null;
    for (const item of month?.tracks ?? []) if (!best || item.plays > best.plays) best = item;
    return { month: key, label, plays: Math.max(0, month?.plays ?? 0), track: best?.track ?? null, trackPlays: best?.plays ?? 0 };
  });
}
