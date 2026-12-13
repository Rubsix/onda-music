// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const native = vi.hoisted(() => ({ getSession: vi.fn(), setSession: vi.fn() }));
vi.mock("@/lib/native", () => ({ isAndroid: () => true, Onda: native }));
beforeEach(() => {
  vi.resetModules(); localStorage.clear(); native.getSession.mockReset(); native.setSession.mockReset();
  native.getSession.mockResolvedValue({ value: null }); native.setSession.mockResolvedValue(undefined);
});
afterEach(() => { vi.restoreAllMocks(); });
describe("sesión cifrada en Android", () => {
  it("conserva sp_dc cifrada y la recupera para la siguiente apertura", async () => {
    const session = await import("@/lib/session-client");
    await session.initializeClientSession();
    await session.setClientSession({ mode: "sp_dc", userId: "spotify-user", spDc: "test-only-not-a-real-token" });
    expect(localStorage.getItem("onda.session.v2")).toBeNull();
    expect(native.setSession).toHaveBeenCalledWith({ value: JSON.stringify({ mode: "sp_dc", userId: "spotify-user", spDc: "test-only-not-a-real-token" }), backend: "" });

    vi.resetModules();
    native.getSession.mockResolvedValueOnce({ value: JSON.stringify({ mode: "sp_dc", userId: "spotify-user", spDc: "test-only-not-a-real-token" }) });
    const reopened = await import("@/lib/session-client");
    await reopened.initializeClientSession();
    expect(reopened.getClientSession()).toMatchObject({ mode: "sp_dc", userId: "spotify-user", spDc: "test-only-not-a-real-token" });
  });
  it("migra el almacenamiento antiguo a Keystore y borra el texto plano", async () => {
    localStorage.setItem("onda.session.v2", JSON.stringify({ mode: "guest", userName: "Prueba" }));
    const session = await import("@/lib/session-client");
    await session.initializeClientSession();
    expect(native.setSession).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem("onda.session.v2")).toBeNull();
    expect(session.getClientSession()?.userName).toBe("Prueba");
  });
  it("no declara una sesión iniciada si falla el guardado cifrado", async () => {
    native.setSession.mockRejectedValue(new Error("sin espacio"));
    const session = await import("@/lib/session-client");
    await expect(session.setClientSession({ mode: "guest" })).rejects.toThrow();
    expect(session.getClientSession()).toBeNull();
  });
  it("logout durante una escritura no resucita secretos en memoria", async () => {
    let unlock!: () => void;
    native.setSession.mockImplementationOnce(() => new Promise<void>((resolve) => { unlock = resolve; }));
    const session = await import("@/lib/session-client");
    const saving = session.setClientSession({ mode: "sp_dc", spDc: "test-only-not-a-real-token" });
    await vi.waitFor(() => expect(native.setSession).toHaveBeenCalledTimes(1));
    session.clearClientSession();
    unlock();
    await saving;
    await vi.waitFor(() => expect(native.setSession).toHaveBeenLastCalledWith({ value: null, backend: "" }));
    expect(session.getClientSession()).toBeNull();
  });
  it("vincula el descifrado al origen elegido", async () => {
    const session = await import("@/lib/session-client");
    await session.initializeClientSession();
    expect(native.getSession).toHaveBeenCalledWith({ backend: "" });
  });

});
