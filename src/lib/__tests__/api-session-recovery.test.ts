import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ session: null as any, apiFetch: vi.fn(), setClientSession: vi.fn() }));
vi.mock("@/lib/backend", () => ({ apiFetch: mocks.apiFetch }));
vi.mock("@/lib/native", () => ({ isAndroid: () => false }));
vi.mock("@/lib/session-client", () => ({
  getClientSession: () => mocks.session,
  setClientSession: mocks.setClientSession,
  clearClientSession: vi.fn(),
}));

import { ApiError, sp } from "@/lib/api";

describe("recuperación de sesión al volver la conexión", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.session = { mode: "sp_dc", spDc: "AQB-valid-session-secret", userId: "user-1" };
    mocks.setClientSession.mockImplementation(async (session) => { mocks.session = session; });
  });

  it("renueva las credenciales guardadas y reintenta la petición sin pedir login al usuario", async () => {
    mocks.apiFetch
      .mockResolvedValueOnce(new Response("{}", { status: 401 }))
      // Un backend que no reconoce el origen nativo sanea la respuesta y omite spDc.
      .mockResolvedValueOnce(new Response(JSON.stringify({ session: { mode: "sp_dc", userId: "user-1", userName: "Música" } }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: "user-1" }), { status: 200 }));

    await expect(sp<{ id: string }>("me")).resolves.toEqual({ id: "user-1" });
    expect(mocks.apiFetch).toHaveBeenCalledTimes(3);
    expect(mocks.apiFetch.mock.calls[1][0]).toBe("/api/auth/login");
    expect(mocks.apiFetch.mock.calls[2][0]).toBe("/api/spotify/me");
    expect(mocks.setClientSession).toHaveBeenCalledOnce();
    expect(mocks.setClientSession).toHaveBeenCalledWith({
      mode: "sp_dc",
      userId: "user-1",
      userName: "Música",
      spDc: "AQB-valid-session-secret",
    });
  });

  it("no fuerza a iniciar sesión otra vez ante un 401 temporal en una cuenta de perfil", async () => {
    mocks.session = { mode: "profile", userId: "public-profile", userName: "Artista" };
    const saved = mocks.session;
    mocks.apiFetch.mockResolvedValueOnce(new Response("{}", { status: 401 }));

    await expect(sp("me")).rejects.toMatchObject({ status: 401 } satisfies Partial<ApiError>);
    expect(mocks.session).toBe(saved);
    expect(mocks.apiFetch).toHaveBeenCalledOnce();
  });

  it("conserva la sesión local si la red cae durante la renovación", async () => {
    const saved = mocks.session;
    mocks.apiFetch
      .mockResolvedValueOnce(new Response("{}", { status: 401 }))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"));

    await expect(sp("me")).rejects.toMatchObject({ status: 401 } satisfies Partial<ApiError>);
    expect(mocks.session).toBe(saved);
    expect(mocks.setClientSession).not.toHaveBeenCalled();
  });
});
