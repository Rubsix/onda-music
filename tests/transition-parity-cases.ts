/**
 * Programas de transición que comparan el editor (transitions.ts) con el motor
 * (TransitionProgram.java). La tabla esperada vive en
 * android/app/src/test/resources/transition-parity.json: este archivo y la prueba
 * Java la leen. Si cambias una curva, regenera la tabla y revisa las dos pruebas.
 */
export const PARITY_POINTS = [0, 0.05, 0.12, 0.25, 0.4, 0.5, 0.6, 0.75, 0.88, 0.95, 1];

const base = { bars: 8, outMs: null, inMs: null, nudgeMs: 0, tempoMatch: true, preset: "custom" };

export const PARITY_PROGRAMS = [
  ...["smooth", "crossfade", "overlap", "cut", "gap", "cutInFadeOut", "fadeInCutOut"].map((volume) => ({ ...base, volume, eq: "none", fx: "none" })),
  { ...base, volume: "custom", eq: "none", fx: "none", curve: { a: [1, 1, 0.8, 0.3, 0], b: [0, 0.2, 0.6, 1, 1] } },
  ...["bassSwap", "quickBassCut", "threeBand", "bassSwapStart", "bassSwapEnd", "longBassCut", "bassFadeOut"].map((eq) => ({ ...base, volume: "smooth", eq, fx: "none" })),
  ...["lowpassOut", "lowpassIn", "highpassOut", "highpassIn", "lowpassInLowpassOut", "lowpassInHighpassOut", "highpassInLowpassOut", "highpassInHighpassOut"]
    .map((filter) => ({ ...base, volume: "smooth", eq: "bassSwap", fx: "none", filter })),
  // Programas antiguos: el filtro iba en fx.
  ...["lowpassOut", "highpassIn", "filterSwap"].map((fx) => ({ ...base, volume: "smooth", eq: "bassSwap", fx })),
  { ...base, volume: "smooth", eq: "none", fx: "echoOut", filter: "lowpassIn" },
  { ...base, volume: "overlap", eq: "none", fx: "echoOut" },
  { ...base, volume: "smooth", eq: "none", fx: "none", tempoMatch: false, speedPct: -12, loopBeats: 4 },
  { ...base, volume: "smooth", eq: "none", fx: "none", tempoMatch: false, speedPct: 45, loopBeats: 16 },
];
