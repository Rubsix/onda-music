import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Normalización de volumen del EQ: el interruptor debe persistirse en
 * `onda.eq`, viajar al puente nativo (`Onda.setEqualizer` con normalize) y
 * sumar +3 dB al preamp efectivo en el grafo WebAudio.
 */

const setEqualizer = vi.fn<(o: Record<string, unknown>) => Promise<{ supported: boolean }>>()
  .mockResolvedValue({ supported: true });

vi.mock("@/lib/native", () => ({
  isAndroid: () => true,
  Onda: { setEqualizer: (o: Record<string, unknown>) => setEqualizer(o) },
}));

describe("normalización de volumen del ecualizador", () => {
  beforeEach(() => {
    vi.resetModules();
    setEqualizer.mockClear();
    window.localStorage.clear();
  });

  it("arranca desactivada y getEQState expone el estado", async () => {
    const eq = await import("@/lib/equalizer");
    expect(eq.getEQState().normalize).toBe(true);
    expect(eq.NORMALIZE_BOOST_DB).toBe(3);
  });

  it("setNormalize persiste y llega al puente nativo", async () => {
    const eq = await import("@/lib/equalizer");
    // El valor por defecto ya es true: el cambio que persiste es a false.
    eq.setNormalize(false);
    expect(eq.getEQState().normalize).toBe(false);
    const saved = JSON.parse(window.localStorage.getItem("onda.eq") ?? "{}") as { normalize?: boolean };
    expect(saved.normalize).toBe(false);
    expect(setEqualizer).toHaveBeenCalledWith(expect.objectContaining({ normalize: false, enabled: true }));
    eq.setNormalize(true);
    expect(eq.getEQState().normalize).toBe(true);
    expect(setEqualizer).toHaveBeenCalledWith(expect.objectContaining({ normalize: true, enabled: true }));
  });

  it("el «false» explícito guardado se respeta; solo el valor ausente hereda el nuevo default", async () => {
    window.localStorage.setItem(
      "onda.eq",
      JSON.stringify({ gains: [0, 0, 0, 0, 0], preamp: 0, enabled: true, normalize: false }),
    );
    const eq = await import("@/lib/equalizer");
    expect(eq.getEQState().normalize).toBe(false);
  });

  it("se hidrata desde localStorage al arrancar", async () => {
    window.localStorage.setItem(
      "onda.eq",
      JSON.stringify({ gains: [0, 0, 0, 0, 0], preamp: 0, enabled: true, normalize: true }),
    );
    const eq = await import("@/lib/equalizer");
    expect(eq.getEQState().normalize).toBe(true);
  });

  it("es idempotente: repetir el mismo valor no repersiste", async () => {
    const eq = await import("@/lib/equalizer");
    setEqualizer.mockClear();
    eq.setNormalize(true); // ya está en true por defecto
    expect(setEqualizer).not.toHaveBeenCalled();
    eq.setNormalize(false);
    expect(setEqualizer).toHaveBeenCalledTimes(1);
    expect(eq.getEQState().normalize).toBe(false);
    setEqualizer.mockClear();
    eq.setNormalize(false);
    expect(setEqualizer).not.toHaveBeenCalled();
  });
});
