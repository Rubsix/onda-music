import type { CreativeFxId } from "@/lib/creative-fx";
import type { ReverbType } from "@/lib/reverb";
import type { ToneShaping } from "@/lib/tone-shaping";

export interface AudioEffectPreset {
  id: string;
  label: string;
  description: string;
  equalizer: "Plano" | "Graves" | "Rock" | "Vocal" | "Pop" | "Electrónica" | "Hip hop" | "Acústico" | "Agudos";
  reverb: ReverbType;
  reverbAmount: number;
  creativeFx: CreativeFxId;
  creativeFxAmount: number;
  spatial8d: boolean;
  roominess: number;
  speed: number;
  pitch: number;
  /** Carácter del sonido del perfil (Quitar voz, brillo…). Sin él se deja el carácter en Original. */
  tone?: Partial<ToneShaping>;
  /** Recorrido del 8D cuando el perfil lo activa. */
  spatialPath?: "orbit" | "pendulum";
}

const base = {
  equalizer: "Plano" as const, reverb: "off" as const, reverbAmount: 0.45, creativeFx: "off" as const,
  creativeFxAmount: 0.75, spatial8d: false, roominess: 0.4, speed: 1, pitch: 0,
};

/** Perfiles rápidos: combinan ecualización, reverberación, efectos creativos y ajuste de reproducción. */
export const AUDIO_EFFECT_PRESETS: AudioEffectPreset[] = [
  {
    id: "natural",
    label: "Natural",
    description: "Sonido plano, sin efectos",
    equalizer: "Plano",
    reverb: "off",
    reverbAmount: 0.45,
    creativeFx: "off",
    creativeFxAmount: 0.75,
    spatial8d: false,
    roominess: 0.4,
    speed: 1,
    pitch: 0,
  },
  {
    id: "bass",
    label: "Graves",
    description: "Más cuerpo y pegada",
    equalizer: "Graves",
    reverb: "off",
    reverbAmount: 0.45,
    creativeFx: "off",
    creativeFxAmount: 0.75,
    spatial8d: false,
    roominess: 0.4,
    speed: 1,
    pitch: 0,
  },
  {
    id: "voice",
    label: "Voz clara",
    description: "Resalta voces y diálogos",
    equalizer: "Vocal",
    reverb: "off",
    reverbAmount: 0.45,
    creativeFx: "off",
    creativeFxAmount: 0.75,
    spatial8d: false,
    roominess: 0.4,
    speed: 1,
    pitch: 0,
  },
  {
    id: "concert",
    label: "Concierto",
    description: "Rock con ambiente de hall",
    equalizer: "Rock",
    reverb: "hall",
    reverbAmount: 0.4,
    creativeFx: "off",
    creativeFxAmount: 0.75,
    spatial8d: false,
    roominess: 0.4,
    speed: 1,
    pitch: 0,
  },
  {
    id: "spatial",
    label: "Espacial 8D",
    description: "Órbita 8D inmersiva que se combina con Reverb",
    equalizer: "Plano",
    reverb: "room",
    reverbAmount: 0.25,
    creativeFx: "off",
    creativeFxAmount: 0.75,
    spatial8d: true,
    roominess: 0.4,
    speed: 1,
    pitch: 0,
  },
  {
    id: "slowed-reverb",
    label: "Slowed + reverb",
    description: "Más lento, tono bajo y cola de hall",
    equalizer: "Pop",
    reverb: "hall",
    reverbAmount: 0.55,
    creativeFx: "off",
    creativeFxAmount: 0.75,
    spatial8d: false,
    roominess: 0.4,
    speed: 0.85,
    pitch: -2,
  },
  {
    id: "submarine",
    label: "Submarine",
    description: "Sonido sumergido, amortiguado y ondulante",
    equalizer: "Plano",
    reverb: "off",
    reverbAmount: 0.45,
    creativeFx: "submarine",
    creativeFxAmount: 0.85,
    spatial8d: false,
    roominess: 0.4,
    speed: 1,
    pitch: 0,
  },
  {
    id: "radio",
    label: "Radio",
    description: "Banda media estrecha con saturación suave",
    equalizer: "Vocal",
    reverb: "off",
    reverbAmount: 0.45,
    creativeFx: "radio",
    creativeFxAmount: 0.9,
    spatial8d: false,
    roominess: 0.4,
    speed: 1,
    pitch: 0,
  },
  {
    id: "vinyl",
    label: "Vinilo",
    description: "Calidez analógica y una ondulación sutil",
    equalizer: "Pop",
    reverb: "room",
    reverbAmount: 0.18,
    creativeFx: "vinyl",
    creativeFxAmount: 0.55,
    spatial8d: false,
    roominess: 0.4,
    speed: 1,
    pitch: 0,
  },
  { ...base, id: "karaoke", label: "Karaoke", description: "Baja la voz para cantar tú", tone: { vocalCut: 0.85, bassDb: 1 }, reverb: "room", reverbAmount: 0.15 },
  { ...base, id: "lofi", label: "Lo-fi para estudiar", description: "Sonido gastado y cálido, sin distraer", equalizer: "Acústico", creativeFx: "lofi", creativeFxAmount: 0.5, reverb: "room", reverbAmount: 0.2 },
  { ...base, id: "nightcore", label: "Nightcore", description: "Más rápido y más agudo, con brillo", equalizer: "Electrónica", speed: 1.2, pitch: 3, tone: { trebleDb: 2 } },
  { ...base, id: "dream", label: "Sueño", description: "Lento, abierto y con una cola infinita", reverb: "space", reverbAmount: 0.45, creativeFx: "chorus", creativeFxAmount: 0.45, speed: 0.92, pitch: -1 },
  { ...base, id: "stadium", label: "Estadio", description: "Ecos que rebotan en un lugar enorme", equalizer: "Rock", reverb: "hall", reverbAmount: 0.35, creativeFx: "echo", creativeFxAmount: 0.35 },
  { ...base, id: "cave", label: "Cueva", description: "Una sala de piedra, oscura y profunda", equalizer: "Graves", reverb: "cave", reverbAmount: 0.5, tone: { trebleDb: 0 } },
  { ...base, id: "pendulum", label: "Péndulo 8D", description: "La música va de un oído al otro", spatial8d: true, spatialPath: "pendulum", reverb: "room", reverbAmount: 0.2 },
];
