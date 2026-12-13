import type { CreativeFxId } from "@/lib/creative-fx";
import type { ReverbType } from "@/lib/reverb";

export interface AudioEffectPreset {
  id: string;
  label: string;
  description: string;
  equalizer: "Plano" | "Graves" | "Rock" | "Vocal" | "Pop";
  reverb: ReverbType;
  reverbAmount: number;
  creativeFx: CreativeFxId;
  creativeFxAmount: number;
  spatial8d: boolean;
  roominess: number;
  speed: number;
  pitch: number;
}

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
];
