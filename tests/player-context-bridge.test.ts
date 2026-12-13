import { describe, expect, it } from "vitest";
import { usePlayer } from "@/hooks/player";
import { usePlayer as usePlayerShared } from "@/hooks/player-context";
import { PlayerProvider } from "@/hooks/player";

/**
 * Guardián del puente del reproductor: el web y el nativo DEBEN compartir el
 * mismo contexto de player. En el APK 1.0.30 el proveedor del shell montaba el
 * contexto compartido pero la UI leía el contexto local del repro web y todo
 * explotaba en blanco en el arranque.
 */
describe("puente del contexto del reproductor", () => {
  it("usePlayer de @/hooks/player ES el hook del contexto compartido", () => {
    expect(usePlayer).toBe(usePlayerShared);
  });

  it("PlayerProvider existe y es un componente", () => {
    expect(typeof PlayerProvider).toBe("function");
  });
});
