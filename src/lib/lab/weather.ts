/** Música según el clima (códigos WMO de Open-Meteo). */
export interface WeatherMood {
  id: string;
  title: string;
  description: string;
  queries: string[];
}

export interface WeatherNow {
  city: string | null;
  temperature: number;
  code: number;
  isDay: boolean;
  mood: WeatherMood;
}

export function weatherMood(code: number, isDay: boolean, temperature: number): WeatherMood {
  if (code >= 95) return { id: "tormenta", title: "Tormenta", description: "Afuera truena: algo intenso para acompañar.", queries: ["rock alternativo intenso", "dark pop", "epic cinematic"] };
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return { id: "lluvia", title: "Día de lluvia", description: "Llueve: canciones para mirar por la ventana.", queries: ["canciones para días lluviosos", "lofi rain", "baladas en español"] };
  // 85 y 86 son chubascos de nieve.
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return { id: "nieve", title: "Nieve", description: "Hace frío de verdad: algo cálido.", queries: ["acústico cálido", "jazz café", "folk invierno"] };
  if (code === 45 || code === 48) return { id: "niebla", title: "Niebla", description: "Todo se ve difuso: sonidos suaves y envolventes.", queries: ["dream pop", "ambient chill", "indie atmosférico"] };
  if (temperature >= 28) return { id: "calor", title: "Calor", description: "Hace calor: ritmo tropical.", queries: ["tropical hits", "salsa", "dembow"] };
  if (temperature <= 10) return { id: "frio", title: "Frío", description: "Está fresco: música para un café.", queries: ["acústico cálido", "bossa nova", "jazz café"] };
  if (!isDay) return { id: "noche", title: "Noche despejada", description: "Cielo despejado de noche: algo tranquilo.", queries: ["chill night", "r&b nocturno", "lofi night"] };
  if (code <= 1) return { id: "sol", title: "Día soleado", description: "Sale el sol: canciones con energía.", queries: ["reggaeton feliz", "pop alegre", "summer hits latino"] };
  return { id: "nublado", title: "Día nublado", description: "Cielo gris: indie y acústico.", queries: ["indie chill", "pop acústico", "soft rock"] };
}
