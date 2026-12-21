/**
 * Programas de transición que comparan el editor (transitions.ts) con el motor
 * (TransitionProgram.java). La tabla esperada vive en
 * android/app/src/test/resources/transition-parity.json: este archivo y la prueba
 * Java la leen. Si cambias una curva, regenera la tabla y revisa las dos pruebas.
 */
export const PARITY_POINTS = [0, 0.05, 0.12, 0.25, 0.4, 0.5, 0.6, 0.75, 0.88, 0.95, 1];

const base = { bars: 8, outMs: null, inMs: null, nudgeMs: 0, tempoMatch: true, preset: "custom" };

export const PARITY_PROGRAMS = [
  ...["smooth", "crossfade", "overlap", "cut", "gap", "cutInFadeOut", "fadeInCutOut", "cutFadeIn1Bar", "cutOverlap1Bar", "fadeInQuickOut"].map((volume) => ({ ...base, volume, eq: "none", fx: "none" })),
  { ...base, volume: "custom", eq: "none", fx: "none", curve: { a: [1, 1, 0.8, 0.3, 0], b: [0, 0.2, 0.6, 1, 1] } },
  ...["bassSwap", "quickBassCut", "threeBand", "bassSwapStart", "bassSwapEnd", "longBassCut", "bassFadeOut"].map((eq) => ({ ...base, volume: "smooth", eq, fx: "none" })),
  ...["lowpassOut", "lowpassIn", "highpassOut", "highpassIn", "lowpassInLowpassOut", "lowpassInHighpassOut", "highpassInLowpassOut", "highpassInHighpassOut"]
    .map((filter) => ({ ...base, volume: "smooth", eq: "bassSwap", fx: "none", filter })),
  // Programas antiguos: el filtro iba en fx.
  ...["lowpassOut", "highpassIn", "filterSwap"].map((fx) => ({ ...base, volume: "smooth", eq: "bassSwap", fx })),
  { ...base, volume: "smooth", eq: "none", fx: "echoOut", filter: "lowpassIn" },
  { ...base, volume: "overlap", eq: "none", fx: "echoOut" },
  // Modos «de 1 compás» con otras duraciones.
  ...[2, 4, 16].flatMap((bars) => ["cutFadeIn1Bar", "cutOverlap1Bar", "fadeInQuickOut"].map((volume) => ({ ...base, bars, volume, eq: "none", fx: "none" }))),
  // Efectos nuevos.
  ...["echoOutHalf", "echoCutHalf", "echoCut34", "reverbOut"].flatMap((fx) => ["smooth", "overlap"].map((volume) => ({ ...base, volume, eq: "none", fx }))),
  // Capas dibujadas a mano («Personalizar»).
  {
    ...base, volume: "custom", eq: "custom", fx: "none", filter: "custom",
    lanes: {
      volA: [[0, 1], [0.3, 0.9], [0.5, 0.5], [0.5, 0.2], [1, 0]],
      volB: [[0, 0], [0.6, 1], [1, 1]],
      eqA: [[0, 1], [0.4, 1], [0.45, 0], [1, 0]],
      eqB: [[0.2, 0], [0.8, 1]],
      filterA: [[0, 0.5], [0.6, 0.1], [1, 0]],
      filterB: [[0, 0.9], [0.5, 0.7], [0.9, 0.5]],
    },
  },
  { ...base, volume: "custom", eq: "custom", fx: "none", filter: "custom", curve: { a: [1, 1, 0.8, 0.3, 0], b: [0, 0.2, 0.6, 1, 1] }, lanes: { volB: [[0, 0], [1, 1]] } },
  { ...base, volume: "smooth", eq: "none", fx: "none", tempoMatch: false, speedPct: -12, loopBeats: 4 },
  { ...base, volume: "smooth", eq: "none", fx: "none", tempoMatch: false, speedPct: 45, loopBeats: 16 },
];
