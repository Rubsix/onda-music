import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const authMocks = vi.hoisted(() => ({
  fetchWebPlayerToken: vi.fn(),
  spotuiGetMe: vi.fn(),
}));

vi.mock("@/lib/spotui-engine", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/spotui-engine")>();
  return {
    ...actual,
    fetchWebPlayerToken: authMocks.fetchWebPlayerToken,
    spotuiGetMe: authMocks.spotuiGetMe,
  };
});

import { POST } from "./route";

function post(body: unknown, origin = "https://onda.example") {
  return new NextRequest("https://onda.example/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json", origin },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  authMocks.fetchWebPlayerToken.mockReset();
  authMocks.spotuiGetMe.mockReset();
  authMocks.fetchWebPlayerToken.mockResolvedValue({ accessToken: "temporary-access-token" });
  authMocks.spotuiGetMe.mockResolvedValue({
    id: "spotify-user",
    display_name: "Cuenta de prueba",
    images: [{ url: "https://example.com/avatar.jpg" }],
  });
});

describe("POST /api/auth/login", () => {
  it("no devuelve la cookie de Spotify en el JSON de sesión", async () => {
    const response = await POST(post({ spDc: "sensitive-session-cookie-value" }));
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(JSON.stringify(data)).not.toContain("sensitive-session-cookie-value");
    expect(data.session).toEqual({
      mode: "sp_dc",
      userId: "spotify-user",
      userName: "Cuenta de prueba",
      userAvatar: "https://example.com/avatar.jpg",
    });
    expect(response.headers.get("set-cookie")).toContain("HttpOnly");
  });

  it("rechaza solicitudes de origen distinto antes de validar la credencial", async () => {
    const response = await POST(post({ spDc: "sensitive-session-cookie-value" }, "https://attacker.example"));

    expect(response.status).toBe(403);
    expect(authMocks.fetchWebPlayerToken).not.toHaveBeenCalled();
  });
});
